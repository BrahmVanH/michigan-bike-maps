// Style types come from maplibre-gl's own signatures. Importing them from
// @maplibre/maplibre-gl-style-spec directly picks up the older copy at the top
// of node_modules (MapTiler's SDK, v23), which doesn't match maplibre-gl 6
// (v27). Type-only, so nothing from MapLibre ends up in this module's runtime.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { MapThemeOptions, RouteThemeOptions, mapThemeOptions } from '@/config/map';
import { getColorFromElevation } from './routeColor';

export type StyleSpecification = Exclude<Parameters<MapLibreMap['setStyle']>[0], string | null>;
export type LineLayerSpecification = Extract<
	StyleSpecification['layers'][number],
	{ type: 'line' }
>;
type LineColor = NonNullable<NonNullable<LineLayerSpecification['paint']>['line-color']>;

const OPEN_TOPO_ATTRIBUTION =
	'Map data: © OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap (CC-BY-SA)';

/** Number of equal steps between 0 and 1 in the route colour ramp (33 stops). */
const COLOR_RAMP_STEPS = 32;

/**
 * The base map for a theme. Topo Dark is OpenTopoMap rasters shown
 * greyscale and inverted, which the Leaflet map does with a CSS filter. Here
 * the raster paint does it: saturation -1 drops the colour, and swapping the
 * brightness min/max flips light and dark. Other themes are MapTiler styles,
 * loaded by URL.
 */
export function baseStyleFor(theme: MapThemeOptions, apiKey: string): StyleSpecification | string {
	const variant = mapThemeOptions[theme];
	if (variant) {
		return `${variant.getExpandedStyleURL()}?key=${encodeURIComponent(apiKey)}`;
	}

	return {
		version: 8,
		sources: {
			'open-topo': {
				type: 'raster',
				tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
				tileSize: 256,
				maxzoom: 17,
				attribution: OPEN_TOPO_ATTRIBUTION
			}
		},
		layers: [
			{ id: 'background', type: 'background', paint: { 'background-color': '#000' } },
			{
				id: 'open-topo',
				type: 'raster',
				source: 'open-topo',
				paint: {
					'raster-saturation': -1,
					'raster-brightness-min': 1,
					'raster-brightness-max': 0
				}
			}
		]
	};
}

/**
 * Line colour driven by each segment's `e` property (normalised elevation,
 * 0..1). The stops are sampled from getColorFromElevation so the colours match
 * the Leaflet map, and a theme change is one setPaintProperty call.
 */
export function routeColorExpression(theme: RouteThemeOptions): LineColor {
	const stops: (number | string)[] = [];
	for (let i = 0; i <= COLOR_RAMP_STEPS; i++) {
		const x = i / COLOR_RAMP_STEPS;
		stops.push(x, getColorFromElevation(x, theme));
	}
	// The stop list is built in a loop, so TS can't see the number/colour pairs
	return ['interpolate', ['linear'], ['get', 'e'], ...stops] as LineColor;
}
