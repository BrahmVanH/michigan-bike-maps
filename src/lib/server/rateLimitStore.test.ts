import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { DynamoRateLimiterStore } from './rateLimitStore';

/** In-memory stand-in for DynamoDB that implements ADD + if_not_exists. */
function fakeDynamo() {
	const items = new Map<string, { hits: number; expiresAt: number }>();
	const inputs: UpdateItemCommand['input'][] = [];
	const client = {
		send: vi.fn(async (cmd: UpdateItemCommand) => {
			const input = cmd.input;
			inputs.push(input);
			const key = input.Key!.pk.S!;
			const item = items.get(key) ?? {
				hits: 0,
				expiresAt: Number(input.ExpressionAttributeValues![':exp'].N)
			};
			item.hits += Number(input.ExpressionAttributeValues![':one'].N);
			items.set(key, item);
			return { Attributes: { hits: { N: String(item.hits) } } };
		})
	};
	return { client: client as unknown as DynamoDBClient, items, inputs, send: client.send };
}

afterEach(() => {
	vi.useRealTimers();
});

describe('DynamoRateLimiterStore', () => {
	it('counts hits per hash within a window', async () => {
		const db = fakeDynamo();
		const store = new DynamoRateLimiterStore(db.client, 'tbl');

		expect(await store.add('0aaa', 60_000)).toBe(1);
		expect(await store.add('0aaa', 60_000)).toBe(2);
		expect(await store.add('0bbb', 60_000)).toBe(1);
		expect(await store.add('0aaa', 60_000)).toBe(3);
	});

	it('starts a new counter when the window rolls over', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2025-06-01T12:00:30Z'));
		const db = fakeDynamo();
		const store = new DynamoRateLimiterStore(db.client, 'tbl');

		await store.add('0aaa', 60_000);
		expect(await store.add('0aaa', 60_000)).toBe(2);

		vi.setSystemTime(new Date('2025-06-01T12:01:00Z'));
		expect(await store.add('0aaa', 60_000)).toBe(1);

		const keys = [...db.items.keys()];
		expect(keys).toEqual([
			`0aaa#${Date.parse('2025-06-01T12:00:00Z')}`,
			`0aaa#${Date.parse('2025-06-01T12:01:00Z')}`
		]);
	});

	it('sends an atomic ADD with an expiry 5 minutes after the window ends', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2025-06-01T12:00:30Z'));
		const db = fakeDynamo();
		await new DynamoRateLimiterStore(db.client, 'mbm-rate-limits').add('0aaa', 60_000);

		const input = db.inputs[0];
		expect(input.TableName).toBe('mbm-rate-limits');
		expect(input.UpdateExpression).toBe(
			'ADD hits :one SET expiresAt = if_not_exists(expiresAt, :exp)'
		);
		expect(input.ReturnValues).toBe('UPDATED_NEW');
		expect(Number(input.ExpressionAttributeValues![':exp'].N)).toBe(
			Date.parse('2025-06-01T12:01:00Z') / 1000 + 300
		);
	});

	it('never puts anything but the hash and window in the key', async () => {
		const db = fakeDynamo();
		await new DynamoRateLimiterStore(db.client, 'tbl').add('2f00c0ffee', 3_600_000);
		expect(db.inputs[0].Key!.pk.S).toMatch(/^2f00c0ffee#\d+$/);
	});

	it('throws if DynamoDB returns no count, so the caller can fail closed', async () => {
		const client = { send: vi.fn(async () => ({})) } as unknown as DynamoDBClient;
		await expect(new DynamoRateLimiterStore(client, 'tbl').add('0aaa', 60_000)).rejects.toThrow(
			/no hit count/
		);
	});

	it('propagates DynamoDB errors', async () => {
		const client = {
			send: vi.fn(async () => Promise.reject(new Error('AccessDenied')))
		} as unknown as DynamoDBClient;
		await expect(new DynamoRateLimiterStore(client, 'tbl').add('0aaa', 60_000)).rejects.toThrow(
			'AccessDenied'
		);
	});
});
