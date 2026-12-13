/**
 * Privacy guard: the preview (JS keptRange over wasm route_preview) must show
 * exactly what the reducer (wasm reduce_compress_gpx_trimmed) stores. If these
 * drift, users see one thing trimmed and upload another.
 *
 * Uses the built package in static/wasm (`npm run wasm`).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { keptRange, maxTrimFor, unpackPreview, type PreviewPoint } from '#lib/utils/trim.ts';
import { prepareGpxForStorage } from '#lib/server/gpx.ts';
import { checkRideStats } from '#lib/server/rideStats.ts';
import { gpxXml, line, simpleRide } from '../test/fixtures';
import { loadWasm, type GpxWasm } from '../test/wasm';

let wasm: GpxWasm;
beforeAll(async () => {
	wasm = await loadWasm();
});

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** [lat, lon] pairs of every trkpt/rtept in document order. */
function storedPoints(xml: string): [number, number][] {
	return [...xml.matchAll(/<(?:trkpt|rtept) lat="([^"]+)" lon="([^"]+)"/g)].map((m) => [
		+m[1],
		+m[2]
	]);
}

function expectedPoints(points: PreviewPoint[], range: [number, number]): [number, number][] {
	return points.slice(range[0], range[1] + 1).map((p) => [round5(p.lat), round5(p.lon)]);
}

// Multi-track, multi-segment, plus a route: exercises the path ordering
const complex = gpxXml({
	tracks: [
		[line(80), line(70, { lat: 46.55, lon: -87.385 })],
		[line(60, { lat: 46.56, lon: -87.38, ele: false })]
	],
	routes: [line(40, { lat: 46.57, lon: -87.37 })]
});

describe('route_preview', () => {
	it('returns unrounded [lat, lon, dist] triples with dist starting at 0 and never decreasing', () => {
		const points = unpackPreview(wasm.route_preview(complex));
		expect(points).toHaveLength(80 + 70 + 60 + 40);
		expect(points[0].dist).toBe(0);
		for (let i = 1; i < points.length; i++) {
			expect(points[i].dist).toBeGreaterThanOrEqual(points[i - 1].dist);
		}
		// Fixture coordinates have 7 decimals; preview must not round them
		expect(points[1].lat.toFixed(7)).toBe(line(2)[1].lat.toFixed(7));
	});

	it('measures distance in metres (111 m per 0.001 deg of latitude)', () => {
		const xml = gpxXml({
			tracks: [
				[
					[
						{ lat: 46, lon: -87 },
						{ lat: 46.001, lon: -87 }
					]
				]
			]
		});
		const [, second] = unpackPreview(wasm.route_preview(xml));
		expect(second.dist).toBeCloseTo(111.2, 0);
	});
});

describe('preview matches stored upload', () => {
	const fixtures = { simple: simpleRide(300), complex };

	for (const [name, xml] of Object.entries(fixtures)) {
		it(`${name}: stored points equal the preview's kept points for every slider position`, () => {
			const points = unpackPreview(wasm.route_preview(xml));
			const max = maxTrimFor(points);
			let checked = 0;

			for (let start = 0; start <= max; start += 50 * Math.max(1, Math.floor(max / 500))) {
				for (const end of [0, 50, Math.floor(max / 2 / 50) * 50, max]) {
					const range = keptRange(points, start, end);
					if (!range) {
						expect(() => wasm.reduce_compress_gpx_trimmed(xml, start, end)).toThrow();
						continue;
					}
					const stored = storedPoints(
						wasm.decompress_gpx(wasm.reduce_compress_gpx_trimmed(xml, start, end))
					);
					expect(stored, `trim ${start}/${end}`).toEqual(expectedPoints(points, range));
					checked++;
				}
			}
			expect(checked).toBeGreaterThan(10);
		});
	}

	it('both sides reject trimming the whole route', () => {
		const points = unpackPreview(wasm.route_preview(complex));
		const total = points.at(-1)!.dist;
		expect(keptRange(points, total, total)).toBeNull();
		expect(() => wasm.reduce_compress_gpx_trimmed(complex, total, total)).toThrow(/too short/);
	});

	it('rejects negative trim distances', () => {
		expect(() => wasm.reduce_compress_gpx_trimmed(complex, -10, 0)).toThrow();
	});
});

