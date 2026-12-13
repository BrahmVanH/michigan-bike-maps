import type { Feature, Geometry, LineString, Position } from 'geojson';
import * as togeojson from '@mapbox/togeojson';

// GPX -> GeoJSON parsing, kept free of Leaflet/MapLibre imports so either map
// renderer can use it. Uses DOMParser, so call it from browser code only.

export const getGeoJsonRouteCenter = (routeCoordinates: number[][]) => {
	// const positions = geoJsonRouteData.features[0].geometry.coordinates;
	const latitudes = routeCoordinates.map((position: Position) => position[1]);
	const longitudes = routeCoordinates.map((position: Position) => position[0]);

	const minLat = Math.min(...latitudes);
	const maxLat = Math.max(...latitudes);
	const minLon = Math.min(...longitudes);
	const maxLon = Math.max(...longitudes);

	const center = { lat: (maxLat + minLat) / 2, lng: (maxLon + minLon) / 2 };
	return center;
};

export const convertGpxStringToGeoJson = (gpxString: string) => {
	const parser = new DOMParser();
	const gpxDoc = parser.parseFromString(gpxString, 'text/xml');
	const geoJson = togeojson.gpx(gpxDoc);
	// saveGeoJsonFile(geoJson, "bareback-to-slackey.geojson");
	return geoJson;
};

export async function getGpxRouteAndCenterFromString(gpxString: string) {
	try {
		const featureCollection = await convertGpxStringToGeoJson(gpxString);

		const routeFeature = featureCollection.features.find(
			(feature: Feature<Geometry>) => feature.geometry.type === 'LineString'
		) as Feature<LineString>;

		if (!routeFeature) {
			throw new Error('No valid route found in GPX file');
		}

		const routeCoordinates = routeFeature.geometry.coordinates;

		if (!routeCoordinates) {
			throw new Error('No route coordinates found in GeoJSON file');
		}
		// const geoJsonRouteData = convertToGeoJson(gpxRouteData);
		// const routeCenter = getRouteCenter(gpxRouteData);

		const routeCenter = getGeoJsonRouteCenter(routeCoordinates);

		// downloadGeoJSONasSVG(geoJsonRouteData, "my-map.svg");

		return { routeFeature, routeCenter };
	} catch (err: any) {
		// console.error('Error in getting gpx route and center from gpx string: ', err);
		throw new Error(`Error in getting gpx route and center from gpx string: ${err}`);
	}
}
