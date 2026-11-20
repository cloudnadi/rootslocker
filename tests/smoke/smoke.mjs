// Post-deployment smoke tests against a real environment (read-only, no data created).
// Usage: WEB_URL=https://dev.rootslocker.com API_URL=https://api.dev.rootslocker.com node tests/smoke/smoke.mjs
const web = process.env.WEB_URL;
const api = process.env.API_URL;
if (!web || !api) throw new Error('WEB_URL and API_URL are required');

const checks = [
  ['homepage renders', async () => { const r = await fetch(web); return r.ok && (await r.text()).includes('RootsLocker'); }],
  ['security headers present', async () => { const r = await fetch(web); return !!r.headers.get('strict-transport-security') && !!r.headers.get('content-security-policy'); }],
  ['deep link rewrites', async () => (await fetch(`${web}/personal-shopper/`)).ok],
  ['API health', async () => (await fetch(`${api}/public/health`)).ok],
  ['public config', async () => { const r = await fetch(`${api}/public/config`); return r.ok && Array.isArray((await r.json()).countries); }],
  ['customer API requires auth', async () => (await fetch(`${api}/me`)).status === 401],
  ...[['customer', '/auth/profile'], ['admin', '/admin/dashboard']].map(([ctx, path]) => [`${ctx} API CORS preflight`, async () => {
    const r = await fetch(`${api}${path}`, {
      method: 'OPTIONS',
      headers: { origin: web, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization,content-type' },
    });
    if (r.ok && r.headers.get('access-control-allow-origin') === web) return true;
    // An environment with an admin IP allow-list (admin_allowed_cidrs) has the WAF answer 403 to /admin/* from any other
    // address, CI runners included, before the request reaches CORS handling. That is the endpoint being closed, not broken.
    return ctx === 'admin' && r.status === 403;
  }]),
  // 401 = needs a token; 403 = blocked by the admin IP allow-list for this caller (see above). Either way it is not open.
  ['admin API requires auth', async () => [401, 403].includes((await fetch(`${api}/admin/dashboard`)).status)],
];

let failed = 0;
for (const [name, fn] of checks) {
  let ok = false;
  try { ok = await fn(); } catch (err) { console.error(err); }
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
