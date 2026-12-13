<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		AttributionControl,
		Map as MapLibreMap,
		NavigationControl,
		setWorkerUrl,
		type ErrorEvent as MapErrorEvent,
		type GeoJSONSource,
		type MapMouseEvent,
		type TransformStyleFunction
	} from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	// MapLibre finds its worker next to its own module by default. Vite bundles
	// that module into a chunk and doesn't copy the worker, so hand it the
	// worker's URL explicitly. `?url` makes Vite emit the file as an asset.
	import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import type { Feature, FeatureCollection, LineString, Position } from 'geojson';

	import { dev } from '$app/env';
	import { PUBLIC_MAP_TILER_API_KEY } from '$app/env/public';
	import {
		initialMapCenter,
		lightMapThemes,
		MapThemeOptions,
		RouteThemeOptions
	} from '@/config/map';
	import { themePrefs } from '#lib/themePrefs.svelte.ts';
	import { getGpxRouteAndCenterFromString } from '@/utils/routeParse';
	import {
		baseStyleFor,
		routeColorExpression,
		type LineLayerSpecification as LineLayer
	} from '@/utils/maplibreStyle';
	import {
		mergeBounds,
		ROUTE_FADE_MS,
		ROUTE_LINE_WIDTH,
		routeBounds,
		routeToSegments,
		toFeatureCollection,
		type LngLatBox,
		type RouteSegmentProps
	} from '@/utils/maplibreRoutes';
	import type { RouteMapProps } from './types';
	import RoutePopover from './RoutePopover.svelte';
	import { RouteHover } from './routeHover.svelte';
	import { nearestPointOnRoute } from '#lib/utils/routeHover.ts';
	import {
		FrameMonitor,
		MONITOR_MS,
		REDUCED_PIXEL_RATIO,
		actionFor,
		readDeviceHints,
		startupTier,
		type PerfTier
	} from '@/utils/mapPerformance';

	setWorkerUrl(maplibreWorkerUrl);

	let {
		routes,
		routeInfo = [],
		focus = null,
		settled = true,
		onfail,
		onperf
	}: RouteMapProps = $props();

	type Segments = Feature<LineString, RouteSegmentProps>[];

	const baseStyle = (theme: MapThemeOptions) => baseStyleFor(theme, PUBLIC_MAP_TILER_API_KEY);
	const routeColor = routeColorExpression;

	const ROUTES_ID = 'routes';
	const FOCUS_ID = 'focus-route';
	/** Longest gap between `routes` source updates while a feed streams in. */
	const FLUSH_MS = 500;
	/** How often to retry an update while a new style is still loading. */
	const RETRY_MS = 100;
	/** Routes parsed between pauses that let the browser paint and take input. */
	const YIELD_EVERY = 4;
	/** A lost WebGL context that isn't back by then counts as a failure. */
	const CONTEXT_RESTORE_MS = 3000;
	/** Error messages that point at the GPU rather than a tile or style fetch. */
	const GL_ERROR = /webgl|context|shader|framebuffer|gpu/i;

	let map: MapLibreMap | undefined;
	let mapElement: HTMLElement;
	// Base map the current style was built from
	let shownMapTheme: MapThemeOptions = untrack(() => themePrefs.mapTheme);
	// Theme the route layers are coloured for. Plain variable because it's read
	// from MapLibre callbacks, not the template.
	let routeTheme: RouteThemeOptions = untrack(() => themePrefs.routeTheme);
	let introDone = $state(false);

	const segments: Segments[] = []; // index matches `routes`
	const bounds: (LngLatBox | null)[] = []; // index matches `routes`
	// Full-resolution route lines for placing the popover, index matches `routes`
	const lines: Position[][][] = [];
	let drawnCount = 0; // routes claimed for drawing (set before the async work)
	let drawing = false;
	/** Index currently drawn in the focus layer instead of the main one. */
	let shownFocus: number | null = null;
	/** The focused route was just drawn, so it should fade in. */
	let fadeIndex: number | null = null;
	let lastFramedFocus: number | null = null;
	let fittedAll = false;

	// Source updates that haven't reached MapLibre yet
	let routesDirty = false;
	let focusDirty = false;
	let focusFadePending = false;
	let lastFlush = 0;
	let flushTimer: ReturnType<typeof setTimeout> | null = null;

	let reducedMotion = false;
	let loaded = false;
	let failed = false;
	let destroyed = false;
	let contextTimer: ReturnType<typeof setTimeout> | null = null;

	// Slow-GPU handling, see mapPerformance.ts. `?perf=reduced` starts in the
	// reduced tier; in dev, `?perf=slow` pretends frames take 5x as long, to
	// try the reduce and fallback steps on a fast machine.
	const perfParam = new URLSearchParams(location.search).get('perf');
	let perfTier: PerfTier = perfParam === 'reduced' ? 'reduced' : startupTier(readDeviceHints());
	const frameScale = dev && perfParam === 'slow' ? 5 : 1;
	const frames = new FrameMonitor();
	let lastRenderAt = 0;
	let monitorUntil = 0;

	const timers: ReturnType<typeof setTimeout>[] = [];
	const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));

	/** How far from the pointer (px) a route still counts as hovered. Lines are 3.5 px wide. */
	const HOVER_PX = 6;
	let mapWidth = $state(0);
	let pickFrame: number | null = null;
	let lastPointer: { x: number; y: number } | null = null;

	const hover = new RouteHover({
		gpx: (i) => routes[i],
		info: (i) => routeInfo[i],
		locate(i) {
			if (!map || !lines[i]) return null;
			const c = map.getCenter();
			const b = map.getBounds();
			const p = nearestPointOnRoute(lines[i], [c.lng, c.lat], [
				[b.getWest(), b.getSouth()],
				[b.getEast(), b.getNorth()]
			]);
			if (!p) return null;
			const { x, y } = map.project(p);
			const el = map.getContainer();
			if (x < 0 || y < 0 || x > el.clientWidth || y > el.clientHeight) return null;
			return { x, y };
		}
	});

	/** Route index under a container point, or null. Prefers the one already hovered. */
	function routeAt(x: number, y: number): number | null {
		if (!map) return null;
		const layers = [FOCUS_ID, ROUTES_ID].filter((id) => map!.getLayer(id));
		if (layers.length === 0) return null;
		const hits = map.queryRenderedFeatures(
			[
				[x - HOVER_PX, y - HOVER_PX],
				[x + HOVER_PX, y + HOVER_PX]
			],
			{ layers }
		);
		let first: number | null = null;
		for (const f of hits) {
			const r = f.properties?.r;
			if (typeof r !== 'number') continue;
			if (r === hover.index) return r;
			first ??= r;
		}
		return first;
	}

	function pickAt(x: number, y: number): number | null {
		const r = routeAt(x, y);
		if (r !== null) hover.show(r);
		else hover.hideSoon();
		if (map && !map.isMoving()) map.getCanvas().style.cursor = r !== null ? 'pointer' : '';
		return r;
	}

	// queryRenderedFeatures once per frame at most
	function onMouseMove(e: MapMouseEvent) {
		lastPointer = { x: e.point.x, y: e.point.y };
		if (pickFrame !== null) return;
		pickFrame = requestAnimationFrame(() => {
			pickFrame = null;
			if (lastPointer) pickAt(lastPointer.x, lastPointer.y);
		});
	}

	function onMouseOut() {
		lastPointer = null;
		hover.hideSoon();
		if (map) map.getCanvas().style.cursor = '';
	}

	/** Touch has no hover: a tap on a route pins it, a tap elsewhere closes it. */
	function onClick(e: MapMouseEvent) {
		const r = routeAt(e.point.x, e.point.y);
		if (r !== null) hover.pin(r);
		else hover.hideNow();
	}

	function onMove() {
		hover.scheduleUpdate();
	}

	function onResize() {
		if (map) mapWidth = map.getContainer().clientWidth;
		hover.scheduleUpdate();
	}

	onMount(() => {
		reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
		initMap();

		const zoomEl = mapElement.querySelector('.maplibregl-ctrl-top-left .maplibregl-ctrl-group');
		const attrEl = mapElement.querySelector('.maplibregl-ctrl-attrib');
		zoomEl?.classList.add('intro-control');
		attrEl?.classList.add('intro-control');

		later(() => attrEl?.classList.add('active'), 9000);
		later(() => zoomEl?.classList.add('active'), 6000);
		later(() => mapElement.classList.add('active'), 200);
		// Short pause so the base map is visible before routes appear
		later(() => (introDone = true), focus === null ? 800 : 3000);

		return () => {
			destroyed = true;
			timers.forEach(clearTimeout);
			if (flushTimer) clearTimeout(flushTimer);
			if (contextTimer) clearTimeout(contextTimer);
			if (pickFrame !== null) cancelAnimationFrame(pickFrame);
			hover.destroy();
			if (map) {
				map.off('load', onLoad);
				map.off('render', onRender);
				map.off('error', onError);
				map.off('webglcontextlost', onContextLost);
				map.off('webglcontextrestored', onContextRestored);
				map.off('mousemove', onMouseMove);
				map.off('mouseout', onMouseOut);
				map.off('click', onClick);
				map.off('move', onMove);
				map.off('resize', onResize);
				map.remove();
			}
		};
	});

	$effect(() => {
		// Track both so new routes and a new focus each trigger a pass
		void routes.length;
		void focus;
		void settled;
		if (introDone) drawPending();
	});

	function initMap() {
		try {
			map = new MapLibreMap({
				container: mapElement,
				style: baseStyle(shownMapTheme),
				transformStyle: withRouteLayers,
				center: [initialMapCenter.lng, initialMapCenter.lat],
				zoom: 16,
				attributionControl: false,
				// Undefined means the screen's own ratio
				pixelRatio:
					perfTier === 'reduced' ? Math.min(devicePixelRatio, REDUCED_PIXEL_RATIO) : undefined
			});
		} catch (err) {
			console.error('Could not create map', err);
			fail(`MapLibre could not start: ${err instanceof Error ? err.message : err}`);
			return;
		}

		map.addControl(new NavigationControl({ showCompass: false }), 'top-left');
		// Expanded like the Leaflet one, rather than collapsing to an icon on small screens
		map.addControl(new AttributionControl({ compact: false }), 'bottom-right');

		map.on('load', onLoad);
		map.on('render', onRender);
		map.on('error', onError);
		map.on('webglcontextlost', onContextLost);
		map.on('webglcontextrestored', onContextRestored);
		map.on('mousemove', onMouseMove);
		map.on('mouseout', onMouseOut);
		map.on('click', onClick);
		map.on('move', onMove);
		map.on('resize', onResize);
		mapWidth = map.getContainer().clientWidth;
	}

	function fail(reason: string) {
		if (failed || destroyed) return;
		failed = true;
		onfail?.(reason);
	}

	function onLoad() {
		loaded = true;
		// The intro flight to the routes gives the first frames to measure
		monitorUntil = performance.now() + MONITOR_MS;
		reportPerf();
	}

	/** Times frames for the first minute and steps down if the GPU can't keep up. */
	function onRender() {
		const now = performance.now();
		const delta = now - lastRenderAt;
		lastRenderAt = now;
		if (!loaded || failed || now > monitorUntil) {
			if (monitorUntil && now > monitorUntil) {
				monitorUntil = 0;
				reportPerf();
			}
			return;
		}
		const verdict = frames.record(delta * frameScale);
		if (!verdict || !map) return;

		const action = actionFor(verdict, { tier: perfTier, devicePixelRatio });
		if (action === 'reduce') {
			perfTier = 'reduced';
			map.setPixelRatio(REDUCED_PIXEL_RATIO);
			// Frames at the old ratio say nothing about the new one
			frames.reset();
		} else if (action === 'fallback') {
			const fps = frames.lastMedianMs ? Math.round(1000 / frames.lastMedianMs) : 0;
			fail(`GPU too slow: about ${fps} fps at pixel ratio ${REDUCED_PIXEL_RATIO}`);
		}
		reportPerf();
	}

	function reportPerf() {
		if (!onperf || !map) return;
		const median = frames.lastMedianMs;
		onperf({
			tier: perfTier,
			pixelRatio: map.getPixelRatio(),
			// Under ?perf=slow this is the simulated rate, which is what drove the decision
			fps: median ? Math.round(1000 / median) : null,
			monitoring: monitorUntil > 0
		});
	}

	function onError(e: MapErrorEvent & { sourceId?: string; tile?: unknown }) {
		// With a listener attached MapLibre no longer logs errors itself
		console.error(e.error);
		// Once the map has drawn, an error is a missing tile or similar, and the
		// map is still usable. Tile and source errors never mean the GPU failed.
		if (loaded || e.sourceId !== undefined || e.tile !== undefined) return;
		const message = e.error?.message ?? '';
		if (GL_ERROR.test(message)) fail(`MapLibre error before first load: ${message}`);
	}

	function onContextLost() {
		if (contextTimer) clearTimeout(contextTimer);
		contextTimer = setTimeout(() => fail('WebGL context lost'), CONTEXT_RESTORE_MS);
	}

	function onContextRestored() {
		if (contextTimer) clearTimeout(contextTimer);
		contextTimer = null;
	}

	// Follow the theme selector (and the choices saved from a past visit)
	$effect(() => {
		const theme = themePrefs.mapTheme;
		untrack(() => setMapTheme(theme));
	});
	$effect(() => {
		const theme = themePrefs.routeTheme;
		untrack(() => setRouteTheme(theme));
	});

	async function drawPending() {
		if (drawing || !map) return;
		drawing = true;
		try {
			let sinceYield = 0;
			while (drawnCount < routes.length && !destroyed) {
				const index = drawnCount++;
				await drawRoute(index);
				syncFocus();
				// Parsing a big feed in one go would freeze the page
				if (++sinceYield >= YIELD_EVERY) {
					sinceYield = 0;
					await new Promise((r) => setTimeout(r));
				}
			}
		} finally {
			drawing = false;
		}
		if (destroyed) return;
		syncFocus();
		frame();
	}

	async function drawRoute(index: number) {
		try {
			const { routeFeature } = await getGpxRouteAndCenterFromString(routes[index]);
			const routeSegments = routeToSegments(routeFeature);
			// Tags each piece with its route so a hover can find it
			for (const s of routeSegments) s.properties.r = index;
			segments[index] = routeSegments;
			bounds[index] = routeBounds(routeFeature);
			lines[index] = [routeFeature.geometry.coordinates];
		} catch (err) {
			console.error('Could not draw route', err);
			return;
		}
		// Only the visitor's own route fades in; bulk routes appear at once
		if (index === focus) {
			if (!reducedMotion) fadeIndex = index;
		} else {
			routesDirty = true;
			scheduleFlush();
		}
	}

	/** Moves the focused route into its own layer once it's drawn. */
	function syncFocus() {
		const target = focus !== null && segments[focus] ? focus : null;
		if (target === shownFocus) return;
		shownFocus = target;
		focusFadePending = target !== null && target === fadeIndex;
		fadeIndex = null;
		// Both change together so the route isn't drawn twice or missing
		routesDirty = true;
		focusDirty = true;
		flush();
	}

	/** Every drawn route except the focused one. */
	function buildRoutesData(): FeatureCollection<LineString, RouteSegmentProps> {
		const features: Segments = [];
		for (let i = 0; i < segments.length; i++) {
			const route = segments[i];
			if (!route || i === shownFocus) continue;
			// Plain loop: spreading a 50k-item array into push() can overflow the stack
			for (const segment of route) features.push(segment);
		}
		return toFeatureCollection(features);
	}

	function buildFocusData(): FeatureCollection<LineString, RouteSegmentProps> {
		return toFeatureCollection(shownFocus !== null ? segments[shownFocus] : []);
	}

	function scheduleFlush(delay?: number) {
		if (flushTimer || destroyed) return;
		const wait = delay ?? Math.max(0, lastFlush + FLUSH_MS - performance.now());
		flushTimer = setTimeout(() => {
			flushTimer = null;
			flush();
		}, wait);
	}

	/** Pushes pending data to the sources. Retries while a style swap is still loading them. */
	function flush() {
		if (!map || destroyed) return;
		if (routesDirty) {
			const source = map.getSource<GeoJSONSource>(ROUTES_ID);
			if (source) {
				routesDirty = false;
				lastFlush = performance.now();
				source.setData(buildRoutesData()).catch((err) => console.error(err));
			}
		}
		if (focusDirty) pushFocus();
		if (routesDirty || focusDirty) scheduleFlush(RETRY_MS);
	}

	function pushFocus() {
		const source = map?.getSource<GeoJSONSource>(FOCUS_ID);
		if (!map || !source || !map.getLayer(FOCUS_ID)) return;
		focusDirty = false;
		if (!focusFadePending) {
			setFocusOpacity(1, 0);
			source.setData(buildFocusData()).catch((err) => console.error(err));
			return;
		}
		focusFadePending = false;
		setFocusOpacity(0, 0);
		source
			.setData(buildFocusData())
			.then(() => {
				if (destroyed || !map) return;
				// The fade only runs if a frame has drawn the route at 0 first
				map.once('render', () => setFocusOpacity(1, ROUTE_FADE_MS));
				map.triggerRepaint();
			})
			.catch((err) => console.error(err));
	}

	function setFocusOpacity(opacity: number, duration: number) {
		// Can run mid-style-swap, when the layer doesn't exist yet
		if (!map?.getLayer(FOCUS_ID)) return;
		map.setPaintProperty(FOCUS_ID, 'line-opacity-transition', { duration, delay: 0 });
		map.setPaintProperty(FOCUS_ID, 'line-opacity', opacity);
	}

	/** Fly to the focused route once it's drawn, otherwise fit everything. */
	function frame() {
		if (!map) return;
		if (focus !== null && bounds[focus]) {
			if (lastFramedFocus === focus) return;
			lastFramedFocus = focus;
			map.fitBounds(bounds[focus], { padding: 48, maxZoom: 13 });
			return;
		}
		if (focus !== null) return;
		if (!settled || fittedAll) return;
		fittedAll = true;
		let all: LngLatBox | null = null;
		for (const box of bounds) all = mergeBounds(all, box ?? null);
		if (all) map.fitBounds(all, { padding: 32, maxZoom: 12 });
	}

	function routeLayer(id: string): LineLayer {
		return {
			id,
			type: 'line',
			source: id,
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: {
				'line-color': routeColor(routeTheme),
				'line-width': ROUTE_LINE_WIDTH,
				'line-opacity': 1
			}
		};
	}

	/**
	 * Adds the two route sources and layers to every base style, built from the
	 * segments already parsed, so a theme change doesn't re-parse any GPX.
	 */
	const withRouteLayers: TransformStyleFunction = (_previous, next) => {
		// The new style carries the latest data, so nothing is left to push
		routesDirty = false;
		focusDirty = false;
		focusFadePending = false;
		return {
			...next,
			sources: {
				...next.sources,
				[ROUTES_ID]: { type: 'geojson', data: buildRoutesData() },
				[FOCUS_ID]: { type: 'geojson', data: buildFocusData() }
			},
			layers: [...next.layers, routeLayer(ROUTES_ID), routeLayer(FOCUS_ID)]
		};
	};

	function setMapTheme(theme: MapThemeOptions) {
		if (!map || theme === shownMapTheme) return;
		shownMapTheme = theme;
		// The new style's route layers are built with this, so pick up a route
		// colour change that comes with the base map change
		routeTheme = themePrefs.routeTheme;
		// No diff: diffing would deep-compare every route coordinate in the old
		// and new styles. A clean load just re-indexes the route data.
		map.setStyle(baseStyle(theme), {
			diff: false,
			transformStyle: withRouteLayers
		});
	}

	/** Recolours the routes. A no-op mid-swap; the new style already has the colours. */
	function setRouteTheme(theme: RouteThemeOptions) {
		if (!map || theme === routeTheme) return;
		routeTheme = theme;
		const color = routeColor(theme);
		for (const id of [ROUTES_ID, FOCUS_ID]) {
			if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', color);
		}
	}
