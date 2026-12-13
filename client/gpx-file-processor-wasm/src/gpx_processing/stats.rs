//! Ride stats from the original, unreduced file.
//!
//! The reducer rounds coordinates and drops timestamps, so this is the only
//! place that sees full-precision positions and times. It runs over exactly
//! the points the reducer keeps after trimming, so the distance can be
//! checked against the server's own measurement of the stored file.
//!
//! The browser sends these numbers with the upload. The server treats them
//! as unverified: it keeps the duration only if the distance agrees with its
//! own and the implied speeds are plausible (see src/lib/server/rideStats.ts).
//!
//! Distance is summed within each track segment and each route, never across
//! the gap between them, matching src/lib/utils/routeStats.ts on the server.

use gpx::{Gpx, Waypoint};
use serde::Serialize;
use time::OffsetDateTime;

/// Bump when the calculation changes. Sent to the server with the numbers.
pub const RIDE_STATS_VERSION: u32 = 1;

/// Slower than this (m/s, about 3.6 km/h) between two points counts as
/// stopped. Walking a bike up a hill still counts as moving.
pub const MIN_MOVING_SPEED_MPS: f64 = 1.0;

/// A gap between two timed points longer than this (seconds) counts as a
/// pause, however far apart they are. Devices with "smart recording" log
/// every few seconds, rarely more than 10 s, while moving.
pub const MAX_MOVING_GAP_S: f64 = 120.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RideStats {
    pub version: u32,
    pub distance_m: f64,
    /// First to last timestamp in the kept part, pauses included.
    pub elapsed_s: Option<f64>,
    /// Time spent moving (see MIN_MOVING_SPEED_MPS / MAX_MOVING_GAP_S).
    pub moving_s: Option<f64>,
    pub point_count: usize,
}

fn seconds(point: &Waypoint) -> Option<f64> {
    point
        .time
        .map(|t| OffsetDateTime::from(t).unix_timestamp_nanos() as f64 / 1e9)
}

