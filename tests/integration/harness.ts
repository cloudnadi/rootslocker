/**
 * Integration harness: drives the real Lambda handlers (routing, auth, validation, services,
 * repositories) through API-Gateway-shaped events. Storage is MemoryStore by default or
 * DynamoDB Local when DYNAMODB_ENDPOINT is set.
 */
import { adminRouter } from '../../backend/src/api/admin-routes';
import { customerRouter } from '../../backend/src/api/customer-routes';
import { publicRouter } from '../../backend/src/api/public-routes';
import { resolveAdminAuth, resolveAnonymous, resolveCustomerAuth } from '../../backend/src/auth/context';
import { encodeLocalDevToken } from '../../backend/src/auth/local-dev';
import { createDeps } from '../../backend/src/container';
import { MemoryStore } from '../../backend/src/data/memory-store';
import type { Store } from '../../backend/src/data/store';
import { OutboxEmailSender } from '../../backend/src/integrations/email';
import { createHttpHandler, type HttpEvent } from '../../backend/src/lib/http';
import { createLocalTable } from './dynamo';

export function createHarness(store?: Store) {
  const email = new OutboxEmailSender();
  let active: Store = store ?? new MemoryStore();
  const endpoint = process.env.DYNAMODB_ENDPOINT;
  let ready: Promise<void> | undefined;
  if (!store && endpoint) {
    // Each harness gets its own DynamoDB Local table so suites stay independent.
    ready = createLocalTable(endpoint, `rootslocker-it-${Math.random().toString(36).slice(2)}`).then((t) => {
      active = t.store;
    });
  }
  const proxy: Store = {
    get: (...a) => active.get(...a),
    put: (...a) => active.put(...a),
    delete: (...a) => active.delete(...a),
    query: (...a) => active.query(...a),
    count: (...a) => active.count(...a),
    increment: (...a) => active.increment(...a),
    transactWrite: (...a) => active.transactWrite(...a),
  };
  const deps = createDeps({ store: proxy, email });
  const get = () => deps;
  const apis = {
    customer: createHttpHandler({ name: 'customer', router: customerRouter(get), resolveAuth: resolveCustomerAuth }),
    admin: createHttpHandler({ name: 'admin', router: adminRouter(get), resolveAuth: resolveAdminAuth }),
    public: createHttpHandler({ name: 'public', router: publicRouter(get), resolveAuth: resolveAnonymous }),
  };

  async function call<T = any>(
    who: { sub: string; groups?: string[] } | null,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> {
    await ready;
    const [rawPath, qs] = path.split('?');
    const event: HttpEvent = {
      rawPath: rawPath!,
      headers: {
        'content-type': 'application/json',
        ...(who ? { authorization: `Bearer ${encodeLocalDevToken({ sub: who.sub, email: `${who.sub}@example.com`, token_use: 'id', 'cognito:groups': who.groups ?? [] })}` } : {}),
      },
      queryStringParameters: Object.fromEntries(new URLSearchParams(qs ?? '')),
      body: body === undefined ? undefined : JSON.stringify(body),
      requestContext: { requestId: 'it', http: { method, path: rawPath!, sourceIp: '203.0.113.9' } },
    };
    const api = rawPath!.startsWith('/admin') ? apis.admin : rawPath!.startsWith('/public') ? apis.public : apis.customer;
    const res = await api(event);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
  }

  /** Fails loudly with the API error body when the status is unexpected. */
  async function ok<T = any>(who: Parameters<typeof call>[0], method: string, path: string, body?: unknown, expected = [200, 201, 204]) {
    const res = await call<T>(who, method, path, body);
    if (!expected.includes(res.status)) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  }

  return { deps, email, call, ok };
}
