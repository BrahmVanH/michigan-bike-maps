/**
 * Helpers for the route hover popover, shared by both map renderers. No
 * Leaflet or MapLibre imports, so they're cheap to load and easy to test.
 */
import type { Position } from 'geojson';
import { computeRouteStats, type PublicRouteStats } from '#lib/utils/routeStats.ts';
import { buildGradeProfile, estimateRideSeconds, type GradeProfile } from '#lib/utils/rideTime.ts';
import type { RouteInfo } from '#lib/components/map/types.ts';

/** [lng, lat] */
export type LngLat = [number, number];
/** [[west, south], [east, north]] */
export type LngLatBox = [[number, number], [number, number]];

const MAX_MERCATOR_LAT = 85.051129;

/** Web Mercator, scaled to 0..1. Distances here are proportional to screen distances. */
function toMercator(lng: number, lat: number): [number, number] {
	const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
	const s = Math.sin((clamped * Math.PI) / 180);
	return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

function fromMercator(x: number, y: number): LngLat {
	const lng = x * 360 - 180;
	const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
	return [lng, lat];
}

const inBox = ([lng, lat]: LngLat, [[w, s], [e, n]]: LngLatBox) =>
	lng >= w && lng <= e && lat >= s && lat <= n;

/**
 * Point on the route closest to `target` on screen, measured to the line
 * between points, not just to the points themselves.
 *
 * With `visible`, a point inside that box wins over a closer one outside
 * it, so the popover never anchors off screen while part of the route is
 * on screen. (On a wide screen a point just past the top edge can be
 * nearer the centre than one at the far left.) Returns null for an empty
 * route.
 */
export function nearestPointOnRoute(
	lines: Position[][],
	target: LngLat,
	visible?: LngLatBox
): LngLat | null {
	const [tx, ty] = toMercator(target[0], target[1]);
	let best: LngLat | null = null;
	let bestD = Infinity;
	let bestVisible: LngLat | null = null;
	let bestVisibleD = Infinity;

	const consider = (x: number, y: number) => {
		const d = (x - tx) ** 2 + (y - ty) ** 2;
		if (d >= bestD && (!visible || d >= bestVisibleD)) return;
		const p = fromMercator(x, y);
		if (d < bestD) {
			bestD = d;
			best = p;
		}
		if (visible && d < bestVisibleD && inBox(p, visible)) {
			bestVisibleD = d;
			bestVisible = p;
		}
	};

	for (const line of lines) {
		if (line.length === 0) continue;
		let [ax, ay] = toMercator(line[0][0], line[0][1]);
		if (line.length === 1) consider(ax, ay);
		for (let i = 1; i < line.length; i++) {
			const [bx, by] = toMercator(line[i][0], line[i][1]);
			const dx = bx - ax;
			const dy = by - ay;
			const len2 = dx * dx + dy * dy;
			const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((tx - ax) * dx + (ty - ay) * dy) / len2));
			consider(ax + t * dx, ay + t * dy);
			// A segment crossing the edge can have its nearest point outside the
			// box while its in-box endpoint is still the best visible candidate
			if (visible && t > 0) consider(ax, ay);
			if (visible && t < 1) consider(bx, by);
			ax = bx;
			ay = by;
		}
	}

	return bestVisible ?? best;
}

const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;

export interface RouteSummary {
	/** Metres, the fallback for the time estimate when there's no profile. */
	distanceM: number;
	/** Distance and grade of each ~100 m stretch, for the hill-aware time estimate. */
	profile: GradeProfile;
	/** e.g. "12.4 mi" */
	distance: string;
	/** e.g. "20.0 km", shown smaller */
	distanceKm: string;
	/** e.g. "840 ft", or null without elevation data */
	climb: string | null;
	/** Moving time, e.g. "1 h 24 min", or null when unknown */
	time: string | null;
	/** e.g. "Shared Jun 1, 2025", "Your route", or null */
	note: string | null;
}

const dateFormat = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	year: 'numeric'
});

