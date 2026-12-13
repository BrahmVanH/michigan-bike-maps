<script lang="ts">
	import { onMount } from 'svelte';
	import type { Component } from 'svelte';
	import { fade } from 'svelte/transition';
	import { dev } from '$app/env';
	import { routeSession as session } from '#lib/routeSession.svelte.ts';
	import Form from '@/components/Form/index.svelte';
	import type { MapPerfInfo, MapRenderer, RouteMapProps } from '#lib/components/map/types.ts';
	import RendererBadge from '#lib/components/map/RendererBadge.svelte';
	import DevDemoToggle from '#lib/components/DevDemoToggle.svelte';
	import {
		chooseMapRenderer,
		rememberMapLibreFailure,
		type MapRendererReason
	} from '#lib/utils/mapRenderer.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type MapModule = { default: Component<RouteMapProps> };

	let lazyMap = $state<Promise<MapModule> | null>(null);
	let usingMapLibre = false;

	// For the renderer badge (dev and demo mode only)
	let activeRenderer = $state<MapRenderer | null>(null);
	let rendererReason = $state<MapRendererReason>('ssr');
	let rendererFallback = $state<string | null>(null);
	let mapPerf = $state<MapPerfInfo | null>(null);

	// Browser only. The SSR branch drops the import from the server build:
	// Netlify bundles the server into one file, which hoists Leaflet's
	// top-level code to function startup, where it crashes on `window`.
	const loadLeaflet = (): Promise<MapModule> =>
		import.meta.env.SSR
			? Promise.reject(new Error('The map only loads in the browser'))
			: import('#lib/components/map/index.svelte');

	/** MapLibre couldn't start or lost WebGL for good: switch to Leaflet. */
	function handleMapFail(reason: string) {
		if (!usingMapLibre) return;
		usingMapLibre = false;
		console.warn(`MapLibre map failed (${reason}); using the Leaflet map instead`);
		rememberMapLibreFailure();
		activeRenderer = 'leaflet';
		rendererFallback = reason;
		// Leaflet draws every session route from scratch on mount, so the
		// swap doesn't lose anything.
		lazyMap = loadLeaflet();
	}

	// Open on desktop, collapsed on phones where the form would cover the map
	let cardOpen = $state(false);
	let isDesktop = false;

	/**
	 * Phones and tablets: touching the map closes the share and theme cards,
	 * which cover most of the screen there. Desktop keeps them open, since
	 * the upload card sits beside the map and is open by default.
	 * A closed upload card is only hidden, so a file in progress is kept.
	 */
	function closeCardsOnMapPress() {
		if (isDesktop) return;
		cardOpen = false;
		themeOpen = false;
	}

	// Theme picker. Loaded with the map rather than in this page's own bundle,
	// since it pulls in the theme config (and MapTiler's style list).
	let ThemePanel = $state<Component | null>(null);
	let themeOpen = $state(false);

	// One card at a time, so the stack never grows taller than the screen
	function toggleUpload(open: boolean) {
		cardOpen = open;
		if (open) themeOpen = false;
	}
	function toggleTheme(open: boolean) {
		themeOpen = open;
		if (open) cardOpen = false;
	}

	// Widen the card while a route preview is showing so the preview is twice
	// its normal size (400x224 in the standalone form -> 800x448, plus padding)
	let previewing = $state(false);

	/** Show a successful upload on the map right away, zoomed to it. */
	function addToMap(gpx: string) {
		session.addMyRoute(gpx);
	}

	onMount(() => {
		const desktop = window.matchMedia('(min-width: 1024px)');
		cardOpen = desktop.matches;
		isDesktop = desktop.matches;
		desktop.addEventListener('change', (e) => (isDesktop = e.matches));
		const choice = chooseMapRenderer();
		usingMapLibre = choice.renderer === 'maplibre';
		activeRenderer = choice.renderer;
		rendererReason = choice.reason;
		lazyMap = usingMapLibre
			? import('#lib/components/map/MapLibreMap.svelte').catch((err) => {
					// A chunk that won't download is a network or deploy problem, not a
					// WebGL one, so don't record a MapLibre failure for the session.
					console.error('Could not load the MapLibre map, using Leaflet', err);
					usingMapLibre = false;
					activeRenderer = 'leaflet';
					rendererFallback = 'MapLibre chunk failed to load';
					return loadLeaflet();
				})
			: loadLeaflet();
		session.loadPublic();
		import('#lib/components/map/ThemeSelector.svelte')
			.then((m) => (ThemePanel = m.default))
			.catch((err) => console.error('Could not load the theme picker', err));
	});
</script>

