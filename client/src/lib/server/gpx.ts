/**
 * Server-side GPX checks.
 *
 * The browser validates and reduces files before upload, but anyone can POST
 * straight to the form action, so the server repeats the checks that matter
 * before anything is written to S3:
 *
 * - gzip input is decompressed with a hard output cap (blocks gzip bombs)
 * - content must look like a GPX document with at least one track/route point
 * - every track/route point needs numeric, in-range lat/lon
 * - DOCTYPE/ENTITY declarations and script-like content are rejected
 * - at least half the points must be in Michigan (see config/michigan.ts)
 *
 * The server never parses the XML into a DOM or renders it, so these are
 * string/regex checks rather than a full XML parse.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { maxPoints, maxSize, reducedCreator, suspiciousPatterns } from '#lib/config/gpx.ts';
import { OUTSIDE_MICHIGAN_MESSAGE } from '#lib/config/michigan.ts';
import { enoughInMichigan, isInMichigan } from '#lib/utils/michigan.ts';
import { computeRouteStats, type RouteStats } from '#lib/utils/routeStats.ts';

export type GpxFormat = 'reduced-v1' | 'original';

export type PreparedGpx =
	| {
			ok: true;
			body: Buffer;
			format: GpxFormat;
			pointCount: number;
			/** Null only if no points could be read, which validation already rules out. */
			stats: RouteStats | null;
	  }
	| { ok: false; error: string; code?: 'outside-michigan' };

const GZIP_MAGIC = [0x1f, 0x8b];
const POINT_TAG = /<(?:trkpt|rtept)\b([^>]*)>/g;
const LAT_ATTR = /\blat\s*=\s*["']([^"']+)["']/;
const LON_ATTR = /\blon\s*=\s*["']([^"']+)["']/;

function isGzip(buf: Buffer) {
	return buf.length > 2 && buf[0] === GZIP_MAGIC[0] && buf[1] === GZIP_MAGIC[1];
}

function decode(buf: Buffer): { ok: true; text: string } | { ok: false; error: string } {
	if (!isGzip(buf)) {
		if (buf.length > maxSize) return { ok: false, error: 'GPX content is too large' };
		return { ok: true, text: buf.toString('utf8') };
	}
	try {
		const out = gunzipSync(buf, { maxOutputLength: maxSize });
		return { ok: true, text: out.toString('utf8') };
	} catch (err) {
		const tooLarge =
			err instanceof RangeError || (err as { code?: string })?.code === 'ERR_BUFFER_TOO_LARGE';
		return {
			ok: false,
			error: tooLarge ? 'GPX content is too large' : 'File is not valid gzip data'
		};
	}
}

function validateText(
	text: string
): { ok: true; pointCount: number } | { ok: false; error: string; code?: 'outside-michigan' } {
	const content = text.replace(/^\uFEFF/, '').trim();

	if (!/^<\?xml\s+version\s*=\s*["']1\.\d["']/i.test(content)) {
		return { ok: false, error: 'Missing or invalid XML declaration' };
	}
	if (!/<gpx[\s>]/i.test(content) || !content.includes('</gpx>')) {
		return { ok: false, error: 'Not a GPX document' };
	}
	if (/<!DOCTYPE|<!ENTITY/i.test(content)) {
		return { ok: false, error: 'DOCTYPE and ENTITY declarations are not allowed' };
	}
	if (suspiciousPatterns.some((p) => p.test(content))) {
		return { ok: false, error: 'File contains potentially malicious content' };
	}

	let pointCount = 0;
	let inMichigan = 0;
	for (const match of content.matchAll(POINT_TAG)) {
		pointCount++;
		if (pointCount > maxPoints) {
			return { ok: false, error: `GPX file contains too many points (max ${maxPoints})` };
		}
		const lat = Number(LAT_ATTR.exec(match[1])?.[1]);
		const lon = Number(LON_ATTR.exec(match[1])?.[1]);
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
			return { ok: false, error: 'Invalid coordinate data in track/route points' };
		}
		if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
			return { ok: false, error: 'Coordinates out of valid range' };
		}
		if (isInMichigan(lat, lon)) inMichigan++;
	}
	if (pointCount === 0) {
		return { ok: false, error: 'GPX file must contain at least one track or route point' };
	}
	if (!enoughInMichigan(inMichigan, pointCount)) {
		return { ok: false, error: OUTSIDE_MICHIGAN_MESSAGE, code: 'outside-michigan' };
	}

	return { ok: true, pointCount };
}

/**
 * Validates an uploaded file and returns the gzipped GPX to store.
 * Already-gzipped uploads are stored as-is; raw GPX (the browser fallback
 * when wasm fails to load) is gzipped here so every object in the bucket is
 * gzipped GPX XML.
 */
export function prepareGpxForStorage(upload: Buffer): PreparedGpx {
	const decoded = decode(upload);
	if (!decoded.ok) return decoded;

	const checked = validateText(decoded.text);
	if (!checked.ok) return checked;

	const format: GpxFormat = new RegExp(
		`creator\\s*=\\s*["']${reducedCreator.replace(/\./g, '\\.')}["']`
	).test(decoded.text)
		? 'reduced-v1'
    : 'original';
	

	const body = isGzip(upload) ? upload : gzipSync(decoded.text);

	return {
		ok: true,
		body,
		format,
		pointCount: checked.pointCount,
		stats: computeRouteStats(decoded.text)
	};
}
