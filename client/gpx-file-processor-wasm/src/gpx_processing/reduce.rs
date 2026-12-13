//! GPX Size Reduction Module
//!
//! Shrinks a GPX file down to the geometry we need for route mapping:
//! - Keeps track and route points (lat, lon, elevation) only
//! - Drops timestamps, names, device metadata, waypoints and extensions
//! - Rounds coordinates to 5 decimal places (about 1.1 m) and elevation
//!   to 2 decimal places
//!
//! The output is a valid GPX 1.1 XML document, so anything that reads GPX
//! (QGIS, gpxpy, Strava, the `gpx` crate) can read the stored files.

use geo_types::Point;
use gpx::{Gpx, GpxVersion, Route, Track, TrackSegment, Waypoint};

use crate::{count_points, write_gpx};

/// Value written to the `creator` attribute of reduced files. The server
/// uses it to tag uploads that went through this reducer.
pub const REDUCED_CREATOR: &str = "michiganbikemaps.com";

/// Refuse files with more points than this to keep memory use bounded.
pub const MAX_POINTS: usize = 100_000;

/// 10^5 -> 5 decimal places, roughly 1.1 m at the equator and ~0.8 m of
/// longitude at Michigan latitudes.
const COORD_SCALE: f64 = 100_000.0;
const ELEVATION_SCALE: f64 = 100.0;

fn round_to(value: f64, scale: f64) -> f64 {
    (value * scale).round() / scale
}

/// Builds a new waypoint holding only rounded position and elevation.
/// Missing elevation stays missing instead of becoming 0.
fn reduce_point(point: &Waypoint) -> Waypoint {
    let p = point.point();
    let mut reduced = Waypoint::new(Point::new(
        round_to(p.x(), COORD_SCALE),
        round_to(p.y(), COORD_SCALE),
    ));
    reduced.elevation = point.elevation.map(|ele| round_to(ele, ELEVATION_SCALE));
    reduced
}

/// Reduces an already parsed GPX document and serializes it as GPX 1.1 XML.
///
/// `trim_start_m` / `trim_end_m` drop that many metres (along the path) from
/// the start and end of the route so uploads don't reveal where a ride began
/// or ended. Pass 0.0 for no trimming.
pub fn reduce_parsed_gpx(gpx: &Gpx, trim_start_m: f64, trim_end_m: f64) -> Result<String, String> {
    let route_points: usize = gpx.routes.iter().map(|r| r.points.len()).sum();
    let point_count = count_points(gpx) + route_points;

    if point_count == 0 {
        return Err("GPX file has no track or route points".to_string());
    }
    if point_count > MAX_POINTS {
        return Err(format!(
            "GPX file contains too many points ({} > {} max)",
            point_count, MAX_POINTS
        ));
    }

    let cumulative = cumulative_distances(gpx);
    let (first, last) = kept_range(&cumulative, trim_start_m, trim_end_m)?;

    // Walk points in the same order as `path_points`, keeping indices
    // first..=last and dropping any segment/track/route left empty.
    let mut index = 0usize;
    let mut keep = |point: &Waypoint| {
        let kept = index >= first && index <= last;
        index += 1;
        kept.then(|| reduce_point(point))
    };

    let tracks: Vec<Track> = gpx
        .tracks
        .iter()
        .filter_map(|track| {
            let mut reduced = Track::new();
            reduced.segments = track
                .segments
                .iter()
                .filter_map(|seg| {
                    let mut reduced_seg = TrackSegment::new();
                    reduced_seg.points = seg.points.iter().filter_map(&mut keep).collect();
                    (!reduced_seg.points.is_empty()).then_some(reduced_seg)
                })
                .collect();
            (!reduced.segments.is_empty()).then_some(reduced)
        })
        .collect();

    let routes: Vec<Route> = gpx
        .routes
        .iter()
        .filter_map(|route| {
            let mut reduced = Route::new();
            reduced.points = route.points.iter().filter_map(&mut keep).collect();
            (!reduced.points.is_empty()).then_some(reduced)
        })
        .collect();

    let reduced = Gpx {
        version: GpxVersion::Gpx11,
        creator: Some(REDUCED_CREATOR.to_string()),
        tracks,
        routes,
        ..Default::default()
    };

    write_gpx(&reduced)
}

/// Every track point (tracks -> segments -> points) followed by every route
/// point, in document order. Trimming and the browser preview both use this
/// order.
pub fn path_points(gpx: &Gpx) -> impl Iterator<Item = &Waypoint> {
    gpx.tracks
        .iter()
        .flat_map(|t| &t.segments)
        .flat_map(|s| &s.points)
        .chain(gpx.routes.iter().flat_map(|r| &r.points))
}

/// Great-circle distance in metres (haversine, mean Earth radius).
pub(crate) fn haversine_m(a: &Waypoint, b: &Waypoint) -> f64 {
    const EARTH_RADIUS_M: f64 = 6_371_008.8;
    let (pa, pb) = (a.point(), b.point());
    let (lat1, lat2) = (pa.y().to_radians(), pb.y().to_radians());
    let dlat = lat2 - lat1;
    let dlon = (pb.x() - pa.x()).to_radians();
    let h = (dlat / 2.0).sin().powi(2) + lat1.cos() * lat2.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_M * h.sqrt().asin()
}

