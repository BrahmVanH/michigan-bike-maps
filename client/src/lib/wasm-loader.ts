import { browser } from '$app/env';

let wasmModule: any = null;
let loading: Promise<any> | null = null;

/**
 * Loads and initialises the route processor (gpx-file-processor-wasm, built
 * with `wasm-pack --target web` into static/wasm). Resolves to the module's
 * exports; null during SSR. Concurrent callers share one load.
 *
 * Throws with the real reason when it can't load (blocked or missing
 * .wasm, no WebAssembly support, a chunk that won't download), so the
 * Sentry issue says what went wrong. A failed load can be retried.
 *
 * There used to be a fallback that injected /wasm/gpx_file_processor_wasm.js
 * as a script and looked for `window.wasm_bindgen`. That global only exists
 * in `--target no-modules` builds, so the fallback could never work, and it
 * replaced the real error with "WASM module not found in global scope".
 */
export async function loadWasmModule() {
	if (!browser) return null;
	if (wasmModule) return wasmModule;
	loading ??= (async () => {
		if (typeof WebAssembly === 'undefined') {
			throw new Error('Route processor failed to load: this browser has no WebAssembly support');
		}
		try {
			const pkg = await import('@wasm/gpx_file_processor_wasm.js');
			if (typeof pkg.default === 'function') await pkg.default();
			wasmModule = pkg;
			return pkg;
		} catch (error) {
			const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
			throw new Error(`Route processor failed to load: ${reason}`, { cause: error });
		}
	})().finally(() => {
		loading = null;
	});
	return loading;
}

/**
 * Safely processes a GPX string using the WASM module
 * @param gpxString The GPX data to process
 * @returns The processed GPX data
 */

export async function processGpx(gpxString: string) {
	const module = await loadWasmModule();
	if (!module) throw new Error('WASM module not loaded');

	try {
		if (typeof module.process_gpx_with_analytics === 'function') {
			return module.process_gpx_with_analytics(gpxString);
		} else {
			throw new Error('process_gpx_with_analytics function not found in WASM module');
		}
	} catch (error) {
		// console.error('Error processing GPX data:', error);
		throw new Error('Failed to process GPX data. Please check file format and try again.');
	}
}

/**
 * Safely reduces and compresses a GPX string using the WASM module
 * @param gpxString The GPX data to compress
 * @returns The compressed GPX data
 */
export async function reduceCompressGpx(gpxString: string) {
	const module = await loadWasmModule();
	if (!module) throw new Error('WASM module not loaded');

	try {
		if (typeof module.reduce_compress_gpx === 'function') {
			return module.reduce_compress_gpx(gpxString);
		} else {
			throw new Error('reduce_compress_gpx function not found in WASM module');
		}
	} catch (error) {
		console.error('Error compressing GPX data:', error);
		throw new Error('Failed to compress GPX data. Please check file format and try again.');
	}
}

/**
 * Reduces and compresses a GPX string after trimming metres off the start/end.
 * Throws with the reducer's own message (e.g. "Trimmed route is too short").
 */
export async function reduceCompressGpxTrimmed(
	gpxString: string,
	trimStartM: number,
	trimEndM: number
): Promise<Uint8Array<ArrayBuffer>> {
	const module = await loadWasmModule();
	if (!module?.reduce_compress_gpx_trimmed) throw new Error('Route processor not available');
	try {
		return module.reduce_compress_gpx_trimmed(gpxString, trimStartM, trimEndM);
	} catch (error) {
		throw new Error(typeof error === 'string' ? error : 'Failed to process GPX data.');
	}
}

/** Ride stats from the original file, as `reduce_compress_gpx_with_stats` returns them. */
export interface RideStats {
	version: number;
	distanceM: number;
	elapsedS: number | null;
	movingS: number | null;
	pointCount: number;
}

/**
 * Like reduceCompressGpxTrimmed, plus ride stats (duration, moving time)
 * from the original timed points that survive trimming. `stats` is null if
 * the loaded wasm build predates the function (a cached older copy).
 */
export async function reduceCompressGpxWithStats(
	gpxString: string,
	trimStartM: number,
	trimEndM: number
): Promise<{ data: Uint8Array<ArrayBuffer>; stats: RideStats | null }> {
	const module = await loadWasmModule();
	if (!module?.reduce_compress_gpx_with_stats) {
		return { data: await reduceCompressGpxTrimmed(gpxString, trimStartM, trimEndM), stats: null };
	}
	try {
		const { data, stats } = module.reduce_compress_gpx_with_stats(gpxString, trimStartM, trimEndM);
		return { data, stats: stats ?? null };
	} catch (error) {
		throw new Error(typeof error === 'string' ? error : 'Failed to process GPX data.');
	}
}

/** Flat [lat, lon, distM, ...] route geometry for the upload preview. */
export async function routePreview(gpxString: string): Promise<Float64Array> {
	const module = await loadWasmModule();
	if (!module?.route_preview) throw new Error('Route processor not available');
	try {
		return module.route_preview(gpxString);
	} catch (error) {
		throw new Error(typeof error === 'string' ? error : 'Failed to read GPX route.');
	}
}

/** Decompresses gzipped GPX bytes produced by the reducer back to XML. */
export async function decompressGpx(bytes: Uint8Array): Promise<string> {
	const module = await loadWasmModule();
	if (!module?.decompress_gpx) throw new Error('Route processor not available');
	return module.decompress_gpx(bytes);
}

/**
 * Safely converts GeoTIFF to Jpeg using the WASM module
 * @param src The GeoTIFF data to compress
 * @returns The Jpeg buffer of the GeoTiff data
 */
// export async function getJpegFromGeoTiff(tiff: ArrayBuffer): Promise<Uint8Array> {
//   const module = await loadWasmModule();
//   if (!module) throw new Error('WASM module not loaded');

//   console.log("tiff: ", tiff);

//   try {
//     if (typeof module.convert_geotiff_to_jpeg_buffer === 'function') {
//       return module.convert_geotiff_to_jpeg_buffer(tiff);
//     } else {
//       throw new Error('convert_geotiff_to_jpeg_buffer function not found in WASM module');
//     }
//   } catch (error) {
//     console.error('Error converting GeoTIFF data:', error);
//     throw new Error('Failed to convert GeoTIFF data. Please check file format and try again.');
//   }
// }
