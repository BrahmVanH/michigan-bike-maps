<script lang="ts">
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import { routeSession as session } from '#lib/routeSession.svelte.ts';
	import Form from '@/components/Form/index.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let lazyMap = $state<Promise<any> | null>(null);

	// Open on desktop, collapsed on phones where the form would cover the map
	let cardOpen = $state(false);

	// Widen the card while a route preview is showing so the preview is twice
	// its normal size (400x224 in the standalone form -> 800x448, plus padding)
	let previewing = $state(false);

	/** Show a successful upload on the map right away, zoomed to it. */
	function addToMap(gpx: string) {
		session.addMyRoute(gpx);
	}

	onMount(() => {
		cardOpen = window.matchMedia('(min-width: 1024px)').matches;
		lazyMap = import('#lib/components/map/index.svelte');
		session.loadPublic();
	});
</script>

<main class="relative h-dvh w-screen overflow-hidden bg-black">
	{#if lazyMap}
		{#await lazyMap then { default: Map }}
			<!-- isolate: keeps the map's z-indexes (500-3000) from covering body-level portals -->
			<div in:fade={{ duration: 1200 }} class="absolute inset-0 isolate">
				<Map
					routes={session.routes}
					focus={session.focus}
					settled={session.publicStatus !== 'loading'}
				/>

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

	<!-- Upload card. Bottom-left keeps clear of zoom, theme picker and attribution.
	     z-10 (not higher) so the instructions sheet, portalled to <body> at z-50, opens above it. -->
	<section
		in:fade={{ duration: 800, delay: 1500 }}
		class="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-2 z-10 sm:left-4"
		aria-label="Share your ride"
	>
		<!-- Hidden rather than removed, so closing it doesn't lose a file in progress -->
		<div
			id="upload-card"
			class:hidden={!cardOpen}
			class="max-h-[calc(100dvh-6rem)] {previewing
				? 'w-[min(52rem,calc(100vw-1rem))]'
				: 'w-[min(22rem,calc(100vw-1rem))]'} overflow-y-auto rounded-lg"
		>
			<Form
				data={data.form}
				instructionsS3Objs={data.instructionsImgObjs}
				title="Share your ride"
				class="max-w-none bg-black/80 p-4"
				mapLoadingMessage={false}
				onPreviewChange={(showing) => (previewing = showing)}
				delayedSetGpxString={addToMap}
				setGpxString={addToMap}
			/>
		</div>
		{#if cardOpen}
			<button
				type="button"
				class="map-action mt-2"
				aria-controls="upload-card"
				aria-expanded="true"
				onclick={() => (cardOpen = false)}
			>
				Hide
			</button>
		{:else}
			<button
				type="button"
				class="map-action"
				aria-controls="upload-card"
				aria-expanded="false"
				onclick={() => (cardOpen = true)}
			>
				<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
					<path
						d="M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z"
					/>
				</svg>
				Share your ride
			</button>
		{/if}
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
