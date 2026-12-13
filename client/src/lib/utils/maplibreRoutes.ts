import type { Feature, FeatureCollection, LineString, Position } from 'geojson';

// Route data for the MapLibre renderer. No MapLibre or Leaflet imports, so it
// stays cheap to load and easy to test.

/** Quantised normalised elevation, 0..1, read by routeColorExpression. `r` is the route's index. */
export type RouteSegmentProps = { e: number; r?: number };

/** Re-exported from the shared config so both renderers draw routes the same width. */
export { ROUTE_LINE_WIDTH } from '@/config/map';

/** How long a newly focused route takes to fade in, same as the Leaflet map. */
export const ROUTE_FADE_MS = 700;

/** Colour buckets per unit of normalised elevation. Fine enough that the steps aren't visible. */
const QUANTISE_STEPS = 64;

export type LngLatBox = [[number, number], [number, number]]; // [[west, south], [east, north]]

const hasElevation = (p: Position) => p.length >= 3 && !!p[2];

/**
 * Splits a route into coloured line pieces, matching createGpxRouteGroup in
 * geojson.ts: points with missing or zero elevation are skipped (with the
 * segment after them), and each segment's value is the mean of its endpoint
 * elevations over the route's max elevation. Leaflet draws one polyline per
 * segment; here consecutive segments that land in the same 1/64 colour bucket
 * are merged into one LineString, which cuts the feature count a lot. A
 * skipped point always ends a run. One pass over the points.
 */
export function routeToSegments(
	route: Feature<LineString>
): Feature<LineString, RouteSegmentProps>[] {
	const coords = route.geometry?.coordinates ?? [];
	if (coords.length < 2) return [];

	let maxElevation = -Infinity;
	for (const p of coords) {
		const z = p[2];
		if (z !== undefined && z > maxElevation) maxElevation = z;
	}

	const segments: Feature<LineString, RouteSegmentProps>[] = [];
	let run: Position[] | null = null;
	let runValue = NaN;
	let prevValid = hasElevation(coords[0]);

	for (let i = 1; i < coords.length; i++) {
		const p = coords[i];
		const valid = hasElevation(p);
		if (!valid || !prevValid) {
			run = null;
			prevValid = valid;
			continue;
		}
		prevValid = true;

		const prev = coords[i - 1];
		const normalised = (p[2] + prev[2]) / 2 / maxElevation;
		// Clamped like getColorFromElevation does, so odd data (negative
		// elevations) still gets a colour from the ramp.
		const e = Math.max(0, Math.min(1, Math.round(normalised * QUANTISE_STEPS) / QUANTISE_STEPS));

		if (run && e === runValue) {
			run.push([p[0], p[1]]);
		} else {
			run = [
				[prev[0], prev[1]],
				[p[0], p[1]]
			];
			runValue = e;
			segments.push({
				type: 'Feature',
				geometry: { type: 'LineString', coordinates: run },
				properties: { e }
			});
		}
	}

	return segments;
}

/** Bounding box of a route's points, or null if it has none. */
export function routeBounds(route: Feature<LineString>): LngLatBox | null {
	const coords = route.geometry?.coordinates ?? [];
	if (coords.length === 0) return null;

	let west = Infinity;
	let south = Infinity;
	let east = -Infinity;
	let north = -Infinity;
	for (const [lng, lat] of coords) {
		if (lng < west) west = lng;
		if (lng > east) east = lng;
		if (lat < south) south = lat;
		if (lat > north) north = lat;
	}
	return [
		[west, south],
		[east, north]
	];
}

/** Smallest box covering both, treating null as empty. */
export function mergeBounds(a: LngLatBox | null, b: LngLatBox | null): LngLatBox | null {
	if (!a) return b;
	if (!b) return a;
	return [
		[Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1])],
		[Math.max(a[1][0], b[1][0]), Math.max(a[1][1], b[1][1])]
	];
}

export function toFeatureCollection(
	segments: Feature<LineString, RouteSegmentProps>[]
): FeatureCollection<LineString, RouteSegmentProps> {
	return { type: 'FeatureCollection', features: segments };
}
