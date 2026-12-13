/**
 * DynamoDB-backed store for sveltekit-rate-limiter, so limits are shared by
 * every Netlify function instance instead of living in one instance's memory.
 *
 * Fixed-window counters: each (limiter, client, window) gets one item that is
 * incremented atomically with UpdateItem ADD. Items carry an `expiresAt`
 * (epoch seconds) attribute; enable DynamoDB TTL on it so old windows are
 * deleted automatically. Keys contain the limiter's SHA-256 hash, never a
 * raw IP address.
 *
 * Fixed windows allow up to 2x the rate across a window boundary (e.g. 10 at
 * 12:59 and 10 at 13:00). That's acceptable for upload abuse protection.
 *
 * Table: partition key `pk` (String), on-demand billing, TTL on `expiresAt`.
 */
import { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import type { RateLimiterStore } from 'sveltekit-rate-limiter/server';

// Keep items a few minutes past their window so clock skew can't resurrect a count
const EXPIRY_GRACE_S = 300;

export class DynamoRateLimiterStore implements RateLimiterStore {
	private readonly client: DynamoDBClient;
	private readonly table: string;

	constructor(client: DynamoDBClient, table: string) {
		this.client = client;
		this.table = table;
	}

	async add(hash: string, ttl: number): Promise<number> {
		const windowStart = Math.floor(Date.now() / ttl) * ttl;
		const expiresAt = Math.ceil((windowStart + ttl) / 1000) + EXPIRY_GRACE_S;

		const res = await this.client.send(
			new UpdateItemCommand({
				TableName: this.table,
				Key: { pk: { S: `${hash}#${windowStart}` } },
				UpdateExpression: 'ADD hits :one SET expiresAt = if_not_exists(expiresAt, :exp)',
				ExpressionAttributeValues: {
					':one': { N: '1' },
					':exp': { N: String(expiresAt) }
				},
				ReturnValues: 'UPDATED_NEW'
			})
		);

		const hits = Number(res.Attributes?.hits?.N);
		if (!Number.isFinite(hits)) throw new Error('DynamoDB returned no hit count');
		return hits;
	}

	// Items expire through DynamoDB TTL; nothing to clear.
	async clear(): Promise<void> {}
}
