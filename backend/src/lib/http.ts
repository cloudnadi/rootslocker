import type { AuthContext } from '../auth/context';
import { timingSafeEqual } from 'node:crypto';
import { AppError, forbidden, notFound, toAppError, badRequest } from './errors';
import { logger, type Logger } from './logger';
import { originVerifySecret } from './server-secret';

/** Minimal subset of the API Gateway HTTP API (payload v2) event we rely on. */
export interface HttpEvent {
  version?: string;
  routeKey?: string;
  rawPath: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: {
    requestId?: string;
    http: { method: string; path?: string; sourceIp?: string; userAgent?: string };
    authorizer?: { jwt?: { claims?: Record<string, unknown> }; lambda?: Record<string, unknown> };
  };
}

export interface HttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface Request<A extends AuthContext = AuthContext> {
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: unknown;
  /** Exact request body as received — needed to verify webhook signatures. */
  rawBody?: string;
  headers: Record<string, string | undefined>;
  auth: A;
  ip?: string;
  requestId: string;
  log: Logger;
}

export type RouteHandler<A extends AuthContext> = (req: Request<A>) => Promise<unknown>;

interface Route<A extends AuthContext> {
  method: string;
  segments: string[];
  handler: RouteHandler<A>;
  status: number;
}

const SECURITY_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
};

export function json(statusCode: number, body: unknown): HttpResult {
  return { statusCode, headers: { ...SECURITY_HEADERS }, body: body === undefined ? '' : JSON.stringify(body) };
}

export class Router<A extends AuthContext> {
  private routes: Route<A>[] = [];
  /** Runs before every route of this router, after the caller is identified (e.g. refuse a deactivated account). */
  private guard?: (req: Request<A>) => Promise<void>;

  before(guard: (req: Request<A>) => Promise<void>) {
    this.guard = guard;
    return this;
  }

  async runGuard(req: Request<A>) {
    await this.guard?.(req);
  }

  private add(method: string, path: string, handler: RouteHandler<A>, status = 200) {
    this.routes.push({ method, segments: path.split('/').filter(Boolean), handler, status });
    return this;
  }
  get(path: string, h: RouteHandler<A>) { return this.add('GET', path, h); }
  post(path: string, h: RouteHandler<A>, status = 200) { return this.add('POST', path, h, status); }
  put(path: string, h: RouteHandler<A>) { return this.add('PUT', path, h); }
  patch(path: string, h: RouteHandler<A>) { return this.add('PATCH', path, h); }
  delete(path: string, h: RouteHandler<A>) { return this.add('DELETE', path, h, 204); }

  match(method: string, path: string): { route: Route<A>; params: Record<string, string> } | undefined {
    const parts = path.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method || route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const seg = route.segments[i]!;
        const part = parts[i]!;
        if (seg.startsWith('{') && seg.endsWith('}')) params[seg.slice(1, -1)] = decodeURIComponent(part);
        else if (seg !== part) { ok = false; break; }
      }
      if (ok) return { route, params };
    }
    return undefined;
  }

  listRoutes() {
    return this.routes.map((r) => `${r.method} /${r.segments.join('/')}`);
  }
}

const MAX_BODY_BYTES = 256 * 1024;

/**
 * API Gateway HTTP APIs cannot be protected by AWS WAF directly, so the API is fronted by
 * CloudFront + WAF, which adds a secret `x-origin-verify` header. Requests that bypass
 * CloudFront (and therefore WAF) are rejected here. Disabled when the variable is unset (local).
 */
export function assertFromCloudFront(headers: Record<string, string | undefined>) {
  const expected = originVerifySecret();
  if (!expected) return;
  const given = headers['x-origin-verify'] ?? '';
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw forbidden('Direct access is not allowed');
}

function rawBodyOf(event: HttpEvent): string | undefined {
  if (!event.body) return undefined;
  return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
}

function parseBody(event: HttpEvent): unknown {
  const raw = rawBodyOf(event);
  if (raw === undefined) return undefined;
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  const ct = (event.headers?.['content-type'] ?? '').toLowerCase();
  if (ct && !ct.includes('application/json')) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json');
  try {
    return JSON.parse(raw);
  } catch {
    throw badRequest('Malformed JSON body');
  }
}

/**
 * Wraps a router into a Lambda handler: resolves the auth context, matches the route,
 * parses input, maps errors to safe responses and emits one structured access log line.
 * `stripPrefix` lets a single Lambda serve `/me/...` behind a stage/base path.
 */
export function createHttpHandler<A extends AuthContext>(opts: {
  router: Router<A>;
  resolveAuth: (event: HttpEvent) => Promise<A>;
  name: string;
}) {
  return async (event: HttpEvent): Promise<HttpResult> => {
    const started = Date.now();
    const method = event.requestContext.http.method.toUpperCase();
    const path = event.rawPath;
    const requestId = event.requestContext.requestId ?? 'local';
    const log = logger.child({ handler: opts.name, requestId });
    let status: number | undefined; // reported as 500 if error mapping itself throws before one is set
    try {
      if (method === 'OPTIONS') return (status = 204), json(204, undefined);
      const headers = Object.fromEntries(
        Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
      );
      assertFromCloudFront(headers);
      const matched = opts.router.match(method, path);
      if (!matched) throw notFound('Route');
      const auth = await opts.resolveAuth(event);
      const req: Request<A> = {
        method,
        path,
        params: matched.params,
        query: event.queryStringParameters ?? {},
        body: parseBody(event),
        rawBody: rawBodyOf(event),
        headers,
        auth,
        // Behind CloudFront the viewer IP arrives in cloudfront-viewer-address ("ip:port").
        ip: headers['cloudfront-viewer-address']?.replace(/:\d+$/, '') ?? event.requestContext.http.sourceIp,
        requestId,
        log: log.child({ actor: 'userId' in auth ? auth.userId : 'anonymous' }),
      };
      await opts.router.runGuard(req);
      const result = await matched.route.handler(req);
      status = matched.route.status;
      return json(status, status === 204 ? undefined : result ?? {});
    } catch (err) {
      const appErr = toAppError(err);
      status = appErr.statusCode;
      if (status >= 500) log.error('request failed', { err, method, path });
      else log.warn('request rejected', { code: appErr.code, method, path });
      return json(status, { error: { code: appErr.code, message: appErr.message, details: appErr.details } });
    } finally {
      log.info('request', { method, path, status: status ?? 500, durationMs: Date.now() - started });
    }
  };
}

export function pageParams(query: Record<string, string | undefined>) {
  const limit = Math.min(Math.max(Number(query.limit ?? 25) || 25, 1), 100);
  return { limit, cursor: query.cursor || undefined };
}
