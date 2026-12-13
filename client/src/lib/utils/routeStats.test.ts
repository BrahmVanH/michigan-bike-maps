import { describe, expect, it } from 'vitest';
import { computeRouteStats, haversineM, ROUTE_STATS_VERSION } from './routeStats';
import { gpxXml, line, simpleRide, type FixturePoint } from '../../test/fixtures';

// 0.01° of latitude is ~1112 m anywhere on Earth
const north = (n: number, ele?: (i: number) => number): FixturePoint[] =>
	Array.from({ length: n }, (_, i) => ({
		lat: 46.5 + i * 0.01,
		lon: -87.4,
		...(ele ? { ele: ele(i) } : {})
	}));

describe('haversineM', () => {
	it('matches a known distance (Marquette to Ishpeming, ~20 km)', () => {
		const d = haversineM(46.5436, -87.3954, 46.4885, -87.6676);
		expect(d).toBeGreaterThan(21_000);
		expect(d).toBeLessThan(22_000);
	});

	it('is zero for the same point', () => {
		expect(haversineM(46.5, -87.4, 46.5, -87.4)).toBe(0);
	});
});

describe('computeRouteStats', () => {
	it('sums distance along a track', () => {
		const stats = computeRouteStats(gpxXml({ tracks: [[north(11)]] }))!;
		expect(stats.pointCount).toBe(11);
		// 10 legs of 0.01°
		expect(stats.distanceM).toBeGreaterThan(11_100);
		expect(stats.distanceM).toBeLessThan(11_140);
		expect(stats.statsVersion).toBe(ROUTE_STATS_VERSION);
	});

	it('does not count the gap between track segments', () => {
		const a = north(6);
		const b = north(6).map((p) => ({ ...p, lon: p.lon + 1 })); // ~76 km east
		const joined = computeRouteStats(gpxXml({ tracks: [[a, b]] }))!;
		const single = computeRouteStats(gpxXml({ tracks: [[a]] }))!;
		expect(joined.pointCount).toBe(12);
		expect(joined.distanceM).toBeCloseTo(single.distanceM * 2, -1);
	});

	it('reads <rte> routes and keeps them separate from tracks', () => {
		const stats = computeRouteStats(gpxXml({ tracks: [[north(3)]], routes: [north(3)] }))!;
		expect(stats.pointCount).toBe(6);
		expect(stats.distanceM).toBeLessThan(4_500); // two ~2.2 km pieces, no jump back
	});

	it('handles self-closing points like the reducer can write', () => {
		const xml =
			'<?xml version="1.0"?><gpx><trk><trkseg>' +
			'<trkpt lat="46.5" lon="-87.4"/><trkpt lat="46.51" lon="-87.4"/>' +
			'</trkseg></trk></gpx>';
		const stats = computeRouteStats(xml)!;
		expect(stats.pointCount).toBe(2);
		expect(stats.distanceM).toBeGreaterThan(1_100);
		expect(stats.elevationGainM).toBeNull();
	});

	it('counts steady climbing and descent', () => {
		// Up 100 m in 5 m steps, then back down
		const up = north(21, (i) => 200 + i * 5);
		const down = north(21, (i) => 300 - i * 5);
		const stats = computeRouteStats(gpxXml({ tracks: [[up.concat(down)]] }))!;
		expect(stats.elevationGainM).toBe(100);
		expect(stats.elevationLossM).toBe(100);
	});

	it('ignores GPS jitter below the threshold', () => {
		const flatNoisy = north(200, (i) => 200 + (i % 2 ? 2 : -2) * 0.5);
		const stats = computeRouteStats(gpxXml({ tracks: [[flatNoisy]] }))!;
		expect(stats.elevationGainM).toBe(0);
		expect(stats.elevationLossM).toBe(0);
	});

	it('reports null climbing when there is no elevation data', () => {
		const stats = computeRouteStats(simpleRide(20, { ele: false }))!;
		expect(stats.elevationGainM).toBeNull();
		expect(stats.elevationLossM).toBeNull();
	});

	it('builds a west/south/east/north bbox', () => {
		const pts = line(30);
		const stats = computeRouteStats(gpxXml({ tracks: [[pts]] }))!;
		const lats = pts.map((p) => p.lat);
		const lons = pts.map((p) => p.lon);
		const [w, s, e, n] = stats.bbox;
		// Fixtures write 7 decimals
		expect(w).toBeCloseTo(Math.min(...lons), 6);
		expect(s).toBeCloseTo(Math.min(...lats), 6);
		expect(e).toBeCloseTo(Math.max(...lons), 6);
		expect(n).toBeCloseTo(Math.max(...lats), 6);
	});

	it('returns null when there are no points', () => {
		expect(computeRouteStats('<?xml version="1.0"?><gpx></gpx>')).toBeNull();
	});
});
