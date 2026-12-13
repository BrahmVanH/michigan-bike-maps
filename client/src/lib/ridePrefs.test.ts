import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: true, dev: false, building: false, version: 'test' }));

function fakeStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		data
	};
}

async function fresh(storage: ReturnType<typeof fakeStorage>) {
	vi.stubGlobal('localStorage', storage);
	vi.resetModules();
	return import('./ridePrefs.svelte');
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('ridePrefs', () => {
	it('starts at the default when nothing is saved', async () => {
		const { ridePrefs, DEFAULT_SPEED_MPH } = await fresh(fakeStorage());
		expect(ridePrefs.speedMph).toBe(DEFAULT_SPEED_MPH);
	});

	it('saves and restores the speed', async () => {
		const storage = fakeStorage();
		const first = await fresh(storage);
		first.ridePrefs.setSpeed(15.5);
		expect(JSON.parse(storage.data.get(first.RIDE_PREFS_KEY)!)).toEqual({ speedMph: 15.5 });

		const second = await fresh(storage);
		expect(second.ridePrefs.speedMph).toBe(15.5);
	});

	it('clamps and snaps to the slider range', async () => {
		const { ridePrefs, MIN_SPEED_MPH, MAX_SPEED_MPH } = await fresh(fakeStorage());
		ridePrefs.setSpeed(1);
		expect(ridePrefs.speedMph).toBe(MIN_SPEED_MPH);
		ridePrefs.setSpeed(99);
		expect(ridePrefs.speedMph).toBe(MAX_SPEED_MPH);
		ridePrefs.setSpeed(12.3);
		expect(ridePrefs.speedMph).toBe(12.5);
	});

	it('ignores corrupt or out-of-range saved values', async () => {
		for (const raw of ['{', '{"speedMph":"fast"}', 'null', '{"speedMph":null}']) {
			const { ridePrefs, DEFAULT_SPEED_MPH } = await fresh(fakeStorage({ 'mbm:ride': raw }));
			expect(ridePrefs.speedMph, raw).toBe(DEFAULT_SPEED_MPH);
		}
		const { ridePrefs } = await fresh(fakeStorage({ 'mbm:ride': '{"speedMph":300}' }));
		expect(ridePrefs.speedMph).toBe(25);
	});

	it('still works when storage is blocked', async () => {
		const blocked = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		};
		vi.stubGlobal('localStorage', blocked);
		vi.resetModules();
		const { ridePrefs, DEFAULT_SPEED_MPH } = await import('./ridePrefs.svelte');
		expect(ridePrefs.speedMph).toBe(DEFAULT_SPEED_MPH);
		ridePrefs.setSpeed(18);
		expect(ridePrefs.speedMph).toBe(18);
	});
});
