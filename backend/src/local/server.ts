/**
 * ============================================================================
 *  LOCAL DEVELOPMENT API SERVER — NOT USED IN AWS
 * ============================================================================
 * Emulates API Gateway by converting HTTP requests into HTTP-API (v2) events and invoking
 * the same Lambda handlers that run in AWS. Uses the in-memory store (data resets on restart),
 * local-dev auth tokens and a local file store for "pre-signed" uploads.
 */
process.env.STAGE ??= 'local';
process.env.AUTH_MODE ??= 'local-dev';

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { publicRouter } from '../api/public-routes';
import { resolveAdminAuth, resolveAnonymous, resolveCustomerAuth } from '../auth/context';
import { isAdminRole } from '@rootslocker/shared';
import { createDeps, localSigner } from '../container';
import { MemoryStaffDirectory } from '../integrations/staff-directory';
import { createHttpHandler, type HttpEvent, type HttpResult } from '../lib/http';
import { OutboxEmailSender } from '../integrations/email';
import { LOCAL_PERSONAS, seedLocalData } from './seed';

if (!['local', 'test'].includes(process.env.STAGE!)) throw new Error('The local server only runs with STAGE=local|test');

const PORT = Number(process.env.PORT ?? 4000);
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const UPLOAD_DIR = resolve(process.env.LOCAL_UPLOAD_DIR ?? '.local-data/uploads');
const sign = localSigner(process.env.LOCAL_SIGNING_SECRET ?? 'local-dev-only');
mkdirSync(UPLOAD_DIR, { recursive: true });

// Local staff directory mirrors the admin personas so Admin → Staff has people to manage.
const deps = createDeps({
  staff: new MemoryStaffDirectory(
    LOCAL_PERSONAS.filter((p) => p.kind === 'admin').map((p) => ({ id: p.sub, email: p.email, name: p.name, roles: p.groups.filter(isAdminRole) })),
  ),
});
const get = () => deps;
const handlers = {
  customer: createHttpHandler({ name: 'customer-api', router: customerRouter(get), resolveAuth: resolveCustomerAuth }),
  admin: createHttpHandler({ name: 'admin-api', router: adminRouter(get), resolveAuth: resolveAdminAuth }),
  public: createHttpHandler({ name: 'public-api', router: publicRouter(get), resolveAuth: resolveAnonymous }),
};

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

function cors(res: ServerResponse) {
  res.setHeader('access-control-allow-origin', WEB_ORIGIN);
  res.setHeader('access-control-allow-headers', 'authorization,content-type');
  res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
}

function send(res: ServerResponse, result: HttpResult) {
  cors(res);
  res.writeHead(result.statusCode, result.headers);
  res.end(result.body);
}

function verifyLocalSig(key: string, exp: string | null, sig: string | null) {
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const expected = Buffer.from(sign(key, Number(exp)));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    const path = url.pathname;

    if (path.startsWith('/__local-files/')) {
      cors(res);
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      const key = decodeURIComponent(path.slice('/__local-files/'.length));
      if (key.includes('..') || !verifyLocalSig(key, url.searchParams.get('exp'), url.searchParams.get('sig'))) {
        return res.writeHead(403).end('Invalid or expired signature');
      }
      const file = join(UPLOAD_DIR, key.replace(/\//g, '__'));
      if (req.method === 'PUT') {
        writeFileSync(file, await readBody(req));
        writeFileSync(file + '.type', req.headers['content-type'] ?? 'application/octet-stream');
        return res.writeHead(200).end();
      }
      if (!existsSync(file)) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': readFileSync(file + '.type', 'utf8') });
      return res.end(readFileSync(file));
    }

    if (path === '/__local/personas') {
      cors(res);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(LOCAL_PERSONAS));
    }
    if (path === '/__local/outbox') {
      cors(res);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify((deps.email as OutboxEmailSender).outbox.slice(-50).reverse()));
    }

    const body = await readBody(req);
    const event: HttpEvent = {
      rawPath: path,
      rawQueryString: url.search.slice(1),
      headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])),
      queryStringParameters: Object.fromEntries(url.searchParams.entries()),
      body: body.length ? body.toString('utf8') : undefined,
      requestContext: { requestId: `local-${Date.now()}`, http: { method: req.method ?? 'GET', path, sourceIp: req.socket.remoteAddress } },
    };
    const target = path.startsWith('/admin') ? handlers.admin : path.startsWith('/public') ? handlers.public : handlers.customer;
    send(res, await target(event));
  } catch (err) {
    console.error(err);
    res.writeHead(500).end();
  }
});

await seedLocalData(deps);
server.listen(PORT, () => {
  console.warn(`\n  ROOTSLOCKER local API (in-memory data, LOCAL-DEV AUTH) → http://localhost:${PORT}\n`);
});
