<script lang="ts">
	/**
	 * Map theme and route colour picker, shown in the page's bottom-left
	 * control stack. It only records choices in themePrefs; whichever map is
	 * showing watches themePrefs and redraws itself.
	 */
	import {
		MapThemeOptions,
		RouteThemeOptions,
		mapThemeLabels,
		matchingRouteTheme,
		routeThemeLabels
	} from '@/config/map';
	import { getColorFromElevation } from '@/utils/routeColor';
	import { themePrefs } from '#lib/themePrefs.svelte.ts';

	let { class: className = '' }: { class?: string } = $props();

	const mapThemes = Object.values(MapThemeOptions);
	const routeThemes = Object.values(RouteThemeOptions);

	/** A small preview of a route colour ramp, low elevation on the left. */
	function swatch(theme: RouteThemeOptions) {
		const stops = [0, 0.25, 0.5, 0.75, 1].map((x) => getColorFromElevation(x, theme));
		return `linear-gradient(to right, ${stops.join(', ')})`;
	}
</script>

<div class="theme-selector {className}">
	<h2 class="text-2xl font-light text-orange-400">Theme</h2>

	<div class="group" role="group" aria-labelledby="theme-map-label">
		<h3 id="theme-map-label" class="group-label">Map</h3>
		<div class="options">
			{#each mapThemes as theme}
				<button
					type="button"
					class:selected={themePrefs.mapTheme === theme}
					aria-pressed={themePrefs.mapTheme === theme}
					onclick={() => themePrefs.setMapTheme(theme)}
				>
					{mapThemeLabels[theme]}
				</button>
			{/each}
		</div>
	</div>

	<div class="group" role="group" aria-labelledby="theme-route-label">
		<h3 id="theme-route-label" class="group-label">Route colours</h3>
		<div class="options">
			<button
				type="button"
				class:selected={themePrefs.routeOverride === null}
				aria-pressed={themePrefs.routeOverride === null}
				title="Use the route colours that go with the map theme"
				onclick={() => themePrefs.setRouteTheme(null)}
			>
				<span
					class="swatch"
					style:background={swatch(matchingRouteTheme[themePrefs.mapTheme])}
					aria-hidden="true"
				></span>
				Match map
			</button>
			{#each routeThemes as theme}
				<button
					type="button"
					class:selected={themePrefs.routeOverride === theme}
					aria-pressed={themePrefs.routeOverride === theme}
					onclick={() => themePrefs.setRouteTheme(theme)}
				>
					<span class="swatch" style:background={swatch(theme)} aria-hidden="true"></span>
					{routeThemeLabels[theme]}
				</button>
			{/each}
		</div>
	</div>
</div>

<style>
	.theme-selector {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		color: #fff;
	}
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.group-label {
		font-size: 0.875rem;
		font-weight: bold;
		color: rgb(251, 146, 60);
		letter-spacing: 1px;
	}
	.options {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
	}
	.options button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: #fff;
		border: 1px solid rgb(154 52 18 / 0.35);
		text-wrap: nowrap;
		border-radius: 4px;
		padding: 6px 12px;
		cursor: pointer;
		font-size: 0.75rem;
		transition:
			background 0.2s,
			border-color 0.2s;
	}
	.options button.selected {
		background: rgba(154, 52, 18, 0.6);
		border-color: rgb(154 52 18 / 0.9);
	}
	@media (hover: hover) and (pointer: fine) {
		.options button:hover {
			background: rgba(154, 52, 18, 0.6);
		}
	}
	.options button:focus-visible {
		outline: 2px solid rgb(251 146 60);
		outline-offset: 2px;
	}
	.swatch {
		width: 18px;
		height: 6px;
		border-radius: 3px;
		flex: none;
	}
</style>
