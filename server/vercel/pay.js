'use strict';
/* Наадамын эрх on the website: the pay routes of wire-pay.js as one Vercel function at www.naadamy.com.
   vercel.json sends /api/pay/<route> here as /api/pay?route=<route>. The Unity web workflow copies this file to
   api/pay.js and server/wire-pay.js to api/_wire-pay.js next to it, so both servers run the same pay code.
   Vercel's environment needs DATABASE_URL (the same Supabase database as Render), WIRE_SECRET_KEY and WIRE_WEBHOOK_SECRET.
   shortcut: wire-pay's 10 starts an hour per player is counted per function instance, upgrade to a table if it is abused. */
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { createWirePay, createPayStore } = require('./_wire-pay.js');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 }); // one per instance: the session pooler has few
const hash = (ticket) => crypto.createHash('sha256').update(ticket).digest();

/** room-store.js authenticatePlayer on the same tables: a new id is taken on first sight, unless it was erased lately. */
async function authenticate(id, ticket) {
  const digest = hash(ticket).toString('hex');
  const inserted = await pool.query(
    `INSERT INTO naadamy_identities (id, ticket_hash) SELECT $1, $2
     WHERE NOT EXISTS (SELECT 1 FROM naadamy_erased WHERE id = $1 AND erased_at > now() - interval '30 days')
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [id, digest],
  );
  if (inserted.rows.length) return true;
  const row = (await pool.query('SELECT ticket_hash FROM naadamy_identities WHERE id = $1', [id])).rows[0];
  if (!row) return false;
  if (/^[a-f0-9]{64}$/i.test(row.ticket_hash || '') && crypto.timingSafeEqual(Buffer.from(row.ticket_hash, 'hex'), hash(ticket))) return true;
  // another device this player logged in on with the family code
  return (await pool.query('SELECT 1 FROM naadamy_player_tickets WHERE player_id = $1 AND ticket_hash = $2', [id, digest])).rows.length > 0;
}

const pay = createWirePay({
  store: createPayStore({ pool }),
  authenticate,
  env: { ...process.env, PUBLIC_URL: process.env.PUBLIC_URL || 'https://www.naadamy.com' }, // Wire sends the buyer back here
});

module.exports = (req, res) => {
  const url = new URL(req.url, 'https://www.naadamy.com');
  url.pathname = '/api/pay/' + (url.searchParams.get('route') || '');
  url.searchParams.delete('route');
  if (!pay.handle(req, res, url)) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"ok":false,"reason":"route"}'); }
};