</script>

<div class="map-shell" class:light={lightMapThemes.has(themePrefs.mapTheme)}>
	<div bind:this={mapElement} class="map"></div>
	{#if hover.summary}
		<RoutePopover
			x={hover.x}
			y={hover.y}
			{mapWidth}
			summary={hover.summary}
			pinned={hover.pinned}
			onclose={() => hover.hideNow()}
			onhold={() => hover.hold()}
			onrelease={() => hover.release()}
			onpin={() => hover.pinCurrent()}
		/>
	{/if}
</div>

<style>
	/* Fill whatever box the parent gives us (the page makes it the viewport) */
	.map-shell {
		position: relative;
		width: 100%;
		height: 100%;
	}

	/* Beats .maplibregl-map's position: relative on specificity */
	.map {
		position: absolute;
		inset: 0;
		z-index: 500;
		background-color: #000000;
	}

	.map-shell :global(.intro-control) {
		opacity: 0;
		transition:
			opacity 1s ease-in-out,
			transform 5s ease-out;
		transform: translateY(-20px);
	}

	/* Slide the controls into place as they fade in, as on the Leaflet map */
	.map-shell :global(.intro-control.active) {
		opacity: 1;
		transform: none;
	}

	.map-shell :global(.maplibregl-ctrl-attrib) {
		background-color: transparent;
		color: white;
	}

	.map-shell :global(.maplibregl-ctrl-attrib a) {
		color: white;
	}

	/* White text disappears on a light base map */
	.map-shell.light :global(.maplibregl-ctrl-attrib),
	.map-shell.light :global(.maplibregl-ctrl-attrib a) {
		color: #333;
	}
	.map-shell.light :global(.maplibregl-ctrl-attrib) {
		background-color: rgba(255, 255, 255, 0.6);
	}
</style>
