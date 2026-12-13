// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			form: unknown;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
	interface Window {
		dataLayer: any[];
	}
	/** Sentry environment, set at build time in vite.config.ts. */
	const __SENTRY_ENVIRONMENT__: string;
}

export {};
