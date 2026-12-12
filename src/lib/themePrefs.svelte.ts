/**
 * The visitor's map and route colour choices, shared by both map renderers
 * and the theme selector, and saved in localStorage so they survive a visit.
 *
 * The route colours follow the base map (matchingRouteTheme) until the
 * visitor picks some themselves. That pick then sticks across base map
 * changes until they choose "Match map" again.
 */
import { browser } from '$app/env';
import {
	DEFAULT_MAP_THEME,
	MapThemeOptions,
	RouteThemeOptions,
	matchingRouteTheme
} from '#lib/config/map.ts';

export const THEME_PREFS_KEY = 'mbm:theme';

export interface ThemePrefsData {
	map: MapThemeOptions;
	/** null means "match the base map". */
	route: RouteThemeOptions | null;
}

const isMapTheme = (v: unknown): v is MapThemeOptions =>
	Object.values(MapThemeOptions).includes(v as MapThemeOptions);
const isRouteTheme = (v: unknown): v is RouteThemeOptions =>
	Object.values(RouteThemeOptions).includes(v as RouteThemeOptions);

/** Saved choices, falling back to the defaults for anything missing, unknown or unreadable. */
export function readThemePrefs(storage?: Pick<Storage, 'getItem'>): ThemePrefsData {
	const fallback: ThemePrefsData = { map: DEFAULT_MAP_THEME, route: null };
	try {
		const raw = (storage ?? localStorage).getItem(THEME_PREFS_KEY);
		if (!raw) return fallback;
		const saved = JSON.parse(raw) as Partial<Record<keyof ThemePrefsData, unknown>>;
		return {
			map: isMapTheme(saved.map) ? saved.map : fallback.map,
			route: isRouteTheme(saved.route) ? saved.route : null
		};
	} catch {
		// Blocked storage (privacy modes) or a corrupt value: use the defaults
		return fallback;
	}
}

export function writeThemePrefs(prefs: ThemePrefsData, storage?: Pick<Storage, 'setItem'>): void {
	try {
		(storage ?? localStorage).setItem(THEME_PREFS_KEY, JSON.stringify(prefs));
	} catch {
		// Storage can be blocked or full. The choice still applies for this visit.
	}
}

class ThemePrefs {
	mapTheme = $state(DEFAULT_MAP_THEME);
	/** The visitor's own route colour pick, or null to match the base map. */
	routeOverride = $state<RouteThemeOptions | null>(null);
	/** Route colours actually drawn. */
	routeTheme = $derived(this.routeOverride ?? matchingRouteTheme[this.mapTheme]);

	constructor() {
		if (!browser) return;
		const saved = readThemePrefs();
		this.mapTheme = saved.map;
		this.routeOverride = saved.route;
	}

	setMapTheme(theme: MapThemeOptions) {
		this.mapTheme = theme;
		this.#save();
	}

	/** Pass null for "Match map". */
	setRouteTheme(theme: RouteThemeOptions | null) {
		this.routeOverride = theme;
		this.#save();
	}

	#save() {
		if (!browser) return;
		writeThemePrefs({ map: this.mapTheme, route: this.routeOverride });
	}
}

export const themePrefs = new ThemePrefs();
