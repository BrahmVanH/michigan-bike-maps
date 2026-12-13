import { describe, expect, it } from 'vitest';
import {
	checkRideStats,
	DISTANCE_SLACK_M,
	MAX_ELAPSED_S,
	RIDE_STATS_VERSION
} from './rideStats';
import type { RouteStats } from '#lib/utils/routeStats.ts';

const stored: RouteStats = {
	statsVersion: 1,
	pointCount: 3000,
	distanceM: 30_000,
	elevationGainM: 250,
	elevationLossM: 240,
	bbox: [-87.5, 46.4, -87.3, 46.6]
};

// A 30 km ride: 1 h 30 min moving (5.6 m/s), 1 h 45 min elapsed
const claim = (overrides: Record<string, unknown> = {}) =>
	JSON.stringify({
		version: RIDE_STATS_VERSION,
		distanceM: 30_075.4, // ~0.25% longer, as unrounded points measure
		elapsedS: 6300.4,
		movingS: 5400.6,
		pointCount: 3000,
		...overrides
	});

describe('checkRideStats', () => {
	it('accepts stats that match the stored file, rounded to seconds', () => {
		expect(checkRideStats(claim(), stored)).toEqual({
			ok: true,
			duration: { elapsedS: 6300, movingS: 5401 }
		});
	});

	it('treats a missing field as normal', () => {
		for (const field of [null, undefined, '']) {
			expect(checkRideStats(field, stored)).toMatchObject({ ok: false, missing: true });
		}
	});

	it('treats a file without timestamps as normal', () => {
		const r = checkRideStats(claim({ elapsedS: null, movingS: null }), stored);
		expect(r).toMatchObject({ ok: false, missing: true });
	});

	it('rejects junk', () => {
		for (const field of ['{', '42', '"x"', 'null', JSON.stringify([1, 2])]) {
			const r = checkRideStats(field, stored);
			expect(r.ok, field).toBe(false);
			expect(r).not.toHaveProperty('missing');
		}
		expect(checkRideStats(new File(['x'], 'x'), stored).ok).toBe(false);
		expect(checkRideStats('x'.repeat(600), stored).ok).toBe(false);
	});

	it('rejects other versions and non-numeric values', () => {
		expect(checkRideStats(claim({ version: 2 }), stored).ok).toBe(false);
		expect(checkRideStats(claim({ movingS: '5400' }), stored).ok).toBe(false);
		expect(checkRideStats(claim({ distanceM: 'far' }), stored).ok).toBe(false);
	});

	it('rejects stats for a different set of points', () => {
		const r = checkRideStats(claim({ pointCount: 2999 }), stored);
		expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/point count/) });
	});

	it('allows a 2% distance difference and rejects more', () => {
		expect(checkRideStats(claim({ distanceM: 30_590 }), stored).ok).toBe(true);
		expect(checkRideStats(claim({ distanceM: 30_610 }), stored)).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/distance/)
		});
	});

	it('gives short rides a fixed allowance', () => {
		const short = { ...stored, distanceM: 400 };
		const base = { distanceM: 400 + DISTANCE_SLACK_M, movingS: 120, elapsedS: 150 };
		expect(checkRideStats(claim(base), short).ok).toBe(true);
		expect(checkRideStats(claim({ ...base, distanceM: 400 + DISTANCE_SLACK_M + 1 }), short).ok).toBe(
			false
		);
	});

	it('rejects impossible times', () => {
		expect(checkRideStats(claim({ movingS: 7000 }), stored).ok).toBe(false); // > elapsed
		expect(checkRideStats(claim({ movingS: 0 }), stored).ok).toBe(false);
		expect(checkRideStats(claim({ elapsedS: -1 }), stored).ok).toBe(false);
		expect(checkRideStats(claim({ elapsedS: MAX_ELAPSED_S + 1 }), stored).ok).toBe(false);
	});

	it('rejects implausible average speeds', () => {
		// 30 km in 10 min moving = 50 m/s
		expect(checkRideStats(claim({ movingS: 600 }), stored)).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/speed/)
		});
		// 30 km in 6 days moving = 0.06 m/s
		expect(checkRideStats(claim({ movingS: 518_400, elapsedS: 518_400 }), stored).ok).toBe(false);
	});
});
