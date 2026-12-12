import { afterEach, describe, expect, it, vi } from 'vitest';

const loadPublicRoutes = vi.fn();
vi.mock('$app/environment', () => ({ browser: true, dev: false, building: false, version: 'test' }));
vi.mock('$lib/utils/publicRoutes', () => ({ loadPublicRoutes }));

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
