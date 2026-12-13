import { describe, expect, it } from 'vitest';
import {
	buildGradeProfile,
	CHUNK_M,
	DESCENT_CAP_MPS,
	estimateRideSeconds,
	MAX_GRADE,
	MIN_SPEED_MPS,
	speedOnGrade
} from './rideTime';
import { computeRouteStats } from './routeStats';

const MPH = 0.44704;

/** One segment heading north, a point every 10 m, elevation as a function of distance. */
function ride(km: number, eleAt: (d: number) => number | null, jitter = 0): string {
	let seed = 7;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
	let pts = '';
	for (let i = 0; i <= Math.round(km * 100); i++) {
		const d = i * 10;
		const e = eleAt(d);
		const ele = e === null ? '' : `<ele>${(e + rnd() * jitter).toFixed(2)}</ele>`;
		pts += `<trkpt lat="${(46.5 + d / 111_195).toFixed(6)}" lon="-87.4">${ele}</trkpt>`;
	}
	return `<?xml version="1.0"?><gpx><trk><trkseg>${pts}</trkseg></trk></gpx>`;
}

const sum = (p: Float64Array, offset: number) => {
	let s = 0;
	for (let i = offset; i < p.length; i += 2) s += p[i];
	return s;
};

describe('speedOnGrade', () => {
	it('gives back the flat speed on level ground', () => {
		for (const mph of [8, 12, 20]) {
			expect(speedOnGrade(0, mph * MPH)).toBeCloseTo(mph * MPH, 6);
		}
	});

	it('slows down steadily as it gets steeper', () => {
		const v = [-0.06, -0.03, 0, 0.01, 0.03, 0.06, 0.1].map((g) => speedOnGrade(g, 12 * MPH));
		for (let i = 1; i < v.length; i++) expect(v[i]).toBeLessThanOrEqual(v[i - 1]);
	});

	it('does not jump past the flat speed on a tiny rise', () => {
		expect(speedOnGrade(0.001, 12 * MPH)).toBeLessThan(12 * MPH);
	});

	it('caps descents and floors very steep climbs at walking pace', () => {
		expect(speedOnGrade(-0.2, 20 * MPH)).toBe(DESCENT_CAP_MPS);
		expect(speedOnGrade(-0.2, 6 * MPH)).toBeCloseTo(1.8 * 6 * MPH, 6);
		expect(speedOnGrade(MAX_GRADE, 6 * MPH)).toBe(MIN_SPEED_MPS);
	});

	it('gives believable climbing speeds for a 12 mph rider', () => {
		const at = (g: number) => speedOnGrade(g, 12 * MPH) / MPH;
		expect(at(0.04)).toBeGreaterThan(4.5);
		expect(at(0.04)).toBeLessThan(7);
		expect(at(-0.04)).toBeGreaterThan(18);
	});
});

