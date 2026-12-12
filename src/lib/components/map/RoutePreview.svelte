<script lang="ts">
	/**
	 * Small map showing the uploaded route before submission. The parts that
	 * will be trimmed off are drawn grey and dashed; the part that will be
	 * uploaded is orange. Everything here stays in the browser.
	 */
	import { onMount } from 'svelte';
	import type { CircleMarker, Map as LeafletMap, Polyline } from 'leaflet';
	import { keptRange, type PreviewPoint } from '@/utils/trim';

	interface Props {
		points: PreviewPoint[];
		trimStart: number;
		trimEnd: number;
	}

	let { points, trimStart, trimEnd }: Props = $props();

	let container: HTMLDivElement;
	let map: LeafletMap | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let layers: {
		removedStart: Polyline;
		kept: Polyline;
		removedEnd: Polyline;
		startDot: CircleMarker;
		endDot: CircleMarker;
	} | null = $state(null);

	const latlngs = $derived(points.map((p) => [p.lat, p.lon] as [number, number]));

	onMount(() => {
		let cancelled = false;

		(async () => {
			// Leaflet touches `window` on import, so load it only in the browser
			const L = await import('leaflet');
			if (cancelled) return;

			map = L.map(container, {
				attributionControl: true,
				zoomControl: true,
				scrollWheelZoom: false
			});
			L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
				maxZoom: 17,
				attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)',
				className: 'route-preview-tiles'
			}).addTo(map);

			const removed = { color: '#9ca3af', weight: 3, opacity: 0.8, dashArray: '4 6' };
			layers = {
				removedStart: L.polyline([], removed).addTo(map),
				removedEnd: L.polyline([], removed).addTo(map),
				kept: L.polyline([], { color: '#f97316', weight: 4 }).addTo(map),
				startDot: L.circleMarker([0, 0], { radius: 5, color: '#22c55e', fillOpacity: 1 }).addTo(
					map
				),
				endDot: L.circleMarker([0, 0], { radius: 5, color: '#ef4444', fillOpacity: 1 }).addTo(map)
			};

			if (latlngs.length) map.fitBounds(L.latLngBounds(latlngs), { padding: [16, 16] });

			// Re-measure when the container changes size, e.g. when the map
			// page's upload card is hidden and shown again
			resizeObserver = new ResizeObserver(() => {
				if (!map || container.clientWidth === 0) return;
				map.invalidateSize();
				if (latlngs.length) map.fitBounds(L.latLngBounds(latlngs), { padding: [16, 16] });
			});
			resizeObserver.observe(container);
		})();

		return () => {
			cancelled = true;
			resizeObserver?.disconnect();
			map?.remove();
			map = null;
		};
	});

	// Redraw the three sections whenever the sliders or the route change
	$effect(() => {
		if (!layers || latlngs.length === 0) return;
		const range = keptRange(points, trimStart, trimEnd);

		if (!range) {
			layers.kept.setLatLngs([]);
			layers.removedStart.setLatLngs(latlngs);
			layers.removedEnd.setLatLngs([]);
			return;
		}

		const [first, last] = range;
		// Overlap by one point so the grey and orange lines join up
		layers.removedStart.setLatLngs(latlngs.slice(0, first + 1));
		layers.kept.setLatLngs(latlngs.slice(first, last + 1));
		layers.removedEnd.setLatLngs(latlngs.slice(last));
		layers.startDot.setLatLng(latlngs[first]);
		layers.endDot.setLatLng(latlngs[last]);
	});
</script>

<div
	bind:this={container}
	class="route-preview aspect-[25/14] w-full overflow-hidden rounded-md border border-orange-700/30"
	role="img"
	aria-label="Map preview of your route. Orange is what will be uploaded; grey dashed sections will be removed."
></div>

<style>
	.route-preview {
		background: #000;
	}
	.route-preview :global(.route-preview-tiles) {
		filter: grayscale(100%) invert(100%) brightness(0.8);
	}
	.route-preview :global(.leaflet-control-attribution) {
		background: rgba(0, 0, 0, 0.6);
		color: #d1d5db;
		font-size: 9px;
	}
	.route-preview :global(.leaflet-control-attribution a) {
		color: #fdba74;
	}
</style>
