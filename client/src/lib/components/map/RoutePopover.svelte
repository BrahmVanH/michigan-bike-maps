<script lang="ts">
	/**
	 * Small stats card pinned to a point on a route. Both map renderers place
	 * it with pixel coordinates inside the map's box.
	 *
	 * The card takes the pointer, so moving onto it keeps it open (`onhold` /
	 * `onrelease`) and the speed slider can be used straight from a hover.
	 * Pressing or focusing anything inside pins it (`onpin`), so a slider drag
	 * that wanders off the card doesn't close it. Pinned popovers (also opened
	 * by clicking or tapping a route) close with ×, Escape, or a map click.
	 *
	 * The time estimate uses the visitor's flat-ground speed from ridePrefs
	 * and the route's hills (rideTime.ts), and updates as the slider moves.
	 */
	import {
		estimateDuration,
		formatSpeedKmh,
		formatSpeedMph,
		placePopover,
		type RouteSummary
	} from '#lib/utils/routeHover.ts';
	import {
		MAX_SPEED_MPH,
		MIN_SPEED_MPH,
		SPEED_STEP_MPH,
		ridePrefs
	} from '#lib/ridePrefs.svelte.ts';

	interface Props {
		/** Anchor in map-container pixels. */
		x: number;
		y: number;
		/** Map container width, to keep the card inside it. */
		mapWidth: number;
		summary: RouteSummary;
		pinned?: boolean;
		onclose?: () => void;
		onhold?: () => void;
		onrelease?: () => void;
		onpin?: () => void;
	}

	let {
		x,
		y,
		mapWidth,
		summary,
		pinned = false,
		onclose,
		onhold,
		onrelease,
		onpin
	}: Props = $props();

	let width = $state(0);
	const place = $derived(placePopover(x, y, width, mapWidth));
	const estimate = $derived(estimateDuration(summary, ridePrefs.speedMph));
	const speedText = $derived(formatSpeedMph(ridePrefs.speedMph));

	function onKeydown(e: KeyboardEvent) {
		if (pinned && e.key === 'Escape') onclose?.();
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div
	class="route-popover"
	class:below={place.side === 'below'}
	class:pinned
	style:left="{place.left}px"
	style:top="{place.top}px"
	style:--tail-shift="{place.shift}px"
	bind:clientWidth={width}
	role={pinned ? 'dialog' : 'tooltip'}
	aria-label={pinned ? 'Route details' : undefined}
>
	<!-- Pointer bookkeeping only; the controls inside are real buttons and inputs -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="card"
		onpointerenter={() => onhold?.()}
		onpointerleave={() => onrelease?.()}
		onpointerdown={() => onpin?.()}
		onfocusin={() => onpin?.()}
	>
		<div class="head">
			<p class="primary">
				<span class="distance">{summary.distance}</span>
				{#if summary.climb}
					<span class="sep" aria-hidden="true"></span>
					<span class="climb">
						<svg viewBox="0 0 12 12" aria-hidden="true">
							<path d="M1 10.5 4.5 5l2 3 1.5-2 3 4.5H1Z" fill="currentColor" />
						</svg>
						{summary.climb}
					</span>
				{/if}
			</p>
			{#if pinned}
				<button type="button" class="close" aria-label="Close" onclick={() => onclose?.()}>
					<svg viewBox="0 0 12 12" aria-hidden="true">
						<path d="m3 3 6 6M9 3 3 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
					</svg>
				</button>
			{/if}
		</div>

		{#if estimate || summary.time}
			<p class="timing">
				<svg viewBox="0 0 12 12" aria-hidden="true">
					<circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
					<path
						d="M6 3.5V6l1.75 1.25"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
					/>
				</svg>
				{#if estimate}
					<span aria-live={pinned ? 'polite' : undefined}>
						About {estimate}
					</span>
				{/if}
				{#if summary.time}
					<span class="recorded">{estimate ? 'Ridden in' : 'Moving time'} {summary.time}</span>
				{/if}
			</p>
		{/if}

		{#if estimate}
			<div class="speed">
				<label for="popover-speed" class="speed-row">
					<span>Your speed on flat ground</span>
					<span class="speed-value">{speedText}</span>
				</label>
				<input
					id="popover-speed"
					type="range"
					min={MIN_SPEED_MPH}
					max={MAX_SPEED_MPH}
					step={SPEED_STEP_MPH}
					value={ridePrefs.speedMph}
					oninput={(e) => ridePrefs.setSpeed(e.currentTarget.valueAsNumber)}
					aria-valuetext="{speedText}, {formatSpeedKmh(ridePrefs.speedMph)}"
				/>
				<p class="speed-note">Hills are worked in. Breaks aren't.</p>
			</div>
		{/if}

		<p class="secondary">
			{summary.distanceKm}{#if summary.note}<span aria-hidden="true"> · </span>{summary.note}{/if}
		</p>
	</div>
	<span class="tail" aria-hidden="true"></span>
</div>

<style>
	.route-popover {
		--ease-out: cubic-bezier(0.23, 1, 0.32, 1);
		position: absolute;
		z-index: 600;
		pointer-events: none;
		/* Sit above the anchor, centred, with room for the tail */
		transform: translate(-50%, calc(-100% - 10px));
		/* Scale in from the tail tip, i.e. from the route */
		transform-origin: calc(50% + var(--tail-shift)) calc(100% + 10px);
		animation: pop-in 140ms var(--ease-out);
		white-space: nowrap;
	}
	.route-popover.below {
		transform: translate(-50%, 10px);
		transform-origin: calc(50% + var(--tail-shift)) -10px;
	}
	/* The card takes the pointer (for the slider); the tail never does */
	.card {
		pointer-events: auto;
	}
	.route-popover.pinned .card {
		border-color: rgb(194 65 12 / 0.9);
	}

	.card {
		border-radius: 0.5rem;
		border: 1px solid rgb(154 52 18 / 0.6);
		background: rgba(20, 20, 20, 0.94);
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
		padding: 0.375rem 0.625rem;
		color: #fff;
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.primary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.875rem;
		font-weight: 600;
		line-height: 1.25;
		font-variant-numeric: tabular-nums;
	}
	.sep {
		width: 1px;
		height: 0.75rem;
		background: rgb(255 255 255 / 0.2);
	}
	.climb {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-weight: 500;
		color: #e5e7eb;
	}
	.climb svg,
	.timing svg {
		width: 0.75rem;
		height: 0.75rem;
		flex: none;
		color: rgb(251 146 60);
	}

	.close {
		display: grid;
		place-items: center;
		/* Bigger hit area than it looks, for fingers */
		width: 1.5rem;
		height: 1.5rem;
		margin: -0.25rem -0.375rem 0 0;
		border-radius: 0.25rem;
		color: #9ca3af;
		transition: color 150ms ease;
	}
	.close svg {
		width: 0.75rem;
		height: 0.75rem;
	}
	@media (hover: hover) and (pointer: fine) {
		.close:hover {
			color: #fff;
		}
	}
	.close:active {
		transform: scale(0.94);
	}
	.close:focus-visible,
	.speed input:focus-visible {
		outline: 2px solid rgb(251 146 60);
		outline-offset: 2px;
	}

	/* Estimate, then the recorded time (if any) below it */
	.timing {
		display: grid;
		grid-template-columns: auto 1fr;
		column-gap: 0.25rem;
		align-items: center;
		margin-top: 0.1875rem;
		font-size: 0.75rem;
		line-height: 1.3;
		color: #e5e7eb;
		font-variant-numeric: tabular-nums;
	}
	.timing > span {
		grid-column: 2;
	}
	.timing > svg {
		grid-row: 1;
	}
	.recorded {
		color: #9ca3af;
	}

	.speed {
		margin-top: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid rgb(255 255 255 / 0.08);
		/* Wide enough for a usable slider */
		min-width: 13rem;
	}
	.speed-row {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		font-size: 0.6875rem;
		color: #d1d5db;
	}
	.speed-value {
		font-weight: 600;
		color: rgb(253 186 116);
		font-variant-numeric: tabular-nums;
	}
	.speed input {
		display: block;
		width: 100%;
		margin-top: 0.25rem;
		accent-color: rgb(249 115 22);
		/* A finger-sized target without changing the drawn track */
		height: 1.5rem;
		touch-action: pan-y;
	}
	.speed-note {
		font-size: 0.625rem;
		line-height: 1.3;
		color: #6b7280;
	}

	.secondary {
		margin-top: 0.125rem;
		font-size: 0.6875rem;
		line-height: 1.3;
		color: #9ca3af;
		font-variant-numeric: tabular-nums;
	}

	/* Points at the anchor even when the card was pushed in from an edge */
	.tail {
		position: absolute;
		left: calc(50% + var(--tail-shift));
		top: 100%;
		width: 0;
		height: 0;
		border: 6px solid transparent;
		border-top-color: rgb(154 52 18 / 0.85);
		transform: translateX(-50%);
	}
	.below .tail {
		top: auto;
		bottom: 100%;
		border-top-color: transparent;
		border-bottom-color: rgb(154 52 18 / 0.85);
	}

	@keyframes pop-in {
		from {
			opacity: 0;
			scale: 0.96;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.route-popover {
			animation: fade-in 120ms ease;
		}
		@keyframes fade-in {
			from {
				opacity: 0;
			}
		}
	}
</style>
