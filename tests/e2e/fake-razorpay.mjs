// Minimal stand-in for the Razorpay REST API used by E2E tests (orders + refunds). Never used outside tests.
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4200);
let n = 0;
/** Tests switch this on to simulate a gateway outage: order creation then fails. */
let ordersDown = false;
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true });
    if (req.method === 'POST' && req.url === '/control/orders-down') { ordersDown = JSON.parse(body || '{}').down === true; return send(200, { ordersDown }); }
    if (!req.headers.authorization?.startsWith('Basic ')) return send(401, { error: { description: 'Authentication failed' } });
    const data = body ? JSON.parse(body) : {};
    if (req.method === 'POST' && req.url === '/v1/orders' && ordersDown) return send(502, { error: { code: 'SERVER_ERROR', description: 'The server encountered an error' } });
    if (req.method === 'POST' && req.url === '/v1/orders') return send(200, { id: `order_E2E${Date.now()}${++n}`, amount: data.amount, currency: data.currency, status: 'created' });
    if (req.method === 'POST' && /^\/v1\/payments\/pay_\w+\/refund$/.test(req.url)) return send(200, { id: `rfnd_E2E${++n}`, status: 'processed' });
    return send(404, { error: { description: 'Not found' } });
  });
}).listen(port, () => console.log(`fake razorpay on ${port}`));
