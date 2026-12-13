/**
 * Route metadata in DynamoDB (ROUTE_META_TABLE): one item per stored GPX
 * file, holding the stats from routeStats.ts.
 *
 * S3 stays the source of truth for which routes exist. This table only adds
 * numbers to them, so a missing or failed row means a route shows up without
 * stats, never that it disappears. Rows written by the upload action can be
 * filled in later by scripts/backfill-route-meta.ts.
 *
 * Table: partition key `id` (String, the file's UUID), on-demand billing.
 */
import {
	BatchGetItemCommand,
	ConditionalCheckFailedException,
	PutItemCommand,
	type AttributeValue,
	type DynamoDBClient
} from '@aws-sdk/client-dynamodb';
import type { PublicRouteStats, RouteStats } from '#lib/utils/routeStats.ts';

export type { PublicRouteStats } from '#lib/utils/routeStats.ts';

export interface RouteMeta extends RouteStats {
	id: string;
	s3Key: string;
	format: 'reduced-v1' | 'original';
	/** ISO 8601. Upload time, or the S3 LastModified for backfilled rows. */
	createdAt: string;
	/** Checked, browser-reported durations (server/rideStats.ts). Omit when unknown. */
	movingS?: number;
	elapsedS?: number;
}

const BATCH_GET_MAX = 100;
const BATCH_GET_RETRIES = 3;

type Item = Record<string, AttributeValue>;

const n = (v: number): AttributeValue => ({ N: String(v) });

function toItem(meta: RouteMeta): Item {
	const item: Item = {
		id: { S: meta.id },
		s3Key: { S: meta.s3Key },
		format: { S: meta.format },
		createdAt: { S: meta.createdAt },
		statsVersion: n(meta.statsVersion),
		pointCount: n(meta.pointCount),
		distanceM: n(meta.distanceM),
		bbox: { L: meta.bbox.map(n) }
	};
	// Missing attribute means "no elevation data", not 0 m of climbing
	if (meta.elevationGainM !== null) item.elevationGainM = n(meta.elevationGainM);
	if (meta.elevationLossM !== null) item.elevationLossM = n(meta.elevationLossM);
	if (meta.movingS !== undefined) item.movingS = n(meta.movingS);
	if (meta.elapsedS !== undefined) item.elapsedS = n(meta.elapsedS);
	return item;
}

const num = (v: AttributeValue | undefined): number | null => {
	const x = v?.N === undefined ? NaN : Number(v.N);
	return Number.isFinite(x) ? x : null;
};

function toPublicStats(item: Item): PublicRouteStats | null {
	const distanceM = num(item.distanceM);
	const bbox = item.bbox?.L?.map(num);
	const createdAt = item.createdAt?.S;
	if (distanceM === null || !createdAt || bbox?.length !== 4 || bbox.some((x) => x === null)) {
		return null;
	}
	return {
		distanceM,
		elevationGainM: num(item.elevationGainM),
		elevationLossM: num(item.elevationLossM),
		bbox: bbox as [number, number, number, number],
		createdAt,
		movingS: num(item.movingS),
		elapsedS: num(item.elapsedS)
	};
}

/**
 * Writes a row. Returns 'exists' instead of overwriting unless `overwrite`
 * is set (the backfill uses that to recompute after a stats version bump).
 */
export async function putRouteMeta(
	client: DynamoDBClient,
	table: string,
	meta: RouteMeta,
	{ overwrite = false }: { overwrite?: boolean } = {}
): Promise<'written' | 'exists'> {
	try {
		await client.send(
			new PutItemCommand({
				TableName: table,
				Item: toItem(meta),
				...(overwrite ? {} : { ConditionExpression: 'attribute_not_exists(id)' })
			})
		);
		return 'written';
	} catch (err) {
		if (err instanceof ConditionalCheckFailedException) return 'exists';
		throw err;
	}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Stats for the given ids. Ids without a row are left out of the map.
 * Throws if DynamoDB errors or keeps returning unprocessed keys.
 */
export async function getPublicRouteStats(
	client: DynamoDBClient,
	table: string,
	ids: string[]
): Promise<Map<string, PublicRouteStats>> {
	const found = new Map<string, PublicRouteStats>();
	const unique = [...new Set(ids)];

	for (let i = 0; i < unique.length; i += BATCH_GET_MAX) {
		let keys: Item[] = unique.slice(i, i + BATCH_GET_MAX).map((id) => ({ id: { S: id } }));

		for (let attempt = 0; keys.length > 0; attempt++) {
			if (attempt > BATCH_GET_RETRIES) {
				throw new Error(`DynamoDB left ${keys.length} route keys unprocessed`);
			}
			if (attempt > 0) await sleep(50 * 2 ** attempt);

			const res = await client.send(
				new BatchGetItemCommand({
					RequestItems: {
						[table]: {
							Keys: keys,
							ProjectionExpression:
								'#id, distanceM, elevationGainM, elevationLossM, bbox, createdAt, movingS, elapsedS',
							ExpressionAttributeNames: { '#id': 'id' }
						}
					}
				})
			);

			for (const item of res.Responses?.[table] ?? []) {
				const id = item.id?.S;
				const stats = id ? toPublicStats(item) : null;
				if (id && stats) found.set(id, stats);
			}
			keys = res.UnprocessedKeys?.[table]?.Keys ?? [];
		}
	}

	return found;
}
