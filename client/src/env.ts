import { defineEnvVars } from '@sveltejs/kit/env';

// RATE_LIMITER_SECRET and RATE_LIMIT_TABLE are optional on purpose:
// rateLimiter.ts logs when they're missing and fails closed (no table means
// uploads are refused), so a missing value must not stop the app starting.
export const variables = defineEnvVars({
	RATE_LIMITER_SECRET: { schema: (input) => input },
	RATE_LIMIT_TABLE: { schema: (input) => input },
	// Route stats table (src/lib/server/routeMeta.ts). Optional: without it,
	// uploads still work and the map shows routes without stats.
	ROUTE_META_TABLE: { schema: (input) => input },
	// DynamoDB Local, e.g. http://localhost:8000. Leave unset on Netlify.
	DYNAMODB_ENDPOINT: { schema: (input) => input },
	// Portfolio demo: uploads are checked and shown on the map but never stored.
	// Only the exact string "true" turns it on. See src/lib/server/demo.ts.
	DEMO_MODE: { schema: (input) => input === 'true' },
	AWS_REGION_PROD: { static: true },
	// Secrets: read when the server starts, never inlined. With `static: true`
	// the values were written into the server bundle and its source map, and
	// the source map is uploaded to Sentry with every Netlify build.
	AWS_ACCESS_KEY_ID_PROD: {},
	AWS_SECRET_ACCESS_KEY_PROD: {},
	PUBLIC_MAP_TILER_API_KEY: { public: true, static: true },
	AWS_S3_BUCKET_GPX_PROD: { static: true }
});
