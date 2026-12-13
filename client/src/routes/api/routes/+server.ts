/**
 * GET /api/routes: the newest public routes as presigned S3 URLs. The
 * browser downloads each (small, gzipped) route file straight from S3.
 *
 * Cached in two places so map visits don't each list the bucket:
 * - per function instance, for CACHE_MS
 * - on Netlify's CDN via Netlify-CDN-Cache-Control
 * Signed URLs last an hour, longer than either cache.
 */
import type { RequestHandler } from '@sveltejs/kit';
import { getPublicRoutes } from '@/API';
import type { PublicRoutesResult } from '#lib/server/publicRoutes.ts';
import { reportError } from '#lib/report.ts';

const CACHE_MS = 5 * 60 * 1000;
let cache: { at: number; data: PublicRoutesResult } | null = null;

export const GET: RequestHandler = async () => {
	try {
		if (!cache || Date.now() - cache.at > CACHE_MS) {
			cache = { at: Date.now(), data: await getPublicRoutes() };
		}
		return Response.json(cache.data, {
			headers: {
				'Cache-Control': 'public, max-age=60',
				'Netlify-CDN-Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600'
			}
		});
	} catch (err) {
		console.error('[api/routes] listing public routes failed', err);
		reportError(err, 'routes.list');
		return Response.json(
			{ routes: [], truncated: false, error: 'Routes are unavailable right now.' },
			{ status: 503, headers: { 'Cache-Control': 'no-store' } }
		);
	}
};
