import { describe, expect, it } from 'vitest';
import { FrameMonitor, actionFor, startupTier } from './mapPerformance';

describe('startupTier', () => {
	it('starts full when nothing points at a weak device', () => {
		expect(startupTier({})).toBe('full');
		expect(startupTier({ deviceMemory: 8, hardwareConcurrency: 8, saveData: false })).toBe('full');
	});

	it('starts reduced on low memory, few cores or Data Saver', () => {
		expect(startupTier({ deviceMemory: 2 })).toBe('reduced');
		expect(startupTier({ hardwareConcurrency: 2 })).toBe('reduced');
		expect(startupTier({ saveData: true })).toBe('reduced');
		expect(startupTier({ deviceMemory: 4, hardwareConcurrency: 4 })).toBe('full');
	});
});

describe('FrameMonitor', () => {
	const fill = (m: FrameMonitor, ms: number, n = m.windowSize) => {
		let verdict = null;
		for (let i = 0; i < n; i++) verdict = m.record(ms);
		return verdict;
	};

	it('gives no verdict until a window fills', () => {
		const m = new FrameMonitor({ windowSize: 10 });
		expect(fill(m, 16, 9)).toBeNull();
		expect(m.record(16)).toBe('ok');
	});

	it('grades windows by their typical frame', () => {
		const m = new FrameMonitor({ windowSize: 10 });
		expect(fill(m, 16)).toBe('ok');
		expect(fill(m, 40)).toBe('slow');
		expect(fill(m, 80)).toBe('very-slow');
		expect(m.lastMedianMs).toBe(80);
	});

	it('ignores a few hitches but not steady slowness', () => {
		const m = new FrameMonitor({ windowSize: 20 });
		for (let i = 0; i < 18; i++) m.record(16);
		m.record(200);
		expect(m.record(200)).toBe('ok');
	});

	it('ignores idle gaps and junk values', () => {
		const m = new FrameMonitor({ windowSize: 3 });
		expect(m.record(5000)).toBeNull();
		expect(m.record(0)).toBeNull();
		expect(m.record(NaN)).toBeNull();
		expect(fill(m, 16)).toBe('ok');
	});

	it('reset drops a partial window', () => {
		const m = new FrameMonitor({ windowSize: 3 });
		m.record(80);
		m.record(80);
		m.reset();
		expect(fill(m, 16)).toBe('ok');
	});
});

describe('actionFor', () => {
	const hiDpi = { tier: 'full' as const, devicePixelRatio: 3 };
	const reduced = { tier: 'reduced' as const, devicePixelRatio: 3 };
	const loDpi = { tier: 'full' as const, devicePixelRatio: 1 };

	it('does nothing when frames are fine', () => {
		expect(actionFor('ok', hiDpi)).toBe('none');
	});

	it('reduces first on a high-DPI screen', () => {
		expect(actionFor('slow', hiDpi)).toBe('reduce');
		expect(actionFor('very-slow', hiDpi)).toBe('reduce');
	});

	it('falls back only when very slow with nothing left to reduce', () => {
		expect(actionFor('slow', reduced)).toBe('none');
		expect(actionFor('very-slow', reduced)).toBe('fallback');
		expect(actionFor('very-slow', loDpi)).toBe('fallback');
	});
});
