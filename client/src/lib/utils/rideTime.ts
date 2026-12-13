/**
 * Ride-time estimate that accounts for hills.
 *
 * The visitor picks the speed they ride on flat ground. That speed says how
 * much power they put out (rolling resistance + air drag, below). Each
 * ~100 m stretch of the route is then ridden at the speed that power gives
 * on that stretch's grade, so climbs slow the estimate in proportion to how
 * steep they are, and descents give some time back, up to a braking cap.
 *
 * Deliberately rough: one body/bike/surface for everyone, no stops, no
 * wind, no corners. It's for "about how long would this take me", not for
 * planning a race. All the knobs are the named constants below.
 *
 * GPS elevation is noisy (a few metres point to point), and with a
 * constant-effort model noise doesn't cancel out: the time lost on fake
 * climbs is more than the time won on fake descents. So elevation is
 * smoothed over ±SMOOTH_M before grades are taken.
 */
import { haversineM, walkGpxPoints } from '#lib/utils/routeStats.ts';

/** Rider + bike, kg. */
export const MASS_KG = 85;
const G = 9.81;
/** Rolling resistance: mixed pavement and packed gravel. */
export const CRR = 0.007;
/** Drag area, m²: upright on a hybrid or mountain bike. */
export const CDA = 0.5;
/** Air density, kg/m³. */
const RHO = 1.2;
/**
 * Riders push harder uphill than on the flat. Power ramps up to this
 * multiple of flat power by BOOST_FULL_GRADE, rather than jumping, so a
 * 0.5% rise doesn't suddenly ride faster than the flat.
 */
export const CLIMB_POWER_BOOST = 1.3;
const BOOST_FULL_GRADE = 0.04;
/** Downhill speed cap: this multiple of flat speed, and never above DESCENT_CAP_MPS. */
export const DESCENT_CAP_FACTOR = 1.8;
/**
 * 25 mph. Many of these routes are gravel or trail, and most people brake
 * well before road-descending speeds.
 */
export const DESCENT_CAP_MPS = 11.2;
/** Walking a bike up something very steep (~2.5 mph). */
export const MIN_SPEED_MPS = 1.1;
/** Grades are clamped to ±25%; anything steeper is bad elevation data. */
export const MAX_GRADE = 0.25;
/** Length of each stretch the route is split into. A multiple of STEP_M. */
export const CHUNK_M = 100;
/** Elevation is averaged over points within this distance either side. A multiple of STEP_M. */
export const SMOOTH_M = 100;
/** Elevation is resampled this often along the path before smoothing. */
const STEP_M = 10;
const SMOOTH_SAMPLES = SMOOTH_M / STEP_M;

const MPS_PER_MPH = 0.44704;
const DRAG = 0.5 * RHO * CDA;

/**
 * The route as stretches: `[distM, grade, distM, grade, ...]`. Gaps between
 * track segments aren't included. Grade is 0 where there's no elevation.
 */
export type GradeProfile = Float64Array;

export function buildGradeProfile(gpx: string): GradeProfile {
	const out: number[] = [];
	let cum: number[] = [];
	let ele: number[] = [];
	let prev: [number, number] | null = null;

	const endPiece = () => {
		addPiece(cum, ele, out);
		cum = [];
		ele = [];
		prev = null;
	};

	walkGpxPoints(
		gpx,
		(lat, lon, e) => {
			const d = prev ? haversineM(prev[0], prev[1], lat, lon) : 0;
			cum.push((cum.at(-1) ?? 0) + d);
			ele.push(e);
			prev = [lat, lon];
		},
		endPiece
	);
	endPiece();
	return Float64Array.from(out);
}