describe('buildGradeProfile', () => {
	it('splits the route into 100 m stretches covering its whole length', () => {
		const gpx = ride(5, () => 200);
		const p = buildGradeProfile(gpx);
		expect(Math.round(p.length / 2)).toBeGreaterThanOrEqual(50);
		expect(Math.round(p.length / 2)).toBeLessThanOrEqual(51);
		// All but the last two (the route length rarely divides evenly)
		for (let i = 0; i < p.length - 4; i += 2) expect(p[i]).toBeCloseTo(CHUNK_M, 6);
		expect(sum(p, 0)).toBeCloseTo(computeRouteStats(gpx)!.distanceM, -1);
	});

	it('measures a steady grade exactly, ends included', () => {
		const p = buildGradeProfile(ride(3, (d) => 200 + d * 0.05));
		for (let i = 1; i < p.length; i += 2) expect(p[i]).toBeCloseTo(0.05, 3);
	});

	it('handles unevenly spaced points', () => {
		// Points 3 m, then 40 m, then 3 m apart... on a steady 4% climb
		let d = 0;
		let pts = '';
		for (let i = 0; i < 120; i++) {
			pts += `<trkpt lat="${(46.5 + d / 111_195).toFixed(7)}" lon="-87.4"><ele>${(200 + d * 0.04).toFixed(3)}</ele></trkpt>`;
			d += i % 2 ? 40 : 3;
		}
		const p = buildGradeProfile(`<?xml version="1.0"?><gpx><trk><trkseg>${pts}</trkseg></trk></gpx>`);
		for (let i = 1; i < p.length; i += 2) expect(p[i]).toBeCloseTo(0.04, 3);
	});

	it('treats missing elevation as flat and fills gaps', () => {
		const none = buildGradeProfile(ride(2, () => null));
		for (let i = 1; i < none.length; i += 2) expect(none[i]).toBe(0);

		const gappy = buildGradeProfile(ride(2, (d) => (d % 50 === 0 ? 200 + d * 0.02 : null)));
		expect(gappy.length).toBeGreaterThan(0);
		// Interpolated, so the 2% climb comes through without fake steps
		for (let i = 1; i < gappy.length; i += 2) expect(gappy[i]).toBeCloseTo(0.02, 3);
	});

	it('does not count the gap between track segments', () => {
		const seg = (lat: number) =>
			Array.from(
				{ length: 51 },
				(_, i) => `<trkpt lat="${(lat + (i * 10) / 111_195).toFixed(6)}" lon="-87.4"><ele>200</ele></trkpt>`
			).join('');
		const gpx = `<?xml version="1.0"?><gpx><trk><trkseg>${seg(46.5)}</trkseg><trkseg>${seg(46.6)}</trkseg></trk></gpx>`;
		expect(sum(buildGradeProfile(gpx), 0)).toBeCloseTo(1000, -1);
	});

	it('clamps grades from broken elevation data', () => {
		const p = buildGradeProfile(ride(1, (d) => (d > 500 ? 2000 : 200)));
		for (let i = 1; i < p.length; i += 2) expect(Math.abs(p[i])).toBeLessThanOrEqual(MAX_GRADE);
	});
});

describe('estimateRideSeconds', () => {
	const km = 32.19; // 20 mi

	it('is distance over speed on a flat route', () => {
		const p = buildGradeProfile(ride(km, () => 200));
		expect(estimateRideSeconds(p, 12)! / 60).toBeCloseTo(100, 0);
	});

	it('is barely moved by GPS elevation noise', () => {
		const clean = estimateRideSeconds(buildGradeProfile(ride(km, () => 200)), 12)!;
		const noisy = estimateRideSeconds(buildGradeProfile(ride(km, () => 200, 3)), 12)!;
		expect(noisy / clean).toBeLessThan(1.03);
	});

	it('takes longer over a climb and back down than on the flat', () => {
		const flat = estimateRideSeconds(buildGradeProfile(ride(km, () => 200)), 12)!;
		const hill = (d: number) => 200 + 610 * (1 - Math.abs(d / (km * 500) - 1));
		const hilly = estimateRideSeconds(buildGradeProfile(ride(km, hill)), 12)!;
		// ~2000 ft up and down: between 20 and 60 minutes slower at 12 mph
		expect((hilly - flat) / 60).toBeGreaterThan(20);
		expect((hilly - flat) / 60).toBeLessThan(60);
	});

	it('costs a stronger rider less time on the same hills', () => {
		const hill = (d: number) => 200 + 610 * (1 - Math.abs(d / (km * 500) - 1));
		const p = buildGradeProfile(ride(km, hill));
		const pf = buildGradeProfile(ride(km, () => 200));
		const extra = (mph: number) => estimateRideSeconds(p, mph)! / estimateRideSeconds(pf, mph)!;
		expect(extra(18)).toBeLessThan(extra(12));
	});

	it('returns null for an empty profile or bad speed', () => {
		expect(estimateRideSeconds(new Float64Array(), 12)).toBeNull();
		expect(estimateRideSeconds(buildGradeProfile(ride(1, () => 200)), 0)).toBeNull();
	});
});