describe('reduced output', () => {
	const xml = () => wasm.decompress_gpx(wasm.reduce_compress_gpx_trimmed(complex, 100, 100));

	it('strips names, times, metadata and extensions', () => {
		const out = xml();
		for (const banned of [
			'<time>',
			'<name>',
			'<metadata>',
			'Morning Ride',
			'extensions',
			'hr>',
			'StravaGPX'
		]) {
			expect(out).not.toContain(banned);
		}
		expect(out).toContain('creator="michiganbikemaps.com"');
		expect(out).toContain('version="1.1"');
	});

	it('keeps ~1 m precision and leaves missing elevation missing', () => {
		const out = wasm.decompress_gpx(wasm.reduce_compress_gpx(complex));
		const original = unpackPreview(wasm.route_preview(complex));
		const stored = storedPoints(out);
		stored.forEach(([lat, lon], i) => {
			expect(Math.abs(lat - original[i].lat)).toBeLessThanOrEqual(0.000005 + 1e-12);
			expect(Math.abs(lon - original[i].lon)).toBeLessThanOrEqual(0.000005 + 1e-12);
		});
		// track 2 has no elevation: 80 + 70 points with <ele>, then 60 without, then 40 route points with
		expect(out.match(/<ele>/g)).toHaveLength(80 + 70 + 40);
	});

	it('passes server-side validation and is tagged reduced-v1', () => {
		const result = prepareGpxForStorage(
			Buffer.from(wasm.reduce_compress_gpx_trimmed(complex, 200, 300))
		);
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.format).toBe('reduced-v1');
	});

	it('is much smaller than the original upload', () => {
		const original = simpleRide(2000);
		expect(wasm.reduce_compress_gpx(original).length).toBeLessThan(original.length / 10);
	});
});

/**
 * The browser sends wasm's ride stats; the server keeps them only if they
 * match its own measurement of the stored file. If the two sides drift
 * apart, every duration gets silently dropped, so check the real build.
 */
describe('reduce_compress_gpx_with_stats', () => {
	// Fixture points are 1 s apart (see test/fixtures.ts)
	const timed = simpleRide(600);

	for (const [start, end] of [
		[0, 0],
		[200, 300],
		[1000, 50]
	]) {
		it(`stats for trim ${start}/${end} pass the server check against the stored file`, () => {
			const { data, stats } = wasm.reduce_compress_gpx_with_stats(timed, start, end);
			const prepared = prepareGpxForStorage(Buffer.from(data));
			expect(prepared.ok).toBe(true);
			if (!prepared.ok || !prepared.stats) return;

			expect(stats.pointCount).toBe(prepared.stats.pointCount);
			const check = checkRideStats(JSON.stringify(stats), prepared.stats);
			expect(check).toMatchObject({ ok: true });
			// One second per kept point gap, all of it moving
			if (check.ok) {
				expect(check.duration.elapsedS).toBe(stats.pointCount - 1);
				expect(check.duration.movingS).toBe(stats.pointCount - 1);
			}
		});
	}

	it('stores the same file as reduce_compress_gpx_trimmed', () => {
		const { data } = wasm.reduce_compress_gpx_with_stats(complex, 200, 300);
		expect(wasm.decompress_gpx(data)).toBe(
			wasm.decompress_gpx(wasm.reduce_compress_gpx_trimmed(complex, 200, 300))
		);
	});

	it('reports no duration for files without timestamps', () => {
		const untimed = simpleRide(50).replace(/<time>[^<]*<\/time>/g, '');
		const { stats } = wasm.reduce_compress_gpx_with_stats(untimed, 0, 0);
		expect(stats.elapsedS).toBeNull();
		expect(stats.movingS).toBeNull();
		expect(stats.distanceM).toBeGreaterThan(0);
	});

	it('throws the reducer’s own message on over-trimming', () => {
		let thrown: unknown;
		try {
			wasm.reduce_compress_gpx_with_stats(simpleRide(20), 5000, 5000);
		} catch (err) {
			thrown = err;
		}
		expect(String(thrown)).toMatch(/too short/);
	});
});
