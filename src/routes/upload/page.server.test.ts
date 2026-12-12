/**
 * Form action + load for the upload page. S3 and the rate limiter are mocked;
 * GPX validation, superforms and SvelteKit's fail() are real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { RequestEvent } from '@sveltejs/kit';
import { gpxXml, line, simpleRide } from '../../test/fixtures';

const mocks = vi.hoisted(() => ({
	uploadGPXFile: vi.fn(),
	getPresignedUrlsforDirectory: vi.fn(),
	checkUploadRateLimit: vi.fn(),
	setupRateLimiter: vi.fn(),
	demoMode: false
}));

// superforms' root export also pulls in its client code, which imports
// SvelteKit's browser-only $app modules. The server path never uses them.
vi.mock('$app/state', () => ({ page: {}, navigating: {}, updated: { current: false } }));
vi.mock('$app/forms', () => ({}));
vi.mock('$app/navigation', () => ({}));

vi.mock('@/API', () => ({
	uploadGPXFile: mocks.uploadGPXFile,
	getPresignedUrlsforDirectory: mocks.getPresignedUrlsforDirectory
}));
vi.mock('#lib/server/demo.ts', () => ({
	get demoMode() {
		return mocks.demoMode;
	}
}));
vi.mock('@/rateLimiter', () => ({
	checkUploadRateLimit: mocks.checkUploadRateLimit,
	setupRateLimiter: mocks.setupRateLimiter
}));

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
	});

	it('skips S3 in dev and returns a mock success', async () => {
		vi.stubEnv('DEV', true);
		const result = await run(postEvent(gzFile(simpleRide())));
		expect(result.uploadResult.message).toMatch(/Mock file upload/);
		expect(mocks.uploadGPXFile).not.toHaveBeenCalled();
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
