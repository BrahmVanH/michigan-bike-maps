import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	DEFAULT_MAP_THEME,
	MapThemeOptions,
	RouteThemeOptions,
	matchingRouteTheme
} from '#lib/config/map.ts';

vi.mock('$app/env', () => ({
	browser: true,
	dev: false,
	building: false,
	version: 'test'
}));

/** In-memory stand-in for localStorage. */
function fakeStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		data
	};
}

async function freshPrefs(storage: ReturnType<typeof fakeStorage>) {
	vi.stubGlobal('localStorage', storage);
	vi.resetModules();
	return import('./themePrefs.svelte');
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('readThemePrefs', () => {
	it('falls back to Topo Dark with matching routes when nothing is saved', async () => {
		const { readThemePrefs } = await freshPrefs(fakeStorage());
		expect(readThemePrefs()).toEqual({ map: DEFAULT_MAP_THEME, route: null });
		expect(DEFAULT_MAP_THEME).toBe(MapThemeOptions.topoDark);
	});

	it('ignores unknown, corrupt and old values', async () => {
		const { readThemePrefs, THEME_PREFS_KEY } = await freshPrefs(fakeStorage());
		const read = (raw: string) => readThemePrefs(fakeStorage({ [THEME_PREFS_KEY]: raw }));

		expect(read('{"map":"default","route":"nope"}')).toEqual({
			map: DEFAULT_MAP_THEME,
			route: null
		});
		expect(read('not json')).toEqual({ map: DEFAULT_MAP_THEME, route: null });
		expect(read('{"map":"standard","route":"frost"}')).toEqual({
			map: MapThemeOptions.standard,
			route: RouteThemeOptions.frost
		});
	});

	it('treats blocked storage as nothing saved', async () => {
		const { readThemePrefs, writeThemePrefs } = await freshPrefs(fakeStorage());
		const blocked = {
			getItem: () => {
				throw new Error('denied');
			},
			setItem: () => {
				throw new Error('denied');
			}
		};
		expect(readThemePrefs(blocked)).toEqual({ map: DEFAULT_MAP_THEME, route: null });
		expect(() => writeThemePrefs({ map: DEFAULT_MAP_THEME, route: null }, blocked)).not.toThrow();
	});
});

describe('themePrefs', () => {
	it('loads saved choices on start', async () => {
		const storage = fakeStorage({ 'mbm:theme': '{"map":"winterDark","route":"ember"}' });
		const { themePrefs } = await freshPrefs(storage);
		expect(themePrefs.mapTheme).toBe(MapThemeOptions.winterDark);
		expect(themePrefs.routeTheme).toBe(RouteThemeOptions.ember);
	});

	it('route colours follow the base map until the visitor picks some', async () => {
		const storage = fakeStorage();
		const { themePrefs, THEME_PREFS_KEY } = await freshPrefs(storage);

		themePrefs.setMapTheme(MapThemeOptions.aquarelleDark);
		expect(themePrefs.routeTheme).toBe(matchingRouteTheme.aquarelleDark);

		// A pick sticks across base map changes
		themePrefs.setRouteTheme(RouteThemeOptions.nebula);
		themePrefs.setMapTheme(MapThemeOptions.standard);
		expect(themePrefs.routeTheme).toBe(RouteThemeOptions.nebula);

		// "Match map" goes back to following the base map
		themePrefs.setRouteTheme(null);
		expect(themePrefs.routeTheme).toBe(matchingRouteTheme.standard);

		expect(JSON.parse(storage.data.get(THEME_PREFS_KEY)!)).toEqual({
			map: MapThemeOptions.standard,
			route: null
		});
	});

	it('gives every base map a route theme', () => {
		for (const theme of Object.values(MapThemeOptions)) {
			expect(Object.values(RouteThemeOptions)).toContain(matchingRouteTheme[theme]);
		}
	});
});
