/**
 * Is a route in Michigan? Used by the upload form (early feedback) and the
 * server (the check that counts, since anyone can POST to the action).
 */
import {
	MICHIGAN_BBOX as box,
	MICHIGAN_BOUNDARY as ring,
	MIN_SHARE_IN_MICHIGAN
} from '#lib/config/michigan.ts';

/** Ray-casting point-in-polygon test against Michigan's boundary. */
export function isInMichigan(lat: number, lon: number): boolean {
	if (lon < box.minLon || lon > box.maxLon || lat < box.minLat || lat > box.maxLat) return false;
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
			inside = !inside;
		}
	}
	return inside;
}

/** True when at least MIN_SHARE_IN_MICHIGAN of `inside` out of `total` points are in Michigan. */
export function enoughInMichigan(inside: number, total: number): boolean {
	return total > 0 && inside / total >= MIN_SHARE_IN_MICHIGAN;
}

/** Whether enough of a route's points are in Michigan. */
export function routeIsInMichigan(points: readonly { lat: number; lon: number }[]): boolean {
	let inside = 0;
	for (const p of points) if (isInMichigan(p.lat, p.lon)) inside++;
	return enoughInMichigan(inside, points.length);
}
