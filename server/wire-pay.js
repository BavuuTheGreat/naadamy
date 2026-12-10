'use strict';
/* Wire payments: POST /api/pay/wire/webhook. Wire signs every request with the endpoint's signing secret
   (WIRE_WEBHOOK_SECRET): header WirePayment-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">.
   A request with a wrong or missing signature, or a t older than 5 minutes, gets 401 and is ignored.
   endpoint.verification (sent when "Баталгаажуулах" is pressed in Wire) answers 200 so the endpoint turns active.
   Other events are only logged by type for now: nothing is unlocked until Wire's payment events are known. */

const crypto = require('node:crypto');

const MAX_AGE = 300; // seconds, as Wire asks
const MAX_BODY = 64 * 1024;

/** True when header is a valid Wire signature of rawBody (a Buffer) made with secret, at most 5 minutes old at nowSec. */
function verify(header, rawBody, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || typeof header !== 'string') return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=')).filter((kv) => kv.length === 2));
  const t = Number(parts.t), v1 = parts.v1;
  if (!/^\d+$/.test(parts.t || '') || !/^[a-f0-9]{64}$/i.test(v1 || '')) return false;
  if (Math.abs(nowSec - t) > MAX_AGE) return false; // too old, or from the future
  const expected = crypto.createHmac('sha256', secret).update(parts.t + '.').update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(v1, 'hex'));
}

function handle(req, res, secret = process.env.WIRE_WEBHOOK_SECRET) {
  const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return reply(405, { ok: false, reason: 'method' });
  if (!secret) { console.error('Wire: WIRE_WEBHOOK_SECRET is not set'); return reply(503, { ok: false, reason: 'not-configured' }); }
  const chunks = []; let size = 0;
  req.on('data', (chunk) => { size += chunk.length; if (size > MAX_BODY) return req.destroy(); chunks.push(chunk); });
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    if (!verify(req.headers['wirepayment-signature'], raw, secret)) return reply(401, { ok: false, reason: 'signature' });
    let event; try { event = JSON.parse(raw.toString('utf8')); } catch { return reply(400, { ok: false, reason: 'invalid' }); }
    const type = event && typeof event.type === 'string' ? event.type.slice(0, 64) : '';
    if (type !== 'endpoint.verification') console.log('Wire event:', type || '(no type)'); // shortcut: logged only, record payments once the paid event's fields are known
    reply(200, { ok: true });
  });
}

module.exports = { verify, handle };
