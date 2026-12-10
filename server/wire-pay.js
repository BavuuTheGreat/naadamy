'use strict';
/* Наадамын эрх (the Naadam pass), paid once with Wire (https://docs.wire.mn): 14 900 ₮ for one player id.
   - POST /api/pay/wire/start (x-player, x-ticket): makes a payment intent and a hosted checkout, answers { url } of Wire's
     payment page (QR and bank apps), or { paid: true } when the pass is already owned.
   - GET /api/pay/status (x-player, x-ticket): { paid }. A pending intent is asked about at Wire too, so a pass is never lost
     to a webhook that did not arrive.
   - POST /api/pay/wire/webhook: Wire's events, signed with WIRE_WEBHOOK_SECRET in the WirePayment-Signature header
     (t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">); a wrong, missing or 5-minute-old signature gets 401.
     payment_intent.succeeded grants the pass after Wire confirms the intent (status succeeded, the right amount).
   - GET /api/pay/wire/done: the page Wire sends the buyer back to.
   The key (WIRE_SECRET_KEY, sk_live_…) stays on the server. PostgreSQL when room-store has a pool, else a JSON file. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PASS = { amount: 14900, description: 'Наадамын эрх' };
const API = 'https://api.wire.mn/v1';
const MAX_AGE = 300; // seconds, as Wire asks
const MAX_BODY = 64 * 1024;
const PLAYER_ID = /^[\w-]{4,24}$/;
const PLAYER_TICKET = /^[a-f0-9]{64}$/i;
const INTENT_ID = /^pi_[a-z0-9]{8,64}$/i;
const STARTS_PER_HOUR = 10; // per player: each start is a new intent at Wire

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

/** Where intents and passes are kept: { intents: { pi_…: { player, at } }, passes: { player: { intent, at } } }. */
function createPayStore({ dataDir, pool }) {
  if (pool) {
    let ready = null;
    const init = () => ready ??= pool.query(`
      CREATE TABLE IF NOT EXISTS naadamy_pay_intents (id text PRIMARY KEY, player_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX IF NOT EXISTS naadamy_pay_intents_player ON naadamy_pay_intents (player_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS naadamy_passes (player_id text PRIMARY KEY, intent_id text NOT NULL, paid_at timestamptz NOT NULL DEFAULT now());
    `).catch((error) => { ready = null; throw error; });
    return {
      async addIntent(id, player) { await init(); await pool.query('INSERT INTO naadamy_pay_intents (id, player_id) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [id, player]); },
      async intentPlayer(id) { await init(); return (await pool.query('SELECT player_id FROM naadamy_pay_intents WHERE id = $1', [id])).rows[0]?.player_id || null; },
      async recentIntents(player, sinceMs) {
        await init();
        return (await pool.query('SELECT id FROM naadamy_pay_intents WHERE player_id = $1 AND created_at > $2 ORDER BY created_at DESC LIMIT 20', [player, new Date(sinceMs)])).rows.map((r) => r.id);
      },
      async hasPass(player) { await init(); return (await pool.query('SELECT 1 FROM naadamy_passes WHERE player_id = $1', [player])).rows.length > 0; },
      async grant(player, intent) { await init(); await pool.query('INSERT INTO naadamy_passes (player_id, intent_id) VALUES ($1, $2) ON CONFLICT (player_id) DO NOTHING', [player, intent]); },
    };
  }
  const file = path.join(dataDir, 'passes.json');
  const read = () => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return { intents: v.intents || {}, passes: v.passes || {} }; } catch { return { intents: {}, passes: {} }; } };
  const write = (data) => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(data)); fs.renameSync(file + '.tmp', file); };
  return {
    async addIntent(id, player) { const d = read(); d.intents[id] ??= { player, at: Date.now() }; write(d); },
    async intentPlayer(id) { const d = read(); return Object.hasOwn(d.intents, id) ? d.intents[id].player : null; },
    async recentIntents(player, sinceMs) {
      return Object.entries(read().intents).filter(([, v]) => v.player === player && v.at > sinceMs).sort((a, b) => b[1].at - a[1].at).slice(0, 20).map(([id]) => id);
    },
    async hasPass(player) { return Object.hasOwn(read().passes, player); },
    async grant(player, intent) { const d = read(); d.passes[player] ??= { intent, at: Date.now() }; write(d); },
  };
}

