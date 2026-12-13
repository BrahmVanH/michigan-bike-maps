import { describe, expect, it } from 'vitest';
import {
	formatClimb,
	formatDistance,
	formatDuration,
	estimateDuration,
	formatSpeedKmh,
	formatSpeedMph,
	nearestPointOnRoute,
	placePopover,
	POPOVER_EDGE_PX,
	POPOVER_FLIP_PX,
	summarizeRoute,
	type LngLatBox
} from './routeHover';
import { gpxXml, type FixturePoint } from '../../test/fixtures';

describe('nearestPointOnRoute', () => {
	// An L: east along lat 46.5, then north along lng -87.3
	const route = [
		[
			[-87.5, 46.5],
			[-87.3, 46.5],
			[-87.3, 46.7]
		]
	];

	it('projects onto the line between points, not just the points', () => {
		const p = nearestPointOnRoute(route, [-87.4, 46.55])!;
		expect(p[0]).toBeCloseTo(-87.4, 6);
		expect(p[1]).toBeCloseTo(46.5, 6);
	});

	it('picks the closer leg', () => {
		const p = nearestPointOnRoute(route, [-87.32, 46.65])!;
		expect(p[0]).toBeCloseTo(-87.3, 6);
		expect(p[1]).toBeCloseTo(46.65, 3);
	});

	it('clamps to an end point when the target is past the end', () => {
		const p = nearestPointOnRoute(route, [-87.6, 46.4])!;
		expect(p[0]).toBeCloseTo(-87.5, 6);
		expect(p[1]).toBeCloseTo(46.5, 6);
	});

	it('prefers a visible point over a closer one off screen', () => {
		// East along lat 46.5, then south down lng -87.3. A wide, short view
		// sits just under the east-west leg, which is past its top edge; only
		// the south leg crosses the view, out at the right
		const hook = [
			[
				[-87.5, 46.5],
				[-87.3, 46.5],
				[-87.3, 46.3]
			]
		];
		const center: [number, number] = [-87.42, 46.49];
		const visible: LngLatBox = [
			[-87.55, 46.48],
			[-87.29, 46.495]
		];
		const anywhere = nearestPointOnRoute(hook, center)!;
		expect(anywhere[1]).toBeCloseTo(46.5, 6); // the hidden leg

		const p = nearestPointOnRoute(hook, center, visible)!;
		expect(p[0]).toBeCloseTo(-87.3, 6);
		expect(p[1]).toBeGreaterThanOrEqual(visible[0][1]);
		expect(p[1]).toBeLessThanOrEqual(visible[1][1]);
	});

	it('falls back to the overall nearest when nothing is visible', () => {
		const p = nearestPointOnRoute(route, [-87.4, 46.4], [
			[-80, 40],
			[-79, 41]
		])!;
		expect(p[1]).toBeCloseTo(46.5, 6);
	});

	it('handles single points and empty input', () => {
		expect(nearestPointOnRoute([[[-87.4, 46.5]]], [0, 0])).toEqual([
			expect.closeTo(-87.4, 6),
			expect.closeTo(46.5, 6)
		]);
		expect(nearestPointOnRoute([], [0, 0])).toBeNull();
		expect(nearestPointOnRoute([[]], [0, 0])).toBeNull();
	});
});

