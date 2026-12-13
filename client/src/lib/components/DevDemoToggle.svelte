<script lang="ts">
	/**
	 * Dev-only switch for demo mode. Sets the override cookie that
	 * server/demo.ts reads in `vite dev`, then re-runs the page's load so
	 * `data.demo` updates without a reload (routes already on the map stay).
	 * Render it behind `dev`; production ignores the cookie anyway.
	 */
	import { invalidateAll } from '$app/navigation';

	let { demo }: { demo: boolean } = $props();

	// Mirrors DEMO_OVERRIDE_COOKIE in server/demo.ts (that module is server-only)
	const COOKIE = 'mbm-dev-demo';

	let busy = $state(false);

	async function toggle() {
		busy = true;
		document.cookie = `${COOKIE}=${demo ? '0' : '1'}; path=/; samesite=lax`;
		try {
			await invalidateAll();
		} finally {
			busy = false;
		}
	}

	async function reset() {
		busy = true;
		document.cookie = `${COOKIE}=; path=/; max-age=0; samesite=lax`;
		try {
			await invalidateAll();
		} finally {
			busy = false;
		}
	}
</script>

<div class="dev-demo">
	<button type="button" onclick={toggle} disabled={busy} aria-pressed={demo}>
		<span class="dot" class:on={demo} aria-hidden="true"></span>
		Demo mode: {demo ? 'on' : 'off'}
	</button>
	<button type="button" class="reset" onclick={reset} disabled={busy} title="Use DEMO_MODE from .env">
		.env
	</button>
	<span class="tag">dev only</span>
</div>

<style>
	.dev-demo {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border-radius: 0.5rem;
		border: 1px dashed rgb(251 191 36 / 0.7);
		background: rgba(20, 20, 20, 0.9);
		padding: 0.25rem 0.375rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.6875rem;
		color: #d1d5db;
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border-radius: 0.375rem;
		padding: 0.25rem 0.5rem;
		color: #fff;
		transition: background-color 150ms ease;
	}
	button:hover:not(:disabled) {
		background: rgb(255 255 255 / 0.08);
	}
	button:focus-visible {
		outline: 2px solid rgb(251 146 60);
		outline-offset: 1px;
	}
	button:disabled {
		opacity: 0.6;
	}
	.reset {
		color: #9ca3af;
	}
	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 9999px;
		background: #6b7280;
	}
	.dot.on {
		background: rgb(251 191 36);
	}
	.tag {
		color: #6b7280;
		padding-right: 0.25rem;
	}
</style>