/** Smooths one segment's elevation and splits it into CHUNK_M stretches. */
function addPiece(cum: number[], rawEle: number[], out: number[]) {
	const n = cum.length;
	const length = cum[n - 1] ?? 0;
	if (n < 2 || !(length > 0)) return;

	// Fill missing elevations by interpolating between known ones (carrying
	// the nearest one past either end); none known = flat
	const ele = rawEle.slice();
	const known: number[] = [];
	for (let i = 0; i < n; i++) if (Number.isFinite(ele[i])) known.push(i);
	if (known.length === 0) ele.fill(0);
	else {
		for (let i = 0; i < known[0]; i++) ele[i] = ele[known[0]];
		for (let i = known.at(-1)! + 1; i < n; i++) ele[i] = ele[known.at(-1)!];
		for (let k = 0; k + 1 < known.length; k++) {
			const a = known[k];
			const b = known[k + 1];
			const span = cum[b] - cum[a];
			for (let i = a + 1; i < b; i++) {
				const t = span > 0 ? (cum[i] - cum[a]) / span : 0;
				ele[i] = ele[a] + t * (ele[b] - ele[a]);
			}
		}
	}

	// Resample every STEP_M along the path, so the smoothing window below has
	// the same number of samples on each side wherever it sits
	const samples = Math.floor(length / STEP_M) + 1;
	const resampled = new Float64Array(samples);
	let j = 0;
	for (let s = 0; s < samples; s++) {
		const d = s * STEP_M;
		while (j < n - 2 && cum[j + 1] < d) j++;
		const span = cum[j + 1] - cum[j];
		const t = span > 0 ? Math.min(1, Math.max(0, (d - cum[j]) / span)) : 0;
		resampled[s] = ele[j] + t * (ele[j + 1] - ele[j]);
	}

	// Centred moving average. Near the ends the window shrinks on both
	// sides equally, so a steady grade stays exact there too
	const prefix = new Float64Array(samples + 1);
	for (let s = 0; s < samples; s++) prefix[s + 1] = prefix[s] + resampled[s];
	const smoothAt = (s: number) => {
		const k = Math.min(SMOOTH_SAMPLES, s, samples - 1 - s);
		return (prefix[s + k + 1] - prefix[s - k]) / (2 * k + 1);
	};

	const perChunk = CHUNK_M / STEP_M;
	let start = 0;
	let startEle = smoothAt(0);
	let lastGrade = 0;
	while (start < samples - 1) {
		const end = Math.min(start + perChunk, samples - 1);
		const endSmooth = smoothAt(end);
		const d = (end - start) * STEP_M;
		lastGrade = clampGrade((endSmooth - startEle) / d);
		out.push(d, lastGrade);
		start = end;
		startEle = endSmooth;
	}
	// The last few metres past the final whole sample: too short to measure,
	// so ridden at the grade before them (or the raw grade if that's all there is)
	const tail = length - (samples - 1) * STEP_M;
	if (tail > 0) {
		out.push(tail, samples > 1 ? lastGrade : clampGrade((ele[n - 1] - ele[0]) / tail));
	}
}

const clampGrade = (g: number) => Math.max(-MAX_GRADE, Math.min(MAX_GRADE, g));

/** Power (W) that holds `flatMps` on level ground. */
export function flatPower(flatMps: number): number {
	return (CRR * MASS_KG * G + DRAG * flatMps * flatMps) * flatMps;
}

/** Steady speed (m/s) on `grade` for a rider who does `flatMps` on the flat. */
export function speedOnGrade(grade: number, flatMps: number): number {
	const theta = Math.atan(grade);
	const boost = grade > 0 ? 1 + (CLIMB_POWER_BOOST - 1) * Math.min(1, grade / BOOST_FULL_GRADE) : 1;
	const power = flatPower(flatMps) * boost;
	const resist = MASS_KG * G * (CRR * Math.cos(theta) + Math.sin(theta));

	// Solve DRAG·v³ + resist·v = power for v > 0. The left side is negative
	// until the one positive root and increasing after it, so bisect.
	let lo = 0;
	let hi = 40;
	for (let i = 0; i < 60; i++) {
		const mid = (lo + hi) / 2;
		if (DRAG * mid ** 3 + resist * mid > power) hi = mid;
		else lo = mid;
	}
	const v = (lo + hi) / 2;

	const cap = Math.max(flatMps, Math.min(DESCENT_CAP_FACTOR * flatMps, DESCENT_CAP_MPS));
	return Math.max(MIN_SPEED_MPS, Math.min(cap, v));
}

/** Estimated riding time in seconds, or null for an empty profile or bad speed. */
export function estimateRideSeconds(profile: GradeProfile, flatSpeedMph: number): number | null {
	if (profile.length === 0 || !(flatSpeedMph > 0)) return null;
	const flatMps = flatSpeedMph * MPS_PER_MPH;
	// Grades rounded to 0.1% share one solve; at most ~500 per estimate,
	// however long the route
	const speeds = new Map<number, number>();
	let seconds = 0;
	for (let i = 0; i + 1 < profile.length; i += 2) {
		const key = Math.round(profile[i + 1] * 1000);
		let v = speeds.get(key);
		if (v === undefined) {
			v = speedOnGrade(key / 1000, flatMps);
			speeds.set(key, v);
		}
		seconds += profile[i] / v;
	}
	return seconds;
}
