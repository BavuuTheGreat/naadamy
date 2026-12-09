'use strict';
/* Buying coins with money through Wire (wire.mn): POST /api/pay with { act: 'checkout', id, ticket, pack } makes a Wire
   PaymentIntent for the pack's price and a hosted checkout page, and answers its `url`. The player pays there (QR, bank app,
   card). Wire then calls POST /api/pay/webhook: a signed `payment_intent.succeeded` pays the pack's coins into the player's
   wallet, once per PaymentIntent. Prices live here on the server; the client only names a pack.
   Off (404) unless WIRE_SECRET_KEY (sk_live_...) and WIRE_WEBHOOK_SECRET (whsec_..., given once when the webhook endpoint is
   registered) are set. The keys never leave the server. See https://docs.wire.mn. */

const crypto = require('node:crypto');

const API = 'https://api.wire.mn/v1';
const RENDER_URL = 'https://naadamy-server.onrender.com';
// shortcut: placeholder prices; set the real packs before going live (MNT is whole tögrög, no minor units)
const PACKS = { coins500: { mnt: 1000, coins: 500 } };
const PLAYER_ID = /^[\w-]{4,24}$/;
const PLAYER_TICKET = /^[a-f0-9]{64}$/i;
const INTENT_ID = /^pi_\w{1,60}$/;
const TOLERANCE_S = 300;

/** The event in a Wire webhook body (a Buffer), or null when its `WirePayment-Signature` header (t=…,v1=hex HMAC-SHA256 of
 *  `t.body` with the endpoint secret) is wrong or older than 5 minutes. */
function verify(raw, header, secret, nowS) {
  const parts = String(header || '').split(',').map((part) => part.trim().split('='));
  const t = (parts.find(([k]) => k === 't') || [])[1] || '';
  if (!/^\d{1,12}$/.test(t) || Math.abs(nowS - Number(t)) > TOLERANCE_S) return null;
  const want = crypto.createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const signed = parts.some(([k, v]) => k === 'v1' && /^[a-f0-9]{64}$/i.test(v || '') && crypto.timingSafeEqual(Buffer.from(v, 'hex'), want));
  if (!signed) return null;
  try { return JSON.parse(raw.toString('utf8')); } catch { return null; }
}

/** `credit(id, operation, coins)` pays coins into a wallet once per operation and throws when the store fails. */
module.exports = function createWirePay(roomStore, { credit, env = process.env, fetch = globalThis.fetch, now = () => Date.now() } = {}) {
  const key = env.WIRE_SECRET_KEY || '', secret = env.WIRE_WEBHOOK_SECRET || '';
  const base = (env.PUBLIC_URL || RENDER_URL).replace(/\/+$/, '');

  async function wire(method, path, body, idempotencyKey) {
    const headers = { authorization: `Bearer ${key}` };
    if (body) Object.assign(headers, { 'content-type': 'application/json', 'idempotency-key': idempotencyKey });
    const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new Error(`Wire ${method} ${path.split('/')[1]}: ${res.status} ${data && data.error ? JSON.stringify(data.error) : ''}`);
    return data;
  }

  async function checkout(message) {
    const id = String(message.id || ''), ticket = String(message.ticket || ''), pack = String(message.pack || '');
    if (!PLAYER_ID.test(id) || !PLAYER_TICKET.test(ticket) || !Object.hasOwn(PACKS, pack)) return { ok: false, reason: 'invalid' };
    if (!(await roomStore.authenticatePlayer(id, ticket))) return { ok: false, reason: 'identity' };
    const { mnt, coins } = PACKS[pack], order = crypto.randomUUID();
    const intent = await wire('POST', '/payment_intents',
      { amount: mnt, currency: 'MNT', description: `Naadamy: ${coins} зоос`, metadata: { player: id, pack } }, `${order}-pi`);
    const session = await wire('POST', '/checkout/sessions',
      { payment_intent: intent.id, success_url: `${base}/?paid=1`, cancel_url: `${base}/` }, `${order}-cs`);
    return { ok: true, url: session.url };
  }

  /** The HTTP status to answer Wire with: 400 for a bad signature, 200 once handled. A throw answers 500 and Wire retries. */
  async function webhook(raw, header) {
    const event = verify(raw, header, secret, Math.floor(now() / 1000));
    if (!event) return 400;
    if (event.type !== 'payment_intent.succeeded') return 200; // endpoint.verification and other events only need a 2xx
    const intentId = String((event.data && event.data.id) || '');
    if (!INTENT_ID.test(intentId)) return 400;
    // the event carries no metadata, so read the intent itself: that also checks it was paid in full
    const intent = await wire('GET', `/payment_intents/${intentId}`);
    const pack = intent.metadata && Object.hasOwn(PACKS, intent.metadata.pack) ? PACKS[intent.metadata.pack] : null;
    if (intent.status !== 'succeeded' || !pack || intent.amount !== pack.mnt || intent.currency !== 'MNT' || !PLAYER_ID.test(String(intent.metadata.player || ''))) {
      console.error(`Wire: intent ${intentId} is not a paid pack (status ${intent.status}); no coins paid`);
      return 200;
    }
    await credit(intent.metadata.player, `wire:${intentId}`, pack.coins);
    return 200;
  }

  function handle(req, res, pathname) {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!key || !secret) return reply(404, { ok: false, reason: 'off' });
    if (req.method !== 'POST') return reply(405, { ok: false, reason: 'method' });
    const chunks = []; let size = 0;
    req.on('data', (chunk) => { size += chunk.length; if (size > 65536) req.destroy(); else chunks.push(chunk); });
    req.on('end', async () => {
      const raw = Buffer.concat(chunks); // the webhook signature covers these exact bytes, so they are not parsed first
      try {
        if (pathname === '/api/pay/webhook') {
          const status = await webhook(raw, req.headers['wirepayment-signature']);
          return reply(status, { ok: status === 200 });
        }
        let message; try { message = JSON.parse(raw.toString('utf8')); } catch { return reply(400, { ok: false, reason: 'invalid' }); }
        if (!message || typeof message !== 'object' || message.act !== 'checkout') return reply(400, { ok: false, reason: 'invalid' });
        reply(200, await checkout(message));
      } catch (error) {
        console.error('Wire:', error.message);
        reply(500, { ok: false, reason: 'storage' });
      }
    });
  }

  return { handle, verify, PACKS };
};
