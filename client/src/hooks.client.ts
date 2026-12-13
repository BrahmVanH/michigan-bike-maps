/**
 * Browser-side Sentry: errors, page-load and navigation tracing, and
 * console warnings/errors as logs.
 *
 * No Session Replay, on purpose: it would record the upload preview, which
 * shows the whole ride before the privacy trim hides its start and end.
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
	integrations: [Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] })],
	// Send events to our own origin; the server forwards them to Sentry
	// (serveTunnelIntegration in instrumentation.server.ts). Ad blockers drop
	// requests to sentry.io but let same-origin ones through. It's also why
	// the CSP needs no Sentry host.
	tunnel: true,
	transportOptions: { fetchOptions: { credentials: 'omit' } }
});

export const handleError = Sentry.handleErrorWithSentry();
