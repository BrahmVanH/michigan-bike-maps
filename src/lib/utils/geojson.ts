import type { Feature, FeatureCollection, GeoJsonObject, Geometry } from 'geojson';
import { ROUTE_LINE_WIDTH, RouteThemeOptions } from '@/config/map';
import { getColorFromElevation } from './routeColor';
import {
	featureGroup,
	latLngBounds,
	Layer,
	polyline as polylineL,
	Polyline,
	type LatLng,
	type LatLngTuple
} from 'leaflet';

export type { FeatureCollection } from 'geojson';
// Re-exported so existing imports from this module keep working
export { getColorFromElevation } from './routeColor';
export {
	getGeoJsonRouteCenter,
	convertGpxStringToGeoJson,
	getGpxRouteAndCenterFromString
} from './routeParse';

// if (x > 0.933) {
//   return "rgb(0, 76, 153)"; // Vivid nebula blue
// } else if (x > 0.866) {
//   return "rgb(255, 105, 180)"; // Vivid hot pink
// } else if (x > 0.8) {
//   return "rgb(153, 0, 153)"; // Vivid magenta
// } else if (x > 0.733) {
//   return "rgb(102, 0, 153)"; // Vivid dark magenta
// } else if (x > 0.666) {
//   return "rgb(51, 0, 102)"; // Vivid deep indigo
// } else if (x > 0.6) {
//   return "rgb(0, 76, 153)"; // Vivid nebula blue
// } else if (x > 0.533) {
//   return "rgb(255, 105, 180)"; // Vivid hot pink
// } else if (x > 0.466) {
//   return "rgb(153, 0, 153)"; // Vivid magenta
// } else if (x > 0.4) {
//   return "rgb(102, 0, 153)"; // Vivid dark magenta
// } else if (x > 0.333) {
//   return "rgb(51, 0, 102)"; // Vivid deep indigo
// } else if (x > 0.266) {
//   return "rgb(0, 76, 153)"; // Vivid nebula blue
// } else if (x > 0.2) {
//   return "rgb(255, 105, 180)"; // Vivid hot pink
// } else if (x > 0.133) {
//   return "rgb(153, 0, 153)"; // Vivid magenta
// } else if (x > 0.066) {
//   return "rgb(102, 0, 153)"; // Vivid dark magenta
// } else {
//   return "rgb(51, 0, 102)"; // Vivid deep indigo
// }

export function lineStringToFeatureCollection(geoJsonObject: {
	geometry: {
		type: 'LineString';
		coordinates: number[][];
	};
	[key: string]: any;
}): FeatureCollection {
	const { geometry, ...properties } = geoJsonObject;
	const feature: Feature = {
		type: 'Feature',
		geometry: {
			type: 'LineString',
			coordinates: geometry.coordinates
		} as Geometry,
		properties
	};
	return {
		type: 'FeatureCollection',
		features: [feature]
	};
}

function getPreloadBounds(initialMapCenter: LatLng, routeCoordinates: LatLng[]) {
	const allLatLngs = [initialMapCenter, ...routeCoordinates];

	let minLat = allLatLngs[0].lat;
	let maxLat = allLatLngs[0].lat;
	let minLng = allLatLngs[0].lng;
	let maxLng = allLatLngs[0].lng;

	allLatLngs.forEach(({ lat, lng }) => {
		if (lat < minLat) minLat = lat;
		if (lat > maxLat) maxLat = lat;
		if (lng < minLng) minLng = lng;
		if (lng > maxLng) maxLng = lng;
	});

	return latLngBounds([minLat, minLng], [maxLat, maxLng]);
}

export function createGpxRouteGroup(
	geoJsonData: GeoJsonObject,
	fadeIn: boolean,
	routeTheme: RouteThemeOptions
) {
	const routeGroup = featureGroup();

	const features: Feature<any>[] = (geoJsonData as any).features ?? [geoJsonData as Feature<any>];

	features.forEach((feature) => {
		if (feature.geometry.type === 'LineString') {
			const coordinates = feature.geometry.coordinates as [number, number, number][];
			const latlngs = coordinates.map((coord) => [coord[1], coord[0], coord[2]] as LatLngTuple);

			const maxElevation = Math.max(
				...latlngs.map((coord) => coord[2]).filter((elevation) => elevation !== undefined)
			);

			let polylines: Polyline[] = [];
			latlngs.forEach((coord, index) => {
				if (coord.length < 3 || !coord[2]) return;
				if (index === 0) return;
				const prevCoord = latlngs[index - 1];
				if (prevCoord.length < 3 || !prevCoord[2]) return;

				const elevation = (coord[2] + prevCoord[2]) / 2;
				const normalizedElevation = elevation / maxElevation;
				const color = getColorFromElevation(normalizedElevation, routeTheme);
				const opacity = fadeIn ? 0 : 1;

				const polyline = polylineL([prevCoord, coord], {
					color: color,
					// Fractional widths work with the canvas renderer
					weight: ROUTE_LINE_WIDTH,
					opacity,
					className: 'elevation-line'
				});
				routeGroup.addLayer(polyline as unknown as Layer);

				polylines.push(polyline);
			});
			if (fadeIn) fadeInPolylines(polylines);
		}
	});

	return routeGroup;
}

const ROUTE_FADE_MS = 700;

/**
 * Fades the route's segments from transparent to opaque over ROUTE_FADE_MS
 * with an ease-out curve. Leaflet's canvas renderer batches the restyles
 * into one redraw per frame. Skipped (shown immediately) for reduced motion.
 */
function fadeInPolylines(polylines: Polyline[]) {
	const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	if (reduceMotion) {
		polylines.forEach((p) => p.setStyle({ opacity: 1 }));
		return;
	}

	let start: number | null = null;
	const step = (now: number) => {
		start ??= now;
		const t = Math.min((now - start) / ROUTE_FADE_MS, 1);
		const opacity = 1 - Math.pow(1 - t, 3); // ease-out cubic
		polylines.forEach((p) => p.setStyle({ opacity }));
		if (t < 1) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}
