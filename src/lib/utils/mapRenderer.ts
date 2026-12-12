import type { MapRenderer } from '#lib/components/map/types.ts';

/** Session-storage key set when the MapLibre map failed in this tab. */
const FAILED_KEY = 'mbm:maplibre-failed';

/** Why chooseMapRenderer picked what it did. Shown in the dev-only renderer badge. */
export type MapRendererReason =
	| 'ssr'
	| 'forced'
	| 'previous-failure'
	| 'hardware-webgl2'
	| 'no-hardware-webgl2'
	| 'error';

type DetectOptions = {
	search?: string;
	createCanvas?: () => HTMLCanvasElement;
	storage?: Pick<Storage, 'getItem'>;
};

/**
 * Picks the main-map renderer for this browser. MapLibre needs a hardware
 * WebGL2 context; anything else gets the Leaflet map.
 */
export function detectMapRenderer(opts: DetectOptions = {}): MapRenderer {
	return chooseMapRenderer(opts).renderer;
}

/** detectMapRenderer, plus the reason for the choice. */
export function chooseMapRenderer(opts: DetectOptions = {}): {
	renderer: MapRenderer;
	reason: MapRendererReason;
} {
	if (typeof document === 'undefined') return { renderer: 'leaflet', reason: 'ssr' };

	try {
		// Manual override for testing and support: ?map=leaflet or ?map=maplibre.
		const search = opts.search ?? location.search;
		const forced = new URLSearchParams(search).get('map');
		if (forced === 'leaflet' || forced === 'maplibre')
			return { renderer: forced, reason: 'forced' };

		if (previouslyFailed(opts.storage)) return { renderer: 'leaflet', reason: 'previous-failure' };

		// WebGPU check goes here once MapLibre ships a WebGPU backend (it's
		// webgl2-only as of maplibre-gl 6.22).

		return probeHardwareWebGL2(opts.createCanvas)
			? { renderer: 'maplibre', reason: 'hardware-webgl2' }
			: { renderer: 'leaflet', reason: 'no-hardware-webgl2' };
	} catch {
		return { renderer: 'leaflet', reason: 'error' };
	}
}

/** Whether this browser gives out a hardware WebGL2 context. Never throws. */
export function hasHardwareWebGL2(createCanvas?: () => HTMLCanvasElement): boolean {
	if (typeof document === 'undefined') return false;
	try {
		return probeHardwareWebGL2(createCanvas);
	} catch {
		return false;
	}
}

function probeHardwareWebGL2(createCanvas?: () => HTMLCanvasElement): boolean {
	const canvas = createCanvas ? createCanvas() : document.createElement('canvas');
	// failIfMajorPerformanceCaveat rejects software rendering (SwiftShader
	// and friends), where Leaflet's canvas renderer is the faster choice.
	const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
	if (!gl) return false;
	// Browsers cap live WebGL contexts, so hand this probe back right away
	// rather than waiting for garbage collection.
	gl.getExtension('WEBGL_lose_context')?.loseContext();
	return true;
}

/**
 * Records that MapLibre failed, so the rest of this session goes straight to
 * Leaflet instead of making the visitor watch it fail again.
 */
export function rememberMapLibreFailure(storage?: Pick<Storage, 'setItem'>): void {
	try {
		(storage ?? sessionStorage).setItem(FAILED_KEY, '1');
	} catch {
		// Storage can be blocked (privacy modes). Nothing else to do.
	}
}

function previouslyFailed(storage?: Pick<Storage, 'getItem'>): boolean {
	try {
		return (storage ?? sessionStorage).getItem(FAILED_KEY) === '1';
	} catch {
		// Blocked storage means no failure was recorded.
		return false;
	}
}
