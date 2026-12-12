<script lang="ts">
	import type { PageData } from './$types';
	import Form from '@/components/Form/index.svelte';
	import harlowContour from '$lib/images/harlow-area-contour-2-01.jpg';
	import harlowContourMobile from '$lib/images/harlow-area-contour-mobile-01.jpg';
	import { onMount, tick } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { loadPublicRoutes, type PublicRoutesProgress } from '$lib/utils/publicRoutes';

	let { data }: { data: PageData } = $props();

	let lazyMap = $state<Promise<any> | null>(null);

	const { form, instructionsImgObjs } = data;

	let view = $state<'upload' | 'map'>('upload');

	// Every route this visit: everyone's public routes plus your own uploads.
	// Append-only, so indexes stay valid for `focus`.
	let routes = $state.raw<string[]>([]);
	const routeIndex = new Map<string, number>(); // GPX text -> index, for de-duplication
	let focus = $state<number | null>(null); // your latest upload, if any
	let showAddRoute = $state(false);
	let addRouteButton = $state<HTMLButtonElement | null>(null);

	let publicStatus = $state<'idle' | 'loading' | 'done' | 'error'>('idle');
	let progress = $state<PublicRoutesProgress | null>(null);
	let showStatus = $state(false);

	function addRoutes(batch: string[]) {
		const fresh = batch.filter((gpx) => !routeIndex.has(gpx));
		if (fresh.length === 0) return;
		fresh.forEach((gpx, i) => routeIndex.set(gpx, routes.length + i));
		routes = [...routes, ...fresh];
	}

	/** Your own upload: add it (once) and focus the map on it. */
	function addMyRoute(gpx: string) {
		addRoutes([gpx]);
		focus = routeIndex.get(gpx) ?? null;
		view = 'map';
		startPublicLoad();
	}

	function delayedAddMyRoute(gpx: string) {
		setTimeout(() => {
			addMyRoute(gpx);
			showAddRoute = false;
		}, 1500);
	}

	function openMap() {
		focus = null;
		view = 'map';
		startPublicLoad();
	}

	/** Downloads everyone's routes once per visit, adding them in batches. */
	async function startPublicLoad() {
		if (publicStatus === 'loading' || publicStatus === 'done') return;
		publicStatus = 'loading';
		showStatus = true;

		let pending: string[] = [];
		const flush = () => {
			if (pending.length) addRoutes(pending);
			pending = [];
		};
		const flusher = setInterval(flush, 500);

		try {
			await loadPublicRoutes({
				onRoute: (gpx) => pending.push(gpx),
				onProgress: (p) => (progress = p)
			});
			flush();
			publicStatus = 'done';
			setTimeout(() => (showStatus = false), 5000);
		} catch (err) {
			console.error('Could not load public routes', err);
			publicStatus = 'error';
		} finally {
			clearInterval(flusher);
		}
	}

	async function closeAddRoute() {
		showAddRoute = false;
		await tick();
		addRouteButton?.focus();
	}

	function backToUpload() {
		showAddRoute = false;
		view = 'upload';
	}

	function onKeydown(e: KeyboardEvent) {
		// Let open dialogs/sheets inside the form handle their own Escape first
		const nestedOpen = document.querySelector('dialog[open], [role="dialog"][data-state="open"]');
		if (e.key === 'Escape' && showAddRoute && !nestedOpen) {
			closeAddRoute();
		}
	}

	/** Move keyboard focus into the popover when it opens. */
	function focusOnOpen(node: HTMLElement) {
		node.focus();
	}

	onMount(() => {
		lazyMap = import('$lib/components/map/index.svelte');
	});
</script>

<svelte:window onkeydown={onKeydown} />

