import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDE_DELAY_MS, RouteHover, type RouteHoverSource } from './routeHover.svelte';
import type { RouteInfo } from './types';
import { simpleRide } from '../../../test/fixtures';

const stats = {
	distanceM: 16_093,
	elevationGainM: 100,
	elevationLossM: 90,
	bbox: [0, 0, 1, 1] as [number, number, number, number],
	createdAt: '2025-06-01T12:00:00.000Z'
};

function setup(overrides: Partial<RouteHoverSource> = {}) {
	const routes = [simpleRide(20), simpleRide(30)];
	let info: RouteInfo[] = [{ id: 'a', stats }, { id: 'b' }];
	const source: RouteHoverSource = {
		gpx: (i) => routes[i],
		info: (i) => info[i],
		locate: vi.fn(() => ({ x: 100, y: 200 })),
		...overrides
	};
	return {
		hover: new RouteHover(source),
		source,
		setInfo: (next: RouteInfo[]) => (info = next)
	};
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
		setTimeout(() => cb(performance.now()), 16)
	);
	vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('RouteHover', () => {
	it('shows a summary at the located anchor', () => {
		const { hover } = setup();
		hover.show(0);
		expect(hover.index).toBe(0);
		expect([hover.x, hover.y]).toEqual([100, 200]);
		expect(hover.summary?.distance).toBe('10.0 mi');
		expect(hover.summary?.note).toBe('Shared Jun 1, 2025');
	});

	it('waits before hiding, and stays if the pointer comes back', () => {
		const { hover } = setup();
		hover.show(0);
		hover.hideSoon();
		vi.advanceTimersByTime(HIDE_DELAY_MS - 1);
		expect(hover.summary).not.toBeNull();
		hover.show(0);
		vi.advanceTimersByTime(HIDE_DELAY_MS * 2);
		expect(hover.index).toBe(0);

		hover.hideSoon();
		vi.advanceTimersByTime(HIDE_DELAY_MS);
		expect(hover.index).toBeNull();
		expect(hover.summary).toBeNull();
	});

	it('switches straight to another route', () => {
		const { hover } = setup();
		hover.show(0);
		hover.hideSoon();
		hover.show(1);
		vi.advanceTimersByTime(HIDE_DELAY_MS * 2);
		expect(hover.index).toBe(1);
		expect(hover.summary?.note).toBeNull(); // no stored stats, worked out from GPX
	});

	it('hides when the anchor is off screen', () => {
		const { hover } = setup({ locate: () => null });
		hover.show(0);
		expect(hover.summary).toBeNull();
	});

	it('re-places the anchor at most once per frame while the map moves', () => {
		const { hover, source } = setup();
		hover.show(0);
		const locate = vi.mocked(source.locate);
		locate.mockClear();
		locate.mockReturnValue({ x: 5, y: 6 });

		hover.scheduleUpdate();
		hover.scheduleUpdate();
		hover.scheduleUpdate();
		vi.advanceTimersByTime(16);
		expect(locate).toHaveBeenCalledTimes(1);
		expect([hover.x, hover.y]).toEqual([5, 6]);
	});

	it('does nothing on map moves when nothing is hovered', () => {
		const { hover, source } = setup();
		hover.scheduleUpdate();
		vi.advanceTimersByTime(100);
		expect(source.locate).not.toHaveBeenCalled();
	});

	it('rebuilds the summary when a route’s info changes', () => {
		const { hover, setInfo } = setup();
		hover.show(1);
		expect(hover.summary?.note).toBeNull();
		setInfo([{ id: 'a', stats }, { id: 'b', mine: true }]);
		hover.show(1);
		expect(hover.summary?.note).toBe('Your route');
	});
});

describe('RouteHover: pinned', () => {
	it('stays open when the pointer leaves, so the slider can be reached', () => {
		const { hover } = setup();
		hover.pin(0);
		expect(hover.pinned).toBe(true);
		hover.hideSoon();
		vi.advanceTimersByTime(HIDE_DELAY_MS * 10);
		expect(hover.index).toBe(0);
	});

	it('is not replaced by hovering another route', () => {
		const { hover } = setup();
		hover.pin(0);
		hover.show(1);
		expect(hover.index).toBe(0);
	});

	it('can be moved to another route by clicking it', () => {
		const { hover } = setup();
		hover.pin(0);
		hover.pin(1);
		expect(hover.index).toBe(1);
		expect(hover.pinned).toBe(true);
	});

	it('pins a route that was only being hovered', () => {
		const { hover } = setup();
		hover.show(0);
		hover.pin(0);
		expect(hover.pinned).toBe(true);
	});

	it('closes and unpins, after which hover works again', () => {
		const { hover } = setup();
		hover.pin(0);
		hover.hideNow();
		expect(hover.pinned).toBe(false);
		expect(hover.summary).toBeNull();
		hover.show(1);
		expect(hover.index).toBe(1);
	});

	it('unpins when the route scrolls off screen', () => {
		let onScreen = true;
		const { hover } = setup({ locate: () => (onScreen ? { x: 1, y: 2 } : null) });
		hover.pin(0);
		onScreen = false;
		hover.scheduleUpdate();
		vi.advanceTimersByTime(16);
		expect(hover.pinned).toBe(false);
		expect(hover.summary).toBeNull();
	});

	it('does not pin a route it cannot place', () => {
		const { hover } = setup({ locate: () => null });
		hover.pin(0);
		expect(hover.pinned).toBe(false);
	});
});

describe('RouteHover: pointer on the popover', () => {
	it('stays open while the pointer is on it, even if the map reports leaving first', () => {
		const { hover } = setup();
		hover.show(0);
		// Pointer events reach the popover before the map's mouseout
		hover.hold();
		hover.hideSoon();
		vi.advanceTimersByTime(HIDE_DELAY_MS * 10);
		expect(hover.index).toBe(0);
	});

	it('keeps the popover while a pending hide is running', () => {
		const { hover } = setup();
		hover.show(0);
		hover.hideSoon();
		vi.advanceTimersByTime(HIDE_DELAY_MS - 50);
		hover.hold();
		vi.advanceTimersByTime(HIDE_DELAY_MS * 2);
		expect(hover.summary).not.toBeNull();
	});

	it('ignores other routes while the pointer is on it', () => {
		const { hover } = setup();
		hover.show(0);
		hover.hold();
		hover.show(1);
		expect(hover.index).toBe(0);
	});

	it('hides after the pointer leaves it, unless it goes back to the route', () => {
		const { hover } = setup();
		hover.show(0);
		hover.hold();
		hover.release();
		vi.advanceTimersByTime(HIDE_DELAY_MS);
		expect(hover.summary).toBeNull();

		hover.show(0);
		hover.hold();
		hover.release();
		hover.show(0);
		vi.advanceTimersByTime(HIDE_DELAY_MS * 2);
		expect(hover.index).toBe(0);
	});

	it('pins on use, so a slider drag that leaves the card does not close it', () => {
		const { hover } = setup();
		hover.show(0);
		hover.hold();
		hover.pinCurrent();
		hover.release();
		vi.advanceTimersByTime(HIDE_DELAY_MS * 10);
		expect(hover.pinned).toBe(true);
		expect(hover.index).toBe(0);
	});

	it('pinCurrent does nothing when nothing is showing', () => {
		const { hover } = setup();
		hover.pinCurrent();
		expect(hover.pinned).toBe(false);
	});
});