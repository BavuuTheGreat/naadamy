// Wire webhook: a correct WirePayment-Signature is accepted, a wrong, missing or 5-minute-old one is refused, and
// endpoint.verification answers 200. Runs the handler on a local HTTP server; no database, no network.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const { verify, handle } = createRequire(import.meta.url)('../server/wire-pay.js');
const SECRET = 'whsec_test';
const sign = (t, body, secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
const now = Math.floor(Date.now() / 1000);
const body = JSON.stringify({ type: 'endpoint.verification', data: { note: 'Сайн уу' } });

assert.ok(verify(sign(now, body), Buffer.from(body), SECRET, now), 'good signature');
assert.ok(verify(sign(now - 299, body), Buffer.from(body), SECRET, now), 'just under 5 minutes');
assert.ok(!verify(sign(now - 301, body), Buffer.from(body), SECRET, now), 'older than 5 minutes');
assert.ok(!verify(sign(now, body, 'other'), Buffer.from(body), SECRET, now), 'wrong secret');
assert.ok(!verify(sign(now, body), Buffer.from(body + ' '), SECRET, now), 'changed body');
assert.ok(!verify(undefined, Buffer.from(body), SECRET, now), 'no header');
assert.ok(!verify('t=abc,v1=zz', Buffer.from(body), SECRET, now), 'junk header');
assert.ok(!verify(sign(now, body), Buffer.from(body), '', now), 'no secret');

const server = createServer((req, res) => handle(req, res, SECRET)).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const url = `http://127.0.0.1:${server.address().port}/api/pay/wire/webhook`;
const post = (headers, b = body) => fetch(url, { method: 'POST', headers, body: b }).then((r) => r.status);
try {
  assert.equal(await post({ 'WirePayment-Signature': sign(Math.floor(Date.now() / 1000), body) }), 200);
  assert.equal(await post({ 'WirePayment-Signature': sign(Math.floor(Date.now() / 1000), body, 'other') }), 401);
  assert.equal(await post({}), 401);
  assert.equal(await fetch(url).then((r) => r.status), 405);
} finally {
  server.close();
}
console.log('wire-pay: ok');
