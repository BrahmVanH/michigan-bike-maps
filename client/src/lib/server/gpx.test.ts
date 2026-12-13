import { describe, expect, it } from 'vitest';
import { gunzipSync, gzipSync } from 'node:zlib';
import { prepareGpxForStorage } from './gpx';
import { maxPoints, maxSize } from '#lib/config/gpx.ts';
import { gpxXml, line, simpleRide } from '../../test/fixtures';

const buf = (s: string) => Buffer.from(s, 'utf8');

function expectRejected(input: Buffer, message: RegExp) {
	const result = prepareGpxForStorage(input);
	expect(result.ok).toBe(false);
	if (!result.ok) expect(result.error).toMatch(message);
}

describe('prepareGpxForStorage: accepted uploads', () => {
	it('gzips a raw GPX file and tags it as original', () => {
		const xml = simpleRide(20);
		const result = prepareGpxForStorage(buf(xml));

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.format).toBe('original');
		expect(result.pointCount).toBe(20);
		expect(result.body.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
		expect(gunzipSync(result.body).toString()).toBe(xml);
	});

	it('accepts standalone="no" in the XML declaration (Suunto / Sports Tracker exports)', () => {
		const xml = simpleRide(10).replace('?>', ' standalone="no"?>');
		expect(xml).toContain('standalone="no"');
		expect(prepareGpxForStorage(buf(xml)).ok).toBe(true);
	});

	it('stores an already-gzipped upload byte-for-byte', () => {
		const gz = gzipSync(simpleRide(10));
		const result = prepareGpxForStorage(gz);

		expect(result.ok).toBe(true);
		if (result.ok) expect(result.body.equals(gz)).toBe(true);
	});

	it('tags files written by the wasm reducer as reduced-v1', () => {
		const result = prepareGpxForStorage(
			gzipSync(gpxXml({ tracks: [[line(5)]], creator: 'michiganbikemaps.com' }))
		);
		expect(result.ok && result.format).toBe('reduced-v1');
	});

	it('accepts route points, single-quoted attributes and a UTF-8 BOM', () => {
		const routeOnly = gpxXml({ routes: [line(4)] });
		expect(prepareGpxForStorage(buf(routeOnly)).ok).toBe(true);

		const singleQuoted =
			"<?xml version='1.0'?><gpx version='1.1' creator='x'><trk><trkseg><trkpt lat='46.5' lon='-87.4'/></trkseg></trk></gpx>";
		expect(prepareGpxForStorage(buf(singleQuoted)).ok).toBe(true);

		expect(prepareGpxForStorage(buf('\uFEFF' + simpleRide(3))).ok).toBe(true);
	});

	it('accepts exactly maxPoints points', () => {
		const pts = '<trkpt lat="46.5" lon="-87.4"/>'.repeat(maxPoints);
		const xml = `<?xml version="1.0"?><gpx version="1.1" creator="x"><trk><trkseg>${pts}</trkseg></trk></gpx>`;
		const result = prepareGpxForStorage(buf(xml));
		expect(result.ok && result.pointCount).toBe(maxPoints);
	});
});

