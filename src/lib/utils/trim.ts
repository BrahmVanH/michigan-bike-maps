/**
 * Route trimming helpers for the upload preview.
 *
 * The distances come from the wasm `route_preview` function, and
 * `keptRange` mirrors `kept_range` in gpx-file-processor-wasm/src/gpx_processing/reduce.rs,
 * so what the preview shows as removed is exactly what the reducer drops.
 */

export interface PreviewPoint {
	lat: number;
	lon: number;
	dist: number; // metres along the path from the first point
}

/** Unpacks the flat [lat, lon, dist, ...] array returned by wasm. */
export function unpackPreview(flat: ArrayLike<number>): PreviewPoint[] {
	const points: PreviewPoint[] = [];
	for (let i = 0; i + 2 < flat.length; i += 3) {
		points.push({ lat: flat[i], lon: flat[i + 1], dist: flat[i + 2] });
	}
	return points;
}

/** Inclusive [first, last] indices kept after trimming, or null if too little is left. */
export function keptRange(
	points: PreviewPoint[],
	trimStartM: number,
	trimEndM: number
): [number, number] | null {
	if (points.length === 0) return null;
	const total = points[points.length - 1].dist;
	const endLimit = total - trimEndM;

	const first = points.findIndex((p) => p.dist >= trimStartM);
	let last = -1;
	for (let i = points.length - 1; i >= 0; i--) {
		if (points[i].dist <= endLimit) {
			last = i;
			break;
		}
	}

	if (first !== -1 && last !== -1 && last > first) return [first, last];
	if (points.length === 1 && trimStartM === 0 && trimEndM === 0) return [0, 0];
	return null;
}

/** Largest value either slider may take: 45% of the route, capped at 5 km, in 50 m steps. */
export function maxTrimFor(points: PreviewPoint[]): number {
	const total = points.at(-1)?.dist ?? 0;
	return Math.floor(Math.min(5000, total * 0.45) / 50) * 50;
}

export function formatDistance(m: number): string {
	const r = Math.round(m);
	return r >= 1000 ? `${(r / 1000).toFixed(1).replace(/\.0$/, '')} km` : `${r} m`;
}