describe('formatting', () => {
	it('shows miles and km with one decimal under 100', () => {
		expect(formatDistance(20_000)).toEqual({ mi: '12.4 mi', km: '20.0 km' });
		expect(formatDistance(0)).toEqual({ mi: '0.0 mi', km: '0.0 km' });
	});

	it('drops the decimal for long rides', () => {
		expect(formatDistance(250_000)).toEqual({ mi: '155 mi', km: '250 km' });
	});

	it('shows climbing in feet, or nothing without elevation data', () => {
		expect(formatClimb(256)).toBe('840 ft');
		expect(formatClimb(1000)).toBe('3,281 ft');
		expect(formatClimb(null)).toBeNull();
	});

	it('shows durations in hours and minutes', () => {
		expect(formatDuration(42 * 60)).toBe('42 min');
		expect(formatDuration(20)).toBe('1 min');
		expect(formatDuration(3600)).toBe('1 h');
		expect(formatDuration(5040)).toBe('1 h 24 min');
		expect(formatDuration(3599)).toBe('1 h'); // rounds to 60 min
		expect(formatDuration(0)).toBeNull();
		expect(formatDuration(null)).toBeNull();
		expect(formatDuration(undefined)).toBeNull();
	});

	it('estimates time from the hill profile, or distance over speed without one', () => {
		const empty = new Float64Array();
		// 20 mi at 12 mph = 1 h 40 min
		expect(estimateDuration({ distanceM: 20 * 1609.344, profile: empty }, 12)).toBe('1 h 40 min');
		// A flat profile matches distance over speed
		const flat = Float64Array.from([4828, 0, 4828, 0]); // 6 mi
		expect(estimateDuration({ distanceM: 0, profile: flat }, 12)).toBe('30 min');
		// The same distance uphill takes longer
		const up = Float64Array.from([4828, 0.04, 4828, 0.04]);
		const upTime = estimateDuration({ distanceM: 9656, profile: up }, 12)!;
		expect(upTime).not.toBe('30 min');
		expect(estimateDuration({ distanceM: 0, profile: empty }, 12)).toBeNull();
		expect(estimateDuration({ distanceM: 1000, profile: flat }, 0)).toBeNull();
	});

	it('formats speeds in mph and km/h', () => {
		expect(formatSpeedMph(12)).toBe('12 mph');
		expect(formatSpeedMph(12.5)).toBe('12.5 mph');
		expect(formatSpeedKmh(12)).toBe('19 km/h');
	});
});

describe('summarizeRoute', () => {
	const north = (n: number): FixturePoint[] =>
		Array.from({ length: n }, (_, i) => ({ lat: 46.5 + i * 0.01, lon: -87.4, ele: 200 + i * 10 }));
	const gpx = gpxXml({ tracks: [[north(11)]] });

	const stored = {
		distanceM: 32_187,
		elevationGainM: 300,
		elevationLossM: 280,
		bbox: [-87.5, 46.4, -87.3, 46.6] as [number, number, number, number],
		createdAt: '2025-06-01T12:00:00.000Z'
	};

	it('uses stored stats and the share date', () => {
		expect(summarizeRoute({ id: 'a', stats: stored }, gpx)).toEqual({
			distanceM: 32_187,
			profile: expect.any(Float64Array),
			distance: '20.0 mi',
			distanceKm: '32.2 km',
			climb: '984 ft',
			time: null,
			note: 'Shared Jun 1, 2025'
		});
	});

	it('shows moving time when the route has one', () => {
		const s = summarizeRoute({ id: 'a', stats: { ...stored, movingS: 5040, elapsedS: 6000 } }, gpx)!;
		expect(s.time).toBe('1 h 24 min');
	});

	it('works the stats out from the GPX when nothing is stored', () => {
		const s = summarizeRoute({ id: 'a' }, gpx)!;
		expect(s.distance).toBe('6.9 mi'); // 10 x ~1.11 km
		expect(s.climb).toBe('328 ft'); // 100 m
		expect(s.note).toBeNull();
	});

	it('labels the visitor’s own route', () => {
		expect(summarizeRoute({ mine: true }, gpx)!.note).toBe('Your route');
		expect(summarizeRoute({ mine: true, stats: stored }, gpx)!.note).toBe('Your route');
	});

	it('returns null for a route with no points', () => {
		expect(summarizeRoute(undefined, '<?xml version="1.0"?><gpx></gpx>')).toBeNull();
	});
});

describe('placePopover', () => {
	it('sits above the anchor, centred', () => {
		expect(placePopover(400, 300, 120, 1000)).toEqual({
			left: 400,
			top: 300,
			side: 'above',
			shift: 0
		});
	});

	it('flips below near the top edge', () => {
		expect(placePopover(400, POPOVER_FLIP_PX - 1, 120, 1000).side).toBe('below');
	});

	it('stays inside the side edges and reports the shift for the tail', () => {
		const left = placePopover(10, 300, 120, 1000);
		expect(left.left).toBe(POPOVER_EDGE_PX + 60);
		expect(left.shift).toBe(10 - (POPOVER_EDGE_PX + 60));

		const right = placePopover(995, 300, 120, 1000);
		expect(right.left).toBe(1000 - POPOVER_EDGE_PX - 60);
	});

	it('centres in the map when the popover is wider than it', () => {
		expect(placePopover(10, 300, 400, 300).left).toBe(150);
	});
});
