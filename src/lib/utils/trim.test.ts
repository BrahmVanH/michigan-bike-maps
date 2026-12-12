import { describe, expect, it } from 'vitest';
import { formatDistance, keptRange, maxTrimFor, unpackPreview, type PreviewPoint } from './trim';

const at = (...dists: number[]): PreviewPoint[] => dists.map((dist) => ({ lat: 0, lon: 0, dist }));

describe('unpackPreview', () => {
	it('unpacks [lat, lon, dist] triples and ignores a trailing partial triple', () => {
		expect(unpackPreview([46.5, -87.4, 0, 46.6, -87.3, 12.5, 99])).toEqual([
			{ lat: 46.5, lon: -87.4, dist: 0 },
			{ lat: 46.6, lon: -87.3, dist: 12.5 }
		]);
		expect(unpackPreview(new Float64Array())).toEqual([]);
	});
});

describe('keptRange', () => {
	const route = at(0, 100, 200, 300, 400, 500);

	it('keeps everything with no trimming', () => {
		expect(keptRange(route, 0, 0)).toEqual([0, 5]);
	});

	it('treats the trim distance as inclusive on the kept side', () => {
		// point at exactly 100 m is kept; point at exactly 500-100 = 400 m is kept
		expect(keptRange(route, 100, 100)).toEqual([1, 4]);
		expect(keptRange(route, 101, 101)).toEqual([2, 3]);
	});

	it('returns null when fewer than two points would remain', () => {
		expect(keptRange(route, 250, 250)).toBeNull();
		expect(keptRange(route, 300, 200)).toBeNull(); // both land on the 300 m point
		expect(keptRange(route, 600, 0)).toBeNull();
	});

	it('handles empty and single-point routes', () => {
		expect(keptRange([], 0, 0)).toBeNull();
		expect(keptRange(at(0), 0, 0)).toEqual([0, 0]);
		expect(keptRange(at(0), 50, 0)).toBeNull();
	});
});

describe('maxTrimFor', () => {
	it('is 45% of the route in 50 m steps, capped at 5 km', () => {
		expect(maxTrimFor([])).toBe(0);
		expect(maxTrimFor(at(0, 100))).toBe(0); // 45 m rounds down to 0
		expect(maxTrimFor(at(0, 3511))).toBe(1550);
		expect(maxTrimFor(at(0, 20_000))).toBe(5000);
	});
});

describe('formatDistance', () => {
	it.each([
		[0, '0 m'],
		[49.6, '50 m'],
		[999.4, '999 m'],
		[999.6, '1 km'],
		[1000, '1 km'],
		[1234, '1.2 km'],
		[1500, '1.5 km'],
		[5000, '5 km']
	])('%d m -> %s', (m, expected) => {
		expect(formatDistance(m)).toBe(expected);
	});
});
