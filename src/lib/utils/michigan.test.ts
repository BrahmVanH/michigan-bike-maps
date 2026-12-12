import { describe, expect, it } from 'vitest';
import { isInMichigan, routeIsInMichigan } from './michigan';

// [lat, lon]. Border pairs are a few km apart, so they test the simplification.
const inMichigan: Record<string, [number, number]> = {
	'Marquette lakeshore path': [46.545, -87.385],
	'Lake Superior off Marquette': [46.7, -87.3],
	'Mackinac Bridge': [45.818, -84.727],
	'Mackinac Island': [45.85, -84.62],
	'Sault Ste. Marie, MI': [46.49, -84.35],
	Menominee: [45.11, -87.62],
	Ironwood: [46.455, -90.16],
	Detroit: [42.331, -83.047],
	'Belle Isle': [42.34, -82.98],
	'Port Huron': [42.98, -82.43],
	Monroe: [41.92, -83.4],
	Niles: [41.83, -86.254],
	'Isle Royale': [48.0, -88.9],
	'Drummond Island': [46.0, -83.75],
	'Beaver Island': [45.7, -85.55]
};

const outside: Record<string, [number, number]> = {
	'Sault Ste. Marie, ON': [46.52, -84.33],
	'Marinette, WI': [45.095, -87.635],
	'Hurley, WI': [46.448, -90.19],
	'Windsor, ON': [42.305, -83.03],
	'Sarnia, ON': [42.97, -82.39],
	'Toledo, OH': [41.65, -83.54],
	'South Bend, IN': [41.68, -86.25],
	'Thunder Bay, ON': [48.38, -89.25],
	Chicago: [41.88, -87.63],
	'Null Island': [0, 0]
};

describe('isInMichigan', () => {
	it.each(Object.entries(inMichigan))('%s is inside', (_, [lat, lon]) => {
		expect(isInMichigan(lat, lon)).toBe(true);
	});
	it.each(Object.entries(outside))('%s is outside', (_, [lat, lon]) => {
		expect(isInMichigan(lat, lon)).toBe(false);
	});
});

describe('routeIsInMichigan', () => {
	const mi = { lat: 45.11, lon: -87.62 }; // Menominee
	const wi = { lat: 45.095, lon: -87.635 }; // Marinette

	it('accepts a route that is half in Michigan', () => {
		expect(routeIsInMichigan([mi, wi])).toBe(true);
	});
	it('rejects a route that is mostly outside', () => {
		expect(routeIsInMichigan([mi, wi, wi])).toBe(false);
	});
	it('rejects an empty route', () => {
		expect(routeIsInMichigan([])).toBe(false);
	});
});
