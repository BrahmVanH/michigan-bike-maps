/**
 * Browser side of the public map: asks /api/routes for signed URLs, then
 * downloads and unzips each route file from S3, a few at a time.
 */
import type { PublicRouteStats } from '#lib/utils/routeStats.ts';

export interface PublicRoutesProgress {
	loaded: number;
	failed: number;
	total: number;
	truncated: boolean;
}

/** One entry from /api/routes. `stats` is missing for routes without a stats row. */
export interface PublicRouteEntry {
	id: string;
	url: string;
	stats?: PublicRouteStats;
}

const CONCURRENCY = 6;

async function gunzipToText(res: Response): Promise<string> {
	const bytes = new Uint8Array(await res.arrayBuffer());
	// S3 serves these as application/gzip without Content-Encoding, so the
	// browser hands us the compressed bytes
	if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
	return new Response(stream).text();
}

/**
 * Calls `onRoute` with each route's GPX XML (and its list entry) as it
 * arrives, and `onProgress` after each file. Resolves when every download
 * has finished or failed. Throws only if the route list itself can't be
 * fetched.
 */
export async function loadPublicRoutes({
	onRoute,
	onProgress,
	signal,
	fetchFn = fetch
}: {
	onRoute: (gpx: string, route: PublicRouteEntry) => void;
	onProgress?: (p: PublicRoutesProgress) => void;
	signal?: AbortSignal;
	fetchFn?: typeof fetch;
}): Promise<PublicRoutesProgress> {
	const res = await fetchFn('/api/routes', { signal });
	if (!res.ok) throw new Error(`Route list failed (${res.status})`);
	const { routes, truncated } = (await res.json()) as {
		routes: PublicRouteEntry[];
		truncated: boolean;
	};

	const progress: PublicRoutesProgress = { loaded: 0, failed: 0, total: routes.length, truncated };
	onProgress?.({ ...progress });

	let next = 0;
	async function worker() {
		while (next < routes.length && !signal?.aborted) {
			const route = routes[next++];
			try {
				const fileRes = await fetchFn(route.url, { signal });
				if (!fileRes.ok) throw new Error(String(fileRes.status));
				onRoute(await gunzipToText(fileRes), route);
				progress.loaded++;
			} catch {
				if (signal?.aborted) return;
				progress.failed++;
			}
			onProgress?.({ ...progress });
		}
	}

	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, routes.length) }, worker));
	return progress;
}
