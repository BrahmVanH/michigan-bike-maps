/**
 * Props shared by both map renderers: the Leaflet map (index.svelte) and the
 * MapLibre map (MapLibreMap.svelte). The page picks one at runtime and passes
 * the same props to either, so keep both components in step with this type.
 */
export interface RouteMapProps {
	/** GPX strings to draw. Append-only: new entries are drawn as they arrive. */
	routes: string[];
	/**
	 * Index of the route to fly to (the visitor's own upload). With no focus
	 * the map fits all routes once `settled` is true.
	 */
	focus?: number | null;
	/** False while routes are still downloading; fit-all waits for true. */
	settled?: boolean;
	/**
	 * MapLibre only: called if the map can't start or loses its WebGL context
	 * for good, so the page can swap in the Leaflet map. Leaflet ignores it.
	 */
	onfail?: (reason: string) => void;
	/**
	 * MapLibre only: reports the slow-GPU state (see mapPerformance.ts) for
	 * the dev-only renderer badge. Leaflet ignores it.
	 */
	onperf?: (info: MapPerfInfo) => void;
}

export interface MapPerfInfo {
	tier: 'full' | 'reduced';
	/** Pixel ratio the map renders at. */
	pixelRatio: number;
	/** Median frame rate of the last measured window, if any. */
	fps: number | null;
	/** Still timing frames (it stops a minute after load). */
	monitoring: boolean;
}

/** Which component renders the main map. */
export type MapRenderer = 'maplibre' | 'leaflet';
