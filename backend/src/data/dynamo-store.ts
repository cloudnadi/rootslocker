import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { badRequest } from '../lib/errors';
import {
  indexKeys,
  VersionConflictError,
  type PutCondition,
  type QueryParams,
  type QueryResult,
  type Store,
  type StoreItem,
  type WriteOp,
} from './store';

function conditionFor(cond?: PutCondition) {
  if (cond?.mustNotExist) return { ConditionExpression: 'attribute_not_exists(PK)' };
  if (cond?.expectedVersion !== undefined) {
    return cond.expectedVersion === 0
      ? { ConditionExpression: 'attribute_not_exists(PK) OR #v = :v', ExpressionAttributeNames: { '#v': 'version' }, ExpressionAttributeValues: { ':v': 0 } }
      : { ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' }, ExpressionAttributeValues: { ':v': cond.expectedVersion } };
  }
  return {};
}

function isConditionalFailure(err: unknown) {
  const name = (err as { name?: string })?.name;
  return name === 'ConditionalCheckFailedException' || name === 'TransactionCanceledException';
}

export class DynamoStore implements Store {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client = new DynamoDBClient({}),
  ) {
    this.doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  }

  async get(pk: string, sk: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.tableName, Key: { PK: pk, SK: sk }, ConsistentRead: true }));
    return res.Item as StoreItem | undefined;
  }

  async put(item: StoreItem, cond?: PutCondition) {
    try {
      await this.doc.send(new PutCommand({ TableName: this.tableName, Item: item, ...conditionFor(cond) }));
    } catch (err) {
      if (isConditionalFailure(err)) throw new VersionConflictError();
      throw err;
    }
  }

  async delete(pk: string, sk: string) {
    await this.doc.send(new DeleteCommand({ TableName: this.tableName, Key: { PK: pk, SK: sk } }));
  }

  private buildQuery(params: Omit<QueryParams, 'limit' | 'cursor'>): QueryCommandInput {
    const [pkAttr, skAttr] = indexKeys(params.index);
    const names: Record<string, string> = { '#pk': pkAttr };
    const values: Record<string, unknown> = { ':pk': params.pk };
    let expr = '#pk = :pk';
    if (params.skPrefix) {
      names['#sk'] = skAttr;
      values[':skp'] = params.skPrefix;
      expr += ' AND begins_with(#sk, :skp)';
    } else if (params.skBetween) {
      names['#sk'] = skAttr;
      values[':a'] = params.skBetween[0];
      values[':b'] = params.skBetween[1];
      expr += ' AND #sk BETWEEN :a AND :b';
    }
    return {
      TableName: this.tableName,
      IndexName: params.index,
      KeyConditionExpression: expr,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ScanIndexForward: !params.descending,
    };
  }

  async query(params: QueryParams): Promise<QueryResult> {
    let startKey: Record<string, unknown> | undefined;
    if (params.cursor) {
      try {
        startKey = JSON.parse(Buffer.from(params.cursor, 'base64url').toString('utf8'));
      } catch {
        throw badRequest('Invalid cursor');
      }
    }
    const res = await this.doc.send(
      new QueryCommand({ ...this.buildQuery(params), Limit: params.limit ?? 100, ExclusiveStartKey: startKey }),
    );
    return {
      items: (res.Items ?? []) as StoreItem[],
      cursor: res.LastEvaluatedKey ? Buffer.from(JSON.stringify(res.LastEvaluatedKey)).toString('base64url') : undefined,
    };
  }

  async count(params: Omit<QueryParams, 'limit' | 'cursor'>) {
    let total = 0;
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await this.doc.send(new QueryCommand({ ...this.buildQuery(params), Select: 'COUNT', ExclusiveStartKey: startKey }));
      total += res.Count ?? 0;
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return total;
  }

  async increment(pk: string, sk: string, attribute: string, by = 1, expiresAt?: number) {
    const res = await this.doc.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { PK: pk, SK: sk },
        UpdateExpression: expiresAt === undefined ? 'ADD #a :by' : 'ADD #a :by SET #exp = if_not_exists(#exp, :exp)',
        ExpressionAttributeNames: { '#a': attribute, ...(expiresAt === undefined ? {} : { '#exp': 'expiresAt' }) },
        ExpressionAttributeValues: { ':by': by, ...(expiresAt === undefined ? {} : { ':exp': expiresAt }) },
        ReturnValues: 'UPDATED_NEW',
      }),
    );
    return Number(res.Attributes?.[attribute]);
  }

  async transactWrite(ops: WriteOp[]) {
    try {
      await this.doc.send(
        new TransactWriteCommand({
          TransactItems: ops.map((op) =>
            op.type === 'put'
              ? { Put: { TableName: this.tableName, Item: op.item, ...conditionFor(op) } }
              : { Delete: { TableName: this.tableName, Key: { PK: op.pk, SK: op.sk } } },
          ),
        }),
      );
    } catch (err) {
      if (isConditionalFailure(err)) throw new VersionConflictError();
      throw err;
    }
  }
}
