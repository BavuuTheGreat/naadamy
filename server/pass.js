'use strict';
/* The Aimag Travel Pass, paid for with QPay: POST /api/pass. The game sends the player (an id and its device ticket):
   - `status`: has this player paid? Also answers after a new device, or after the game closed during a payment.
   - `invoice`: a new QPay invoice for the pass; the answer has the QR picture, the short link and the bank-app links.
   - `check`: asks QPay whether one of the player's invoices was paid; the pass is recorded only then.
   QPay also calls GET /api/pass/qpay?p=<id>&k=<key> when a payment goes through. That call carries nothing we trust: it
   only makes the server ask QPay right away, the same `check`. The price lives here, never in what the game sends.
   Off (reason `off`) until QPAY_USERNAME, QPAY_PASSWORD and QPAY_INVOICE_CODE are set. */

const crypto = require('node:crypto');
const clientIp = require('./client-ip.js');

const PRICE = 9900; // MNT; the game shows the same Aimags.PASS_PRICE
const PLAYER_ID = /^[\w-]{4,24}$/;
const PLAYER_TICKET = /^[a-f0-9]{64}$/i;
const KEEP_INVOICES = 5, PER_MINUTE = 30;
const RENDER_URL = 'https://naadamy-server.onrender.com';

module.exports = function createPass(roomStore, { env = process.env, now = () => Date.now(), perMinute = PER_MINUTE } = {}) {
  const base = (env.QPAY_URL || 'https://merchant.qpay.mn/v2').replace(/\/+$/, '');
  const on = Boolean(env.QPAY_USERNAME && env.QPAY_PASSWORD && env.QPAY_INVOICE_CODE);
  const publicUrl = (env.PUBLIC_URL || RENDER_URL).replace(/\/+$/, '');
  const callbackKey = (id) => crypto.createHmac('sha256', String(env.QPAY_PASSWORD)).update('pass:' + id).digest('hex').slice(0, 32);

  // shortcut: a token is kept 4 minutes, not its real lifetime; read expires_in if QPay rate-limits token requests
  let token = null, tokenAt = 0;
  async function qpay(path, body, retried = false) {
    if (!token || now() - tokenAt > 4 * 60_000) {
      const basic = Buffer.from(`${env.QPAY_USERNAME}:${env.QPAY_PASSWORD}`).toString('base64');
      const r = await fetch(base + '/auth/token', { method: 'POST', headers: { authorization: 'Basic ' + basic }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`QPay token: HTTP ${r.status}`);
      token = (await r.json()).access_token; tokenAt = now();
      if (!token) throw new Error('QPay token: no access_token');
    }
    const r = await fetch(base + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 401 && !retried) { token = null; return qpay(path, body, true); }
    if (!r.ok) throw new Error(`QPay ${path}: HTTP ${r.status}`);
    return r.json();
  }

  /** Change the player's progress record with change(state) → new state or null (nothing to change). */
  async function update(id, change) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await roomStore.getProgress(id, {});
      const next = change(current.state);
      if (!next) return current.state;
      const saved = await roomStore.saveProgress(id, current.revision, next);
      if (saved.accepted) return next;
    }
    throw new Error('the progress record kept changing');
  }
  const paidAnswer = (pass) => ({ ok: true, paid: true, at: pass.at });

  async function status(id) {
    const { state } = await roomStore.getProgress(id, {});
    return state.pass ? paidAnswer(state.pass) : { ok: true, paid: false, price: PRICE };
  }

  async function invoice(id) {
    const { state } = await roomStore.getProgress(id, {});
    if (state.pass) return paidAnswer(state.pass);
    if (!on) return { ok: false, reason: 'off' };
    const made = await qpay('/invoice', {
      invoice_code: env.QPAY_INVOICE_CODE,
      sender_invoice_no: `pass-${id}-${now()}`.slice(0, 45),
      invoice_receiver_code: id,
      invoice_description: 'Naadamy: Aimag Travel Pass',
      amount: PRICE,
      callback_url: `${publicUrl}/api/pass/qpay?p=${encodeURIComponent(id)}&k=${callbackKey(id)}`,
    });
    if (!made || typeof made.invoice_id !== 'string') throw new Error('QPay invoice: no invoice_id');
    await update(id, (s) => ({ ...s, passInvoices: [...(Array.isArray(s.passInvoices) ? s.passInvoices : []), { id: made.invoice_id, at: now() }].slice(-KEEP_INVOICES) }));
    const urls = Array.isArray(made.urls) ? made.urls.slice(0, 20).filter((u) => u && typeof u.link === 'string').map((u) => ({ name: String(u.description || u.name || ''), link: u.link })) : [];
    return { ok: true, paid: false, price: PRICE, invoice: made.invoice_id, qr: String(made.qr_image || ''), short: String(made.qPay_shortUrl || ''), urls };
  }

  /** Asks QPay about each kept invoice; the first one paid in full records the pass. */
  async function check(id) {
    const { state } = await roomStore.getProgress(id, {});
    if (state.pass) return paidAnswer(state.pass);
    if (!on) return { ok: false, reason: 'off' };
    for (const inv of Array.isArray(state.passInvoices) ? state.passInvoices : []) {
      const answer = await qpay('/payment/check', { object_type: 'INVOICE', object_id: inv.id, offset: { page_number: 1, page_limit: 100 } });
      const rows = Array.isArray(answer && answer.rows) ? answer.rows : [];
      const paid = rows.filter((row) => row && row.payment_status === 'PAID').reduce((sum, row) => sum + Number(row.payment_amount || 0), 0);
      if (paid < PRICE) continue;
      const payment = rows.find((row) => row && row.payment_status === 'PAID');
      const saved = await update(id, (s) => (s.pass ? null : { ...s, pass: { at: now(), invoice: inv.id, payment: String(payment.payment_id || ''), amount: paid } }));
      return paidAnswer(saved.pass);
    }
    return { ok: true, paid: false, price: PRICE };
  }

  const hits = new Map();
  function allow(ip) {
    const t = now(), h = hits.get(ip);
    if (!h || t - h.at > 60_000) { hits.set(ip, { at: t, n: 1 }); if (hits.size > 5000) for (const [k, v] of hits) if (t - v.at > 60_000) hits.delete(k); return true; }
    return ++h.n <= perMinute;
  }

  const ACTS = { status, invoice, check };
  function handle(req, res, url) {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/api/pass/qpay') { // QPay's callback: only a nudge to check now
      const id = url.searchParams.get('p') || '', key = url.searchParams.get('k') || '';
      if (!on || !PLAYER_ID.test(id) || key.length !== 32 || !crypto.timingSafeEqual(Buffer.from(key), Buffer.from(callbackKey(id)))) return reply(403, { ok: false });
      return check(id).then(() => reply(200, { ok: true }), (error) => { console.error('Pass callback:', error.message); reply(500, { ok: false }); });
    }
    if (req.method !== 'POST') return reply(405, { ok: false, reason: 'method' });
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 1000) req.destroy(); });
    req.on('end', async () => {
      let m; try { m = JSON.parse(raw); } catch { return reply(400, { ok: false, reason: 'invalid' }); }
      if (!m || typeof m !== 'object' || typeof m.act !== 'string' || !Object.hasOwn(ACTS, m.act)) return reply(400, { ok: false, reason: 'invalid' });
      if (!allow(clientIp(req))) return reply(429, { ok: false, reason: 'busy' });
      const id = String(m.id || ''), ticket = String(m.ticket || '');
      try {
        if (!PLAYER_ID.test(id) || !PLAYER_TICKET.test(ticket) || !(await roomStore.authenticatePlayer(id, ticket))) return reply(403, { ok: false, reason: 'identity' });
        reply(200, await ACTS[m.act](id));
      } catch (error) {
        console.error('Pass:', error.message);
        reply(502, { ok: false, reason: 'payment' });
      }
    });
  }

  return { handle, PRICE };
};
