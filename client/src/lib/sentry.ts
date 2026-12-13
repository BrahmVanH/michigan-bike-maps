/**
 * Sentry settings shared by the browser (hooks.client.ts) and the server
 * (instrumentation.server.ts). Project: brahm-van-houzen-studio/michigan-bike-maps.
 *
 * The DSN isn't a secret: browsers send it with every event. What it allows
 * (sending events to this project) is what the tunnel and rate limits on
 * Sentry's side are for.
 *
 * Enabled only in Netlify builds. The environment comes from Netlify's
 * CONTEXT at build time (see vite.config.ts): "production", "deploy-preview"
 * or "branch-deploy". Local dev and local builds report "development" and
 * send nothing. Set SENTRY_ENVIRONMENT when building to test locally.
 */
import type { init } from '@sentry/sveltekit';

type DataCollection = NonNullable<NonNullable<Parameters<typeof init>[0]>['dataCollection']>;

export const SENTRY_DSN =
	'https://51ec1b26b34f2e3891ddcc5ba6d602fd@o4506334305714176.ingest.us.sentry.io/4512592770236416';

export const SENTRY_ENVIRONMENT: string = __SENTRY_ENVIRONMENT__;

export const SENTRY_ENABLED = SENTRY_ENVIRONMENT !== 'development';

/** Share of requests and page loads traced. Traffic is low, so this stays well inside the free tier. */
export const TRACES_SAMPLE_RATE = 0.2;

/**
 * What the SDK may collect. Nothing that identifies a visitor, and no request
 * bodies: the upload request carries someone's GPX file, i.e. their ride.
 * Header values that could carry an IP address are filtered (Netlify adds
 * x-nf-client-connection-ip and x-forwarded-for).
 */
export const DATA_COLLECTION: DataCollection = {
	userInfo: false,
	httpBodies: [],
	cookies: false,
	httpHeaders: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] }
};
