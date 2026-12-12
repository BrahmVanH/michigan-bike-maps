import { describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { loadPublicRoutes } from './publicRoutes';

function fakeFetch(
	files: Record<string, Uint8Array | number>,
	list: { routes: { id: string; url: string }[]; truncated?: boolean } | number
) {
	return vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url === '/api/routes') {
			return typeof list === 'number'
				? new Response('{}', { status: list })
				: Response.json({ truncated: false, ...list });
		}
		const body = files[url];
		if (body === undefined || typeof body === 'number')
			return new Response('', { status: (body as number) ?? 404 });
		return new Response(new Uint8Array(body));
	}) as unknown as typeof fetch;
}

const gpx = (name: string) =>
	`<?xml version="1.0"?><gpx version="1.1" creator="michiganbikemaps.com"><!--${name}--></gpx>`;

describe('loadPublicRoutes', () => {
	it('downloads and unzips every route', async () => {
		const routes = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, url: `https://s3/r${i}` }));
		const files = Object.fromEntries(
			routes.map((r) => [r.url, new Uint8Array(gzipSync(gpx(r.id)))])
		);
		const got: string[] = [];

		const result = await loadPublicRoutes({
			onRoute: (g) => got.push(g),
			fetchFn: fakeFetch(files, { routes })
		});

		expect(result).toEqual({ loaded: 10, failed: 0, total: 10, truncated: false });
		expect(got.sort()).toEqual(routes.map((r) => gpx(r.id)).sort());
	});

	it('accepts uncompressed files too', async () => {
		const got: string[] = [];
		await loadPublicRoutes({
			onRoute: (g) => got.push(g),
			fetchFn: fakeFetch(
				{ u: new TextEncoder().encode(gpx('plain')) },
				{ routes: [{ id: 'p', url: 'u' }] }
			)
		});
		expect(got).toEqual([gpx('plain')]);
	});

	it('counts failed downloads without stopping the rest', async () => {
		const files = {
			a: new Uint8Array(gzipSync(gpx('a'))),
			b: 403,
			c: new Uint8Array([0x1f, 0x8b, 9, 9])
		};
		const routes = ['a', 'b', 'c'].map((u) => ({ id: u, url: u }));
		const progress = vi.fn();

		const result = await loadPublicRoutes({
			onRoute: () => {},
			onProgress: progress,
			fetchFn: fakeFetch(files, { routes })
		});

		expect(result).toMatchObject({ loaded: 1, failed: 2, total: 3 });
		expect(progress).toHaveBeenLastCalledWith({ loaded: 1, failed: 2, total: 3, truncated: false });
	});

	it('throws when the route list is unavailable', async () => {
		await expect(
			loadPublicRoutes({ onRoute: () => {}, fetchFn: fakeFetch({}, 503) })
		).rejects.toThrow(/503/);
	});

	it('passes truncation through', async () => {
		const result = await loadPublicRoutes({
			onRoute: () => {},
			fetchFn: fakeFetch({}, { routes: [], truncated: true })
		});
		expect(result).toEqual({ loaded: 0, failed: 0, total: 0, truncated: true });
	});
});
