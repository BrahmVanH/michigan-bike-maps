<script lang="ts">
	import type { PageData } from './$types';
	import { goto } from '$app/navigation';
	import Form from '@/components/Form/index.svelte';
	import harlowContour from '#lib/images/harlow-area-contour-2-01.jpg';
	import harlowContourMobile from '#lib/images/harlow-area-contour-mobile-01.jpg';
	import { routeSession as session } from '#lib/routeSession.svelte.ts';

	let { data }: { data: PageData } = $props();
	const { form, instructionsImgObjs, demo } = data;

	/** Add the upload to this visit's map and go show it. */
	function showOnMap(gpx: string) {
		session.addMyRoute(gpx);
		goto('/');
	}

	// Leaves the "Upload successful / Loading your map..." message up briefly
	function delayedShowOnMap(gpx: string) {
		setTimeout(() => showOnMap(gpx), 1500);
	}
</script>

<svelte:head>
	<title>Upload a route · Michigan Bike Maps</title>
</svelte:head>

<main class="relative flex h-dvh w-screen overflow-hidden">
	<enhanced:img
		class="absolute hidden h-full w-full object-cover lg:block"
		src={harlowContour ?? ''}
		alt=""
	/>
	<enhanced:img
		class="absolute h-full w-full object-cover lg:hidden"
		src={harlowContourMobile ?? ''}
		alt=""
	/>

	<!-- relative z-10: without it, the absolutely positioned background images paint over the link -->
	<div
		class="relative z-10 mx-2 flex h-full w-full flex-col items-center justify-center gap-4 lg:m-auto lg:h-min lg:max-w-[500px]"
	>
		<Form
			data={form}
			instructionsS3Objs={instructionsImgObjs}
			{demo}
			delayedSetGpxString={delayedShowOnMap}
			setGpxString={showOnMap}
		/>
		<a href="/" class="map-link">
			<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
				<path
					fill-rule="evenodd"
					d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z"
					clip-rule="evenodd"
				/>
			</svg>
			Back to the map
		</a>
	</div>
</main>

<style>
	.map-link {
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
	.map-link:hover {
		background: rgba(154, 52, 18, 0.6);
	}
	.map-link:focus-visible {
		outline: 2px solid rgb(251 146 60);
		outline-offset: 2px;
	}
</style>