export function formatDistance(meters: number): { mi: string; km: string } {
	const mi = meters / METERS_PER_MILE;
	const km = meters / 1000;
	// One decimal under 100, whole numbers above, so the box doesn't jump in width
	const fmt = (v: number) => (v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'));
	return { mi: `${fmt(mi)} mi`, km: `${fmt(km)} km` };
}

export function formatClimb(meters: number | null): string | null {
	if (meters === null) return null;
	return `${Math.round(meters * FEET_PER_METER).toLocaleString('en-US')} ft`;
}

/** "42 min", "1 h 24 min", "3 h"; null for missing or non-positive. */
export function formatDuration(seconds: number | null | undefined): string | null {
	if (seconds === null || seconds === undefined || !(seconds > 0)) return null;
	const totalMin = Math.max(1, Math.round(seconds / 60));
	const h = Math.floor(totalMin / 60);
	const m = totalMin % 60;
	if (h === 0) return `${m} min`;
	return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

const MPS_PER_MPH = 0.44704;

/**
 * Riding time for a route at a flat-ground speed, accounting for its hills
 * (rideTime.ts), formatted. Falls back to distance ÷ speed without a
 * profile. Null if neither works.
 */
export function estimateDuration(
	route: Pick<RouteSummary, 'distanceM' | 'profile'>,
	speedMph: number
): string | null {
	if (!(speedMph > 0)) return null;
	const hilly = estimateRideSeconds(route.profile, speedMph);
	if (hilly !== null) return formatDuration(hilly);
	if (!(route.distanceM > 0)) return null;
	return formatDuration(route.distanceM / (speedMph * MPS_PER_MPH));
}

/** "12 mph", "12.5 mph" */
export function formatSpeedMph(speedMph: number): string {
	return `${Number.isInteger(speedMph) ? speedMph : speedMph.toFixed(1)} mph`;
}

/** "19 km/h" */
export function formatSpeedKmh(speedMph: number): string {
	return `${Math.round(speedMph * 1.609344)} km/h`;
}

/**
 * What the popover says about a route. Uses the stored stats when there are
 * some, otherwise works them out from the GPX (the visitor's own upload, or
 * a route the backfill hasn't reached). Null if the GPX has no points.
 */
export function summarizeRoute(info: RouteInfo | undefined, gpx: string): RouteSummary | null {
	const stored: PublicRouteStats | undefined = info?.stats;
	const stats = stored ?? computeRouteStats(gpx);
	if (!stats) return null;

	const { mi, km } = formatDistance(stats.distanceM);
	let note: string | null = null;
	if (info?.mine) {
		note = 'Your route';
	} else if (stored?.createdAt) {
		const date = new Date(stored.createdAt);
		if (!Number.isNaN(date.getTime())) note = `Shared ${dateFormat.format(date)}`;
	}

	return {
		distanceM: stats.distanceM,
		profile: buildGradeProfile(gpx),
		distance: mi,
		distanceKm: km,
		climb: formatClimb(stats.elevationGainM),
		time: formatDuration(stored?.movingS),
		note
	};
}

/** Space needed above the anchor before the popover flips below it (px). */
export const POPOVER_FLIP_PX = 96;
/** Keeps the popover this far from the map's left and right edges (px). */
export const POPOVER_EDGE_PX = 8;

/**
 * Where the popover sits for an anchor at (x, y) in a map of the given
 * size: above the anchor unless it's near the top, centred on it but held
 * inside the map's edges. `shift` is how far the box moved sideways, so the
 * pointer can stay on the anchor.
 */
export function placePopover(
	x: number,
	y: number,
	popoverWidth: number,
	mapWidth: number
): { left: number; top: number; side: 'above' | 'below'; shift: number } {
	const side = y < POPOVER_FLIP_PX ? 'below' : 'above';
	const half = popoverWidth / 2;
	const min = POPOVER_EDGE_PX + half;
	const max = mapWidth - POPOVER_EDGE_PX - half;
	const left = max < min ? mapWidth / 2 : Math.max(min, Math.min(max, x));
	return { left, top: y, side, shift: x - left };
}
