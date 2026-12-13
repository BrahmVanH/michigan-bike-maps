/**
 * Routes for this visit, shared by the map (/) and the upload page (/upload)
 * so moving between them doesn't re-download anything.
 *
 * Browser-only state: every mutating function returns early on the server,
 * so nothing here is shared between requests during SSR.
 */
import { browser } from '$app/env';
import { loadPublicRoutes, type PublicRoutesProgress } from '#lib/utils/publicRoutes.ts';
import type { RouteInfo } from '#lib/components/map/types.ts';

class RouteSession {
	/** Append-only, so indexes stay valid for `focus`. */
	routes = $state.raw<string[]>([]);
	/** Same length and order as `routes`. */
	info = $state.raw<RouteInfo[]>([]);
	/** Index of the visitor's latest upload, if any. */
	focus = $state<number | null>(null);
	publicStatus = $state<'idle' | 'loading' | 'done' | 'error'>('idle');
	progress = $state<PublicRoutesProgress | null>(null);
	showStatus = $state(false);

	#index = new Map<string, number>(); // GPX text -> index, for de-duplication

	/** Adds routes not already present. `infos[i]` goes with `batch[i]`. */
	addRoutes(batch: string[], infos: RouteInfo[] = []) {
		if (!browser) return;
		const fresh: string[] = [];
		const freshInfo: RouteInfo[] = [];
		batch.forEach((gpx, i) => {
			if (this.#index.has(gpx)) return;
			this.#index.set(gpx, this.routes.length + fresh.length);
			fresh.push(gpx);
			freshInfo.push(infos[i] ?? {});
		});
		if (fresh.length === 0) return;
		this.routes = [...this.routes, ...fresh];
		this.info = [...this.info, ...freshInfo];
	}

	/** The visitor's own upload: add it (once) and focus the map on it. */
	addMyRoute(gpx: string) {
		if (!browser) return;
		this.addRoutes([gpx], [{ mine: true }]);
		const index = this.#index.get(gpx) ?? null;
		// Already on the map as a public route: keep its stats, mark it as theirs
		if (index !== null && !this.info[index]?.mine) {
			const info = [...this.info];
			info[index] = { ...info[index], mine: true };
			this.info = info;
		}
		this.focus = index;
	}

	/** Downloads everyone's routes once per visit, adding them in batches. */
	async loadPublic() {
		if (!browser || this.publicStatus === 'loading' || this.publicStatus === 'done') return;
		this.publicStatus = 'loading';
		this.showStatus = true;

		let pending: string[] = [];
		let pendingInfo: RouteInfo[] = [];
		const flush = () => {
			if (pending.length) this.addRoutes(pending, pendingInfo);
			pending = [];
			pendingInfo = [];
		};
		const flusher = setInterval(flush, 500);

		try {
			await loadPublicRoutes({
				onRoute: (gpx, route) => {
					pending.push(gpx);
					pendingInfo.push({ id: route?.id, stats: route?.stats });
				},
				onProgress: (p) => (this.progress = p)
			});
			flush();
			this.publicStatus = 'done';
			setTimeout(() => (this.showStatus = false), 5000);
		} catch (err) {
			console.error('Could not load public routes', err);
			this.publicStatus = 'error';
		} finally {
			clearInterval(flusher);
		}
	}
}

export const routeSession = new RouteSession();
