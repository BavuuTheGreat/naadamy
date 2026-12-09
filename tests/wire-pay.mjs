// Wire payments: a checkout makes a PaymentIntent at the server's price and answers the hosted page; a signed
// `payment_intent.succeeded` webhook pays the pack's coins once; a bad or old signature, a wrong amount or an unknown player
// pays nothing. Wire and the store are fakes: nothing leaves this process.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import createWirePay from '../server/wire-pay.js';

const SECRET = 'whsec_test';
const ticket = 'a'.repeat(64);
const nowMs = 1_800_000_000_000;
const intents = new Map();
const calls = [];
const credited = [];

async function fakeFetch(url, { method, headers, body }) {
  calls.push({ url, method, headers, body: body && JSON.parse(body) });
  const json = (data, status = 200) => ({ ok: status < 300, status, json: async () => data });
  if (url.endsWith('/payment_intents') && method === 'POST') {
    const pi = { id: `pi_${intents.size + 1}`, status: 'requires_payment_method', ...JSON.parse(body) };
    intents.set(pi.id, pi);
    return json(pi);
  }
  if (url.endsWith('/checkout/sessions')) return json({ id: 'cs_1', url: 'https://pay.wire.mn/c/cs_1' });
  const pi = intents.get(url.split('/').pop());
  return pi ? json(pi) : json({ error: { code: 'not_found' } }, 404);
}

const pay = createWirePay(
  { authenticatePlayer: async (id, t) => id === 'player1' && t === ticket },
  { env: { WIRE_SECRET_KEY: 'sk_live_x', WIRE_WEBHOOK_SECRET: SECRET, PUBLIC_URL: 'https://game.example/' }, fetch: fakeFetch, now: () => nowMs,
    credit: async (id, operation, coins) => { credited.push({ id, operation, coins }); } },
);

/** Sends one request through `handle` and resolves with { status, body }. */
function request(pathname, raw, headers = {}) {
  return new Promise((done) => {
    const req = new EventEmitter(); req.method = 'POST'; req.headers = headers; req.destroy = () => {};
    const res = { writeHead(status) { this.status = status; }, end(text) { done({ status: this.status, body: JSON.parse(text) }); } };
    pay.handle(req, res, pathname);
    req.emit('data', Buffer.from(raw)); req.emit('end');
  });
}
const sign = (raw, t = Math.floor(nowMs / 1000), secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
const event = (id, type = 'payment_intent.succeeded') => JSON.stringify({ id: 'evt_1', type, data: { id, status: 'succeeded' } });

// checkout: only a known player and a known pack; the price comes from the server, never the client
assert.deepEqual((await request('/api/pay', JSON.stringify({ act: 'checkout', id: 'player1', ticket: 'b'.repeat(64), pack: 'coins500' }))).body, { ok: false, reason: 'identity' });
assert.deepEqual((await request('/api/pay', JSON.stringify({ act: 'checkout', id: 'player1', ticket, pack: 'free', amount: 1 }))).body, { ok: false, reason: 'invalid' });
const out = await request('/api/pay', JSON.stringify({ act: 'checkout', id: 'player1', ticket, pack: 'coins500', amount: 1 }));
assert.deepEqual(out, { status: 200, body: { ok: true, url: 'https://pay.wire.mn/c/cs_1' } });
const [create, session] = calls;
assert.equal(create.headers.authorization, 'Bearer sk_live_x');
assert.ok(create.headers['idempotency-key']);
assert.deepEqual([create.body.amount, create.body.currency, create.body.metadata], [pay.PACKS.coins500.mnt, 'MNT', { player: 'player1', pack: 'coins500' }]);
assert.deepEqual([session.body.payment_intent, session.body.success_url], ['pi_1', 'https://game.example/?paid=1']);

// a webhook for an intent that is not paid yet pays nothing
let raw = event('pi_1');
assert.equal((await request('/api/pay/webhook', raw, { 'wirepayment-signature': sign(raw) })).status, 200);
assert.equal(credited.length, 0);

// bad signature, wrong secret, old timestamp: refused
intents.get('pi_1').status = 'succeeded';
assert.equal((await request('/api/pay/webhook', raw, {})).status, 400);
assert.equal((await request('/api/pay/webhook', raw, { 'wirepayment-signature': sign(raw, undefined, 'whsec_other') })).status, 400);
assert.equal((await request('/api/pay/webhook', raw, { 'wirepayment-signature': sign(raw, Math.floor(nowMs / 1000) - 301) })).status, 400);
assert.equal((await request('/api/pay/webhook', raw + ' ', { 'wirepayment-signature': sign(raw) })).status, 400);
assert.equal(credited.length, 0);

// signed and paid: the pack's coins, under an operation id per intent (the store makes a repeat a no-op)
assert.equal((await request('/api/pay/webhook', raw, { 'wirepayment-signature': sign(raw) })).status, 200);
assert.deepEqual(credited, [{ id: 'player1', operation: 'wire:pi_1', coins: pay.PACKS.coins500.coins }]);

// an intent whose amount does not match its pack pays nothing
intents.set('pi_9', { id: 'pi_9', status: 'succeeded', amount: 1, currency: 'MNT', metadata: { player: 'player1', pack: 'coins500' } });
raw = event('pi_9');
assert.equal((await request('/api/pay/webhook', raw, { 'wirepayment-signature': sign(raw) })).status, 200);
assert.equal(credited.length, 1);

// the endpoint verification ping only needs a 2xx
raw = JSON.stringify({ id: 'evt_2', type: 'endpoint.verification', data: {} });
assert.equal((await request('/api/pay/webhook', raw, { 'wirepayment-signature': sign(raw) })).status, 200);

// a store failure answers 500, so Wire retries
const failing = createWirePay({}, { env: { WIRE_SECRET_KEY: 'k', WIRE_WEBHOOK_SECRET: SECRET }, fetch: fakeFetch, now: () => nowMs, credit: async () => { throw new Error('db down'); } });
raw = event('pi_1');
const failed = await new Promise((done) => {
  const req = new EventEmitter(); req.method = 'POST'; req.headers = { 'wirepayment-signature': sign(raw) };
  const res = { writeHead(status) { this.status = status; }, end() { done(this.status); } };
  const quiet = console.error; console.error = () => {};
  failing.handle(req, res, '/api/pay/webhook'); req.emit('data', Buffer.from(raw)); req.emit('end');
  setTimeout(() => { console.error = quiet; }, 50);
});
assert.equal(failed, 500);

// without keys the routes are off
const off = await new Promise((done) => createWirePay({}, { env: {} }).handle({ method: 'POST' }, { writeHead(s) { done(s); }, end() {} }, '/api/pay'));
assert.equal(off, 404);

console.log('wire-pay ok');
