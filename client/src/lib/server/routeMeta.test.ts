import { describe, expect, it, vi } from 'vitest';
import {
	BatchGetItemCommand,
	ConditionalCheckFailedException,
	PutItemCommand,
	type AttributeValue,
	type DynamoDBClient
} from '@aws-sdk/client-dynamodb';
import { getPublicRouteStats, putRouteMeta, type RouteMeta } from './routeMeta';

type Item = Record<string, AttributeValue>;

/** In-memory table that supports PutItem (+ attribute_not_exists) and BatchGetItem. */
function fakeDynamo({ unprocessedOnce = false } = {}) {
	const items = new Map<string, Item>();
	let withheld = false;
	const send = vi.fn(async (cmd: unknown) => {
		if (cmd instanceof PutItemCommand) {
			const item = cmd.input.Item!;
			const id = item.id.S!;
			if (cmd.input.ConditionExpression && items.has(id)) {
				throw new ConditionalCheckFailedException({ message: 'exists', $metadata: {} });
			}
			items.set(id, item);
			return {};
		}
		if (cmd instanceof BatchGetItemCommand) {
			const [table, req] = Object.entries(cmd.input.RequestItems!)[0];
			let keys = req.Keys!;
			let unprocessed: Item[] = [];
			if (unprocessedOnce && !withheld && keys.length > 1) {
				withheld = true;
				unprocessed = keys.slice(1);
				keys = keys.slice(0, 1);
			}
			return {
				Responses: {
					[table]: keys.map((k) => items.get(k.id.S!)).filter((x): x is Item => !!x)
				},
				UnprocessedKeys: unprocessed.length ? { [table]: { Keys: unprocessed } } : {}
			};
		}
		throw new Error('unexpected command');
	});
	return { client: { send } as unknown as DynamoDBClient, items, send };
}

const meta = (id: string, overrides: Partial<RouteMeta> = {}): RouteMeta => ({
	id,
	s3Key: `routes/v1/${id}.gpx.gz`,
	format: 'reduced-v1',
	createdAt: '2025-06-01T12:00:00.000Z',
	statsVersion: 1,
	pointCount: 120,
	distanceM: 12_345,
	elevationGainM: 210,
	elevationLossM: 190,
	bbox: [-87.5, 46.4, -87.3, 46.6],
	...overrides
});

describe('putRouteMeta', () => {
	it('writes a row and refuses to overwrite it by default', async () => {
		const db = fakeDynamo();
		expect(await putRouteMeta(db.client, 't', meta('a'))).toBe('written');
		expect(await putRouteMeta(db.client, 't', meta('a', { distanceM: 1 }))).toBe('exists');
		expect(db.items.get('a')!.distanceM).toEqual({ N: '12345' });
	});

	it('overwrites when asked', async () => {
		const db = fakeDynamo();
		await putRouteMeta(db.client, 't', meta('a'));
		expect(await putRouteMeta(db.client, 't', meta('a', { distanceM: 1 }), { overwrite: true })).toBe(
			'written'
		);
		expect(db.items.get('a')!.distanceM).toEqual({ N: '1' });
	});

	it('leaves elevation attributes off when there is no elevation data', async () => {
		const db = fakeDynamo();
		await putRouteMeta(db.client, 't', meta('a', { elevationGainM: null, elevationLossM: null }));
		const item = db.items.get('a')!;
		expect(item).not.toHaveProperty('elevationGainM');
		expect(item).not.toHaveProperty('elevationLossM');
	});

	it('passes other DynamoDB errors through', async () => {
		const client = {
			send: vi.fn(async () => {
				throw new Error('throttled');
			})
		} as unknown as DynamoDBClient;
		await expect(putRouteMeta(client, 't', meta('a'))).rejects.toThrow('throttled');
	});
});

describe('getPublicRouteStats', () => {
	it('round-trips the public fields and skips ids without rows', async () => {
		const db = fakeDynamo();
		await putRouteMeta(db.client, 't', meta('a', { movingS: 3600, elapsedS: 4000 }));
		await putRouteMeta(db.client, 't', meta('b', { elevationGainM: null, elevationLossM: null }));

		const stats = await getPublicRouteStats(db.client, 't', ['a', 'b', 'missing']);
		expect([...stats.keys()].sort()).toEqual(['a', 'b']);
		expect(stats.get('a')).toEqual({
			distanceM: 12_345,
			elevationGainM: 210,
			elevationLossM: 190,
			bbox: [-87.5, 46.4, -87.3, 46.6],
			createdAt: '2025-06-01T12:00:00.000Z',
			movingS: 3600,
			elapsedS: 4000
		});
		expect(stats.get('b')!.elevationGainM).toBeNull();
		expect(stats.get('b')!.movingS).toBeNull();
	});

	it('splits requests into batches of 100', async () => {
		const db = fakeDynamo();
		const ids = Array.from({ length: 250 }, (_, i) => `r${i}`);
		await getPublicRouteStats(db.client, 't', ids);
		const batches = db.send.mock.calls.map(
			([cmd]) => (cmd as BatchGetItemCommand).input.RequestItems!.t.Keys!.length
		);
		expect(batches).toEqual([100, 100, 50]);
	});

	it('retries unprocessed keys', async () => {
		const db = fakeDynamo({ unprocessedOnce: true });
		await putRouteMeta(db.client, 't', meta('a'));
		await putRouteMeta(db.client, 't', meta('b'));
		db.send.mockClear();

		const stats = await getPublicRouteStats(db.client, 't', ['a', 'b']);
		expect(stats.size).toBe(2);
		expect(db.send).toHaveBeenCalledTimes(2);
	});

	it('drops malformed rows instead of passing them to the map', async () => {
		const db = fakeDynamo();
		db.items.set('bad', { id: { S: 'bad' }, distanceM: { N: 'oops' } });
		const stats = await getPublicRouteStats(db.client, 't', ['bad']);
		expect(stats.size).toBe(0);
	});
});
