/**
 * Rate Limiter Module
 *
 * Limits GPX uploads in layers. Counters are stored in DynamoDB
 * (RATE_LIMIT_TABLE), so they're shared by every Netlify function instance:
 *
 * - IP + UserAgent: 5 uploads per minute
 * - Cookie: 2 uploads per minute (only when RATE_LIMITER_SECRET is set)
 * - IP: 10 uploads per hour
 * - Site-wide: SITE_WIDE_UPLOADS_PER_HOUR uploads per hour from everyone combined
 *
 * The cookie limiter needs `setupRateLimiter(event)` in the page's load
 * function so the signed cookie exists before the form is submitted. A POST
 * without that cookie counts as limited.
 *
 * Fails closed: if RATE_LIMIT_TABLE is missing or DynamoDB errors in
 * production, uploads are refused (and the error is logged) rather than
 * accepted without limits.
 */

import type { RequestEvent } from '@sveltejs/kit';
import { RateLimiter, type RateLimiterPlugin } from 'sveltekit-rate-limiter/server';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';

import {
	RATE_LIMITER_SECRET,
	RATE_LIMIT_TABLE,
	AWS_REGION_PROD,
	AWS_ACCESS_KEY_ID_PROD,
	AWS_SECRET_ACCESS_KEY_PROD
} from '$app/env/private';

import { dev } from '$app/env';
import { DynamoRateLimiterStore } from '#lib/server/rateLimitStore.ts';
import { reportError } from '#lib/report.ts';

/** Total uploads accepted per hour across all visitors. Protects the bucket from distributed abuse. */
export const SITE_WIDE_UPLOADS_PER_HOUR = 100;

const COOKIE_SECRET = RATE_LIMITER_SECRET;
const TABLE = RATE_LIMIT_TABLE;

if (!dev) {
	if (!COOKIE_SECRET) {
		console.error('[rate-limit] RATE_LIMITER_SECRET is not set; cookie limiter disabled');
	}
	if (!TABLE) {
		console.error('[rate-limit] RATE_LIMIT_TABLE is not set; all uploads will be refused');
		// Every upload fails while this is true, so make it an issue, not just a log line
		reportError(new Error('RATE_LIMIT_TABLE is not set; all uploads are refused'), 'rate-limit');
	}
}

const store = TABLE
	? new DynamoRateLimiterStore(
			new DynamoDBClient({
				region: AWS_REGION_PROD,
				credentials: {
					accessKeyId: AWS_ACCESS_KEY_ID_PROD ?? '',
					secretAccessKey: AWS_SECRET_ACCESS_KEY_PROD ?? ''
				}
			}),
			TABLE
		)
	: undefined; // falls back to the library's in-memory store (dev only)

const siteWide: RateLimiterPlugin = {
	rate: dev ? [1000, 'h'] : [SITE_WIDE_UPLOADS_PER_HOUR, 'h'],
	hash: () => 'site-wide-uploads'
};

export const uploadLimiter = new RateLimiter({
	store,
	plugins: [siteWide],
	IP: dev ? [30, 'm'] : [10, 'h'],
	IPUA: dev ? [20, 'm'] : [5, 'm'],
	...(COOKIE_SECRET
		? {
				cookie: {
					name: 'mbm-upload-limiter',
					secret: COOKIE_SECRET,
					rate: dev ? [10, 'm'] : [2, 'm'],
					preflight: true
				}
			}
		: {})
});

/**
 * Sets the signed rate-limit cookie. Call from the load function of any page
 * whose form actions use `checkUploadRateLimit`.
 */
export async function setupRateLimiter(event: RequestEvent) {
	await uploadLimiter.cookieLimiter?.preflight(event);
}

/**
 * 'ok' to proceed, 'limited' if over a limit, 'unavailable' if limits can't
 * be checked. Each call counts as a hit. Always 'ok' in dev.
 */
export async function checkUploadRateLimit(
	event: RequestEvent
): Promise<'ok' | 'limited' | 'unavailable'> {
	if (dev) return 'ok';
	if (!store) return 'unavailable';

	try {
		if (await uploadLimiter.isLimited(event)) {
			console.warn(`[rate-limit] upload limited: ${event.url.pathname}`);
			return 'limited';
		}
		return 'ok';
	} catch (err) {
		console.error('[rate-limit] DynamoDB check failed; refusing upload', err);
		reportError(err, 'rate-limit');
		return 'unavailable';
	}
}
