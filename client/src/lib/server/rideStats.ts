/**
 * Checks the ride stats the browser sends with an upload (the `rideStats`
 * form field, built by `reduce_compress_gpx_with_stats` in the wasm module).
 *
 * The browser computes duration from the original file's timestamps, which
 * the reducer then drops, so the server can't recompute it. Anyone can POST
 * any numbers, so they're kept only when they describe the file the server
 * actually stored:
 *
 * - same version and same point count as the stored file
 * - distance within DISTANCE_TOLERANCE of the server's own measurement
 *   (the browser measures unrounded points, so ~0.3% apart is normal)
 * - moving time no more than elapsed time, elapsed under MAX_ELAPSED_S
 * - average moving speed between MIN_AVG_SPEED_MPS and MAX_AVG_SPEED_MPS
 *
 * Anything else is dropped (and logged). The upload itself never fails over
 * this: the route is stored, just without a duration.
 *
 * The checks rule out typos, stale browser code and lazy tampering. They
 * can't prove a time is real: someone could still claim a plausible but
 * false duration for their own ride. Treat duration as self-reported.
 */
import type { RouteStats } from '#lib/utils/routeStats.ts';

/** Matches RIDE_STATS_VERSION in gpx-file-processor-wasm/src/gpx_processing/stats.rs. */
export const RIDE_STATS_VERSION = 1;
/** Browser and server distances may differ by this fraction... */
export const DISTANCE_TOLERANCE = 0.02;
/** ...or this many metres, whichever is larger (short rides). */
export const DISTANCE_SLACK_M = 25;
/** A week. Longer "rides" are a device left recording. */
export const MAX_ELAPSED_S = 7 * 24 * 3600;
/** Average speed while moving. ~3.6 km/h: slower than that isn't riding. */
export const MIN_AVG_SPEED_MPS = 1;
/** ~72 km/h average while moving is beyond any bike ride. */
export const MAX_AVG_SPEED_MPS = 20;
/** The field is a few numbers; anything bigger isn't from our form. */
const MAX_FIELD_BYTES = 512;

export interface RideDuration {
	/** First to last timestamp, pauses included (seconds). */
	elapsedS: number;
	/** Time moving (seconds). */
	movingS: number;
}

export type RideStatsCheck =
	| { ok: true; duration: RideDuration }
	| { ok: false; reason: string; /** True when nothing was sent, which is normal. */ missing?: boolean };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function checkRideStats(field: unknown, stored: RouteStats): RideStatsCheck {
	if (field === null || field === undefined || field === '') {
		return { ok: false, reason: 'no ride stats sent', missing: true };
	}
	if (typeof field !== 'string' || field.length > MAX_FIELD_BYTES) {
		return { ok: false, reason: 'ride stats field is not a short string' };
	}

	let raw: unknown;
	try {
		raw = JSON.parse(field);
	} catch {
		return { ok: false, reason: 'ride stats are not JSON' };
	}
	if (!raw || typeof raw !== 'object') return { ok: false, reason: 'ride stats are not an object' };
	const s = raw as Record<string, unknown>;

	if (s.version !== RIDE_STATS_VERSION) {
		return { ok: false, reason: `unknown ride stats version ${String(s.version)}` };
	}
	if (!isNum(s.distanceM) || !isNum(s.pointCount)) {
		return { ok: false, reason: 'ride stats are missing distance or point count' };
	}
	if (s.elapsedS === null || s.movingS === null || s.elapsedS === undefined) {
		return { ok: false, reason: 'the file has no usable timestamps', missing: true };
	}
	if (!isNum(s.elapsedS) || !isNum(s.movingS)) {
		return { ok: false, reason: 'ride stats durations are not numbers' };
	}

	if (s.pointCount !== stored.pointCount) {
		return {
			ok: false,
			reason: `point count ${s.pointCount} does not match the stored file (${stored.pointCount})`
		};
	}
	const allowed = Math.max(DISTANCE_SLACK_M, stored.distanceM * DISTANCE_TOLERANCE);
	if (Math.abs(s.distanceM - stored.distanceM) > allowed) {
		return {
			ok: false,
			reason: `distance ${Math.round(s.distanceM)} m does not match the stored file (${stored.distanceM} m)`
		};
	}
	if (s.elapsedS <= 0 || s.elapsedS > MAX_ELAPSED_S) {
		return { ok: false, reason: `elapsed time ${s.elapsedS} s is out of range` };
	}
	if (s.movingS <= 0 || s.movingS > s.elapsedS) {
		return { ok: false, reason: `moving time ${s.movingS} s is out of range` };
	}
	const speed = stored.distanceM / s.movingS;
	if (speed < MIN_AVG_SPEED_MPS || speed > MAX_AVG_SPEED_MPS) {
		return { ok: false, reason: `average moving speed ${speed.toFixed(1)} m/s is implausible` };
	}

	return {
		ok: true,
		duration: { elapsedS: Math.round(s.elapsedS), movingS: Math.round(s.movingS) }
	};
}
