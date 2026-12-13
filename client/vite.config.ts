/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-netlify';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { enhancedImages } from '@sveltejs/enhanced-img';
import svg from '@poppanator/sveltekit-svg';
import wasmPack from 'vite-plugin-wasm-pack';
import { defineConfig } from 'vite';
import { partytownVite } from '@qwik.dev/partytown/utils';
import path from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import { sentrySvelteKit } from '@sentry/sveltekit/vite';

// Vitest only needs SvelteKit's resolver (#lib, $app/env, aliases). The other
// plugins build wasm, copy partytown files, or process images.
const isTest = !!process.env.VITEST;

// Sentry environment, baked in at build time (src/lib/sentry.ts). Netlify
// sets CONTEXT during its builds; anything else is "development", which
// keeps Sentry switched off. SENTRY_ENVIRONMENT overrides both.
const netlifyContext = process.env.CONTEXT;
const sentryEnvironment =
	process.env.SENTRY_ENVIRONMENT ||
	(netlifyContext && netlifyContext !== 'dev' ? netlifyContext : 'development');

// Source maps go to Sentry only when a token is set (Netlify build env), so
// local builds don't try to upload. A failed upload warns instead of failing
// the deploy: unreadable stack traces beat a site that won't ship.
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
const sentry = sentrySvelteKit({
	org: 'brahm-van-houzen-studio',
	project: 'michigan-bike-maps',
	authToken: sentryAuthToken,
	autoUploadSourceMaps: !!sentryAuthToken,
	// Netlify isn't on the SDK's list; 'other' skips adapter-specific guesses
	adapter: 'other',
	// Netlify's commit hash, so issues show which deploy they came from
	...(process.env.COMMIT_REF ? { release: { name: process.env.COMMIT_REF } } : {}),
	telemetry: false,
	errorHandler: (err) => console.warn('[sentry] source map upload failed:', err.message)
});

// SvelteKit 3: what used to live in svelte.config.js. Shared by dev, build and tests.
const kit = sveltekit({
	preprocess: vitePreprocess(),
	alias: {
		'@/*': './src/lib/*',
		'@types/*': './types/*',
		'@wasm': './static/wasm'
	},
	adapter: adapter(),
	// Server spans for handle, load, actions and endpoints, picked up by Sentry
	// (src/instrumentation.server.ts)
	tracing: { server: true },
	// CSP (including per-request nonces) is generated here. Don't add a CSP
	// header in hooks.server.ts or netlify.toml: browsers enforce every CSP
	// header they receive.
	csp: {
		mode: 'auto', // This generates nonces automatically
		directives: {
			'default-src': ['self'],
			'script-src': [
				'self',
				'wasm-unsafe-eval',
				'https://www.googletagmanager.com',
				'https://www.google-analytics.com'
				// SvelteKit will automatically add nonces here
			],
			'style-src': ['self', 'unsafe-inline'],
			'img-src': [
				'self',
				'data:',
				'https://www.google-analytics.com',
				'https://www.googletagmanager.com',
				'https://*.amazonaws.com',
				'https://*.tile.opentopomap.org',
				'https://*.opentopography.org',
				'https://*.maptiler.com'
			],
			'connect-src': [
				'self',
				'blob:',
				'https://www.google-analytics.com',
				'https://*.google-analytics.com',
				'https://analytics.google.com',
				'https://www.googletagmanager.com',
				'https://api.iconify.design',
				'https://api.unisvg.com',
				'https://api.simplesvg.com',
				'https://*.opentopography.org',
				'https://*.maptiler.com',
				// MapLibre map: OpenTopoMap raster tiles. MapLibre downloads tiles with
				// fetch and decodes them with createImageBitmap, so they need
				// connect-src (Leaflet loads the same tiles as <img>, under img-src).
				'https://*.tile.opentopomap.org',
				// Public route files, fetched with presigned URLs (bucket is in us-east-2)
				'https://*.s3.us-east-2.amazonaws.com'
			],
			'worker-src': ['self', 'blob:'],
			'child-src': ['self', 'blob:'],
			'form-action': ['self'],
			'frame-ancestors': ['none']
		}
	}
});

export default defineConfig({
	define: {
		__SENTRY_ENVIRONMENT__: JSON.stringify(isTest ? 'development' : sentryEnvironment)
	},
	plugins: isTest
		? [kit]
		: [
				enhancedImages(),
				tailwindcss(),
				// Must come before the SvelteKit plugin
				sentry,
				kit,
				// Bundle report only on demand: ANALYZE=1 npm run build
				...(process.env.ANALYZE
					? [
							visualizer({
								open: true,
								filename: 'stats.html',
								gzipSize: true,
								brotliSize: true
							})
						]
					: []),
				partytownVite({ dest: path.join(import.meta.dirname, 'static', '~partytown') }),
				svg({
					includePaths: ['./src/lib/images/'],
					svgoOptions: {
						multipass: true,
						plugins: [
							{
								name: 'preset-default',
								params: { overrides: { removeViewBox: false } }
							}
						]
					}
				}),
				wasmPack('./gpx-file-processor-wasm/')
			],
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node',
		restoreMocks: true,
		unstubEnvs: true,
		// Several suites re-import modules after vi.resetModules(); on a busy
		// machine or CI runner that can exceed the 5 s default
		testTimeout: 20_000
	},
	server: {
		hmr: {
			overlay: true
		},
		fs: {
			strict: false,
			allow: ['..']
		}
	},
	resolve: {
		alias: {
			'@wasm': '/wasm',
			'@': './src',
			'@types': './types'
		}
	},
	optimizeDeps: { exclude: ['@wasm/gpx_file_processor_wasm'] }
});
