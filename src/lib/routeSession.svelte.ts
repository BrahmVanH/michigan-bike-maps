/**
 * Routes for this visit, shared by the map (/) and the upload page (/upload)
 * so moving between them doesn't re-download anything.
 *
 * Browser-only state: every mutating function returns early on the server,
 * so nothing here is shared between requests during SSR.
 */
import { browser } from '$app/environment';
import { loadPublicRoutes, type PublicRoutesProgress } from '$lib/utils/publicRoutes';

class RouteSession {
	/** Append-only, so indexes stay valid for `focus`. */
	routes = $state.raw<string[]>([]);
	/** Index of the visitor's latest upload, if any. */
	focus = $state<number | null>(null);
	publicStatus = $state<'idle' | 'loading' | 'done' | 'error'>('idle');
	progress = $state<PublicRoutesProgress | null>(null);
	showStatus = $state(false);

	#index = new Map<string, number>(); // GPX text -> index, for de-duplication

	addRoutes(batch: string[]) {
		if (!browser) return;
		const fresh = batch.filter((gpx) => !this.#index.has(gpx));
		if (fresh.length === 0) return;
		fresh.forEach((gpx, i) => this.#index.set(gpx, this.routes.length + i));
		this.routes = [...this.routes, ...fresh];
	}

	/** The visitor's own upload: add it (once) and focus the map on it. */
	addMyRoute(gpx: string) {
		if (!browser) return;
		this.addRoutes([gpx]);
		this.focus = this.#index.get(gpx) ?? null;
	}

	/** Downloads everyone's routes once per visit, adding them in batches. */
	async loadPublic() {
		if (!browser || this.publicStatus === 'loading' || this.publicStatus === 'done') return;
		this.publicStatus = 'loading';
		this.showStatus = true;

		let pending: string[] = [];
		const flush = () => {
			if (pending.length) this.addRoutes(pending);
			pending = [];
		};
		const flusher = setInterval(flush, 500);

		try {
			await loadPublicRoutes({
				onRoute: (gpx) => pending.push(gpx),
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
