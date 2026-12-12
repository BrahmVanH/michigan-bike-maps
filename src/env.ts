import { defineEnvVars } from '@sveltejs/kit/env';

// RATE_LIMITER_SECRET and RATE_LIMIT_TABLE are optional on purpose:
// rateLimiter.ts logs when they're missing and fails closed (no table means
// uploads are refused), so a missing value must not stop the app starting.
export const variables = defineEnvVars({
	RATE_LIMITER_SECRET: { schema: (input) => input },
	RATE_LIMIT_TABLE: { schema: (input) => input },
	AWS_REGION_PROD: { static: true },
	AWS_ACCESS_KEY_ID_PROD: { static: true },
	AWS_SECRET_ACCESS_KEY_PROD: { static: true },
	PUBLIC_MAP_TILER_API_KEY: { public: true, static: true },
	AWS_S3_BUCKET_GPX_PROD: { static: true }
});