/// Stats over points `first..=last` in `path_points` order, the range
/// `kept_range` returns.
pub fn ride_stats(gpx: &Gpx, first: usize, last: usize) -> RideStats {
    // Each track segment and each route is its own piece of path
    let pieces = gpx
        .tracks
        .iter()
        .flat_map(|t| &t.segments)
        .map(|s| s.points.as_slice())
        .chain(gpx.routes.iter().map(|r| r.points.as_slice()));

    let mut index = 0usize;
    let mut distance = 0.0;
    let mut moving = 0.0;
    let mut point_count = 0usize;
    let mut first_time: Option<f64> = None;
    let mut last_time: Option<f64> = None;
    let mut timed_pairs = 0usize;

    for piece in pieces {
        let mut prev: Option<(&Waypoint, Option<f64>)> = None;
        for point in piece {
            let kept = index >= first && index <= last;
            index += 1;
            if !kept {
                prev = None;
                continue;
            }
            point_count += 1;

            let t = seconds(point);
            if let Some(t) = t {
                first_time.get_or_insert(t);
                last_time = Some(t);
            }

            if let Some((p, pt)) = prev {
                let d = super::reduce::haversine_m(p, point);
                distance += d;
                if let (Some(t0), Some(t1)) = (pt, t) {
                    let dt = t1 - t0;
                    if dt > 0.0 {
                        timed_pairs += 1;
                        if dt <= MAX_MOVING_GAP_S && d / dt >= MIN_MOVING_SPEED_MPS {
                            moving += dt;
                        }
                    }
                }
            }
            prev = Some((point, t));
        }
    }

    let elapsed = match (first_time, last_time) {
        (Some(a), Some(b)) if b > a => Some(b - a),
        _ => None,
    };

    RideStats {
        version: RIDE_STATS_VERSION,
        distance_m: distance,
        elapsed_s: elapsed,
        // Without any usable pair of timestamps there's no moving time to speak of
        moving_s: (elapsed.is_some() && timed_pairs > 0).then_some(moving),
        point_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gpx_processing::reduce::{cumulative_distances, kept_range};
    use crate::parse_gpx_from_string;

    /// `<trkpt>` ~111 m north of the last per step, at second `t` (or untimed).
    fn pt(i: usize, t: Option<u32>) -> String {
        let time = t
            .map(|s| format!("<time>2025-06-01T12:{:02}:{:02}Z</time>", s / 60, s % 60))
            .unwrap_or_default();
        format!(r#"<trkpt lat="{}" lon="-87.4">{time}</trkpt>"#, 46.0 + i as f64 * 0.001)
    }

    fn doc(segments: &[String]) -> Gpx {
        let body: String = segments.iter().map(|s| format!("<trkseg>{s}</trkseg>")).collect();
        let xml = format!(
            r#"<?xml version="1.0"?><gpx version="1.1" creator="x"><trk>{body}</trk></gpx>"#
        );
        parse_gpx_from_string(&xml).unwrap()
    }

    fn all(gpx: &Gpx) -> RideStats {
        let n = cumulative_distances(gpx).len();
        ride_stats(gpx, 0, n - 1)
    }

    #[test]
    fn steady_ride_counts_all_time_as_moving() {
        // 111 m every 20 s = 5.6 m/s
        let seg: String = (0..6).map(|i| pt(i, Some(i as u32 * 20))).collect();
        let s = all(&doc(&[seg]));
        assert_eq!(s.point_count, 6);
        assert!((s.distance_m - 556.0).abs() < 2.0, "distance {}", s.distance_m);
        assert_eq!(s.elapsed_s, Some(100.0));
        assert_eq!(s.moving_s, Some(100.0));
        assert_eq!(s.version, RIDE_STATS_VERSION);
    }

    #[test]
    fn stops_and_long_gaps_are_not_moving_time() {
        let seg = [
            pt(0, Some(0)),
            pt(1, Some(20)),  // moving
            pt(1, Some(80)),  // stopped at the same spot for 60 s
            pt(2, Some(100)), // moving
            pt(3, Some(400)), // 300 s gap: a pause, even though it moved
            pt(4, Some(420)), // moving
        ]
        .concat();
        let s = all(&doc(&[seg]));
        assert_eq!(s.elapsed_s, Some(420.0));
        assert_eq!(s.moving_s, Some(60.0));
    }

    #[test]
    fn distance_and_moving_time_skip_the_gap_between_segments() {
        let a: String = (0..3).map(|i| pt(i, Some(i as u32 * 20))).collect();
        // Second segment starts 5 points further north, 10 minutes later
        let b: String = (8..11).map(|i| pt(i, Some(600 + (i as u32 - 8) * 20))).collect();
        let s = all(&doc(&[a, b]));
        assert!((s.distance_m - 4.0 * 111.2).abs() < 2.0, "distance {}", s.distance_m);
        assert_eq!(s.elapsed_s, Some(640.0));
        assert_eq!(s.moving_s, Some(80.0));
    }

    #[test]
    fn only_counts_the_kept_range() {
        let seg: String = (0..11).map(|i| pt(i, Some(i as u32 * 20))).collect();
        let gpx = doc(&[seg]);
        let cum = cumulative_distances(&gpx);
        let (first, last) = kept_range(&cum, 250.0, 100.0).unwrap(); // points 3..=9
        let s = ride_stats(&gpx, first, last);
        assert_eq!(s.point_count, 7);
        assert!((s.distance_m - 6.0 * 111.2).abs() < 2.0);
        assert_eq!(s.elapsed_s, Some(120.0));
    }

    #[test]
    fn files_without_timestamps_have_no_duration() {
        let seg: String = (0..5).map(|i| pt(i, None)).collect();
        let s = all(&doc(&[seg]));
        assert!(s.distance_m > 400.0);
        assert_eq!(s.elapsed_s, None);
        assert_eq!(s.moving_s, None);
    }

    #[test]
    fn backwards_or_repeated_timestamps_are_ignored() {
        let seg = [pt(0, Some(100)), pt(1, Some(100)), pt(2, Some(50))].concat();
        let s = all(&doc(&[seg]));
        assert_eq!(s.elapsed_s, None);
        assert_eq!(s.moving_s, None);
    }
}
