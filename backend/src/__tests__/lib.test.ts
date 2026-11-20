import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseGroups, resolveAdminAuth, resolveCustomerAuth } from '../auth/context';
import { redact } from '../lib/logger';
import { MemoryStore } from '../data/memory-store';
import { Router } from '../lib/http';
import { formatLockerId, newId } from '../lib/ids';
import { partialUpdate } from '../lib/validation';
import { z } from 'zod';
import { event } from './helpers';

describe('auth context', () => {
  it('parses Cognito groups from arrays and API Gateway bracket strings', () => {
    expect(parseGroups(['A', 'B'])).toEqual(['A', 'B']);
    expect(parseGroups('[SUPER_ADMIN FINANCE]')).toEqual(['SUPER_ADMIN', 'FINANCE']);
    expect(parseGroups(undefined)).toEqual([]);
  });

  it('rejects requests without a token', async () => {
    await expect(resolveCustomerAuth(event('GET', '/me'))).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejects admin identities on the customer API and customers on the admin API', async () => {
    await expect(resolveCustomerAuth(event('GET', '/me', { claims: { sub: 'x', 'cognito:groups': ['SUPER_ADMIN'] } }))).rejects.toMatchObject({ statusCode: 403 });
    await expect(resolveAdminAuth(event('GET', '/admin/me', { claims: { sub: 'x' } }))).rejects.toMatchObject({ statusCode: 403 });
  });

  it('rejects access tokens (token_use must be id)', async () => {
    await expect(resolveCustomerAuth(event('GET', '/me', { claims: { sub: 'x', token_use: 'access' } }))).rejects.toMatchObject({ statusCode: 401 });
  });

  it('resolves admin permissions from roles', async () => {
    const a = await resolveAdminAuth(event('GET', '/admin/me', { claims: { sub: 'x', 'cognito:groups': ['FINANCE'] } }));
    expect(a.permissions.has('refunds:write')).toBe(true);
    expect(a.permissions.has('config:write')).toBe(false);
  });
});

describe('logger redaction', () => {
  it('redacts secrets and masks PII', () => {
    const out = redact({ password: 'x', authorization: 'Bearer abc', email: 'someone@example.com', note: 'call +81 90 1234 5678' }) as Record<string, string>;
    expect(out.password).toBe('[redacted]');
    expect(out.authorization).toBe('[redacted]');
    expect(out.email).toBe('s***@example.com');
    expect(out.note).toBe('call [phone]');
  });
});

describe('ids', () => {
  it('generates sortable ids and locker ids', () => {
    const a = newId(1000);
    const b = newId(2000);
    expect(a < b).toBe(true);
    expect(a).toHaveLength(26);
    expect(formatLockerId(1234)).toBe('ROOTS-001234');
  });
});

describe('router', () => {
  it('matches path params and methods', () => {
    const r = new Router().get('/me/items/{id}', async () => 1);
    expect(r.match('GET', '/me/items/abc')?.params).toEqual({ id: 'abc' });
    expect(r.match('POST', '/me/items/abc')).toBeUndefined();
    expect(r.match('GET', '/me/items')).toBeUndefined();
  });
});

