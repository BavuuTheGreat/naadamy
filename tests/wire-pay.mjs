// Наадамын эрх with Wire: signatures (good, wrong, changed, stale, missing), the start → checkout → webhook → pass flow,
// the status check that settles a missed webhook, and the refusals (no ticket, wrong amount, unknown intent).
// A fake Wire API and a JSON store in a temp folder: no database, no network, no money.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { verify, createPayStore, createWirePay, PASS } = createRequire(import.meta.url)('../server/wire-pay.js');
const SECRET = 'whsec_test';
const sign = (t, body, secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
const nowSec = () => Math.floor(Date.now() / 1000);

// ---- verify
{
  const now = nowSec(), body = JSON.stringify({ type: 'endpoint.verification', data: { note: 'Сайн уу' } });
  assert.ok(verify(sign(now, body), Buffer.from(body), SECRET, now), 'good signature');
  assert.ok(verify(sign(now - 299, body), Buffer.from(body), SECRET, now), 'just under 5 minutes');
  assert.ok(!verify(sign(now - 301, body), Buffer.from(body), SECRET, now), 'older than 5 minutes');
  assert.ok(!verify(sign(now, body, 'other'), Buffer.from(body), SECRET, now), 'wrong secret');
  assert.ok(!verify(sign(now, body), Buffer.from(body + ' '), SECRET, now), 'changed body');
  assert.ok(!verify(undefined, Buffer.from(body), SECRET, now), 'no header');
  assert.ok(!verify('t=abc,v1=zz', Buffer.from(body), SECRET, now), 'junk header');
  assert.ok(!verify(sign(now, body), Buffer.from(body), '', now), 'no secret');
}

// ---- the flow, against a fake Wire
const intents = new Map(); let n = 0; const calls = [];
const fakeFetch = async (url, { method, headers, body }) => {
  calls.push({ url, method, headers });
  assert.equal(headers.authorization, 'Bearer sk_live_test');
  const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
  const p = new URL(url).pathname;
  if (method === 'POST' && p === '/v1/payment_intents') {
    assert.ok(headers['idempotency-key'], 'Idempotency-Key on every POST');
    const b = JSON.parse(body); const id = `pi_test${String(++n).padStart(4, '0')}`;
    intents.set(id, { id, amount: b.amount, currency: b.currency, status: 'requires_payment_method', metadata: b.metadata });
    return json(200, intents.get(id));
  }
  if (method === 'POST' && p === '/v1/checkout/sessions') {
    const b = JSON.parse(body); assert.ok(intents.has(b.payment_intent)); assert.match(b.success_url, /\/api\/pay\/wire\/done$/);
    return json(200, { id: 'cs_x', url: `https://pay.wire.mn/c/cs_${b.payment_intent}` });
  }
  if (method === 'GET' && p.startsWith('/v1/payment_intents/')) {
    const pi = intents.get(decodeURIComponent(p.split('/').pop()));
    return pi ? json(200, pi) : json(404, { error: { code: 'resource_missing' } });
  }
  return json(404, {});
};

const dir = mkdtempSync(join(tmpdir(), 'naadamy-wire-'));
const env = { WIRE_SECRET_KEY: 'sk_live_test', WIRE_WEBHOOK_SECRET: SECRET, PUBLIC_URL: 'https://naadamy.test' };
const TICKET = 'a'.repeat(64);
const pay = createWirePay({ store: createPayStore({ dataDir: dir }), authenticate: async (id, ticket) => ticket === TICKET, env, fetchImpl: fakeFetch, log: { log() {}, error() {} } });
const server = createServer((req, res) => { if (!pay.handle(req, res, new URL(req.url, 'http://x'))) { res.writeHead(404); res.end(); } }).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const at = (p) => `http://127.0.0.1:${server.address().port}${p}`;
const me = (id = 'kid-0001', ticket = TICKET) => ({ 'x-player': id, 'x-ticket': ticket });
const call = async (p, opts = {}) => { const r = await fetch(at(p), opts); return { status: r.status, body: await r.json().catch(() => null) }; };
const hook = (event, secret = SECRET) => { const b = JSON.stringify(event); return call('/api/pay/wire/webhook', { method: 'POST', headers: { 'WirePayment-Signature': sign(nowSec(), b, secret) }, body: b }); };

try {
  // not signed in
  assert.equal((await call('/api/pay/wire/start', { method: 'POST', headers: me('kid-0001', 'b'.repeat(64)) })).status, 401);
  assert.equal((await call('/api/pay/status', { headers: {} })).status, 401);

  // start: an intent for 14 900 ₮ and Wire's page
  const s = await call('/api/pay/wire/start', { method: 'POST', headers: me() });
  assert.equal(s.status, 200); assert.match(s.body.url, /^https:\/\/pay\.wire\.mn\/c\//);
  const pi = [...intents.values()].at(-1);
  assert.equal(pi.amount, PASS.amount); assert.equal(pi.amount, 14900); assert.deepEqual(pi.metadata, { player: 'kid-0001' });
  assert.deepEqual((await call('/api/pay/status', { headers: me() })).body, { ok: true, paid: false });

  // webhooks: bad signature refused, other events ignored, unpaid intent grants nothing
  assert.equal((await hook({ type: 'payment_intent.succeeded', data: { id: pi.id } }, 'other')).status, 401);
  assert.equal((await hook({ type: 'endpoint.verification' })).status, 200);
  assert.equal((await hook({ type: 'payment_intent.succeeded', data: { id: pi.id } })).status, 200);
  assert.equal((await call('/api/pay/status', { headers: me() })).body.paid, false, 'Wire still says not paid');

  // paid: the webhook grants the pass, start then answers paid
  pi.status = 'succeeded';
  assert.equal((await hook({ type: 'payment_intent.succeeded', data: { id: pi.id, amount: 14900 } })).status, 200);
  assert.equal((await call('/api/pay/status', { headers: me() })).body.paid, true);
  assert.deepEqual((await call('/api/pay/wire/start', { method: 'POST', headers: me() })).body, { ok: true, paid: true });
  assert.equal((await hook({ type: 'payment_intent.succeeded', data: { id: pi.id } })).status, 200, 'a repeat is fine');

  // a missed webhook: status asks Wire and grants
  await call('/api/pay/wire/start', { method: 'POST', headers: me('kid-0002') });
  [...intents.values()].at(-1).status = 'succeeded';
  assert.equal((await call('/api/pay/status', { headers: me('kid-0002') })).body.paid, true);

  // the wrong amount never grants; an intent made elsewhere is ignored
  await call('/api/pay/wire/start', { method: 'POST', headers: me('kid-0003') });
  Object.assign([...intents.values()].at(-1), { status: 'succeeded', amount: 100 });
  await hook({ type: 'payment_intent.succeeded', data: { id: [...intents.values()].at(-1).id } });
  assert.equal((await call('/api/pay/status', { headers: me('kid-0003') })).body.paid, false);
  assert.equal((await hook({ type: 'payment_intent.succeeded', data: { id: 'pi_elsewhere01' } })).status, 200);

  // methods, the return page
  assert.equal((await call('/api/pay/wire/webhook')).status, 405);
  assert.equal((await fetch(at('/api/pay/wire/done'))).status, 200);
} finally {
  server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log('wire-pay: ok');