describe('prepareGpxForStorage: rejected uploads', () => {
	it('rejects non-GPX content', () => {
		expectRejected(buf('hello world, not a gpx'), /XML declaration/);
		expectRejected(buf('<?xml version="1.0"?><kml></kml>'), /Not a GPX document/);
		expectRejected(
			buf('<?xml version="1.0"?><gpx version="1.1" creator="x">'),
			/Not a GPX document/
		);
	});

	it('rejects corrupt gzip', () => {
		expectRejected(Buffer.from([0x1f, 0x8b, 1, 2, 3, 4]), /not valid gzip/);
	});

	it('rejects gzip bombs without inflating past the cap', () => {
		const bomb = gzipSync(Buffer.alloc(maxSize + 1024, 0x20));
		expect(bomb.length).toBeLessThan(1024 * 1024); // tiny on the wire
		expectRejected(bomb, /too large/);
	});

	it('rejects raw content over the decompressed size cap', () => {
		expectRejected(Buffer.alloc(maxSize + 1, 0x20), /too large/);
	});

	it('rejects DOCTYPE and ENTITY declarations', () => {
		const xml = simpleRide(3);
		expectRejected(buf(xml.replace('<gpx ', '<!DOCTYPE gpx><gpx ')), /DOCTYPE/);
		expectRejected(buf(xml.replace('<gpx ', '<!ENTITY lol "lol"><gpx ')), /DOCTYPE/);
	});

	it.each([
		['<script>', '<name><script>alert(1)</script></name>'],
		['javascript: URL', '<link href="javascript:alert(1)"/>'],
		['event handler', '<desc onload="x()">hi</desc>'],
		['iframe', '<desc><iframe src="x"></iframe></desc>']
	])('rejects %s content', (_label, payload) => {
		const xml = simpleRide(3).replace('<metadata>', `<metadata>${payload}`);
		expectRejected(buf(xml), /malicious/);
	});

	it.each([
		['lat > 90', 'lat="91.0"'],
		['lat < -90', 'lat="-90.5"'],
		['lon > 180', 'lon="180.1"'],
		['lon < -180', 'lon="-181"']
	])('rejects out-of-range coordinates (%s)', (_label, attr) => {
		const xml = `<?xml version="1.0"?><gpx version="1.1" creator="x"><trk><trkseg><trkpt lat="46" lon="-87" ${''}/><trkpt ${attr.startsWith('lat') ? `${attr} lon="-87"` : `lat="46" ${attr}`}/></trkseg></trk></gpx>`;
		expectRejected(buf(xml), /out of valid range/);
	});

	it('rejects non-numeric or missing coordinates', () => {
		const make = (pt: string) =>
			buf(
				`<?xml version="1.0"?><gpx version="1.1" creator="x"><trk><trkseg>${pt}</trkseg></trk></gpx>`
			);
		expectRejected(make('<trkpt lat="abc" lon="-87"/>'), /Invalid coordinate/);
		expectRejected(make('<trkpt lat="46"/>'), /Invalid coordinate/);
		expectRejected(make('<trkpt lat="" lon="-87"/>'), /Invalid coordinate/);
	});

	it('rejects files without track or route points', () => {
		const wptOnly =
			'<?xml version="1.0"?><gpx version="1.1" creator="x"><wpt lat="46" lon="-87"/></gpx>';
		expectRejected(buf(wptOnly), /at least one track or route point/);
	});

	it('rejects more than maxPoints points', () => {
		const pts = '<trkpt lat="46.5" lon="-87.4"/>'.repeat(maxPoints + 1);
		const xml = `<?xml version="1.0"?><gpx version="1.1" creator="x"><trk><trkseg>${pts}</trkseg></trk></gpx>`;
		expectRejected(buf(xml), /too many points/);
	});
});

describe('prepareGpxForStorage: Michigan only', () => {
	const ride = (pts: { lat: number; lon: number }[]) => buf(gpxXml({ tracks: [[pts]] }));

	it('rejects a route ridden outside Michigan, with a code the action can show as-is', () => {
		const result = prepareGpxForStorage(ride(line(20, { lat: 41.88, lon: -87.63 }))); // Chicago
		expect(result).toMatchObject({ ok: false, code: 'outside-michigan' });
		if (!result.ok) expect(result.error).toMatch(/outside Michigan/);
	});

	it('accepts a ride that is half in Wisconsin', () => {
		const mi = line(10, { lat: 45.11, lon: -87.62 }); // Menominee
		const wi = line(10, { lat: 45.05, lon: -87.75 }); // Peshtigo, WI
		expect(prepareGpxForStorage(ride([...mi, ...wi])).ok).toBe(true);
	});

	it('rejects a ride that is mostly in Wisconsin', () => {
		const mi = line(4, { lat: 45.11, lon: -87.62 });
		const wi = line(16, { lat: 45.05, lon: -87.75 });
		expect(prepareGpxForStorage(ride([...mi, ...wi])).ok).toBe(false);
	});
});