/** The pay routes. authenticate(id, ticket) is room-store's; fetchImpl and env are for the tests. */
function createWirePay({ store, authenticate, env = process.env, fetchImpl = fetch, log = console }) {
  const key = () => env.WIRE_SECRET_KEY, secret = () => env.WIRE_WEBHOOK_SECRET;
  const base = () => (env.PUBLIC_URL || 'https://naadamy-server.onrender.com').replace(/\/+$/, '');
  const starts = new Map(); // player -> start times in the last hour

  async function wire(method, pathname, body) {
    const headers = { authorization: `Bearer ${key()}` };
    if (body) { headers['content-type'] = 'application/json'; headers['idempotency-key'] = crypto.randomUUID(); } // a new intent per start, so a new key
    const res = await fetchImpl(API + pathname, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Wire ${method} ${pathname}: ${res.status} ${json.error?.code || ''}`.trim());
    return json;
  }
  /** Grants the pass when Wire says the intent is paid in full. */
  async function settle(intentId, player) {
    const pi = await wire('GET', `/payment_intents/${encodeURIComponent(intentId)}`);
    if (pi.status !== 'succeeded' || pi.amount !== PASS.amount || (pi.currency && pi.currency !== 'MNT')) return false;
    await store.grant(player, intentId);
    log.log('Wire: pass granted');
    return true;
  }

  const reply = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  async function caller(req) {
    const id = String(req.headers['x-player'] || ''), ticket = String(req.headers['x-ticket'] || '');
    return PLAYER_ID.test(id) && PLAYER_TICKET.test(ticket) && (await authenticate(id, ticket)) ? id : null;
  }

  async function start(req, res) {
    if (req.method !== 'POST') return reply(res, 405, { ok: false, reason: 'method' });
    req.resume(); // no body is needed
    if (!key()) return reply(res, 503, { ok: false, reason: 'not-configured' });
    const player = await caller(req);
    if (!player) return reply(res, 401, { ok: false, reason: 'identity' });
    if (await store.hasPass(player)) return reply(res, 200, { ok: true, paid: true });
    const now = Date.now(), recent = (starts.get(player) || []).filter((t) => now - t < 3600_000);
    if (recent.length >= STARTS_PER_HOUR) return reply(res, 429, { ok: false, reason: 'busy' });
    starts.set(player, [...recent, now]);
    const pi = await wire('POST', '/payment_intents', { amount: PASS.amount, currency: 'MNT', description: PASS.description, metadata: { player } });
    if (!INTENT_ID.test(pi.id || '')) throw new Error('Wire: no payment intent id');
    await store.addIntent(pi.id, player); // before the buyer can pay, so the webhook always finds the player
    const done = `${base()}/api/pay/wire/done`;
    const session = await wire('POST', '/checkout/sessions', { payment_intent: pi.id, success_url: done, cancel_url: `${done}?canceled=1` });
    if (typeof session.url !== 'string' || !session.url.startsWith('https://')) throw new Error('Wire: no checkout url');
    reply(res, 200, { ok: true, url: session.url });
  }

  async function status(req, res) {
    if (req.method !== 'GET') return reply(res, 405, { ok: false, reason: 'method' });
    const player = await caller(req);
    if (!player) return reply(res, 401, { ok: false, reason: 'identity' });
    let paid = await store.hasPass(player);
    if (!paid && key()) for (const id of await store.recentIntents(player, Date.now() - 24 * 3600_000)) {
      if (await settle(id, player).catch((error) => { log.error(error.message); return false; })) { paid = true; break; }
    }
    reply(res, 200, { ok: true, paid });
  }

  function webhook(req, res) {
    if (req.method !== 'POST') return reply(res, 405, { ok: false, reason: 'method' });
    if (!secret()) { log.error('Wire: WIRE_WEBHOOK_SECRET is not set'); return reply(res, 503, { ok: false, reason: 'not-configured' }); }
    const chunks = []; let size = 0;
    req.on('data', (chunk) => { size += chunk.length; if (size > MAX_BODY) return req.destroy(); chunks.push(chunk); });
    req.on('end', async () => {
      const raw = Buffer.concat(chunks);
      if (!verify(req.headers['wirepayment-signature'], raw, secret())) return reply(res, 401, { ok: false, reason: 'signature' });
      let event; try { event = JSON.parse(raw.toString('utf8')); } catch { return reply(res, 400, { ok: false, reason: 'invalid' }); }
      const type = event && typeof event.type === 'string' ? event.type.slice(0, 64) : '';
      if (type !== 'payment_intent.succeeded') return reply(res, 200, { ok: true });
      const intentId = String(event.data?.id || '');
      try {
        const player = INTENT_ID.test(intentId) ? await store.intentPlayer(intentId) : null;
        if (!player) { log.log('Wire: paid intent not from this server'); return reply(res, 200, { ok: true }); }
        if (!(await store.hasPass(player))) await settle(intentId, player);
        reply(res, 200, { ok: true });
      } catch (error) {
        log.error('Wire webhook:', error.message);
        reply(res, 500, { ok: false, reason: 'retry' }); // Wire sends it again
      }
    });
  }

  function donePage(req, res, url) {
    const canceled = url.searchParams.has('canceled');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!DOCTYPE html><html lang="mn"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Наадамын эрх</title>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:48px 16px"><h1>${canceled ? 'Төлбөр цуцлагдлаа' : 'Баярлалаа!'}</h1>
<p>${canceled ? 'Төлбөр хийгдээгүй. Тоглоом руугаа буцаад дахин оролдож болно.' : 'Төлбөр амжилттай. Тоглоом руугаа буцаарай: Наадамын эрх нэг минутын дотор нээгдэнэ.'}</p></body></html>`);
  }

  /** Answers the request when it is a pay route; false otherwise. */
  function handle(req, res, url) {
    const run = (fn) => Promise.resolve(fn()).catch((error) => { log.error('Wire:', error.message); if (!res.headersSent) reply(res, 502, { ok: false, reason: 'wire' }); });
    if (url.pathname === '/api/pay/wire/webhook') { webhook(req, res); return true; }
    if (url.pathname === '/api/pay/wire/start') { run(() => start(req, res)); return true; }
    if (url.pathname === '/api/pay/status') { run(() => status(req, res)); return true; }
    if (url.pathname === '/api/pay/wire/done') { donePage(req, res, url); return true; }
    return false;
  }
  return { handle };
}

module.exports = { verify, createPayStore, createWirePay, PASS };
