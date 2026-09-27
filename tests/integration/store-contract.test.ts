import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DynamoStore } from '../../backend/src/data/dynamo-store';
import { MemoryStore } from '../../backend/src/data/memory-store';
import type { Store } from '../../backend/src/data/store';

/**
 * The same contract must hold for MemoryStore (local/tests) and DynamoStore (AWS).
 * DynamoDB runs only when DYNAMODB_ENDPOINT is set (CI starts amazon/dynamodb-local).
 */
const endpoint = process.env.DYNAMODB_ENDPOINT;
const tableName = `rootslocker-it-${Date.now()}`;
const client = endpoint ? new DynamoDBClient({ endpoint, region: 'local', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } }) : undefined;

const gsi = (n: number) => ({
  IndexName: `GSI${n}`,
  KeySchema: [{ AttributeName: `GSI${n}PK`, KeyType: 'HASH' as const }, { AttributeName: `GSI${n}SK`, KeyType: 'RANGE' as const }],
  Projection: { ProjectionType: 'ALL' as const },
});

const stores: [string, () => Store][] = [['MemoryStore', () => new MemoryStore()]];
if (client) stores.push(['DynamoStore', () => new DynamoStore(tableName, client)]);

beforeAll(async () => {
  if (!client) return;
  await client.send(
    new CreateTableCommand({
      TableName: tableName,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'GSI3PK', 'GSI3SK'].map((n) => ({ AttributeName: n, AttributeType: 'S' as const })),
      KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
      GlobalSecondaryIndexes: [gsi(1), gsi(2), gsi(3)],
    }),
  );
});

afterAll(async () => {
  if (client) await client.send(new DeleteTableCommand({ TableName: tableName }));
});

describe.each(stores)('%s contract', (_name, make) => {
  it('conditional put + optimistic locking', async () => {
    const s = make();
    const pk = `T#${Math.random()}`;
    await s.put({ PK: pk, SK: 'META', version: 1 }, { mustNotExist: true });
    await expect(s.put({ PK: pk, SK: 'META', version: 1 }, { mustNotExist: true })).rejects.toThrow();
    await expect(s.put({ PK: pk, SK: 'META', version: 2 }, { expectedVersion: 5 })).rejects.toThrow();
    await s.put({ PK: pk, SK: 'META', version: 2 }, { expectedVersion: 1 });
    expect((await s.get(pk, 'META'))?.version).toBe(2);
  });

  it('GSI queries with prefix, range, order and pagination', async () => {
    const s = make();
    const owner = `OWNER#${Math.random()}`;
    for (let i = 0; i < 5; i++) await s.put({ PK: `X#${owner}#${i}`, SK: 'META', GSI1PK: owner, GSI1SK: `ITEM#2026-01-0${i + 1}` });
    await s.put({ PK: `Y#${owner}`, SK: 'META', GSI1PK: owner, GSI1SK: 'OTHER#2026' });
    const page1 = await s.query({ index: 'GSI1', pk: owner, skPrefix: 'ITEM#', limit: 3, descending: true });
    expect(page1.items.map((i) => i.GSI1SK)).toEqual(['ITEM#2026-01-05', 'ITEM#2026-01-04', 'ITEM#2026-01-03']);
    const page2 = await s.query({ index: 'GSI1', pk: owner, skPrefix: 'ITEM#', limit: 3, descending: true, cursor: page1.cursor });
    expect(page2.items).toHaveLength(2);
    expect(await s.count({ index: 'GSI1', pk: owner, skBetween: ['ITEM#2026-01-02', 'ITEM#2026-01-04'] })).toBe(3);
  });

  it('atomic counters and transactions', async () => {
    const s = make();
    const pk = `C#${Math.random()}`;
    expect(await s.increment(pk, 'COUNTER', 'value')).toBe(1);
    expect(await s.increment(pk, 'COUNTER', 'value')).toBe(2);
    await s.put({ PK: `${pk}-a`, SK: 'META' });
    await expect(s.transactWrite([{ type: 'put', item: { PK: `${pk}-b`, SK: 'META' } }, { type: 'put', item: { PK: `${pk}-a`, SK: 'META' }, mustNotExist: true }])).rejects.toThrow();
    expect(await s.get(`${pk}-b`, 'META')).toBeUndefined();
  });
});
