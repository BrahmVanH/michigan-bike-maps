/**
 * Form action + load for the upload page. S3 and the rate limiter are mocked;
 * GPX validation, superforms and SvelteKit's fail() are real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { RequestEvent } from '@sveltejs/kit';
import { gpxXml, line, simpleRide } from '../../test/fixtures';
import { computeRouteStats } from '#lib/utils/routeStats.ts';

const mocks = vi.hoisted(() => ({
	uploadGPXFile: vi.fn(),
	getPresignedUrlsforDirectory: vi.fn(),
	checkUploadRateLimit: vi.fn(),
	setupRateLimiter: vi.fn(),
	saveRouteMeta: vi.fn(),
	reportError: vi.fn(),
	routeMetaIsLocal: false,
	demoMode: false
}));

// superforms' root export also pulls in its client code, which imports
// SvelteKit's browser-only $app modules. The server path never uses them.
vi.mock('$app/state', () => ({ page: {}, navigating: {}, updated: { current: false } }));
vi.mock('$app/forms', () => ({}));
vi.mock('$app/navigation', () => ({}));

vi.mock('@/API', () => ({
	uploadGPXFile: mocks.uploadGPXFile,
	getPresignedUrlsforDirectory: mocks.getPresignedUrlsforDirectory,
	saveRouteMeta: mocks.saveRouteMeta,
	get routeMetaIsLocal() {
		return mocks.routeMetaIsLocal;
	}
}));
vi.mock('#lib/server/demo.ts', () => ({
	get demoMode() {
		return mocks.demoMode;
	},
	isDemo: () => mocks.demoMode
}));
vi.mock('@/rateLimiter', () => ({
	checkUploadRateLimit: mocks.checkUploadRateLimit,
	setupRateLimiter: mocks.setupRateLimiter
}));
vi.mock('#lib/report.ts', () => ({ reportError: mocks.reportError }));

const { actions, load } = await import('./+page.server');

function postEvent(file?: File | string) {
	const body = new FormData();
	if (file !== undefined) body.append('gpxFile', file);
	const request = new Request('https://michiganbikemaps.com/', { method: 'POST', body });
	return { request, url: new URL(request.url) } as unknown as RequestEvent;
}

const gzFile = (xml: string, name = 'x.gpx.gz') =>
	new File([new Uint8Array(gzipSync(xml))], name, { type: 'application/gzip' });
const rawFile = (xml: string, name = 'ride.gpx') => new File([xml], name);

// The action's return type is a union of plain objects and ActionFailure
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (event: RequestEvent) => actions.default(event as any) as Promise<any>;

beforeEach(() => {
	vi.resetAllMocks();
	mocks.checkUploadRateLimit.mockResolvedValue('ok');
	mocks.uploadGPXFile.mockResolvedValue({ $metadata: { httpStatusCode: 200 } });
	mocks.saveRouteMeta.mockResolvedValue('written');
	mocks.routeMetaIsLocal = false;
	vi.stubEnv('DEV', false); // exercise the real upload path
	mocks.demoMode = false;
});

describe('upload action: rate limiting', () => {
	it('returns 429 and never reads or uploads the file when limited', async () => {
		mocks.checkUploadRateLimit.mockResolvedValue('limited');
		const event = postEvent(gzFile(simpleRide()));
		const result = await run(event);

		expect(result.status).toBe(429);
		expect(result.data.uploadResult.message).toMatch(/Too many upload attempts/);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
		expect(event.request.bodyUsed).toBe(false);
	});

	it('returns 503 when limits cannot be checked', async () => {
		mocks.checkUploadRateLimit.mockResolvedValue('unavailable');
		const result = await run(postEvent(gzFile(simpleRide())));

		expect(result.status).toBe(503);
		expect(result.data.uploadResult.message).toMatch(/temporarily unavailable/);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
	});
});

describe('upload action: validation', () => {
	it('returns 400 when no file is sent', async () => {
		const result = await run(postEvent());
		expect(result.status).toBe(400);
		expect(result.data.form.errors.gpxFile).toEqual(['Please upload a GPX file']);
	});

	it('returns 400 when gpxFile is a text field instead of a file', async () => {
		const result = await run(postEvent('not a file'));
		expect(result.status).toBe(400);
	});

	it('returns 400 for files over 10MB', async () => {
		const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.gpx');
		const result = await run(postEvent(big));
		expect(result.status).toBe(400);
		expect(result.data.form.errors.gpxFile[0]).toMatch(/maximum size of 10MB/);
	});

	it('returns 400 with the reason for invalid GPX content', async () => {
		const result = await run(
			postEvent(
				rawFile('<?xml version="1.0"?><gpx version="1.1" creator="x"><wpt lat="1" lon="1"/></gpx>')
			)
		);
		expect(result.status).toBe(400);
		expect(result.data.uploadResult.message).toMatch(/^Invalid GPX file: .*track or route point/);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
	});
});

describe('upload action: storing files', () => {
	it('uploads reduced files unchanged under a fresh UUID key', async () => {
		const reduced = gzipSync(gpxXml({ tracks: [[line(10)]], creator: 'michiganbikemaps.com' }));
		const result = await run(
			postEvent(new File([new Uint8Array(reduced)], 'user-chosen-name.gpx.gz'))
		);

		expect(result.uploadResult).toMatchObject({
			success: true,
			format: 'reduced-v1',
			s3Status: 200
		});
		const [key, body, format] = mocks.uploadGPXFile.mock.calls[0];
		expect(key).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.gpx\.gz$/
		);
		expect(key).not.toContain('user-chosen-name');
		expect(Buffer.from(body).equals(reduced)).toBe(true);
		expect(format).toBe('reduced-v1');
	});

	it('gzips raw GPX before storing it and tags it original', async () => {
		await run(postEvent(rawFile(simpleRide(5))));
		const [, body, format] = mocks.uploadGPXFile.mock.calls[0];
		expect([body[0], body[1]]).toEqual([0x1f, 0x8b]);
		expect(format).toBe('original');
	});

	it('returns a generic 500 and logs the error when S3 fails', async () => {
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.uploadGPXFile.mockRejectedValue(new Error('AccessDenied: arn:aws:s3:::secret-bucket'));
		const result = await run(postEvent(gzFile(simpleRide())));

		expect(result.status).toBe(500);
		expect(JSON.stringify(result.data)).not.toMatch(/AccessDenied|secret-bucket/);
		expect(errorLog).toHaveBeenCalled();
		// Reported to Sentry, with sizes but none of the file's content
		expect(mocks.reportError).toHaveBeenCalledWith(expect.any(Error), 'upload.s3', {
			format: 'original',
			bytes: expect.any(Number)
		});
	});

	it('skips S3 in dev and returns a mock success', async () => {
		vi.stubEnv('DEV', true);
		const result = await run(postEvent(gzFile(simpleRide())));
		expect(result.uploadResult.message).toMatch(/Mock file upload/);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
		expect(mocks.saveRouteMeta).not.toHaveBeenCalled();
	});
});

describe('upload action: route stats', () => {
	it('saves a stats row keyed by the stored file', async () => {
		const reduced = gzipSync(gpxXml({ tracks: [[line(10)]], creator: 'michiganbikemaps.com' }));
		await run(postEvent(new File([new Uint8Array(reduced)], 'x.gpx.gz')));

		const [fileName] = mocks.uploadGPXFile.mock.calls[0];
		const id = fileName.replace(/\.gpx\.gz$/, '');
		expect(mocks.saveRouteMeta).toHaveBeenCalledWith(
			expect.objectContaining({
				id,
				s3Key: `routes/v1/${fileName}`,
				format: 'reduced-v1',
				pointCount: 10,
				distanceM: expect.any(Number),
				elevationGainM: expect.any(Number),
				createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/)
			})
		);
		expect(mocks.saveRouteMeta.mock.calls[0][0].distanceM).toBeGreaterThan(0);
	});

	it('keys original uploads under the private prefix', async () => {
		await run(postEvent(rawFile(simpleRide(5))));
		expect(mocks.saveRouteMeta.mock.calls[0][0].s3Key).toMatch(/^gpx\//);
	});

	it('still reports success when saving stats fails', async () => {
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.saveRouteMeta.mockRejectedValue(new Error('DynamoDB down'));
		const result = await run(postEvent(gzFile(simpleRide())));

		expect(result.uploadResult).toMatchObject({ success: true, s3Status: 200 });
		expect(errorLog).toHaveBeenCalledWith(
			expect.stringMatching(/saving route stats failed/),
			expect.any(Error)
		);
		expect(mocks.reportError).toHaveBeenCalledWith(expect.any(Error), 'upload.stats');
	});

	it('does not save stats when S3 fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.uploadGPXFile.mockRejectedValue(new Error('S3 down'));
		await run(postEvent(gzFile(simpleRide())));
		expect(mocks.saveRouteMeta).not.toHaveBeenCalled();
	});

	it('writes stats in dev only when pointed at DynamoDB Local', async () => {
		vi.stubEnv('DEV', true);
		mocks.routeMetaIsLocal = true;
		await run(postEvent(gzFile(simpleRide())));
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
		expect(mocks.saveRouteMeta).toHaveBeenCalledTimes(1);
	});

	it('never writes stats in demo mode, even against DynamoDB Local', async () => {
		mocks.demoMode = true;
		mocks.routeMetaIsLocal = true;
		await run(postEvent(gzFile(simpleRide())));
		expect(mocks.saveRouteMeta).not.toHaveBeenCalled();
	});
});

describe('upload action: ride duration', () => {
	const ride = () => gzFile(simpleRide(50));
	// What the server will measure for that file
	const storedDistance = computeRouteStats(simpleRide(50))!.distanceM;
	const claim = (overrides: Record<string, unknown> = {}) =>
		JSON.stringify({
			version: 1,
			distanceM: storedDistance * 1.003,
			elapsedS: 200,
			movingS: 180,
			pointCount: 50,
			...overrides
		});

	function postWithStats(file: File, rideStats?: string) {
		const body = new FormData();
		body.append('gpxFile', file);
		if (rideStats !== undefined) body.append('rideStats', rideStats);
		const request = new Request('https://michiganbikemaps.com/', { method: 'POST', body });
		return { request, url: new URL(request.url), cookies: { get: () => undefined } } as unknown as RequestEvent;
	}

	it('stores durations that match the stored file', async () => {
		await run(postWithStats(ride(), claim()));
		expect(mocks.saveRouteMeta).toHaveBeenCalledWith(
			expect.objectContaining({ elapsedS: 200, movingS: 180, pointCount: 50 })
		);
	});

	it('stores the route without durations, and logs, when they do not match', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const result = await run(postWithStats(ride(), claim({ pointCount: 49 })));

		expect(result.uploadResult.success).toBe(true);
		const saved = mocks.saveRouteMeta.mock.calls[0][0];
		expect(saved).not.toHaveProperty('movingS');
		expect(saved).not.toHaveProperty('elapsedS');
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/ignoring ride stats.*point count/));
	});

	it('stays quiet when no stats are sent', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await run(postWithStats(ride()));
		expect(mocks.saveRouteMeta.mock.calls[0][0]).not.toHaveProperty('movingS');
		expect(warn).not.toHaveBeenCalled();
	});

	it('does not echo the field back in the form', async () => {
		const result = await run(postWithStats(ride(), claim()));
		expect(JSON.stringify(result.form.data)).not.toMatch(/movingS/);
	});
});

describe('upload action: Michigan only', () => {
	it('returns 400 with a plain message for a route outside Michigan', async () => {
		const chicago = gpxXml({ tracks: [[line(20, { lat: 41.88, lon: -87.63 })]] });
		const result = await run(postEvent(gzFile(chicago)));

		expect(result.status).toBe(400);
		expect(result.data.uploadResult.message).toMatch(/^This route looks like .*outside Michigan/);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
	});
});

describe('upload action: demo mode', () => {
	beforeEach(() => {
		mocks.demoMode = true;
	});

	it('runs every check but never writes to S3', async () => {
		const result = await run(postEvent(gzFile(simpleRide())));

		expect(result.uploadResult).toMatchObject({ success: true, s3Status: 200 });
		expect(result.uploadResult.message).toMatch(/Demo mode/);
		expect(result.uploadResult.fileName).toMatch(/^[0-9a-f-]{36}\.gpx\.gz$/);
		expect(mocks.checkUploadRateLimit).toHaveBeenCalled();
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
	});

	it('still rate limits', async () => {
		mocks.checkUploadRateLimit.mockResolvedValue('limited');
		const result = await run(postEvent(gzFile(simpleRide())));
		expect(result.status).toBe(429);
	});

	it('still enforces the 10MB limit and GPX validation', async () => {
		const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.gpx');
		expect((await run(postEvent(big))).status).toBe(400);
		expect((await run(postEvent(rawFile('<?xml version="1.0"?><gpx></gpx>')))).status).toBe(400);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
	});
});

describe('load', () => {
	it('tells the page whether demo mode is on', async () => {
		const event = { url: new URL('https://michiganbikemaps.com/') } as unknown as RequestEvent;
		mocks.getPresignedUrlsforDirectory.mockResolvedValue([]);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(((await load(event as any)) as any).demo).toBe(false);
		mocks.demoMode = true;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(((await load(event as any)) as any).demo).toBe(true);
	});

	it('sets the rate-limit cookie and survives S3 listing failures', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.getPresignedUrlsforDirectory.mockRejectedValue(new Error('S3 down'));
		const event = { url: new URL('https://michiganbikemaps.com/') } as unknown as RequestEvent;

		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const data = (await load(event as any)) as any;

		expect(mocks.setupRateLimiter).toHaveBeenCalledWith(event);
		expect(data.instructionsImgObjs).toEqual([]);
		expect(data.form).toBeDefined();
	});
});
