import { afterEach, describe, expect, it, vi } from 'vitest';

const loadPublicRoutes = vi.fn();
vi.mock('$app/env', () => ({
	browser: true,
	dev: false,
	building: false,
	version: 'test'
}));
vi.mock('#lib/utils/publicRoutes.ts', () => ({ loadPublicRoutes }));

async function freshSession() {
	vi.resetModules();
	return (await import('./routeSession.svelte')).routeSession;
}

afterEach(() => {
	vi.useRealTimers();
	loadPublicRoutes.mockReset();
});

describe('routeSession', () => {
	it('de-duplicates routes and keeps indexes stable', async () => {
		const s = await freshSession();
		s.addRoutes(['a', 'b']);
		s.addRoutes(['b', 'c']);
		expect(s.routes).toEqual(['a', 'b', 'c']);
	});

	it('focuses your own upload, even if it was already loaded as a public route', async () => {
		const s = await freshSession();
		s.addRoutes(['a', 'mine']);
		s.addMyRoute('mine');
		expect(s.routes).toEqual(['a', 'mine']);
		expect(s.focus).toBe(1);

		s.addMyRoute('new');
		expect(s.focus).toBe(2);
	});

	it('loads public routes once per visit', async () => {
		vi.useFakeTimers();
		loadPublicRoutes.mockImplementation(async ({ onRoute, onProgress }) => {
			onRoute('p1');
			onRoute('p2');
			const p = { loaded: 2, failed: 0, total: 2, truncated: false };
			onProgress(p);
			return p;
		});
		const s = await freshSession();

		await s.loadPublic();
		await s.loadPublic();

		expect(loadPublicRoutes).toHaveBeenCalledTimes(1);
		expect(s.routes).toEqual(['p1', 'p2']);
		expect(s.publicStatus).toBe('done');
		expect(s.showStatus).toBe(true);
		vi.advanceTimersByTime(5000);
		expect(s.showStatus).toBe(false);
	});

	it('reports errors and allows no retry loop', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		loadPublicRoutes.mockRejectedValue(new Error('503'));
		const s = await freshSession();
		await s.loadPublic();
		expect(s.publicStatus).toBe('error');
	});
});

describe('routeSession: route info', () => {
	const stats = {
		distanceM: 1000,
		elevationGainM: 10,
		elevationLossM: 9,
		bbox: [0, 0, 1, 1] as [number, number, number, number],
		createdAt: '2025-06-01T00:00:00.000Z'
	};

	it('keeps info in step with routes, skipping duplicates', async () => {
		const s = await freshSession();
		s.addRoutes(['a', 'b'], [{ id: 'A' }, { id: 'B' }]);
		s.addRoutes(['b', 'c', 'c'], [{ id: 'B2' }, { id: 'C' }, { id: 'C2' }]);
		expect(s.routes).toEqual(['a', 'b', 'c']);
		expect(s.info).toEqual([{ id: 'A' }, { id: 'B' }, { id: 'C' }]);
	});

	it('fills missing info with empty entries', async () => {
		const s = await freshSession();
		s.addRoutes(['a', 'b']);
		expect(s.info).toEqual([{}, {}]);
	});

	it('marks your own upload, keeping stats it already had', async () => {
		const s = await freshSession();
		s.addRoutes(['pub'], [{ id: 'P', stats }]);
		s.addMyRoute('pub');
		s.addMyRoute('new');
		expect(s.info).toEqual([{ id: 'P', stats, mine: true }, { mine: true }]);
	});

	it('passes stats from /api/routes through to info', async () => {
		vi.useFakeTimers();
		loadPublicRoutes.mockImplementation(async ({ onRoute }) => {
			onRoute('p1', { id: 'one', url: 'u1', stats });
			onRoute('p2', { id: 'two', url: 'u2' });
			return { loaded: 2, failed: 0, total: 2, truncated: false };
		});
		const s = await freshSession();
		await s.loadPublic();
		expect(s.info).toEqual([
			{ id: 'one', stats },
			{ id: 'two', stats: undefined }
		]);
	});
});
