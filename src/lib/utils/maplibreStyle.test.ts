import { describe, expect, it } from 'vitest';
import { MapThemeOptions, RouteThemeOptions, mapThemeOptions } from '@/config/map';
import { baseStyleFor, routeColorExpression, type StyleSpecification } from './maplibreStyle';
import { getColorFromElevation } from './routeColor';

describe('baseStyleFor', () => {
	it('builds an inline greyscale, inverted OpenTopoMap style for Topo Dark', () => {
		const style = baseStyleFor(MapThemeOptions.topoDark, 'unused') as StyleSpecification;
		expect(typeof style).toBe('object');
		expect(style.version).toBe(8);

		const source = style.sources['open-topo'];
		expect(source).toMatchObject({ type: 'raster', tileSize: 256, maxzoom: 17 });
		expect((source as { tiles: string[] }).tiles).toEqual([
			'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
			'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
			'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'
		]);

		expect(style.layers.map((l) => l.id)).toEqual(['background', 'open-topo']);
		expect(style.layers[0]).toMatchObject({
			type: 'background',
			paint: { 'background-color': '#000' }
		});
		expect(style.layers[1]).toMatchObject({
			type: 'raster',
			source: 'open-topo',
			paint: {
				'raster-saturation': -1,
				'raster-brightness-min': 1,
				'raster-brightness-max': 0
			}
		});
	});

	it('returns the MapTiler style URL with the key encoded for other themes', () => {
		const url = baseStyleFor(MapThemeOptions.streetsNight, 'a b&c');
		expect(url).toBe(`${mapThemeOptions.streetsNight!.getExpandedStyleURL()}?key=a%20b%26c`);
		expect(url).toMatch(/^https:\/\/api\.maptiler\.com\/maps\/.+\/style\.json\?key=a%20b%26c$/);
	});

	it('returns a URL for every theme except Topo Dark', () => {
		for (const theme of Object.values(MapThemeOptions)) {
			if (theme === MapThemeOptions.topoDark) continue;
			expect(typeof baseStyleFor(theme, 'k')).toBe('string');
		}
	});
});

describe('routeColorExpression', () => {
	it('interpolates on the e property with 33 stops matching getColorFromElevation', () => {
		for (const theme of Object.values(RouteThemeOptions)) {
			const expr = routeColorExpression(theme) as unknown[];
			expect(expr.slice(0, 3)).toEqual(['interpolate', ['linear'], ['get', 'e']]);

			const stops = expr.slice(3);
			expect(stops).toHaveLength(66);
			for (let i = 0; i <= 32; i++) {
				expect(stops[i * 2]).toBe(i / 32);
				expect(stops[i * 2 + 1]).toBe(getColorFromElevation(i / 32, theme));
			}
		}
	});

	it('uses plain rgb() colours MapLibre can parse', () => {
		const stops = (routeColorExpression(RouteThemeOptions.ember) as unknown[]).slice(3);
		for (let i = 1; i < stops.length; i += 2) {
			expect(stops[i]).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
		}
	});
});
