/**
 * Demo mode (DEMO_MODE=true): the portfolio demo of the site.
 *
 * Uploads go through every real check (rate limits, 10 MB cap, GPX
 * validation, Michigan check, UUID rename) and show on the visitor's map,
 * but nothing is written to S3. The map still reads the real bucket, so the
 * site needs an AWS key that can read; it doesn't need one that can write.
 *
 * Its own module so tests can switch it on and off.
 */
import { DEMO_MODE } from '$app/env/private';

export const demoMode: boolean = DEMO_MODE === true;
