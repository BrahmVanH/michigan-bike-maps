import adapter from '@sveltejs/adapter-netlify';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const config = {
	preprocess: vitePreprocess(),
	kit: {
		alias: {
			"@/*": "./src/lib/*",
			"@types/*": './types/*',
			'@wasm': './static/wasm',

		}, adapter: adapter(),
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
					"https://*.maptiler.com"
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
					"https://*.maptiler.com",
					// Public route files, fetched with presigned URLs (bucket is in us-east-2)
					'https://*.s3.us-east-2.amazonaws.com'


				],
				'worker-src': ['self', 'blob:'],
				'child-src': ['self', 'blob:'],
				'form-action': ['self'],
				'frame-ancestors': ["'none'"]
			}
		}
	}
};

export default config;
