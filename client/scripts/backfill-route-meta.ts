/**
 * Fills ROUTE_META_TABLE with stats for GPX files already in S3, and repairs
 * rows the upload action failed to write.
 *
 * Reads the bucket with the AWS_*_PROD credentials. Writes to DynamoDB Local
 * when DYNAMODB_ENDPOINT is set, otherwise to the real table.
 *
 * Dry run by default (reads and computes, writes nothing):
 *   node --use-system-ca --env-file=.env scripts/backfill-route-meta.ts
 * Write rows that don't exist yet:
 *   ... scripts/backfill-route-meta.ts --write
 * Recompute every row (after bumping ROUTE_STATS_VERSION):
 *   ... scripts/backfill-route-meta.ts --write --overwrite
 *
 * --use-system-ca is needed on machines whose Node CA store can't verify
 * AWS's certificates.
 */
import { gunzipSync } from 'node:zlib';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { computeRouteStats } from '../src/lib/utils/routeStats.ts';
import { putRouteMeta } from '../src/lib/server/routeMeta.ts';

const PREFIXES = [
	{ prefix: 'routes/v1/', format: 'reduced-v1' },
	{ prefix: 'gpx/', format: 'original' }
] as const;
const CONCURRENCY = 8;
// Same cap as the upload path (config/gpx.ts maxSize)
const MAX_GPX_BYTES = 50 * 1024 * 1024;

const write = process.argv.includes('--write');
const overwrite = process.argv.includes('--overwrite');

const env = (name: string) => {
	const v = process.env[name]?.trim();
	if (!v) {
		console.error(`Missing ${name}`);
		process.exit(1);
	}
	return v;
};

const region = env('AWS_REGION_PROD');
const bucket = env('AWS_S3_BUCKET_GPX_PROD');
const table = env('ROUTE_META_TABLE');
const endpoint = process.env.DYNAMODB_ENDPOINT?.trim() || undefined;
const credentials = {
	accessKeyId: env('AWS_ACCESS_KEY_ID_PROD'),
	secretAccessKey: env('AWS_SECRET_ACCESS_KEY_PROD')
};

const s3 = new S3Client({ region, credentials });
const dynamo = new DynamoDBClient({ region, credentials, ...(endpoint ? { endpoint } : {}) });

console.log(
	`Reading s3://${bucket}, ${write ? 'writing' : 'DRY RUN, not writing'} to ` +
		`${table} at ${endpoint ?? `AWS ${region}`}${overwrite ? ' (overwrite)' : ''}`
);

type Job = { key: string; format: 'reduced-v1' | 'original'; lastModified: Date };
const jobs: Job[] = [];
for (const { prefix, format } of PREFIXES) {
	let token: string | undefined;
	do {
		const page = await s3.send(
			new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token })
		);
		for (const o of page.Contents ?? []) {
			if (o.Key?.endsWith('.gpx.gz') && (o.Size ?? 0) > 0) {
				jobs.push({ key: o.Key, format, lastModified: o.LastModified ?? new Date() });
			}
		}
		token = page.NextContinuationToken;
	} while (token);
}
console.log(`Found ${jobs.length} files`);

const counts = { written: 0, exists: 0, wouldWrite: 0, noPoints: 0, failed: 0 };

async function processJob(job: Job) {
	const id = job.key.slice(job.key.lastIndexOf('/') + 1).replace(/\.gpx\.gz$/, '');
	try {
		const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: job.key }));
		const bytes = Buffer.from(await res.Body!.transformToByteArray());
		const text =
			bytes[0] === 0x1f && bytes[1] === 0x8b
				? gunzipSync(bytes, { maxOutputLength: MAX_GPX_BYTES }).toString('utf8')
				: bytes.toString('utf8');

		const stats = computeRouteStats(text);
		if (!stats) {
			counts.noPoints++;
			console.warn(`  skipped, no GPX points (old JSON format?): ${job.key}`);
			return;
		}
		if (!write) {
			counts.wouldWrite++;
			return;
		}
		const result = await putRouteMeta(
			dynamo,
			table,
			{
				id,
				s3Key: job.key,
				format: job.format,
				createdAt: job.lastModified.toISOString(),
				...stats
			},
			{ overwrite }
		);
		counts[result]++;
	} catch (err) {
		counts.failed++;
		console.error(`  failed: ${job.key}`, err instanceof Error ? err.message : err);
	}
}

let next = 0;
await Promise.all(
	Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
		while (next < jobs.length) await processJob(jobs[next++]);
	})
);

console.log(counts);
if (counts.failed > 0) process.exit(1);
