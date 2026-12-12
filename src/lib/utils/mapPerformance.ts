/**
 * Slow-GPU handling for the MapLibre map. No MapLibre imports, so the rules
 * are easy to test.
 *
 * Guessing GPU speed from the browser doesn't work well: GPU names are masked
 * (Safari reports "Apple GPU"), and memory or core counts say little about
 * the GPU. So the map starts from a cheap hint and then measures real frame
 * times:
 *
 * 1. Start reduced (pixel ratio 1) on devices that report very little memory,
 *    very few cores, or Data Saver.
 * 2. While the map animates, time its frames. If they're slow at full pixel
 *    ratio, drop to pixel ratio 1. That is the biggest single saving on
 *    high-DPI phones: 4x fewer pixels at a ratio of 2, 9x at 3.
 * 3. If frames are still very slow at pixel ratio 1, the GPU can't keep up,
 *    and the page swaps to the Leaflet map.
 */

export type PerfTier = 'full' | 'reduced';

export interface DeviceHints {
	/** navigator.deviceMemory, in GB (Chromium only, capped at 8). */
	deviceMemory?: number;
	hardwareConcurrency?: number;
	/** navigator.connection.saveData (Data Saver / Lite mode). */
	saveData?: boolean;
}

/** Pixel ratio used once the map is in the reduced tier. */
export const REDUCED_PIXEL_RATIO = 1;

/** How long after the map loads it keeps watching frame times. */
export const MONITOR_MS = 60_000;

export function startupTier(hints: DeviceHints): PerfTier {
	if (hints.saveData) return 'reduced';
	if (hints.deviceMemory !== undefined && hints.deviceMemory <= 2) return 'reduced';
	if (hints.hardwareConcurrency !== undefined && hints.hardwareConcurrency <= 2) return 'reduced';
	return 'full';
}

/** Reads the hints from the browser. Every field is optional because support varies. */
export function readDeviceHints(): DeviceHints {
	if (typeof navigator === 'undefined') return {};
	const nav = navigator as Navigator & {
		deviceMemory?: number;
		connection?: { saveData?: boolean };
	};
	return {
		deviceMemory: nav.deviceMemory,
		hardwareConcurrency: nav.hardwareConcurrency,
		saveData: nav.connection?.saveData
	};
}

export type FrameVerdict = 'ok' | 'slow' | 'very-slow';

export interface FrameMonitorOptions {
	/** Frames per verdict. */
	windowSize?: number;
	/** Typical frame slower than this (ms) is "slow": under about 30 fps. */
	slowMs?: number;
	/** Typical frame slower than this (ms) is "very slow": under about 18 fps. */
	verySlowMs?: number;
	/** Gaps longer than this are the map sitting idle, not slow frames. */
	maxGapMs?: number;
}

/**
 * Collects the time between rendered frames and gives a verdict for every
 * full window. "Typical" is the 75th percentile, so one hitch (a tile
 * decoding, a GC pause) doesn't count, but steady slowness does.
 */
export class FrameMonitor {
	readonly windowSize: number;
	readonly slowMs: number;
	readonly verySlowMs: number;
	readonly maxGapMs: number;
	#samples: number[] = [];
	/** Median frame time of the last full window, for the dev badge. */
	lastMedianMs: number | null = null;

	constructor(opts: FrameMonitorOptions = {}) {
		this.windowSize = opts.windowSize ?? 60;
		this.slowMs = opts.slowMs ?? 34;
		this.verySlowMs = opts.verySlowMs ?? 55;
		this.maxGapMs = opts.maxGapMs ?? 250;
	}

	/** Adds one frame gap. Returns a verdict when a window fills, otherwise null. */
	record(deltaMs: number): FrameVerdict | null {
		if (!(deltaMs > 0) || deltaMs > this.maxGapMs) return null;
		this.#samples.push(deltaMs);
		if (this.#samples.length < this.windowSize) return null;

		const sorted = this.#samples.sort((a, b) => a - b);
		this.#samples = [];
		this.lastMedianMs = sorted[Math.floor(sorted.length / 2)];
		const typical = sorted[Math.floor(sorted.length * 0.75)];
		if (typical > this.verySlowMs) return 'very-slow';
		if (typical > this.slowMs) return 'slow';
		return 'ok';
	}

	/** Drops a partial window, e.g. after changing the pixel ratio. */
	reset() {
		this.#samples = [];
	}
}

export type PerfAction = 'none' | 'reduce' | 'fallback';

/**
 * What to do about a verdict. Slow at full detail: reduce. Very slow once
 * already reduced (or on a screen that was never above pixel ratio 1): give
 * up on MapLibre. Merely slow when reduced is tolerated, since Leaflet
 * wouldn't do better with hundreds of routes.
 */
export function actionFor(
	verdict: FrameVerdict,
	state: { tier: PerfTier; devicePixelRatio: number }
): PerfAction {
	if (verdict === 'ok') return 'none';
	const canReduce = state.tier === 'full' && state.devicePixelRatio > REDUCED_PIXEL_RATIO;
	if (canReduce) return 'reduce';
	return verdict === 'very-slow' ? 'fallback' : 'none';
}
