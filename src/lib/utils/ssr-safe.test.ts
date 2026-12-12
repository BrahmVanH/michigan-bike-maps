/**
 * The upload form renders on the server, so everything it imports at module
 * level must load without `window`. Leaflet doesn't, so it must only be
 * reached from the lazily loaded map component or inside onMount.
 */
import { describe, expect, it } from 'vitest';

describe('modules imported by the upload form load during SSR', () => {
	it.each([
		'./gpx',
		'./trim',
		'./publicRoutes',
		'#lib/wasm-loader.ts',
		'#lib/config/gpx.ts',
		'#lib/routeSession.svelte.ts'
	])('%s', async (id) => {
		expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
		await expect(import(/* @vite-ignore */ id)).resolves.toBeDefined();
	});
});
