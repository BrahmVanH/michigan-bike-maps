/**
 * Where uploads are stored, and which ones the public map shows.
 *
 * - `routes/v1/` holds uploads that went through the browser reducer and the
 *   trim sliders (format `reduced-v1`). These are shown on the public map.
 * - `gpx/` holds everything else (raw fallback uploads, and files from before
 *   the trim sliders existed). These are never listed publicly.
 */

export const PUBLIC_ROUTES_PREFIX = 'routes/v1/';
export const PRIVATE_GPX_PREFIX = 'gpx/';

/** Newest routes the map loads. Each one is a separate small S3 download. */
export const MAX_PUBLIC_ROUTES = 300;

/** Signed URL lifetime. Must outlast the CDN cache on /api/routes (5 min + 10 min stale). */
export const ROUTE_URL_EXPIRY_S = 3600;

export function storageKeyFor(fileName: string, format: 'reduced-v1' | 'original'): string {
	return (format === 'reduced-v1' ? PUBLIC_ROUTES_PREFIX : PRIVATE_GPX_PREFIX) + fileName;
}

export interface ListedObject {
	Key?: string;
	LastModified?: Date;
	Size?: number;
}

export interface PublicRoutesDeps {
	/** One page of ListObjectsV2 under `prefix`. */
	list(
		prefix: string,
		continuationToken?: string
	): Promise<{ Contents?: ListedObject[]; NextContinuationToken?: string }>;
	/** Presigned GET URL for `key`. */
	sign(key: string, expiresIn: number): Promise<string>;
}

export interface PublicRoute {
	id: string;
	url: string;
}

export interface PublicRoutesResult {
	routes: PublicRoute[];
	/** True when more routes exist than MAX_PUBLIC_ROUTES. */
	truncated: boolean;
}

// Guards against a runaway listing if the prefix ever fills with junk
const MAX_LIST_PAGES = 50;

export async function listPublicRoutes(deps: PublicRoutesDeps): Promise<PublicRoutesResult> {
	const objects: ListedObject[] = [];
	let token: string | undefined;
	let pages = 0;

	do {
		const page = await deps.list(PUBLIC_ROUTES_PREFIX, token);
		objects.push(...(page.Contents ?? []));
		token = page.NextContinuationToken;
	} while (token && ++pages < MAX_LIST_PAGES);

	const files = objects
		.filter(
			(o): o is ListedObject & { Key: string } => !!o.Key?.endsWith('.gpx.gz') && (o.Size ?? 0) > 0
		)
		.sort((a, b) => (b.LastModified?.getTime() ?? 0) - (a.LastModified?.getTime() ?? 0));

	const newest = files.slice(0, MAX_PUBLIC_ROUTES);
	const routes = await Promise.all(
		newest.map(async (o) => ({
			id: o.Key.slice(PUBLIC_ROUTES_PREFIX.length).replace(/\.gpx\.gz$/, ''),
			url: await deps.sign(o.Key, ROUTE_URL_EXPIRY_S)
		}))
	);

	return { routes, truncated: files.length > newest.length || !!token };
}
