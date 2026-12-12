/**
 * GPX fixtures shaped like real Strava/Garmin exports: metadata, names,
 * timestamps and heart-rate extensions included, so tests can assert that
 * the reducer strips them.
 */

export interface FixturePoint {
	lat: number;
	lon: number;
	ele?: number;
}

/** `n` points heading north-east with a gentle wiggle, ~11 m apart. */
export function line(
	n: number,
	{ lat = 46.54, lon = -87.39, ele = true }: { lat?: number; lon?: number; ele?: boolean } = {}
): FixturePoint[] {
	return Array.from({ length: n }, (_, i) => ({
		lat: lat + i * 0.0001 + Math.sin(i / 7) * 0.00002,
		lon: lon + i * 0.00005,
		...(ele ? { ele: 190 + i * 0.37 } : {})
	}));
}

function pointXml(tag: string, p: FixturePoint, i: number): string {
	const ele = p.ele === undefined ? '' : `<ele>${p.ele}</ele>`;
	const time = new Date(Date.UTC(2025, 5, 1, 12, 0, i)).toISOString();
	return (
		`<${tag} lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${ele}<time>${time}</time>` +
		`<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>142</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>` +
		`</${tag}>`
	);
}

export interface GpxOptions {
	/** tracks -> segments -> points */
	tracks?: FixturePoint[][][];
	routes?: FixturePoint[][];
	creator?: string;
	name?: string;
}

export function gpxXml({
	tracks = [],
	routes = [],
	creator = 'StravaGPX',
	name = 'Morning Ride'
}: GpxOptions): string {
	let i = 0;
	const trk = tracks
		.map(
			(segments) =>
				`<trk><name>${name}</name><type>cycling</type>` +
				segments
					.map((seg) => `<trkseg>${seg.map((p) => pointXml('trkpt', p, i++)).join('')}</trkseg>`)
					.join('') +
				`</trk>`
		)
		.join('');
	const rte = routes
		.map(
			(pts) =>
				`<rte><name>${name}</name>${pts.map((p) => pointXml('rtept', p, i++)).join('')}</rte>`
		)
		.join('');

	return (
		`<?xml version="1.0" encoding="UTF-8"?>\n` +
		`<gpx creator="${creator}" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" ` +
		`xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
		`xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd" ` +
		`xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">\n` +
		`<metadata><name>${name}</name><time>2025-06-01T12:00:00Z</time></metadata>\n` +
		trk +
		rte +
		`\n</gpx>`
	);
}

/** Single-track, single-segment ride. */
export function simpleRide(n = 50, opts: { ele?: boolean } = {}): string {
	return gpxXml({ tracks: [[line(n, opts)]] });
}