/// Distance along the path from the first point to each point, in metres.
pub fn cumulative_distances(gpx: &Gpx) -> Vec<f64> {
    let mut out = Vec::new();
    let mut total = 0.0;
    let mut prev: Option<&Waypoint> = None;
    for point in path_points(gpx) {
        if let Some(p) = prev {
            total += haversine_m(p, point);
        }
        out.push(total);
        prev = Some(point);
    }
    out
}

/// Inclusive index range of points kept after trimming. Keeps points whose
/// distance from the start is >= `trim_start_m` and whose distance from the
/// end is >= `trim_end_m`. Mirrored in `src/lib/utils/trim.ts`.
pub fn kept_range(cumulative: &[f64], trim_start_m: f64, trim_end_m: f64) -> Result<(usize, usize), String> {
    if !(trim_start_m.is_finite() && trim_start_m >= 0.0 && trim_end_m.is_finite() && trim_end_m >= 0.0) {
        return Err("Trim distances must be zero or more".to_string());
    }
    let total = *cumulative.last().ok_or("GPX file has no track or route points")?;
    let end_limit = total - trim_end_m;

    let first = cumulative.iter().position(|&d| d >= trim_start_m);
    let last = cumulative.iter().rposition(|&d| d <= end_limit);

    match (first, last) {
        (Some(f), Some(l)) if l > f => Ok((f, l)),
        _ if cumulative.len() == 1 && trim_start_m == 0.0 && trim_end_m == 0.0 => Ok((0, 0)),
        _ => Err("Trimmed route is too short. Hide less of the start or end.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse_gpx_from_string;

    const SAMPLE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="StravaGPX" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Morning Ride</name><time>2025-06-01T12:00:00Z</time></metadata>
  <trk>
    <name>Morning Ride</name>
    <trkseg>
      <trkpt lat="46.5436123" lon="-87.3953987"><ele>190.123</ele><time>2025-06-01T12:00:00Z</time></trkpt>
      <trkpt lat="46.5437456" lon="-87.3955111"><time>2025-06-01T12:00:01Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>"#;

    #[test]
    fn keeps_metre_precision_and_valid_gpx() {
        let parsed = parse_gpx_from_string(SAMPLE).unwrap();
        let xml = reduce_parsed_gpx(&parsed, 0.0, 0.0).unwrap();

        assert!(xml.trim_start().starts_with("<?xml"), "missing XML declaration: {xml}");
        assert!(xml.contains(r#"creator="michiganbikemaps.com""#));
        assert!(!xml.contains("<time>"), "timestamps should be dropped");
        assert!(!xml.contains("Morning Ride"), "names should be dropped");

        let reread = parse_gpx_from_string(&xml).unwrap();
        let pts = &reread.tracks[0].segments[0].points;
        assert_eq!(pts.len(), 2);
        assert_eq!(pts[0].point().y(), 46.54361);
        assert_eq!(pts[0].point().x(), -87.3954);
        assert_eq!(pts[0].elevation, Some(190.12));
        assert_eq!(pts[1].elevation, None, "missing elevation must not become 0");
    }

    #[test]
    fn rejects_files_without_points() {
        let empty = r#"<?xml version="1.0"?><gpx version="1.1" creator="x"><wpt lat="1" lon="1"/></gpx>"#;
        let parsed = parse_gpx_from_string(empty).unwrap();
        assert!(reduce_parsed_gpx(&parsed, 0.0, 0.0).is_err());
    }

    /// 11 points ~111 m apart heading north, split across two segments.
    fn straight_line() -> Gpx {
        let mut pts = String::new();
        for i in 0..11 {
            if i == 6 {
                pts.push_str("</trkseg><trkseg>");
            }
            pts.push_str(&format!(r#"<trkpt lat="{}" lon="-87.4"/>"#, 46.0 + i as f64 * 0.001));
        }
        let xml = format!(
            r#"<?xml version="1.0"?><gpx version="1.1" creator="x"><trk><trkseg>{pts}</trkseg></trk></gpx>"#
        );
        parse_gpx_from_string(&xml).unwrap()
    }

    #[test]
    fn trims_by_distance_across_segments() {
        let gpx = straight_line();
        let cum = cumulative_distances(&gpx);
        assert_eq!(cum.len(), 11);
        assert!((cum[1] - 111.2).abs() < 0.5, "step was {}", cum[1]);

        // 250 m off the start drops points 0..=2 (0, 111, 222 m);
        // 100 m off the end (limit ~1012 m) drops only point 10 (~1112 m)
        assert_eq!(kept_range(&cum, 250.0, 100.0).unwrap(), (3, 9));

        let xml = reduce_parsed_gpx(&gpx, 250.0, 100.0).unwrap();
        let out = parse_gpx_from_string(&xml).unwrap();
        let kept: Vec<f64> = path_points(&out).map(|p| p.point().y()).collect();
        assert_eq!(kept, vec![46.003, 46.004, 46.005, 46.006, 46.007, 46.008, 46.009]);
        assert_eq!(out.tracks[0].segments.len(), 2);
    }

    #[test]
    fn rejects_over_trimming_and_bad_input() {
        let cum = cumulative_distances(&straight_line());
        assert!(kept_range(&cum, 600.0, 600.0).is_err());
        assert!(kept_range(&cum, -1.0, 0.0).is_err());
        assert!(kept_range(&cum, f64::NAN, 0.0).is_err());
    }
}
