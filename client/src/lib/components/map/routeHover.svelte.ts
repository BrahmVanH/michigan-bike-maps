/**
 * Hover state for the route popover, shared by both map renderers. The
 * renderer reports which route the pointer is on (`show` / `hideSoon`) and
 * supplies `locate`, which turns a route index into the popover's anchor in
 * container pixels. Everything else (the leave delay, re-placing the anchor
 * once per frame while the map moves, caching each route's summary) lives
 * here.
 */
import type { RouteInfo } from './types';
import { summarizeRoute, type RouteSummary } from '#lib/utils/routeHover.ts';

/**
 * Grace period after the pointer leaves a route. Routes are a few pixels
 * wide and made of many short pieces, so without it the popover flickers as
 * the pointer crosses gaps and piece boundaries. It also has to cover the
 * trip from the route to the popover, which can sit a little way off.
 */
export const HIDE_DELAY_MS = 400;

export interface RouteHoverSource {
	gpx(index: number): string | undefined;
	info(index: number): RouteInfo | undefined;
	/** Anchor for the route in container pixels, or null if it isn't on screen. */
	locate(index: number): { x: number; y: number } | null;
}

export class RouteHover {
	index = $state<number | null>(null);
	x = $state(0);
	y = $state(0);
	summary = $state.raw<RouteSummary | null>(null);
	/**
	 * Opened by a click or tap rather than a hover: stays open (and takes
	 * pointer input, for the speed slider) until closed, and hovering other
	 * routes doesn't replace it.
	 */
	pinned = $state(false);

	#source: RouteHoverSource;
	#held = false;
	#hideTimer: ReturnType<typeof setTimeout> | null = null;
	#frame: number | null = null;
	// Summaries by route index, with the info they were built from
	#cache = new Map<number, { info: RouteInfo | undefined; summary: RouteSummary | null }>();

	constructor(source: RouteHoverSource) {
		this.#source = source;
	}

	/** The pointer is on route `index`. Ignored while a popover is pinned or pointed at. */
	show(index: number) {
		if (this.pinned || this.#held) return;
		this.#open(index);
	}

	/** Click or tap on route `index`: open its popover and keep it open. */
	pin(index: number) {
		this.#open(index);
		this.pinned = this.index !== null;
	}

	#open(index: number) {
		this.#cancelHide();
		const summary = this.#summaryFor(index);
		if (!summary) {
			this.hideNow();
			return;
		}
		this.summary = summary;
		this.index = index;
		this.#place();
	}

	/** The pointer left the route; hide unless it comes back quickly. Pinned popovers stay. */
	hideSoon() {
		if (this.pinned || this.#held || this.index === null || this.#hideTimer) return;
		this.#hideTimer = setTimeout(() => {
			this.#hideTimer = null;
			this.hideNow();
		}, HIDE_DELAY_MS);
	}

	/**
	 * The pointer is over the popover itself: keep it open. The browser can
	 * report this before the map reports leaving the route, so it's a flag
	 * that hideSoon respects, not just a cancelled timer.
	 */
	hold() {
		this.#held = true;
		this.#cancelHide();
	}

	/** The pointer left the popover. */
	release() {
		this.#held = false;
		this.hideSoon();
	}

	/** Pin whatever is showing (the visitor started using the popover). */
	pinCurrent() {
		if (this.index !== null) this.pinned = true;
	}

	/** Close, pinned or not. */
	hideNow() {
		this.#cancelHide();
		this.index = null;
		this.summary = null;
		this.pinned = false;
		this.#held = false;
	}

	/** Re-place the anchor on the next frame (call on every map move). */
	scheduleUpdate() {
		if (this.index === null || this.#frame !== null) return;
		this.#frame = requestAnimationFrame(() => {
			this.#frame = null;
			this.#place();
		});
	}

	destroy() {
		this.#cancelHide();
		if (this.#frame !== null) cancelAnimationFrame(this.#frame);
		this.#frame = null;
	}

	#place() {
		if (this.index === null) return;
		const point = this.#source.locate(this.index);
		if (!point) {
			this.hideNow();
			return;
		}
		this.x = point.x;
		this.y = point.y;
	}

	#summaryFor(index: number): RouteSummary | null {
		const info = this.#source.info(index);
		const cached = this.#cache.get(index);
		if (cached && cached.info === info) return cached.summary;
		const gpx = this.#source.gpx(index);
		const summary = gpx === undefined ? null : summarizeRoute(info, gpx);
		this.#cache.set(index, { info, summary });
		return summary;
	}

	#cancelHide() {
		if (this.#hideTimer) clearTimeout(this.#hideTimer);
		this.#hideTimer = null;
	}
}
