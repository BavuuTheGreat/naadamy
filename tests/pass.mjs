// The Aimag Travel Pass with QPay: POST /api/pass against a fake QPay. The pass is recorded only when QPay says an
// invoice was paid in full; QPay's callback needs its key and only makes the server ask QPay; a wrong ticket is refused.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(join(tmpdir(), 'naadamy-pass-'));
const PASSWORD = 'test-password';

// a fake QPay: one token, invoices it hands out, and what has been paid on each
const fake = { invoices: [], paid: {}, tokens: 0, lastInvoice: null };
const qpay = createServer((req, res) => {
  let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
    const send = (body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/v2/auth/token') {
      if (req.headers.authorization !== 'Basic ' + Buffer.from('TEST_MERCHANT:' + PASSWORD).toString('base64')) return send({}, 401);
      fake.tokens++; return send({ access_token: 'tok' });
    }
    if (req.headers.authorization !== 'Bearer tok') return send({}, 401);
    const body = JSON.parse(raw);
    if (req.url === '/v2/invoice') {
      const id = 'inv-' + (fake.invoices.length + 1); fake.invoices.push(id); fake.lastInvoice = body;
      return send({ invoice_id: id, qr_text: 'qr', qr_image: 'iVBORw0KGgo=', qPay_shortUrl: 'https://s.qpay.mn/x', urls: [{ name: 'Khan bank', description: 'Хаан банк', link: 'khanbank://q?qPay_QRcode=qr' }] });
    }
    if (req.url === '/v2/payment/check') {
      const amount = fake.paid[body.object_id] || 0;
      return send({ count: amount ? 1 : 0, paid_amount: amount, rows: amount ? [{ payment_id: 'pay-1', payment_status: 'PAID', payment_amount: String(amount) }] : [] });
    }
    send({}, 404);
  });
});
await new Promise((done) => qpay.listen(0, '127.0.0.1', done));

const server = spawn(process.execPath, [join(root, 'server', 'server.js')], {
  env: { ...process.env, PORT: '0', DATA_DIR: dataDir, DATABASE_URL: '', QPAY_USERNAME: 'TEST_MERCHANT', QPAY_PASSWORD: PASSWORD, QPAY_INVOICE_CODE: 'TEST_INVOICE', QPAY_URL: `http://127.0.0.1:${qpay.address().port}/v2`, PUBLIC_URL: 'https://example.test' },
  stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
});
try {
  const port = await new Promise((done, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 8000);
    server.on('message', (message) => { if (message.port) { clearTimeout(timer); done(message.port); } });
    server.once('exit', (code) => reject(new Error(`server exited (${code})`)));
  });
  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/pass`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const me = { id: 'pass-player', ticket: randomBytes(32).toString('hex') };

  assert.deepEqual((await post({ ...me, act: 'status' })).body, { ok: true, paid: false, price: 9900 });

  const inv = (await post({ ...me, act: 'invoice', amount: 1 })).body;
  assert.equal(inv.ok, true);
  assert.equal(inv.invoice, 'inv-1');
  assert.equal(inv.qr, 'iVBORw0KGgo=');
  assert.deepEqual(inv.urls, [{ name: 'Хаан банк', link: 'khanbank://q?qPay_QRcode=qr' }]);
  assert.equal(fake.lastInvoice.amount, 9900, 'the price comes from the server, not the request');
  assert.equal(fake.lastInvoice.invoice_code, 'TEST_INVOICE');
  const key = createHmac('sha256', PASSWORD).update('pass:' + me.id).digest('hex').slice(0, 32);
  assert.equal(fake.lastInvoice.callback_url, `https://example.test/api/pass/qpay?p=${me.id}&k=${key}`);

  assert.equal((await post({ ...me, act: 'check' })).body.paid, false, 'nothing paid yet');
  fake.paid['inv-1'] = 5000;
  assert.equal((await post({ ...me, act: 'check' })).body.paid, false, 'a part payment does not open the pass');

  // a second invoice (the grown-up reopened the checkout) and the first one is paid in full after all
  assert.equal((await post({ ...me, act: 'invoice' })).body.invoice, 'inv-2');
  fake.paid['inv-1'] = 9900;

  const callback = (k) => fetch(`http://127.0.0.1:${port}/api/pass/qpay?p=${me.id}&k=${k}`).then((r) => r.status);
  assert.equal(await callback('0'.repeat(32)), 403, 'a callback without the key is refused');
  assert.equal(await callback(key), 200);

  const done = (await post({ ...me, act: 'status' })).body;
  assert.equal(done.paid, true);
  assert.equal(typeof done.at, 'number');
  assert.equal((await post({ ...me, act: 'invoice' })).body.paid, true, 'no new invoice once paid');
  assert.equal(fake.invoices.length, 2);

  assert.equal((await post({ id: me.id, ticket: randomBytes(32).toString('hex'), act: 'status' })).status, 403);
  assert.equal((await post({ ...me, act: 'nope' })).status, 400);
  console.log('pass: all passed');
} finally {
  server.kill();
  qpay.close();
  rmSync(dataDir, { recursive: true, force: true });
}
