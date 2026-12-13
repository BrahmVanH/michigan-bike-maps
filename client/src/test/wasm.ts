/**
 * Loads the built wasm package from static/wasm for Node-side tests.
 * static/wasm is a build artifact: run `npm run wasm` before `npm test`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface GpxWasm {
	reduce_compress_gpx(gpx: string): Uint8Array;
	reduce_compress_gpx_trimmed(gpx: string, trimStartM: number, trimEndM: number): Uint8Array;
	route_preview(gpx: string): Float64Array;
	decompress_gpx(bytes: Uint8Array): string;
	reduce_compress_gpx_with_stats(
		gpx: string,
		trimStartM: number,
		trimEndM: number
	): {
		data: Uint8Array;
		stats: {
			version: number;
			distanceM: number;
			elapsedS: number | null;
			movingS: number | null;
			pointCount: number;
		};
	};
}

let cached: GpxWasm | null = null;

export async function loadWasm(): Promise<GpxWasm> {
	if (cached) return cached;

	const dir = resolve('static/wasm');
	const js = resolve(dir, 'gpx_file_processor_wasm.js');
	if (!existsSync(js)) {
		throw new Error('static/wasm is missing. Run `npm run wasm` before running the tests.');
	}

	const mod = await import(/* @vite-ignore */ pathToFileURL(js).href);
	await mod.default({
		module_or_path: readFileSync(resolve(dir, 'gpx_file_processor_wasm_bg.wasm'))
	});
	cached = mod as GpxWasm;
	return cached;
}
