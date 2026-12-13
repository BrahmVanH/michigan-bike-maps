/**
 * Reports an error the app caught and recovered from, so it still shows up
 * as a Sentry issue. Unhandled errors don't need this; handleError in the
 * hooks reports those.
 *
 * Works in the browser and on the server (@sentry/sveltekit picks the right
 * SDK). Does nothing when Sentry is disabled (dev, tests).
 *
 * `area` becomes a tag, so issues can be filtered by where they happened.
 * Keep `extra` to ids and counts: no GPX content, coordinates or file names
 * chosen by the visitor.
 */
import * as Sentry from '@sentry/sveltekit';

export type ReportArea =
	| 'upload.s3'
	| 'upload.stats'
	| 'routes.list'
	| 'routes.stats'
	| 'rate-limit'
	| 'wasm';

export function reportError(
	error: unknown,
	area: ReportArea,
	extra?: Record<string, string | number | boolean>
): void {
	Sentry.captureException(error, { tags: { area }, extra });
}
