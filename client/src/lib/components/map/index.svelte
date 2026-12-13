<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		canvas as createCanvas,
		map as mapConstructor,
		tileLayer as tileLayerL,
		type Map,
		type Layer as LayerL,
		LatLng,
		FeatureGroup,
		DomEvent
	} from 'leaflet';

	import { createGpxRouteGroup, getGpxRouteAndCenterFromString } from '#lib/utils/geojson.ts';

	import {
		initialMapCenter,
		lightMapThemes,
		mapThemeOptions,
		MapThemeOptions,
		RouteThemeOptions
	} from '@/config/map';
	import { themePrefs } from '#lib/themePrefs.svelte.ts';
	import { createNewMapTilerLayer } from '@/utils/maptiler';
	import type { RouteMapProps } from './types';
	import type { Position } from 'geojson';
	import RoutePopover from './RoutePopover.svelte';
	import { RouteHover } from './routeHover.svelte';
	import { nearestPointOnRoute } from '#lib/utils/routeHover.ts';

	// Props are documented on RouteMapProps. `onfail` is accepted and ignored:
	// it's how the MapLibre map asks the page to swap in this one.
	let { routes, routeInfo = [], focus = null, settled = true }: RouteMapProps = $props();

	let map: Map;
	let mapElement: HTMLElement;
	// Themes currently on the map; the effects below apply changes from themePrefs
	let shownMapTheme: MapThemeOptions = untrack(() => themePrefs.mapTheme);
	let routeTheme: RouteThemeOptions = untrack(() => themePrefs.routeTheme);
	let currentMaptilerLayer: LayerL | null = null;
	let routeLayers: FeatureGroup<any>[] = []; // index matches `routes`
	let drawnCount = 0; // routes claimed for drawing (set before the async work)
	let drawing = false;
	let introDone = $state(false);
	let lastFramedFocus: number | null = null;
	let fittedAll = false;

	const timers: ReturnType<typeof setTimeout>[] = [];
	const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));

	// Full-resolution route lines for placing the popover, index matches `routes`
	const lines: Position[][][] = [];
	let mapWidth = $state(0);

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
			const { x, y } = map.latLngToContainerPoint([p[1], p[0]]);
			const size = map.getSize();
			if (x < 0 || y < 0 || x > size.x || y > size.y) return null;
			return { x, y };
		}
	});

	onMount(() => {
		initMap();
		mapElement.offsetHeight;
		const mapControlZoomEl = document.querySelector('.leaflet-control-zoom');
		const mapControlAttrEl = document.querySelector('.leaflet-control-attribution');

		later(() => mapControlAttrEl?.classList.add('active'), 9000);
		later(() => mapControlZoomEl?.classList.add('active'), 6000);
		later(() => mapElement.classList.add('active'), 200);
		// Short pause so the base map is visible before routes appear
		later(() => (introDone = true), focus === null ? 800 : 3000);
		mapElement.classList.add('active');

		return () => {
			timers.forEach(clearTimeout);
			hover.destroy();
			map?.remove();
		};
	});

	$effect(() => {
		// Track both so new routes and a new focus each trigger a pass
		void routes.length;
		void focus;
		void settled;
		if (introDone) drawPending();
	});

	// Follow the theme selector (and the choices saved from a past visit)
	$effect(() => {
		const theme = themePrefs.mapTheme;
		untrack(() => {
			if (!map || theme === shownMapTheme) return;
			shownMapTheme = theme;
			setMapTheme(theme);
		});
	});
	$effect(() => {
		const theme = themePrefs.routeTheme;
		untrack(() => {
			if (!map || theme === routeTheme) return;
			routeTheme = theme;
			setGpxRouteStyle();
		});
	});

	async function drawPending() {
		if (drawing) return;
		drawing = true;
		try {
			while (drawnCount < routes.length) {
				const index = drawnCount++;
				// Only the visitor's own route fades in; bulk routes appear at once
				await drawRoute(index, index === focus);
			}
		} finally {
			drawing = false;
		}
		frame();
	}

	/** Fly to the focused route once it's drawn, otherwise fit everything. */
	function frame() {
		if (focus !== null && routeLayers[focus]) {
			if (lastFramedFocus === focus) return;
			lastFramedFocus = focus;
			map.flyToBounds(routeLayers[focus].getBounds(), { padding: [48, 48], maxZoom: 14 });
			return;
		}
		if (focus !== null) return;
		if (!settled || fittedAll) return;
		fittedAll = true;
		const bounds = routeLayers
			.filter(Boolean)
			.reduce<ReturnType<
				FeatureGroup['getBounds']
			> | null>((acc, layer) => (acc ? acc.extend(layer.getBounds()) : layer.getBounds()), null);
		if (bounds?.isValid()) map.flyToBounds(bounds, { padding: [32, 32], maxZoom: 13 });
	}

	async function drawRoute(index: number, fadeIn: boolean) {
		try {
			const { routeFeature } = await getGpxRouteAndCenterFromString(routes[index]);
			const group = createGpxRouteGroup(routeFeature, fadeIn, routeTheme);
			lines[index] = [routeFeature.geometry.coordinates];
			group.on('mouseover', () => hover.show(index));
			group.on('mouseout', () => hover.hideSoon());
			// Touch has no hover: a tap (or click) pins it, a tap elsewhere (the
			// map's click handler) closes it. Path clicks bubble to the map unless stopped.
			group.on('click', (e) => {
				DomEvent.stopPropagation(e);
				hover.pin(index);
			});
			group.addTo(map);
			routeLayers[index] = group;
		} catch (err) {
			console.error('Could not draw route', err);
		}
	}

	async function setMapTheme(theme: MapThemeOptions) {
		if (currentMaptilerLayer) {
			map.removeLayer(currentMaptilerLayer);
			currentMaptilerLayer = null;
		}
		const maptilerStyle = mapThemeOptions[theme];
		// Topo Dark has no MapTiler style; it is OpenTopoMap rasters
		if (!maptilerStyle) {
			setMapToDefault(map);
			return;
		}

		const layer = createNewMapTilerLayer(maptilerStyle);

		layer.addTo(map);
		currentMaptilerLayer = layer;
	}

	function setMapToDefault(map: Map) {
		const defaultTileUrl = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';

		const topoLayer = tileLayerL(defaultTileUrl, {
			maxZoom: 20,

			attribution:
				'Map data: © OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap (CC-BY-SA)',
			className: 'leaflet-tile-container'
		});

		topoLayer.addTo(map);
		currentMaptilerLayer = topoLayer;
	}

	/** Redraws every route in the current route colours, without moving the map. */
	async function setGpxRouteStyle() {
		routeLayers.forEach((layer) => layer && map.removeLayer(layer));
		routeLayers = [];
		for (let i = 0; i < drawnCount; i++) {
			await drawRoute(i, false);
		}
	}

	function initMap() {
		try {
			map = mapConstructor(mapElement, {
				// tolerance: how far (px) from a 3.5 px line a hover still counts
				renderer: createCanvas({ padding: 0.5, tolerance: 6 })
			}).setView([initialMapCenter.lat, initialMapCenter.lng], 17);

			map.on('move', () => hover.scheduleUpdate());
			map.on('click', () => hover.hideNow());
			map.on('resize', () => {
				mapWidth = map.getSize().x;
				hover.scheduleUpdate();
			});
			mapWidth = map.getSize().x;

			setMapTheme(shownMapTheme);
		} catch (err) {
			console.error('Could not create map', err);
		}
	}

	function resizeMap() {
		if (map) map.invalidateSize();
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

<svelte:window on:resize={resizeMap} />

<style>
	/* Fill whatever box the parent gives us (the page makes it the viewport) */
	.map-shell {
		position: relative;
		width: 100%;
		height: 100%;
	}

	.map {
		position: absolute;
		inset: 0;
		z-index: 500;
	}

	/* These globals ensure the black background shows up */
	:global(.leaflet-container) {
		background-color: #000000 !important;
		z-index: 500;
	}

	:global(.leaflet-control-container .leaflet-pane) {
		background-color: #000000;
		z-index: 500;
	}

	/* Makes sure the canvas background is also black */
	:global(.leaflet-canvas-layer) {
		background-color: #000000;
		z-index: 500;
	}

	:global(.leaflet-tile-container) {
		filter: grayscale(100%) invert(100%);
	}

	:global(.leaflet-control-zoom) {
		opacity: 0;
		transition:
			opacity 1s ease-in-out,
			transform 5s ease-out;
		transform: translateY(-20px);
		z-index: 500;
	}

	:global(.leaflet-control-attribution) {
		opacity: 0;
		transition:
			opacity 1s ease-in-out,
			transform 5s ease-out;
		transform: translateY(-20px);
		background-color: transparent !important;
		color: white !important;
	}

	/* Slide the controls into place as they fade in. Without resetting the
	   transform they stayed 20px high and the zoom control was clipped. */
	:global(.leaflet-control-zoom.active),
	:global(.leaflet-control-attribution.active) {
		opacity: 1 !important;
		transform: none;
	}

	/* White text disappears on a light base map */
	.map-shell.light :global(.leaflet-control-attribution) {
		background-color: rgba(255, 255, 255, 0.6) !important;
		color: #333 !important;
	}
</style>