describe('memory store', () => {
  it('enforces conditional writes and optimistic locking', async () => {
    const s = new MemoryStore();
    await s.put({ PK: 'A', SK: 'META', version: 1 }, { mustNotExist: true });
    await expect(s.put({ PK: 'A', SK: 'META', version: 1 }, { mustNotExist: true })).rejects.toThrow();
    await expect(s.put({ PK: 'A', SK: 'META', version: 3 }, { expectedVersion: 2 })).rejects.toThrow();
    await s.put({ PK: 'A', SK: 'META', version: 2 }, { expectedVersion: 1 });
    expect((await s.get('A', 'META'))?.version).toBe(2);
  });

  it('paginates queries in sort-key order', async () => {
    const s = new MemoryStore();
    for (let i = 0; i < 5; i++) await s.put({ PK: `X${i}`, SK: 'META', GSI3PK: 'T', GSI3SK: `2026-01-0${i}` });
    const p1 = await s.query({ index: 'GSI3', pk: 'T', limit: 2 });
    const p2 = await s.query({ index: 'GSI3', pk: 'T', limit: 2, cursor: p1.cursor });
    expect(p1.items.map((i) => i.PK)).toEqual(['X0', 'X1']);
    expect(p2.items.map((i) => i.PK)).toEqual(['X2', 'X3']);
    expect(await s.count({ index: 'GSI3', pk: 'T', skBetween: ['2026-01-01', '2026-01-03'] })).toBe(3);
  });

  it('applies transactions atomically', async () => {
    const s = new MemoryStore();
    await s.put({ PK: 'B', SK: 'META' });
    await expect(s.transactWrite([{ type: 'put', item: { PK: 'C', SK: 'META' } }, { type: 'put', item: { PK: 'B', SK: 'META' }, mustNotExist: true }])).rejects.toThrow();
    expect(await s.get('C', 'META')).toBeUndefined();
  });
});

describe('origin verification', () => {
  it('rejects requests that bypass CloudFront when a secret is configured', async () => {
    const { assertFromCloudFront } = await import('../lib/http');
    process.env.ORIGIN_VERIFY_SECRET = 's3cret-value';
    try {
      expect(() => assertFromCloudFront({})).toThrow();
      expect(() => assertFromCloudFront({ 'x-origin-verify': 'wrong-value!' })).toThrow();
      expect(() => assertFromCloudFront({ 'x-origin-verify': 's3cret-value' })).not.toThrow();
    } finally {
      delete process.env.ORIGIN_VERIFY_SECRET;
    }
  });
});

describe('partialUpdate', () => {
  const schema = z.object({ name: z.string(), status: z.enum(['DRAFT', 'ACTIVE']).default('DRAFT'), stock: z.number().default(0) });

  it('leaves out fields an update does not send (zod 4 would otherwise fill in defaults)', () => {
    expect(partialUpdate(schema).parse({ name: 'Ghee' })).toEqual({ name: 'Ghee' });
    expect(schema.partial().parse({ name: 'Ghee' })).toEqual({ name: 'Ghee', status: 'DRAFT', stock: 0 }); // the behaviour avoided
  });

  it('still validates the fields that are sent', () => {
    expect(partialUpdate(schema).parse({ status: 'ACTIVE', stock: 3 })).toEqual({ status: 'ACTIVE', stock: 3 });
    expect(partialUpdate(schema).safeParse({ status: 'GONE' }).success).toBe(false);
  });
});

describe('scripts/check-backend-hcl.sh', () => {
  const script = resolve(__dirname, '../../../scripts/check-backend-hcl.sh');
  const good = 'bucket = "rootslocker-terraform-state-360241254760"\nregion = "ap-south-1"\nuse_lockfile = "true"\n';
  const run = (hcl: string, env = 'dev') => spawnSync('bash', [script], { env: { ...process.env, ENV_NAME: env, TF_BACKEND_HCL: hcl }, encoding: 'utf8' });
  it('accepts the expected settings', () => expect(run(good).status).toBe(0));
  it('rejects a DynamoDB lock table, a wrong use_lockfile, a key override, a placeholder and missing settings', () => {
    for (const [hcl, why] of [
      [`${good}dynamodb_table = "rootslocker-terraform-locks"\n`, /dynamodb_table' must not be set/],
      ['bucket = "rootslocker-terraform-state-1"\nregion = "ap-south-1"\nuse_lockfile = "false"\n', /use_lockfile must be "true"/],
      [`${good}key = "x"\n`, /'key' must not be set/],
      ['bucket = "rootslocker-terraform-state-<account-id>"\nregion = "ap-south-1"\nuse_lockfile = "true"\n', /placeholder/],
      ['bucket = "rootslocker-terraform-state-1"\nregion = "ap-south-1"\n', /use_lockfile' is missing/],
      ['', /empty/],
    ] as const) {
      const r = run(hcl);
      expect(r.status, hcl).toBe(1);
      expect(r.stderr).toMatch(why);
    }
  });
});
