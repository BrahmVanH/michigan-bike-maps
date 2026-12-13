/**
 * Guards the Sentry privacy settings: a later edit that turns request bodies
 * or IP addresses back on (the SDK defaults) should fail a test, not quietly
 * start sending visitors' rides to Sentry.
 */
import { describe, expect, it } from 'vitest';
import { DATA_COLLECTION, SENTRY_DSN, SENTRY_ENABLED, SENTRY_ENVIRONMENT } from './sentry';

describe('Sentry settings', () => {
	it('never collects request bodies, cookies or user info', () => {
		expect(DATA_COLLECTION.httpBodies).toEqual([]);
		expect(DATA_COLLECTION.userInfo).toBe(false);
		expect(DATA_COLLECTION.cookies).toBe(false);
	});

	it('filters header values that can carry an IP address', () => {
		const deny = (DATA_COLLECTION.httpHeaders as { deny: string[] }).deny;
		for (const term of ['forwarded', '-ip']) expect(deny).toContain(term);
	});

	it('is off outside Netlify builds', () => {
		expect(SENTRY_ENVIRONMENT).toBe('development');
		expect(SENTRY_ENABLED).toBe(false);
	});

	it('points at the michigan-bike-maps project', () => {
		expect(SENTRY_DSN).toMatch(/\.ingest\.us\.sentry\.io\/4512592770236416$/);
	});
});
