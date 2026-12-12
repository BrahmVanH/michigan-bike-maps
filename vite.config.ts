/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { enhancedImages } from '@sveltejs/enhanced-img';
import svg from '@poppanator/sveltekit-svg';
import wasmPack from 'vite-plugin-wasm-pack';
import { defineConfig } from 'vite';
import { partytownVite } from '@qwik.dev/partytown/utils';
import path from 'path';
import { visualizer } from 'rollup-plugin-visualizer';

// Vitest only needs SvelteKit's resolver ($lib, $env, aliases). The other
// plugins build wasm, copy partytown files, or process images.
const isTest = !!process.env.VITEST;


export default defineConfig({
	plugins: isTest ? [sveltekit()] : [enhancedImages(), tailwindcss(), sveltekit(),
	// Bundle report only on demand: ANALYZE=1 npm run build
	...(process.env.ANALYZE
		? [visualizer({ open: true, filename: 'stats.html', gzipSize: true, brotliSize: true })]
		: []),
	partytownVite({
		dest: path.join(__dirname, "static", "~partytown")
	}), svg({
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
	}), wasmPack("./gpx-file-processor-wasm/")],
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
	optimizeDeps: {
		exclude: ['@wasm/gpx_file_processor_wasm']
	},
	build: {
		rollupOptions: {
			// external: ['maplibre-gl']
		}
	}
});
