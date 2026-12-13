/**
 * Server-side Sentry. SvelteKit loads this before any app code, so the SDK's
 * automatic instrumentation (fetch, AWS SDK calls) is in place from the start.
 */
import * as Sentry from '@sentry/sveltekit';
import {
	DATA_COLLECTION,
	SENTRY_DSN,
	SENTRY_ENABLED,
	SENTRY_ENVIRONMENT,
	TRACES_SAMPLE_RATE
} from '#lib/sentry.ts';

Sentry.init({
	dsn: SENTRY_DSN,
	enabled: SENTRY_ENABLED,
	environment: SENTRY_ENVIRONMENT,
	tracesSampleRate: TRACES_SAMPLE_RATE,
	dataCollection: DATA_COLLECTION,
	integrations: [
		// The server already logs what matters (rate limiting, S3/DynamoDB
		// failures, rejected ride stats); send those lines as Sentry logs
		Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] }),
		// Answers the browser SDK's tunnel requests (tunnel: true in
		// hooks.client.ts) and forwards them to Sentry, so ad blockers don't
		// drop browser errors. Only this project's DSN is forwarded.
		Sentry.serveTunnelIntegration()
	]
});
