/**
 * Exercises the real sveltekit-rate-limiter configuration with the DynamoDB
 * store swapped for an in-memory fake. Each test re-imports the module so the
 * env/dev mocks apply at module load, like they do in production.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';

const state = vi.hoisted(() => ({
	counts: new Map<string, number>(),
	fail: false
}));

async function loadLimiter({ dev = false, env = {} as Record<string, string> } = {}) {
	vi.resetModules();
	state.counts.clear();
	state.fail = false;

	vi.doMock('$app/env', () => ({ dev, browser: false, building: false, version: 'test' }));
	// Every export must exist on the mock; unset ones are undefined like in production
	vi.doMock('$app/env/private', () => ({
		RATE_LIMITER_SECRET: undefined,
		RATE_LIMIT_TABLE: undefined,
		AWS_REGION_PROD: undefined,
		AWS_ACCESS_KEY_ID_PROD: undefined,
		AWS_SECRET_ACCESS_KEY_PROD: undefined,
		AWS_S3_BUCKET_GPX_PROD: undefined,
		...env
	}));
	vi.doMock('#lib/server/rateLimitStore.ts', () => ({
		DynamoRateLimiterStore: class {
			async add(hash: string) {
				if (state.fail) throw new Error('DynamoDB unreachable');
				const n = (state.counts.get(hash) ?? 0) + 1;
				state.counts.set(hash, n);
				return n;
			}
			async clear() {}
		}
	}));

	return import('./rateLimiter');
}

/** Minimal RequestEvent with a cookie jar, enough for IP/IPUA/cookie limiters. */
function fakeEvent(ip = '203.0.113.7', ua = 'Mozilla/5.0 test') {
	const jar = new Map<string, string>();
	const event = {
		url: new URL('https://michiganbikemaps.com/'),
		request: new Request('https://michiganbikemaps.com/', {
			method: 'POST',
			headers: { 'user-agent': ua }
		}),
		getClientAddress: () => ip,
		cookies: {
			get: (name: string) => jar.get(name),
			set: (name: string, value: string) => void jar.set(name, value),
			delete: (name: string) => void jar.delete(name),
			getAll: () => [...jar].map(([name, value]) => ({ name, value })),
			serialize: () => ''
		}
	};
	return event as unknown as RequestEvent;
}

const PROD_ENV = { RATE_LIMIT_TABLE: 'mbm-rate-limits', AWS_REGION_PROD: 'us-east-2' };

afterEach(() => {
	vi.restoreAllMocks();
});

describe('checkUploadRateLimit', () => {
	it('always allows uploads in dev without touching the store', async () => {
		const { checkUploadRateLimit } = await loadLimiter({ dev: true });
		for (let i = 0; i < 50; i++) expect(await checkUploadRateLimit(fakeEvent())).toBe('ok');
		expect(state.counts.size).toBe(0);
	});

	it('refuses uploads when RATE_LIMIT_TABLE is not configured', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { checkUploadRateLimit } = await loadLimiter({ env: {} });
		expect(await checkUploadRateLimit(fakeEvent())).toBe('unavailable');
		expect(console.error).toHaveBeenCalledWith(
			expect.stringMatching(/RATE_LIMIT_TABLE is not set/)
		);
	});

	it('fails closed when the store errors', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { checkUploadRateLimit } = await loadLimiter({ env: PROD_ENV });
		state.fail = true;
		expect(await checkUploadRateLimit(fakeEvent())).toBe('unavailable');
	});

	it('limits one browser to 5 uploads per minute', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { checkUploadRateLimit } = await loadLimiter({ env: PROD_ENV });

		for (let i = 0; i < 5; i++) expect(await checkUploadRateLimit(fakeEvent())).toBe('ok');
		expect(await checkUploadRateLimit(fakeEvent())).toBe('limited');
		// A different visitor is unaffected
		expect(await checkUploadRateLimit(fakeEvent('198.51.100.1'))).toBe('ok');
	});

	it('limits one IP to 10 uploads per hour across user agents', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { checkUploadRateLimit } = await loadLimiter({ env: PROD_ENV });

		for (let i = 0; i < 10; i++)
			expect(await checkUploadRateLimit(fakeEvent('203.0.113.7', `ua-${i}`))).toBe('ok');
		expect(await checkUploadRateLimit(fakeEvent('203.0.113.7', 'ua-new'))).toBe('limited');
	});

	it('caps total uploads site-wide, even from many IPs', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { checkUploadRateLimit, SITE_WIDE_UPLOADS_PER_HOUR } = await loadLimiter({
			env: PROD_ENV
		});

		for (let i = 0; i < SITE_WIDE_UPLOADS_PER_HOUR; i++) {
			expect(await checkUploadRateLimit(fakeEvent(`10.0.${i >> 8}.${i & 255}`))).toBe('ok');
		}
		expect(await checkUploadRateLimit(fakeEvent('192.0.2.200'))).toBe('limited');
	});

	it('requires the preflight cookie when RATE_LIMITER_SECRET is set', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { checkUploadRateLimit, setupRateLimiter } = await loadLimiter({
			env: { ...PROD_ENV, RATE_LIMITER_SECRET: 'test-secret' }
		});

		// No cookie (e.g. a script posting directly) -> limited
		expect(await checkUploadRateLimit(fakeEvent())).toBe('limited');

		// Cookie set by the page load -> allowed, then 2 per minute
		const event = fakeEvent('198.51.100.9');
		await setupRateLimiter(event);
		expect(await checkUploadRateLimit(event)).toBe('ok');
		expect(await checkUploadRateLimit(event)).toBe('ok');
		expect(await checkUploadRateLimit(event)).toBe('limited');
	});

	it('stores only hashed keys, never raw IPs', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { checkUploadRateLimit } = await loadLimiter({ env: PROD_ENV });
		await checkUploadRateLimit(fakeEvent('203.0.113.7'));
		for (const key of state.counts.keys()) expect(key).not.toContain('203.0.113.7');
	});
});
