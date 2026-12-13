import { describe, expect, it, vi } from 'vitest';
import {
	listPublicRoutes,
	MAX_PUBLIC_ROUTES,
	PUBLIC_ROUTES_PREFIX,
	ROUTE_URL_EXPIRY_S,
	storageKeyFor,
	type ListedObject,
	type PublicRoutesDeps
} from './publicRoutes';

describe('storageKeyFor', () => {
	it('puts only reduced uploads under the public prefix', () => {
		expect(storageKeyFor('abc.gpx.gz', 'reduced-v1')).toBe('routes/v1/abc.gpx.gz');
		expect(storageKeyFor('abc.gpx.gz', 'original')).toBe('gpx/abc.gpx.gz');
	});
});

const obj = (name: string, minutesAgo: number, size = 1000): ListedObject => ({
	Key: PUBLIC_ROUTES_PREFIX + name,
	LastModified: new Date(Date.UTC(2025, 5, 1, 12) - minutesAgo * 60_000),
	Size: size
});

function deps(
	pages: ListedObject[][]
): PublicRoutesDeps & { list: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> } {
	return {
		list: vi.fn(async (_prefix: string, token?: string) => {
			const i = token ? Number(token) : 0;
			return {
				Contents: pages[i],
				NextContinuationToken: i + 1 < pages.length ? String(i + 1) : undefined
			};
		}),
		sign: vi.fn(async (key: string) => `https://bucket.s3.us-east-2.amazonaws.com/${key}?sig=1`)
	};
}

describe('listPublicRoutes', () => {
	it('lists only the public prefix and returns newest first', async () => {
		const d = deps([[obj('old.gpx.gz', 60), obj('new.gpx.gz', 1), obj('mid.gpx.gz', 30)]]);
		const result = await listPublicRoutes(d);

		expect(d.list).toHaveBeenCalledWith(PUBLIC_ROUTES_PREFIX, undefined);
		expect(result.routes.map((r) => r.id)).toEqual(['new', 'mid', 'old']);
		expect(result.routes[0].url).toContain('routes/v1/new.gpx.gz');
		expect(result.truncated).toBe(false);
	});

	it('follows pagination', async () => {
		const d = deps([[obj('a.gpx.gz', 3)], [obj('b.gpx.gz', 2)], [obj('c.gpx.gz', 1)]]);
		const result = await listPublicRoutes(d);
		expect(d.list).toHaveBeenCalledTimes(3);
		expect(result.routes.map((r) => r.id)).toEqual(['c', 'b', 'a']);
	});

	it('skips non-route files and empty objects', async () => {
		const d = deps([
			[obj('a.gpx.gz', 1), obj('notes.txt', 1), obj('empty.gpx.gz', 1, 0), { Key: undefined }]
		]);
		expect((await listPublicRoutes(d)).routes.map((r) => r.id)).toEqual(['a']);
	});

	it(`caps at ${MAX_PUBLIC_ROUTES} routes and reports truncation`, async () => {
		const many = Array.from({ length: MAX_PUBLIC_ROUTES + 5 }, (_, i) => obj(`r${i}.gpx.gz`, i));
		const d = deps([many]);
		const result = await listPublicRoutes(d);

		expect(result.routes).toHaveLength(MAX_PUBLIC_ROUTES);
		expect(result.routes[0].id).toBe('r0');
		expect(result.truncated).toBe(true);
		expect(d.sign).toHaveBeenCalledTimes(MAX_PUBLIC_ROUTES);
	});

	it('signs URLs for an hour', async () => {
		const d = deps([[obj('a.gpx.gz', 1)]]);
		await listPublicRoutes(d);
		expect(d.sign).toHaveBeenCalledWith(PUBLIC_ROUTES_PREFIX + 'a.gpx.gz', ROUTE_URL_EXPIRY_S);
		expect(ROUTE_URL_EXPIRY_S).toBeGreaterThanOrEqual(15 * 60);
	});

	it('handles an empty bucket', async () => {
		expect(await listPublicRoutes(deps([[]]))).toEqual({ routes: [], truncated: false });
	});
});

describe('listPublicRoutes: stats', () => {
	const stats = {
		distanceM: 5000,
		elevationGainM: 40,
		elevationLossM: 38,
		bbox: [-87.5, 46.4, -87.3, 46.6] as [number, number, number, number],
		createdAt: '2025-06-01T12:00:00.000Z'
	};

	it('attaches stats to the routes that have them', async () => {
		const d = deps([[obj('a.gpx.gz', 2), obj('b.gpx.gz', 1)]]);
		const lookup = vi.fn(async () => new Map([['a', stats]]));
		const result = await listPublicRoutes({ ...d, stats: lookup });

		expect(lookup).toHaveBeenCalledWith(['b', 'a']);
		expect(result.routes.find((r) => r.id === 'a')!.stats).toEqual(stats);
		expect(result.routes.find((r) => r.id === 'b')).not.toHaveProperty('stats');
	});

	it('still lists routes when the stats lookup fails', async () => {
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = deps([[obj('a.gpx.gz', 1)]]);
		const result = await listPublicRoutes({
			...d,
			stats: async () => {
				throw new Error('DynamoDB down');
			}
		});

		expect(result.routes.map((r) => r.id)).toEqual(['a']);
		expect(result.routes[0]).not.toHaveProperty('stats');
		expect(errorLog).toHaveBeenCalled();
		errorLog.mockRestore();
	});

	it('skips the lookup when there are no routes', async () => {
		const lookup = vi.fn();
		await listPublicRoutes({ ...deps([[]]), stats: lookup });
		expect(lookup).not.toHaveBeenCalled();
	});
});