<main class="relative h-dvh w-screen overflow-hidden bg-black">
	{#if lazyMap}
		{#await lazyMap then { default: Map }}
			<!-- isolate: keeps the map's z-indexes (500-3000) from covering body-level portals.
			     Capture phase, so the map's own handlers can't swallow the press. -->
			<div
				in:fade={{ duration: 1200 }}
				class="absolute inset-0 isolate"
				onpointerdowncapture={closeCardsOnMapPress}
			>
				<Map
					routes={session.routes}
					routeInfo={session.info}
					focus={session.focus}
					settled={session.publicStatus !== 'loading'}
					onfail={handleMapFail}
					onperf={dev || data.demo ? (info) => (mapPerf = info) : undefined}
				/>

				{#if (dev || data.demo) && activeRenderer}
					<RendererBadge
						active={activeRenderer}
						reason={rendererReason}
						fallback={rendererFallback}
						perf={activeRenderer === 'maplibre' ? mapPerf : null}
						label={data.demo ? 'demo mode' : 'dev only'}
					/>
				{/if}

				<!-- Route loading status -->
				<div
					class="pointer-events-none absolute top-[max(1rem,env(safe-area-inset-top))] left-1/2 z-[3000] -translate-x-1/2"
					aria-live="polite"
				>
					{#if session.showStatus && session.publicStatus === 'loading'}
						<p class="map-status" transition:fade>
							<span class="loader" aria-hidden="true"></span>
							{session.progress && session.progress.total > 0
								? `Loading routes… ${session.progress.loaded + session.progress.failed} of ${session.progress.total}`
								: 'Loading routes…'}
						</p>
					{:else if session.showStatus && session.publicStatus === 'done' && session.progress}
						<p class="map-status" transition:fade>
							{session.progress.total === 0
								? 'No shared routes yet. Yours could be the first.'
								: `Showing ${session.progress.loaded} ${session.progress.loaded === 1 ? 'route' : 'routes'}${session.progress.truncated ? ' (the most recent)' : ''}`}
						</p>
					{:else if session.publicStatus === 'error'}
						<p class="map-status" transition:fade>Couldn't load shared routes right now.</p>
					{/if}
				</div>
			</div>
		{/await}
	{/if}

	<!-- Upload card and theme picker. Bottom-left keeps clear of zoom and attribution.
	     z-10 (not higher) so the instructions sheet, portalled to <body> at z-50, opens above it. -->
	<section
		in:fade={{ duration: 800, delay: 1500 }}
		class="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-2 z-10 sm:left-4"
		aria-label="Map controls"
	>
		{#if ThemePanel && themeOpen}
			<div
				id="theme-card"
				class="mb-2 max-h-[calc(100dvh-8rem)] w-[min(22rem,calc(100vw-1rem))] overflow-y-auto rounded-lg bg-black/80 p-4"
			>
				<ThemePanel />
			</div>
		{/if}

		<!-- Hidden rather than removed, so closing it doesn't lose a file in progress -->
		<div
			id="upload-card"
			class:hidden={!cardOpen}
			class="mb-2 max-h-[calc(100dvh-8rem)] {previewing
				? 'w-[min(52rem,calc(100vw-1rem))]'
				: 'w-[min(22rem,calc(100vw-1rem))]'} overflow-y-auto rounded-lg"
		>
			<Form
				data={data.form}
				instructionsS3Objs={data.instructionsImgObjs}
				title="Share your ride"
				class="max-w-none bg-black/80 p-4"
				mapLoadingMessage={false}
				demo={data.demo}
				onPreviewChange={(showing) => (previewing = showing)}
				delayedSetGpxString={addToMap}
				setGpxString={addToMap}
			/>
		</div>
		<div class="flex flex-col items-start gap-2">
			{#if cardOpen}
				<button
					type="button"
					class="map-action"
					aria-controls="upload-card"
					aria-expanded="true"
					onclick={() => toggleUpload(false)}
				>
					Hide
				</button>
			{:else}
				<button
					type="button"
					class="map-action"
					aria-controls="upload-card"
					aria-expanded="false"
					onclick={() => toggleUpload(true)}
				>
					<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
						<path
							d="M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z"
						/>
					</svg>
					Share your ride
				</button>
			{/if}
			{#if ThemePanel}
				<button
					type="button"
					class="map-action"
					aria-controls="theme-card"
					aria-expanded={themeOpen}
					onclick={() => toggleTheme(!themeOpen)}
				>
					<!-- Stacked layers -->
					<svg
						class="h-4 w-4"
						viewBox="0 0 20 20"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M10 3 2.5 7 10 11l7.5-4L10 3Z" fill="currentColor" />
						<path d="m2.5 10.5 7.5 4 7.5-4" />
						<path d="m2.5 14 7.5 4 7.5-4" />
					</svg>
					{themeOpen ? 'Hide theme' : 'Theme'}
				</button>
			{/if}
			{#if dev}
				<DevDemoToggle demo={data.demo} />
			{/if}
		</div>
	</section>
</main>

<style>
	.map-action {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border-radius: 0.5rem;
		border: 1px solid rgb(154 52 18 / 0.6);
		background: rgba(30, 30, 30, 0.95);
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
		padding: 0.5rem 0.875rem;
		font-size: 0.875rem;
		font-weight: 500;
		color: #fff;
		transition: background 0.2s;
	}
	.map-action:hover {
		background: rgba(154, 52, 18, 0.6);
	}
	.map-action:focus-visible {
		outline: 2px solid rgb(251 146 60);
		outline-offset: 2px;
	}
	.map-status {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		white-space: nowrap;
		border-radius: 9999px;
		background: rgba(30, 30, 30, 0.9);
		padding: 0.375rem 0.875rem;
		font-size: 0.8125rem;
		color: #e5e7eb;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
	}
	.loader {
		width: 0.875rem;
		height: 0.875rem;
		border: 2px solid rgb(251 146 60 / 0.35);
		border-top-color: rgb(251 146 60);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.loader {
			animation-duration: 2s;
		}
	}
</style>
