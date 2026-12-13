/**
 * Creates the route stats table in DynamoDB Local. Refuses to run without
 * DYNAMODB_ENDPOINT so it can't create anything in real AWS; create the AWS
 * table with the CLI instead (see README / PR notes).
 *
 *   node --env-file=.env scripts/create-local-route-meta-table.ts
 */
import {
	CreateTableCommand,
	DescribeTableCommand,
	DynamoDBClient,
	ResourceNotFoundException
} from '@aws-sdk/client-dynamodb';

const endpoint = process.env.DYNAMODB_ENDPOINT;
const table = process.env.ROUTE_META_TABLE;

if (!endpoint || !table) {
	console.error('Set DYNAMODB_ENDPOINT and ROUTE_META_TABLE (local only).');
	process.exit(1);
}

const client = new DynamoDBClient({
	endpoint,
	region: process.env.AWS_REGION_PROD || 'us-east-2',
	// DynamoDB Local accepts any credentials
	credentials: { accessKeyId: 'local', secretAccessKey: 'local' }
});

try {
	await client.send(new DescribeTableCommand({ TableName: table }));
	console.log(`Table ${table} already exists at ${endpoint}`);
} catch (err) {
	if (!(err instanceof ResourceNotFoundException)) throw err;
	await client.send(
		new CreateTableCommand({
			TableName: table,
			AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
			KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
			BillingMode: 'PAY_PER_REQUEST'
		})
	);
	console.log(`Created ${table} at ${endpoint}`);
}