<main class="relative flex h-dvh w-screen overflow-hidden">
	<enhanced:img
		class="absolute hidden h-full w-full object-cover lg:block"
		src={harlowContour ?? ''}
		alt="dark themed contour map of harlow lake recreation area in marquette, michigan"
	/>
	<enhanced:img
		class="absolute h-full w-full object-cover lg:hidden"
		src={harlowContourMobile ?? ''}
		alt="dark themed contour map of harlow lake recreation area in marquette, michigan"
	/>
	{#if view === 'map'}
		{#if lazyMap}
			{#await lazyMap then { default: Map }}
				<!-- isolate: keeps the map's z-indexes (500-4000) from covering body-level portals like the instructions sheet -->
				<div in:fade={{ duration: 2000, delay: 1000 }} class="absolute inset-0 isolate">
					<Map {routes} {focus} settled={publicStatus !== 'loading'} />

					<!-- Route loading status -->
					<div
						class="pointer-events-none absolute top-[max(1rem,env(safe-area-inset-top))] left-1/2 z-[3000] -translate-x-1/2"
						aria-live="polite"
					>
						{#if showStatus && publicStatus === 'loading'}
							<p class="map-status" transition:fade>
								<span class="loader" aria-hidden="true"></span>
								{progress && progress.total > 0
									? `Loading routes… ${progress.loaded + progress.failed} of ${progress.total}`
									: 'Loading routes…'}
							</p>
						{:else if showStatus && publicStatus === 'done' && progress}
							<p class="map-status" transition:fade>
								{progress.total === 0
									? 'No shared routes yet. Yours could be the first.'
									: `Showing ${progress.loaded} ${progress.loaded === 1 ? 'route' : 'routes'}${progress.truncated ? ' (the most recent)' : ''}`}
							</p>
						{:else if publicStatus === 'error'}
							<p class="map-status" transition:fade>Couldn't load shared routes right now.</p>
						{/if}
					</div>

					<!-- Map actions. Bottom-left keeps clear of zoom, theme picker and attribution. -->
					<div
						in:fade={{ duration: 1000, delay: focus === null ? 1500 : 6000 }}
						class="absolute bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-4 z-[3000] flex gap-2"
					>
						<button type="button" onclick={backToUpload} class="map-action">
							<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									fill-rule="evenodd"
									d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z"
									clip-rule="evenodd"
								/>
							</svg>
							Back
						</button>
						<button
							type="button"
							bind:this={addRouteButton}
							onclick={() => (showAddRoute = true)}
							aria-expanded={showAddRoute}
							aria-controls="add-route-panel"
							class="map-action"
						>
							<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									d="M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z"
								/>
							</svg>
							Add a route
						</button>
					</div>

					{#if showAddRoute}
						<!-- Click-away backdrop -->
						<button
							type="button"
							class="absolute inset-0 z-[3500] cursor-default bg-black/40"
							aria-label="Close add a route"
							tabindex="-1"
							onclick={closeAddRoute}
							transition:fade={{ duration: 150 }}
						></button>
						<div
							id="add-route-panel"
							role="dialog"
							aria-modal="true"
							aria-label="Add a route"
							tabindex="-1"
							use:focusOnOpen
							class="absolute inset-x-2 bottom-[max(5rem,calc(env(safe-area-inset-bottom)+4rem))] z-[4000] max-h-[calc(100dvh-7rem)] overflow-y-auto sm:right-auto sm:left-4 sm:w-[28rem]"
							transition:fly={{ y: 12, duration: 200 }}
						>
							<Form
								data={form}
								instructionsS3Objs={instructionsImgObjs}
								title="Add a Route"
								onClose={closeAddRoute}
								delayedSetGpxString={delayedAddMyRoute}
								setGpxString={addMyRoute}
							/>
						</div>
					{/if}
				</div>
			{/await}
		{/if}
	{:else}
		<!-- relative z-10: without it, the absolutely positioned background images paint over the button -->
		<div
			class="relative z-10 mx-2 flex h-full w-full flex-col items-center justify-center gap-4 lg:m-auto lg:h-min lg:max-w-[500px]"
		>
			<Form
				data={form}
				instructionsS3Objs={instructionsImgObjs}
				delayedSetGpxString={delayedAddMyRoute}
				setGpxString={addMyRoute}
			/>
			<button type="button" onclick={openMap} class="map-action">
				<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
					<path
						fill-rule="evenodd"
						d="M8.157 2.176a1.5 1.5 0 0 0-1.147 0l-4.084 1.69A1.5 1.5 0 0 0 2 5.25v10.877a1.5 1.5 0 0 0 2.074 1.386l3.51-1.452 4.26 1.762a1.5 1.5 0 0 0 1.146 0l4.083-1.69A1.5 1.5 0 0 0 18 14.75V3.872a1.5 1.5 0 0 0-2.073-1.386l-3.51 1.452-4.26-1.762ZM7.58 5a.75.75 0 0 1 .75.75v6.5a.75.75 0 0 1-1.5 0v-6.5A.75.75 0 0 1 7.58 5Zm5.59 2.75a.75.75 0 0 0-1.5 0v6.5a.75.75 0 0 0 1.5 0v-6.5Z"
						clip-rule="evenodd"
					/>
				</svg>
				{routes.length > 0 ? 'Back to the route map' : 'Explore the route map'}
			</button>
		</div>
	{/if}
</main>

<style>
	.map-action {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border-radius: 0.5rem;
		border: 1px solid rgb(154 52 18 / 0.6);
		background: rgba(30, 30, 30, 0.95);
		padding: 0.5rem 0.875rem;
		font-size: 0.875rem;
		color: #fff;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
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
