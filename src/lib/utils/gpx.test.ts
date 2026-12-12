// @vitest-environment happy-dom
/**
 * Browser-side GPX checks (run before the preview is shown). Uses happy-dom for
 * DOMParser; the server repeats the security-relevant checks in
 * src/lib/server/gpx.ts.
 */
import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { validateUploadedGpxFile } from './gpx';
import { getGpxRouteAndCenterFromString } from './geojson';
import { gpxXml, simpleRide } from '../../test/fixtures';

const file = (content: string | Uint8Array<ArrayBuffer>, name = 'ride.gpx') =>
	new File([content], name);

async function expectInvalid(f: File, message: RegExp) {
	const result = await validateUploadedGpxFile(f);
	expect(result.success).toBe(false);
	expect(result.error).toMatch(message);
}

describe('validateUploadedGpxFile', () => {
	it('accepts a normal Strava export and returns its content', async () => {
		const xml = simpleRide(10);
		const result = await validateUploadedGpxFile(file(xml));
		expect(result).toEqual({ success: true, content: xml.trim(), error: '' });
	});

	it('accepts gzipped .gpx.gz files', async () => {
		const result = await validateUploadedGpxFile(
			file(new Uint8Array(gzipSync(simpleRide(10))), 'ride.gpx.gz')
		);
		expect(result.success).toBe(true);
	});

	it.each([
		'ride.txt',
		'ride.gpx.bak',
		'ride.kml',
		'../ride.gpx',
		'ri<de>.gpx',
		'.gpx',
		'ride.gpx.tar.gz'
	])('rejects the file name %s', async (name) => {
		await expectInvalid(file(simpleRide(3), name), /file name not valid/);
	});

	it('rejects content that is too short or not XML', async () => {
		await expectInvalid(file('hi'), /too short/);
		await expectInvalid(file('x'.repeat(100)), /XML declaration/);
	});

	it('rejects unsupported GPX versions and missing creator', async () => {
		await expectInvalid(
			file(simpleRide(3).replace('version="1.1"', 'version="2.0"')),
			/GPX version/
		);
		await expectInvalid(file(simpleRide(3).replace('creator="StravaGPX"', '')), /creator/);
	});

	it('rejects malformed XML', async () => {
		await expectInvalid(
			file(simpleRide(3).replace('</trkseg>', '</trksegg>')),
			/XML parsing error/
		);
	});

	it('rejects files with no waypoints, routes or tracks', async () => {
		const empty =
			'<?xml version="1.0"?><gpx version="1.1" creator="x"><metadata><name>nothing here at all</name></metadata></gpx>';
		await expectInvalid(file(empty), /at least one waypoint, route, or track/);
	});

	it('rejects out-of-range coordinates', async () => {
		await expectInvalid(
			file(gpxXml({ tracks: [[[{ lat: 95, lon: -87 }]]] })),
			/out of valid range/
		);
	});

	it('accepts standalone="no" in the XML declaration (Suunto / Sports Tracker exports)', async () => {
		const xml = simpleRide(10).replace(
			/^<\?xml[^?]*\?>/,
			'<?xml version="1.0" encoding="UTF-8" standalone="no"?>'
		);
		expect(xml).toContain('standalone="no"');
		const result = await validateUploadedGpxFile(file(xml));
		expect(result.error).toBe('');
		expect(result.success).toBe(true);
	});

	it('rejects event handler attributes', async () => {
		await expectInvalid(
			file(simpleRide(3).replace('<metadata>', '<metadata><desc onload="x()">hi</desc>')),
			/malicious/
		);
	});

	it('rejects script content', async () => {
		await expectInvalid(
			file(simpleRide(3).replace('<metadata>', '<metadata><desc>&lt;script&gt;</desc><script/>')),
			/malicious/
		);
	});
});

describe('getGpxRouteAndCenterFromString', () => {
	it('returns the route line and the centre of its bounding box', async () => {
		const xml = gpxXml({
			tracks: [
				[
					[
						{ lat: 46, lon: -88 },
						{ lat: 47, lon: -87 }
					]
				]
			]
		});
		const { routeFeature, routeCenter } = await getGpxRouteAndCenterFromString(xml);
		expect(routeFeature.geometry.coordinates).toHaveLength(2);
		expect(routeCenter).toEqual({ lat: 46.5, lng: -87.5 });
	});
});
