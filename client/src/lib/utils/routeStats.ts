/**
 * Route stats computed from GPX text: distance, climbing, bounding box.
 *
 * The stored numbers are computed on the server against the file that was
 * actually saved, so they don't depend on anything the browser claims. The
 * map also runs this in the browser for routes that have no stored row yet
 * (a visitor's own demo upload, or a route the backfill hasn't reached), so
 * it has no Node or DOM imports. Duration isn't here because the wasm
 * reducer drops timestamps (see reduce.rs).
 *
 * Uses the same string/regex approach as gpx.ts: the input has already
 * passed validation by the time this runs, so it only needs to find points,
 * not judge them.
 *
 * - Distance is summed within each track segment / route. A gap between two
 *   segments (a paused recording) isn't counted as distance.
 * - Climbing uses a 3 m hysteresis threshold. GPS elevation wobbles by a few
 *   metres point to point, and summing every wobble roughly doubles the real
 *   climb on a long ride. Strava and Garmin do something similar.
 */

/** Bump when the calculation changes, so old rows can be found and recomputed. */
export const ROUTE_STATS_VERSION = 1;

/** Climb/descent smaller than this (metres) is treated as GPS noise. */
export const ELEVATION_THRESHOLD_M = 3;

const EARTH_RADIUS_M = 6_371_008.8;

export interface RouteStats {
	statsVersion: number;
	pointCount: number;
	distanceM: number;
	/** Null when the file has no elevation data. */
	elevationGainM: number | null;
	elevationLossM: number | null;
	/** [west, south, east, north], same order as GeoJSON bbox. */
	bbox: [number, number, number, number];
}

/** The stats /api/routes sends for each route (see server/routeMeta.ts). */
export interface PublicRouteStats {
	distanceM: number;
	elevationGainM: number | null;
	elevationLossM: number | null;
	/** [west, south, east, north] */
	bbox: [number, number, number, number];
	/** ISO 8601 upload time. */
	createdAt: string;
	/**
	 * Self-reported by the uploader's browser and checked on the server
	 * (server/rideStats.ts). Missing for files without timestamps and for
	 * routes stored before durations existed.
	 */
	movingS?: number | null;
	elapsedS?: number | null;
}

// A segment start (<trkseg>, <rte>) or a point with its body, if any.
// `<rte\b` doesn't match `<rtept` because "p" is a word character.
const TOKEN =
	/<(?:trkseg|rte)\b[^>]*>|<(?:trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:trkpt|rtept)>)/g;
const LAT_ATTR = /\blat\s*=\s*["']([^"']+)["']/;
const LON_ATTR = /\blon\s*=\s*["']([^"']+)["']/;
const ELE_TAG = /<ele>\s*([^<]+?)\s*<\/ele>/;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (haversine). */
export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
	const dLat = toRad(lat2 - lat1);
	const dLon = toRad(lon2 - lon1);
	const a =
		Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
	return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Calls `onPoint` for every track/route point with a valid position, in
 * document order, and `onPieceStart` at each <trkseg> and <rte>. `ele` is
 * NaN when the point has no usable elevation. Shared by the stats here and
 * the ride-time model (rideTime.ts), so both read files the same way.
 */
export function walkGpxPoints(
	gpx: string,
	onPoint: (lat: number, lon: number, ele: number) => void,
	onPieceStart: () => void
): void {
	for (const m of gpx.matchAll(TOKEN)) {
		if (m[1] === undefined) {
			onPieceStart();
			continue;
		}
		const lat = Number(LAT_ATTR.exec(m[1])?.[1]);
		const lon = Number(LON_ATTR.exec(m[1])?.[1]);
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
		const eleText = m[2] ? ELE_TAG.exec(m[2])?.[1] : undefined;
		onPoint(lat, lon, eleText === undefined ? NaN : Number(eleText));
	}
}

/** Returns null if the text holds no usable points. */
export function computeRouteStats(gpx: string): RouteStats | null {
	let pointCount = 0;
	let distance = 0;
	let gain = 0;
	let loss = 0;
	let hasElevation = false;
	let west = Infinity;
	let south = Infinity;
	let east = -Infinity;
	let north = -Infinity;

	let prev: { lat: number; lon: number } | null = null;
	// Last elevation that counted as a climb or descent, per segment
	let refEle: number | null = null;

	walkGpxPoints(
		gpx,
		(lat, lon, ele) => {
			pointCount++;
			if (lon < west) west = lon;
			if (lon > east) east = lon;
			if (lat < south) south = lat;
			if (lat > north) north = lat;

			if (prev) distance += haversineM(prev.lat, prev.lon, lat, lon);
			prev = { lat, lon };

			if (!Number.isFinite(ele)) return;
			hasElevation = true;
			if (refEle === null) {
				refEle = ele;
			} else if (ele - refEle >= ELEVATION_THRESHOLD_M) {
				gain += ele - refEle;
				refEle = ele;
			} else if (refEle - ele >= ELEVATION_THRESHOLD_M) {
				loss += refEle - ele;
				refEle = ele;
			}
		},
		() => {
			// Segment start: don't join it to the previous segment
			prev = null;
			refEle = null;
		}
	);

	if (pointCount === 0) return null;

	return {
		statsVersion: ROUTE_STATS_VERSION,
		pointCount,
		distanceM: Math.round(distance),
		elevationGainM: hasElevation ? Math.round(gain) : null,
		elevationLossM: hasElevation ? Math.round(loss) : null,
		bbox: [west, south, east, north]
	};
}
