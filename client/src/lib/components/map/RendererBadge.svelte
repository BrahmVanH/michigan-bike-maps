<script lang="ts">
	/**
	 * Badge saying which map renderer is running and why. The page only
	 * renders it in dev and in demo mode (DEMO_MODE=true).
	 */
	import { onMount } from 'svelte';
	import type { MapPerfInfo, MapRenderer } from './types';
	import { hasHardwareWebGL2, type MapRendererReason } from '#lib/utils/mapRenderer.ts';

	interface Props {
		/** Renderer showing now (after any fallback). */
		active: MapRenderer;
		/** What detection picked on page load, and why. */
		reason: MapRendererReason;
		/** Set if MapLibre was swapped out after load. */
		fallback: string | null;
		/** MapLibre's slow-GPU state, once it has loaded. */
		perf: MapPerfInfo | null;
		/** Footer text, e.g. "dev only" or "demo". */
		label?: string;
	}

	let { active, reason, fallback, perf, label = 'dev only' }: Props = $props();

	const reasonText: Record<MapRendererReason, string> = {
		ssr: 'server render',
		forced: 'forced by ?map=',
		'previous-failure': 'MapLibre failed earlier this tab (sessionStorage mbm:maplibre-failed)',
		'hardware-webgl2': 'hardware WebGL2 available',
		'no-hardware-webgl2': 'no hardware WebGL2 (missing or software only)',
		error: 'detection threw, defaulted to Leaflet'
	};

	let webgl2 = $state<boolean | null>(null);
	let webgpu = $state<boolean | null>(null);

	onMount(() => {
		// Probed again here so a forced or remembered choice still shows what
		// the browser can actually do
		webgl2 = hasHardwareWebGL2();
		// MapLibre can't use WebGPU yet; shown only to know what's coming.
		// navigator.gpu isn't in TypeScript's DOM types here.
		const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
		if (!gpu) {
			webgpu = false;
			return;
		}
		gpu
			.requestAdapter()
			.then((adapter) => (webgpu = adapter != null))
			.catch(() => (webgpu = false));
	});

	const yesNo = (v: boolean | null) => (v === null ? '…' : v ? 'yes' : 'no');
</script>

<div class="renderer-badge" class:gpu={active === 'maplibre'} aria-hidden="true">
	<p class="headline">
		<span class="dot"></span>
		{active === 'maplibre' ? 'MapLibre · GPU (WebGL2)' : 'Leaflet · CPU canvas'}
	</p>
	<p>picked: {reasonText[reason]}</p>
	{#if fallback}
		<p class="warn">fell back to Leaflet: {fallback}</p>
	{/if}
	{#if perf}
		<p>
			perf: {perf.tier} · pixel ratio {perf.pixelRatio} · {perf.fps === null
				? 'no frames timed yet'
				: `~${perf.fps} fps`}{perf.monitoring ? ' · timing' : ' · done timing'}
		</p>
	{/if}
	<p>hardware WebGL2: {yesNo(webgl2)} · WebGPU: {yesNo(webgpu)} (unused)</p>
	<p class="dim">{label}</p>
</div>

<style>
	.renderer-badge {
		position: absolute;
		top: max(0.75rem, env(safe-area-inset-top));
		right: 0.75rem;
		z-index: 3000;
		max-width: min(22rem, calc(100vw - 1.5rem));
		pointer-events: none;
		border-radius: 0.5rem;
		border: 1px dashed rgb(251 191 36 / 0.7);
		background: rgba(20, 20, 20, 0.9);
		padding: 0.375rem 0.625rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.6875rem;
		line-height: 1.4;
		color: #d1d5db;
	}
	.headline {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		font-weight: 700;
		color: #fff;
	}
	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 9999px;
		background: rgb(251 191 36);
	}
	.gpu .dot {
		background: rgb(74 222 128);
	}
	.warn {
		color: rgb(252 165 165);
	}
	.dim {
		color: #6b7280;
	}
</style>
