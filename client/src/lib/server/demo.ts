/**
 * Demo mode (DEMO_MODE=true): the portfolio demo of the site.
 *
 * Uploads go through every real check (rate limits, 10 MB cap, GPX
 * validation, Michigan check, UUID rename) and show on the visitor's map,
 * but nothing is written to S3. The map still reads the real bucket, so the
 * site needs an AWS key that can read; it doesn't need one that can write.
 *
 * In `vite dev` only, the DEMO_OVERRIDE_COOKIE cookie ("1" on, "0" off)
 * overrides DEMO_MODE, so the non-demo flow can be tried without editing
 * .env and restarting. The dev toggle on the map page sets it. Production
 * builds ignore the cookie, so a visitor can't switch demo mode off.
 *
 * Turning demo mode off in dev still doesn't write to S3 (dev never does).
 * It shows the non-demo UI and writes stats rows to DynamoDB Local when
 * DYNAMODB_ENDPOINT is set.
 *
 * Its own module so tests can switch it on and off.
 */
import { DEMO_MODE } from '$app/env/private';
import { dev } from '$app/env';
import type { Cookies } from '@sveltejs/kit';

export const DEMO_OVERRIDE_COOKIE = 'mbm-dev-demo';

/** DEMO_MODE from the environment. */
export const demoMode: boolean = DEMO_MODE === true;

/** Demo mode for this request: DEMO_MODE, or the dev override cookie. */
export function isDemo(cookies: Pick<Cookies, 'get'>, isDev: boolean = dev): boolean {
	if (isDev) {
		const override = cookies.get(DEMO_OVERRIDE_COOKIE);
		if (override === '1') return true;
		if (override === '0') return false;
	}
	return demoMode;
}
