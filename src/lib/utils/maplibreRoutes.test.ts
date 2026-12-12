import { describe, expect, it } from 'vitest';
import type { Feature, LineString, Position } from 'geojson';
import {
	mergeBounds,
	routeBounds,
	routeToSegments,
	toFeatureCollection,
	type LngLatBox
} from './maplibreRoutes';

const route = (coordinates: Position[]): Feature<LineString> => ({
	type: 'Feature',
	properties: {},
	geometry: { type: 'LineString', coordinates }
});

const q = (x: number) => Math.round(x * 64) / 64;

describe('routeToSegments', () => {
	it('returns nothing for empty and single-point routes', () => {
		expect(routeToSegments(route([]))).toEqual([]);
		expect(routeToSegments(route([[1, 2, 100]]))).toEqual([]);
	});

	it('uses the mean endpoint elevation over the route max, and drops elevation from coordinates', () => {
		const segs = routeToSegments(
			route([
				[0, 0, 100],
				[1, 1, 200],
				[2, 2, 400]
			])
		);
		expect(segs).toHaveLength(2);
		expect(segs[0].properties.e).toBe(q(150 / 400));
		expect(segs[0].geometry.coordinates).toEqual([
			[0, 0],
			[1, 1]
		]);
		expect(segs[1].properties.e).toBe(q(300 / 400));
		expect(segs[1].geometry.coordinates).toEqual([
			[1, 1],
			[2, 2]
		]);
	});

	it('merges consecutive segments in the same colour bucket', () => {
		const segs = routeToSegments(
			route([
				[0, 0, 1000],
				[1, 0, 1000],
				[2, 0, 1001],
				[3, 0, 1000]
			])
		);
		expect(segs).toHaveLength(1);
		expect(segs[0].properties.e).toBe(1);
		expect(segs[0].geometry.coordinates).toEqual([
			[0, 0],
			[1, 0],
			[2, 0],
			[3, 0]
		]);
	});

	it('skips points with zero or missing elevation and the segment after them, breaking the run', () => {
		const segs = routeToSegments(
			route([
				[0, 0, 500],
				[1, 0, 500],
				[2, 0, 0],
				[3, 0, 500],
				[4, 0, 500],
				[5, 0],
				[6, 0, 500],
				[7, 0, 500]
			])
		);
		// Same colour everywhere, but each gap still starts a new feature
		expect(segs.map((s) => s.geometry.coordinates)).toEqual([
			[
				[0, 0],
				[1, 0]
			],
			[
				[3, 0],
				[4, 0]
			],
			[
				[6, 0],
				[7, 0]
			]
		]);
		expect(segs.every((s) => s.properties.e === 1)).toBe(true);
	});

	it('returns nothing when no point has elevation', () => {
		expect(
			routeToSegments(
				route([
					[0, 0],
					[1, 1],
					[2, 2]
				])
			)
		).toEqual([]);
	});

	it('quantises to 1/64 and keeps values within 0..1', () => {
		const coords: Position[] = [];
		for (let i = 0; i < 200; i++) coords.push([i, 0, 1 + ((i * 37) % 997)]);
		for (const seg of routeToSegments(route(coords))) {
			expect(seg.properties.e).toBeGreaterThanOrEqual(0);
			expect(seg.properties.e).toBeLessThanOrEqual(1);
			expect(Number.isInteger(seg.properties.e * 64)).toBe(true);
		}
	});

	it('wraps into a FeatureCollection', () => {
		const segs = routeToSegments(
			route([
				[0, 0, 1],
				[1, 1, 1]
			])
		);
		expect(toFeatureCollection(segs)).toEqual({ type: 'FeatureCollection', features: segs });
	});
});

describe('routeBounds', () => {
	it('returns null for an empty route', () => {
		expect(routeBounds(route([]))).toBeNull();
	});

	it('returns [[west, south], [east, north]]', () => {
		expect(
			routeBounds(
				route([
					[-87.5, 46.6, 200],
					[-87.2, 46.4],
					[-87.9, 46.9, 300]
				])
			)
		).toEqual([
			[-87.9, 46.4],
			[-87.2, 46.9]
		]);
	});
});

describe('mergeBounds', () => {
	const a: LngLatBox = [
		[-88, 46],
		[-87, 47]
	];
	const b: LngLatBox = [
		[-87.5, 45.5],
		[-86.5, 46.5]
	];

	it('treats null as empty', () => {
		expect(mergeBounds(null, null)).toBeNull();
		expect(mergeBounds(a, null)).toBe(a);
		expect(mergeBounds(null, b)).toBe(b);
	});

	it('covers both boxes', () => {
		expect(mergeBounds(a, b)).toEqual([
			[-88, 45.5],
			[-86.5, 47]
		]);
	});
});
