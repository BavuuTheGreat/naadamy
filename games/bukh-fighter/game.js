/* Бөхийн Барилдаан — Naadamy-гийн бөхийн 3D тоглоом.
 * Two wrestlers on a round Naadam ground, by the Khalkha bukh rules: no strikes, no time limit, no weight classes.
 * Whoever touches the ground with a knee, elbow, back, shoulder or head loses; palms on the ground are allowed.
 * The fight is grips (барилт) and techniques (мэх). A push makes the other push back (lean forward), a pull makes him
 * resist (lean back); a мэх that catches the lean it wants takes twice the тэнцвэр. A мэх that empties тэнцвэр is a fall.
 * Every мэх has a counter: the defender's stick on the frame it lands. Judges force a set grip (барилцаа) on stalling.
 * The simulation (top half) is deterministic: no Math.random, no clock, fixed 60 Hz steps, values snapped every step.
 * Online play is delay-based lockstep over PeerJS: only inputs are sent. */
'use strict';

// ===================================================================== SIM
const W = 960, H = 540, RING = 430, TIRED = 25, STALL = 8 * 60;
const BTN = { U: 1, D: 2, L: 4, R: 8, A1: 16, A2: 32, K1: 64, K2: 128 };
const ARMS = BTN.A1 | BTN.A2, LEGS = BTN.K1 | BTN.K2, ATK = ARMS | LEGS;

// bal: тэнцвэр. rec: how fast тэнхээ comes back. No weight classes: a small man can draw a giant.
const CHARS = [
  { id: 'temuulen', name: 'ТЭМҮҮЛЭН', title: 'Хурдан шонхор', spd: 1.14, pow: 0.92, bal: 95, rec: 1.25, size: 0.94, skin: '#f6d3b3', skinD: '#e0b18c',
    sig: 'hookIn', sigName: 'Дотор дэгээ', sigHow: 'барьцанд 3' },
  { id: 'bold', name: 'БОЛД', title: 'Хүчит заан', spd: 0.86, pow: 1.15, bal: 120, rec: 0.85, size: 1.1, skin: '#b97a4a', skinD: '#94592f',
    sig: 'lift', sigName: 'Өргөх', sigHow: 'барьцанд 3+4' },
  { id: 'khurel', name: 'ХҮРЭЛБААТАР', title: 'Дархан арслан', spd: 1, pow: 1, bal: 105, rec: 1, size: 1.02, skin: '#edbb93', skinD: '#d29a6e',
    sig: 'legrab', sigName: 'Хөл шүүрэх', sigHow: '↓ 2' },
];

// su startup (the reaction window: the мэх lands on its last frame), ac active (grip reach only), re recovery (frames).
// tie: only in the grip. r / w reach and half width from apart. dmg тэнцвэр taken, lean the lean it wants (+1 forward,
// -1 back), step: twice as strong on a wrestler who is stepping. ctr the counter stick: u up, d down, f forward,
// s sprawl (down-back). cost тэнхээ, need тэнхээ needed to start. thr how they go down.
const MV = {
  reach:   { su: 8,  ac: 6, re: 14, r: 80, w: 28, lunge: 3.5, cost: 4, an: 'reach' },
  regrip:  { tie: true, su: 8, re: 8, cost: 6, an: 'reach' },
  brk:     { tie: true, su: 6, re: 10, cost: 10, an: 'brk' },
  push:    { tie: true, su: 7,  re: 12, dmg: 10, lean: -1, cost: 6, thr: 'tip', part: 'НУРУУ', an: 'push' },
  pull:    { tie: true, su: 7,  re: 12, dmg: 10, lean: 1, cost: 6, thr: 'snap', part: 'ӨВДӨГ', an: 'pull' },
  twist:   { tie: true, su: 12, re: 20, dmg: 26, lean: 1, ctr: 'f', cost: 10, thr: 'hip', part: 'МӨР', an: 'twist', name: 'МУШГИХ' },
  hookIn:  { tie: true, su: 14, re: 22, dmg: 30, lean: 1, ctr: 'u', cost: 12, thr: 'tip', part: 'НУРУУ', an: 'hook', name: 'ДОТОР ДЭГЭЭ' },
  hookOut: { tie: true, su: 14, re: 22, dmg: 30, lean: -1, ctr: 'u', cost: 12, thr: 'tip', part: 'НУРУУ', an: 'hook', name: 'ГАДНА ДЭГЭЭ' },
  hip:     { tie: true, su: 16, re: 26, dmg: 38, lean: 1, ctr: 'd', cost: 15, thr: 'hip', part: 'НУРУУ', an: 'hip', name: 'ГУЯ' },
  lift:    { tie: true, su: 18, re: 28, dmg: 44, lean: -1, ctr: 'd', cost: 20, need: 30, thr: 'lift', part: 'НУРУУ', an: 'lift', name: 'ӨРГӨХ' },
  legrab:  { su: 13, re: 24, r: 100, w: 30, lunge: 7, dmg: 34, lean: -1, ctr: 's', cost: 12, thr: 'leg', part: 'МӨР', an: 'lgrab', name: 'ХӨЛ ШҮҮРЭХ' },
  trip:    { su: 11, re: 18, r: 80, w: 28, dmg: 22, step: true, ctr: 'u', cost: 8, thr: 'snap', part: 'ӨВДӨГ', an: 'trip', name: 'ТАХ' },
};
const THR = { hip: 0, lift: 1, leg: 2, tip: 3, snap: 4 };
// what the defender did when the counter lands; u is a counter-hook on the attacker's standing leg
const CTR = { u: 'ХАРИУ ДЭГЭЭ!', d: 'ТАШААГАА СУУЛГАЛАА!', f: 'ДАГАЖ АЛХЛАА!', s: 'ДАРЖ АВЛАА!' };
const CTR_DMG = { u: 30, d: 20, f: 20, s: 26 };

const q8 = v => Math.round(v * 256) / 256, q12 = v => Math.round(v * 4096) / 4096;
const TAU = Math.PI * 2;
function wrapA(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }
const fwd = f => [Math.cos(f.ang), Math.sin(f.ang)];

function newFighter(idx, ci) {
  return {
    idx, ci, x: idx ? 150 : -150, z: 0, y: 0, vx: 0, vz: 0, vy: 0, ang: idx ? Math.PI : 0,
    bal: CHARS[ci].bal, ten: 100, part: '', lean: 0, leanT: 0, hurt: 0, chain: 0, wins: 0, dummy: false,
    st: 'intro', t: 0, mv: null, mt: 0, mvn: 0, stun: 0, thr: 0, sdir: 0, wd: 0, tx: 0, tz: 0,
    dir: 5, inp: 0, prev: 0, buf: 0, bufT: 0, bufAge: 0, bufDir: 5, eF: false, eB: false, eU: false, eD: false, rD: false,
    lastF: -99, lastB: -99, dDown: -99,
  };
}

function newMatch(c1, c2, need) {
  return {
    p: [newFighter(0, c1), newFighter(1, c2)], need: need || 2, practice: false,
    phase: 'intro', pt: 0, round: 1, hitstop: 0, frame: 0, tie: false, adv: -1, advT: 0, tvx: 0, tvz: 0, stall: 0,
    ca: 0, left: [true, false], ev: [], ready: [false, false], winner: -1, champ: -1, fell: -1,
  };
}

function resetRound(s) {
  s.round++;
  for (const f of s.p) {
    Object.assign(f, {
      x: f.idx ? 150 : -150, z: 0, y: 0, vx: 0, vz: 0, vy: 0, ang: f.idx ? Math.PI : 0, bal: CHARS[f.ci].bal, ten: 100,
      part: '', lean: 0, leanT: 0, hurt: 0, chain: 0, st: 'intro', t: 0, mv: null, mt: 0, stun: 0, buf: 0, bufT: 0,
    });
  }
  Object.assign(s, { phase: 'intro', pt: 0, winner: -1, fell: -1, ca: 0, left: [true, false], tie: false, adv: -1, advT: 0, tvx: 0, tvz: 0, stall: 0 });
}

function setIdle(s, f) { f.st = s.tie ? 'tie' : 'idle'; f.t = 0; f.mv = null; }
function go(f, st) { if (f.st !== st) { f.st = st; f.t = 0; } }
function stopH(f, k) { f.vx *= k; f.vz *= k; }
function setVelF(f, sp) { f.vx = Math.cos(f.ang) * sp; f.vz = Math.sin(f.ang) * sp; }
function faceTo(f, o) { const dx = o.x - f.x, dz = o.z - f.z; if (dx * dx + dz * dz > 1) f.ang = Math.atan2(dz, dx); }
function clampRing(f) { const r = Math.sqrt(f.x * f.x + f.z * f.z); if (r > RING) { f.x *= RING / r; f.z *= RING / r; } }
const depthVec = s => [-Math.sin(s.ca), Math.cos(s.ca)];
const tieGap = s => 100 * (CHARS[s.p[0].ci].size + CHARS[s.p[1].ci].size) / 2;

function readInput(s, f, inp) {
  const left = s.left[f.idx], fw = left ? BTN.R : BTN.L, bk = left ? BTN.L : BTN.R;
  const u = inp & BTN.U, d = inp & BTN.D, F = inp & fw, B = inp & bk, pf = f.prev;
  f.dir = d ? (F ? 3 : B ? 1 : 2) : u ? (F ? 9 : B ? 7 : 8) : (F ? 6 : B ? 4 : 5);
  f.eF = !!F && !(pf & fw); f.eB = !!B && !(pf & bk);
  f.eU = !!u && !(pf & BTN.U); f.eD = !!d && !(pf & BTN.D); f.rD = !d && !!(pf & BTN.D);
  f.inp = inp;
  const e = inp & ~pf & ATK;
  f.prev = inp;
  if (e) { f.buf |= e; f.bufT = 8; f.bufAge = 0; f.bufDir = f.dir; } else if (f.buf) f.bufAge++;
}
// a single button waits one frame so 1+2 / 3+4 pressed a frame apart still count as a chord
function ready(f) { return f.buf && (f.bufAge >= 1 || (f.buf & (f.buf - 1))) ? f.buf : 0; }

// In the grip: → 2 push, ← 2 pull, 2 twist, 3 inside hook, 4 outside hook, 1+2 hip throw, 3+4 lift, ← 1 break the
// grip, 1 take the better grip. Anywhere: ↓ 2 leg grab, ↓ 4 trip. Apart: 1 reach for the zodog, →→ 2 shoot a leg grab.
function chooseMove(f, b, tied, dash) {
  const d = f.bufDir || f.dir, down = d <= 3, F = d === 3 || d === 6 || d === 9, B = d === 1 || d === 4 || d === 7;
  if ((b & LEGS) === LEGS) return tied && f.ten >= MV.lift.need ? 'lift' : null;
  if ((b & ARMS) === ARMS) return tied ? 'hip' : null;
  if (b & BTN.A2) { if (down || dash) return 'legrab'; if (!tied) return null; return F ? 'push' : B ? 'pull' : 'twist'; }
  if (b & BTN.A1) return tied ? (B ? 'brk' : 'regrip') : 'reach';
  if (b & BTN.K2) return down ? 'trip' : tied ? 'hookOut' : null;
  if (b & BTN.K1) return tied ? 'hookIn' : down ? 'trip' : null;
  return null;
}

function startTech(s, f, id) {
  const m = MV[id];
  f.buf = 0; f.bufT = 0;
  f.st = 'tech'; f.mv = id; f.mt = 0; f.t = 0; f.mvn++;
  f.ten = Math.max(0, f.ten - m.cost);
  if (m.name) s.ev.push({ k: 'special', p: f.idx, name: m.name }); // the tell: read it and counter
  s.ev.push({ k: 'whoosh', big: (m.dmg || 0) >= 30 });
}
function startSS(f, d) { f.st = 'ss'; f.t = 0; f.sdir = d; f.mv = null; }

function makeTie(s, adv) {
  s.tie = true; s.adv = adv; s.advT = adv >= 0 ? 120 : 0; s.tvx = s.tvz = 0; s.stall = 0;
  for (const f of s.p) { f.vx = f.vz = 0; if (f.st !== 'tech') { f.st = 'tie'; f.t = 0; f.mv = null; } }
  s.ev.push({ k: 'grip', p: adv });
}
function breakTie(s) { s.tie = false; s.adv = -1; s.advT = 0; for (const f of s.p) if (f.st === 'tie') setIdle(s, f); }

function moving(f) { return ['walk', 'ss', 'dash', 'bdash', 'shove'].includes(f.st); }
function upright(f) { return f.y <= 0 && !['down', 'thrown', 'throw', 'getup', 'intro', 'win', 'under'].includes(f.st); }
function canCounter(f) { return ['idle', 'walk', 'low', 'ss', 'bdash', 'tie'].includes(f.st); }
function inReach(a, d, m) {
  const [fx, fz] = fwd(a), rx = d.x - a.x, rz = d.z - a.z, sz = CHARS[a.ci].size;
  const fw = rx * fx + rz * fz, lat = -rx * fz + rz * fx;
  return fw > -10 && fw < m.r * sz + 26 && Math.abs(lat) < m.w * sz + 14;
}
// 2 full counter, 1 softened (only for the leg grab: low hips, but no sprawl), 0 none
function countered(d, m) {
  if (!m.ctr || !canCounter(d)) return 0;
  const k = d.dir;
  if (m.ctr === 'u') return k >= 7 ? 2 : 0;
  if (m.ctr === 'd') return k <= 3 ? 2 : 0;
  if (m.ctr === 'f') return k === 3 || k === 6 || k === 9 ? 2 : 0;
  return k === 1 ? 2 : k <= 3 ? 1 : 0;
}
function techDmg(s, a, d, m, id) {
  const ca = CHARS[a.ci], cd = CHARS[d.ci];
  let k = m.dmg * ca.pow;
  if (m.lean && d.lean === m.lean) k *= 2;
  if (m.step && moving(d)) k *= 2;
  if (s.adv === a.idx) k *= 1.25;
  if (ca.sig === id) k *= 1.3;
  if (id === 'lift') k *= ca.size / cd.size;
  if (d.ten < TIRED) k *= 1.4;
  if (a.ten < TIRED) k *= 0.7;
  return k * (1 + 0.3 * Math.min(2, d.chain)); // chained мэх: the second and third come before he settles
}
function hurt(d, k) { d.bal = Math.max(1, d.bal - k); d.hurt = 45; d.chain++; }
function stumble(s, f, n) { // down on the palms: allowed, not a fall
  if (s.tie) breakTie(s);
  f.st = 'stumble'; f.t = 0; f.mv = null; f.stun = n; f.lean = 0;
  s.ev.push({ k: 'palms', p: f.idx, x: f.x, z: f.z });
}

function resolveTech(s, a, d, id) {
  const m = MV[id];
  if (id === 'brk') { breakTie(s); setVelF(a, -5); setVelF(d, -3); go(d, 'shove'); d.stun = 10; s.stall = 0; s.ev.push({ k: 'brk' }); return; }
  if (id === 'regrip') { if (s.adv !== a.idx) { s.adv = a.idx; s.advT = 120; s.ev.push({ k: 'grip', p: a.idx }); } return; }
  if ((m.tie && !s.tie) || !upright(d) || (!s.tie && !inReach(a, d, m))) { // missed: a leg grab into air lands on the palms
    if (id === 'legrab') stumble(s, a, 22);
    return;
  }
  s.stall = 0;
  const c = countered(d, m);
  if (c === 2) {
    const k = CTR_DMG[m.ctr] * CHARS[d.ci].pow;
    s.ev.push({ k: 'counter', p: d.idx, name: CTR[m.ctr] });
    if (a.bal - k <= 0) { setThrow(s, d, a, m.ctr === 's' ? 'snap' : 'tip', m.ctr === 's' ? 'ӨВДӨГ' : 'НУРУУ'); return; }
    hurt(a, k); stumble(s, a, 28);
    s.adv = d.idx; s.advT = 120; // the counter wins the next exchange
    return;
  }
  const k = techDmg(s, a, d, m, id) * (c === 1 ? 0.5 : 1);
  if (c !== 1 && d.bal - k <= 0) { setThrow(s, a, d, m.thr, m.part); if (m.name) s.ev.push({ k: 'felled', p: a.idx, name: m.name }); return; }
  const caught = m.lean && d.lean === m.lean;
  hurt(d, k);
  if (a.mv && d.chain >= 2) s.ev.push({ k: 'chain', p: a.idx, n: d.chain });
  if (id === 'push' || id === 'pull') {
    // pushed, he pushes back; pulled, he sits back. Caught leaning already, he goes further the same way.
    d.lean = caught ? m.lean : -m.lean; d.leanT = 50;
    const [fx, fz] = fwd(a), sp = (id === 'push' ? 1 : -1) * (caught ? 7 : 4);
    s.tvx = fx * sp; s.tvz = fz * sp;
    d.st = 'shove'; d.t = 0; d.mv = null; d.stun = caught ? 20 : 12;
    s.ev.push({ k: 'shove', x: d.x, z: d.z, big: caught });
    return;
  }
  d.lean = 0;
  stumble(s, d, k >= 30 ? 30 : 20);
}

function setThrow(s, a, d, type, part) {
  if (s.tie) breakTie(s);
  d.part = part || 'НУРУУ'; // what touches the ground: the call is "<part> шороодлоо"
  a.st = 'throw'; a.thr = THR[type] || 0; a.t = 0; a.mv = null; a.vx = a.vz = 0;
  d.st = 'thrown'; d.t = 0; d.mv = null; d.vx = d.vz = d.vy = 0; d.ang = wrapA(a.ang + Math.PI); d.buf = 0;
  s.ev.push({ k: 'grab' });
}

function slam(s, f, o) {
  o.st = 'down'; o.t = 0; o.y = 0; o.vy = 0; o.bal = 0;
  s.hitstop = 10;
  s.ev.push({ k: 'slam', x: o.x, z: o.z });
  if (s.phase === 'fight' && s.fell < 0 && !s.practice) s.fell = o.idx;
}

function throwStep(s, f, o) {
  const T = f.t, [fx, fz] = fwd(f), held = o.st === 'thrown';
  if (T === 1 && held) f.d0 = Math.sqrt((o.x - f.x) ** 2 + (o.z - f.z) ** 2); // slide in from where he stood
  const put = (dist, y) => { const k = Math.min(1, T / 10), d = (f.d0 || dist) + (dist - (f.d0 || dist)) * k; o.x = f.x + fx * d; o.z = f.z + fz * d; o.y = y; clampRing(o); };
  if (held) o.t = T;
  if (f.thr === 0) { // hip throw (and twist): load him on the hip, over, down on the back
    if (held) {
      if (T < 18) put(48, 0);
      else if (T < 32) { const p = (T - 18) / 14; put(48 - p * 30, p * 90); }
      else if (T < 38) { const p = (T - 32) / 6; put(18 + p * 62, 90 * (1 - p)); }
      else { put(80, 0); slam(s, f, o); }
    }
    if (T >= 56) setIdle(s, f);
  } else if (f.thr === 1) { // lift: up off the ground and down on the back
    if (held) {
      if (T < 16) put(44, (T / 16) * 55);
      else if (T < 24) { const p = (T - 16) / 8; put(44 + p * 22, 55 * (1 - p)); }
      else { put(70, 0); slam(s, f, o); }
    }
    if (T >= 44) setIdle(s, f);
  } else if (f.thr === 2) { // leg grab: lift a leg and tip them over
    if (held) {
      if (T < 16) put(46, 0);
      else if (T < 28) { const p = (T - 16) / 12; put(46 + p * 20, Math.sin(p * Math.PI) * 35); }
      else { put(66, 0); slam(s, f, o); }
    }
    if (T >= 46) setIdle(s, f);
  } else { // 3 hook / trip / push: the support leg goes, he tips over. 4 snap down: forward onto the knees
    if (held) { if (T < 16) put(50 + T, 0); else { put(66, 0); slam(s, f, o); } }
    if (T >= 32) setIdle(s, f);
  }
}

function stepFighter(s, f, o, act) {
  const c = CHARS[f.ci];
  f.t++;
  const dir = act ? f.dir : 5, b = act ? ready(f) : 0;
  if (f.leanT > 0 && --f.leanT === 0) f.lean = 0;
  if (f.hurt > 0) { if (--f.hurt === 0) f.chain = 0; }
  else if (s.phase === 'fight' && upright(f)) f.bal = Math.min(c.bal, f.bal + 0.15 * (f.ten < TIRED ? 0.5 : 1));
  if (s.phase === 'fight' && f.st !== 'tech' && f.st !== 'throw') f.ten = Math.min(100, f.ten + (s.tie ? 0.06 : 0.15) * c.rec);
  switch (f.st) {
    case 'idle': case 'walk': case 'low': {
      faceTo(f, o);
      if (s.practice && f.st === 'idle' && f.t > 50) { f.bal = c.bal; f.ten = 100; }
      if (b) { const id = chooseMove(f, b, false, false); if (id) { startTech(s, f, id); break; } }
      if (act && f.eU) { startSS(f, 1); break; }
      if (act && f.eF) { if (s.frame - f.lastF <= 12) { f.lastF = -99; go(f, 'dash'); f.ten = Math.max(0, f.ten - 3); break; } f.lastF = s.frame; }
      if (act && f.eB) { if (s.frame - f.lastB <= 12) { f.lastB = -99; go(f, 'bdash'); break; } f.lastB = s.frame; }
      if (dir <= 3) { // low stance: knees bent, hips back, slow feet
        if (f.st !== 'low') { go(f, 'low'); if (f.eD) f.dDown = s.frame; }
        if (dir === 3) setVelF(f, 1.6 * c.spd); else if (dir === 1) setVelF(f, -1.4 * c.spd); else stopH(f, 0.5);
      } else {
        if (f.st === 'low' && f.rD && s.frame - f.dDown <= 7 && dir === 5) { startSS(f, -1); break; }
        if (dir === 6) { go(f, 'walk'); f.wd = 1; setVelF(f, 3.2 * c.spd); }
        else if (dir === 4) { go(f, 'walk'); f.wd = -1; setVelF(f, -2.6 * c.spd); }
        else { go(f, 'idle'); stopH(f, 0.5); }
      }
      break;
    }
    case 'tie':
      if (b) { const id = chooseMove(f, b, true, false); if (id) { startTech(s, f, id); break; } }
      if (act && (dir >= 7 || dir <= 3)) f.ten = Math.max(0, f.ten - 0.08); // holding a guard in the grip tires you
      break;
    case 'ss': { // circling him
      faceTo(f, o);
      const [dx, dz] = depthVec(s), sp = 6.2 * c.spd * Math.max(0, 1 - f.t / 18) * f.sdir;
      f.vx = dx * sp; f.vz = dz * sp;
      if (b && f.t >= 3) { const id = chooseMove(f, b, false, false); if (id) { startTech(s, f, id); break; } }
      if (act && f.t >= 10 && (f.eU || f.eD)) { startSS(f, f.eU ? 1 : -1); break; }
      if (f.t >= 18) setIdle(s, f);
      break;
    }
    case 'dash':
      faceTo(f, o);
      setVelF(f, (7.5 - f.t * 0.25) * c.spd);
      if (b) { const id = chooseMove(f, b, false, true); if (id) { startTech(s, f, id); break; } }
      if (f.t >= 16) setIdle(s, f);
      break;
    case 'bdash':
      faceTo(f, o);
      setVelF(f, -(7.5 - f.t * 0.3) * c.spd);
      if (f.t >= 18) setIdle(s, f);
      break;
    case 'tech': {
      const m = MV[f.mv];
      f.mt++;
      const t = f.mt;
      if (!s.tie) {
        if (t <= 3) faceTo(f, o);
        if (m.lunge && t > 2 && t <= m.su) setVelF(f, m.lunge * c.spd); else stopH(f, 0.7);
      }
      if (f.mv === 'reach') { if (t > m.su && t <= m.su + m.ac && !s.tie && upright(o) && inReach(f, o, m)) makeTie(s, o.st === 'tech' && o.mv === 'reach' ? -1 : f.idx); }
      else if (t === m.su) resolveTech(s, f, o, f.mv);
      if (f.st === 'tech' && t >= m.su + (m.ac || 0) + m.re) setIdle(s, f);
      break;
    }
    case 'shove': case 'stumble':
      stopH(f, 0.8);
      if (--f.stun <= 0) setIdle(s, f);
      break;
    case 'down':
      stopH(f, 0.8);
      if (s.practice && f.t >= 50) go(f, 'getup');
      break;
    case 'getup':
      faceTo(f, o); stopH(f, 0.7);
      if (f.t >= 14) { if (s.practice) { f.bal = c.bal; f.ten = 100; } setIdle(s, f); }
      break;
    case 'throw':
      throwStep(s, f, o);
      break;
    case 'under': { // the loser walks under the winner's raised arm
      const dx = f.tx - f.x, dz = f.tz - f.z, dd = Math.sqrt(dx * dx + dz * dz);
      if (dd > 3) { f.ang = Math.atan2(dz, dx); f.vx = dx / dd * 2.2; f.vz = dz / dd * 2.2; } else { stopH(f, 0); faceTo(f, o); }
      break;
    }
    case 'intro': case 'win':
      faceTo(f, o); stopH(f, 0.5);
      break;
    default:
      stopH(f, 0.8);
  }
  if (f.bufT > 0 && --f.bufT === 0) f.buf = 0;

  if (f.st !== 'thrown') {
    f.x += f.vx; f.z += f.vz; f.y = 0; f.vy = 0;
    clampRing(f);
  }
}

// In the grip the pair moves as one, a fixed gap apart, facing; apart, they can't overlap.
function separate(s) {
  const [a, b] = s.p;
  if (s.phase === 'ko' || s.phase === 'over' || a.st === 'thrown' || b.st === 'thrown') return;
  let dx = b.x - a.x, dz = b.z - a.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 0.01) { dx = Math.cos(a.ang); dz = Math.sin(a.ang); } else { dx /= d; dz /= d; }
  if (s.tie) {
    const g = tieGap(s) / 2;
    let mx = (a.x + b.x) / 2 + s.tvx, mz = (a.z + b.z) / 2 + s.tvz;
    const mr = Math.sqrt(mx * mx + mz * mz), lim = RING - g;
    if (mr > lim) { mx *= lim / mr; mz *= lim / mr; }
    a.x = mx - dx * g; a.z = mz - dz * g; b.x = mx + dx * g; b.z = mz + dz * g;
    faceTo(a, b); faceTo(b, a);
    s.tvx *= 0.8; s.tvz *= 0.8;
    return;
  }
  const md = 66 * (CHARS[a.ci].size + CHARS[b.ci].size) / 2 * (a.st === 'down' || b.st === 'down' ? 0.7 : 1);
  if (d >= md) return;
  const push = (md - d) / 2;
  a.x -= dx * push; a.z -= dz * push; b.x += dx * push; b.z += dz * push;
  clampRing(a); clampRing(b);
}

function stepBoth(s, act) {
  const [a, b] = s.p;
  stepFighter(s, a, b, act);
  stepFighter(s, b, a, act);
  separate(s);
}

// The camera looks across the line between the wrestlers and turns with them; whoever is on the left keeps → as forward.
function camStep(s, k) {
  const [a, b] = s.p, dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz < 64) return;
  const ax = Math.atan2(dz, dx), ok = Math.cos(ax - s.ca) >= 0;
  s.ca = wrapA(s.ca + wrapA((ok ? ax : ax + Math.PI) - s.ca) * k);
  s.left[0] = ok; s.left[1] = !ok;
}

// Judges: nobody attacks for STALL frames apart, they set the grip (барилцаа); stalling in the grip earns a warning.
function judges(s) {
  if (s.practice) return;
  if (++s.stall < (s.tie ? STALL * 1.25 : STALL)) return;
  s.stall = 0;
  const [a, b] = s.p;
  if (!['idle', 'walk', 'low', 'tie'].includes(a.st) || !['idle', 'walk', 'low', 'tie'].includes(b.st)) return;
  if (s.tie) { for (const f of s.p) f.ten = Math.max(0, f.ten - 15); s.ev.push({ k: 'ann', text: 'САНУУЛГА!', small: true }); return; }
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, g = tieGap(s) / 2, [fx, fz] = fwd(a);
  a.x = mx - fx * g; a.z = mz - fz * g; b.x = mx + fx * g; b.z = mz + fz * g;
  makeTie(s, -1);
  s.ev.push({ k: 'ann', text: 'БАРИЛЦАА!', small: true });
}

function checkEnd(s) {
  if (s.practice || s.fell < 0) return;
  const w = 1 - s.fell;
  s.phase = 'ko'; s.pt = 0; s.winner = w;
  s.p[w].wins++;
  s.ev.push({ k: 'ann', text: s.p[s.fell].part + ' ШОРООДЛОО!', big: true });
  s.ev.push({ k: 'ko', p: s.fell });
}

function snap(s) {
  for (const f of s.p) {
    f.x = q8(f.x); f.z = q8(f.z); f.y = q8(f.y); f.vx = q8(f.vx); f.vz = q8(f.vz);
    f.ang = q12(f.ang); f.bal = q8(f.bal); f.ten = q8(f.ten);
  }
  s.tvx = q8(s.tvx); s.tvz = q8(s.tvz); s.ca = q12(s.ca);
}

function step(s, i0, i1) {
  s.frame++;
  const [a, b] = s.p;
  readInput(s, a, i0); readInput(s, b, i1);
  if (s.hitstop > 0) { s.hitstop--; return; }
  s.pt++;
  const long = s.round === 1;
  switch (s.phase) {
    case 'intro':
      if (long) {
        if (s.pt === 1) s.ev.push({ k: 'ann', call: 0 });
        if (s.pt === 55) s.ev.push({ k: 'ann', call: 1 });
        if (s.pt === 110) s.ev.push({ k: 'ann', text: 'БАРИЛД!', big: true });
        if (s.pt >= 128) { s.phase = 'fight'; s.pt = 0; setIdle(s, a); setIdle(s, b); }
      } else {
        if (s.pt === 1) s.ev.push({ k: 'ann', text: (s.round) + '-Р БАРИЛДААН' });
        if (s.pt === 60) s.ev.push({ k: 'ann', text: 'БАРИЛД!', big: true });
        if (s.pt >= 78) { s.phase = 'fight'; s.pt = 0; setIdle(s, a); setIdle(s, b); }
      }
      stepBoth(s, false);
      break;
    case 'fight':
      if (s.advT > 0 && --s.advT === 0) s.adv = -1;
      stepBoth(s, true);
      judges(s);
      checkEnd(s);
      break;
    case 'ko': {
      if (s.pt >= 40 || (s.pt & 1) === 0) stepBoth(s, false); // slow motion
      const w = s.p[s.winner], l = s.p[1 - s.winner];
      if (s.pt === 70 && l.st === 'down') go(l, 'getup');
      if (s.pt === 90) {
        w.mv = null; w.st = 'win'; w.t = 0;
        const dx = w.x - l.x, dz = w.z - l.z, dd = Math.sqrt(dx * dx + dz * dz) || 1;
        l.st = 'under'; l.t = 0; l.mv = null; l.tx = w.x + dx / dd * 70; l.tz = w.z + dz / dd * 70;
        s.ev.push({ k: 'ann', text: CHARS[w.ci].name + ' ДАВЛАА!' });
      }
      if (s.pt >= 260) {
        if (a.wins >= s.need || b.wins >= s.need) {
          s.phase = 'over'; s.pt = 0; s.ready = [false, false];
          s.champ = a.wins >= s.need ? 0 : 1;
          s.ev.push({ k: 'ann', text: 'ЯЛАГЧ', sub: CHARS[s.p[s.champ].ci].name, hold: true });
        } else resetRound(s);
      }
      break;
    }
    case 'over':
      stepBoth(s, false);
      for (const f of s.p) if (f.buf & BTN.A1) { s.ready[f.idx] = true; f.buf = 0; }
      if (s.ready[0] && s.ready[1]) {
        for (const f of s.p) f.wins = 0;
        s.round = 0; s.champ = -1;
        s.ev.push({ k: 'ann', text: '', clear: true });
        resetRound(s);
      }
      break;
  }
  camStep(s, 0.12);
  snap(s);
}

function hashState(s) {
  let h = s.frame | 0;
  h = (h * 31 + Math.round(s.ca * 4096)) | 0;
  h = (h * 31 + (s.tie ? 1 : 0) + s.adv * 3) | 0;
  for (const f of s.p) {
    for (const v of [f.x, f.z, f.y, f.bal, f.ten, f.lean]) h = (h * 31 + Math.round(v * 100)) | 0;
    h = (h * 31 + Math.round(f.ang * 4096)) | 0;
  }
  return h;
}

if (typeof module !== 'undefined') module.exports = { newMatch, step, hashState, BTN, MV, CHARS, TIRED, STALL };

// ===================================================================== CLIENT
if (typeof window !== 'undefined') (function client() {

const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const LW = 320, LH = 180, PXS = W / LW;
const FONT = '"NaadamyDisplay", "Rubik", Impact, sans-serif', PFONT = '"NaadamyPixel", monospace';
const D2R = Math.PI / 180;
const K = { outl: '#2b1e2e', grass: '#76b947', grassD: '#5c9a36', grassL: '#94d260', dirt: '#d8ab6c', dirtD: '#b78a4f',
  felt: '#f4efe3', feltD: '#d8cfba', red: '#e14b3d', redD: '#a8312a', blue: '#3f76db', blueD: '#2b52a5', gold: '#f7c646', goldD: '#c98f22',
  wood: '#a46d3b', woodD: '#6b4220', hair: '#3a2516', sky: '#9fd8f7', ink: '#3a1e08' };
const TEAM = [{ z: '#e14b3d', zD: '#a8312a', zL: '#f08a7e' }, { z: '#3f76db', zD: '#2b52a5', zL: '#7fa6ee' }];
const DEELS = ['#3f76db', '#e14b3d', '#2ea35f', '#9466e0', '#f06ca8', '#e9a91f', '#1fa3a3', '#8a5a33', '#f2eee4', '#2d2a33'];

function mkC(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function gx(c) { return c.getContext('2d', { willReadFrequently: true }); }
const scene = mkC(LW, LH), sg = gx(scene);
const layer = mkC(LW, LH), lg = gx(layer);
const PIX = { op: new Uint8Array(LW * LH) };

// Hard pixels with a dark outline, as Naadamy's sprites: alpha is thresholded, and every empty pixel touching the figure
// becomes the outline colour.
function hexRGB(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function pixelate(g, w, h, oc, box) {
  const x0 = Math.max(1, box ? box[0] : 1), y0 = Math.max(1, box ? box[1] : 1);
  const x1 = Math.min(w - 1, box ? box[2] : w - 1), y1 = Math.min(h - 1, box ? box[3] : h - 1);
  if (x1 <= x0 || y1 <= y0) return;
  const bw = x1 - x0 + 2, bh = y1 - y0 + 2, ox = x0 - 1, oy = y0 - 1;
  const im = g.getImageData(ox, oy, bw, bh), d = im.data, op = bw * bh <= PIX.op.length ? PIX.op : new Uint8Array(bw * bh);
  for (let i = 0, j = 3; i < bw * bh; i++, j += 4) { const on = d[j] >= 110; op[i] = on ? 1 : 0; d[j] = on ? 255 : 0; }
  const [r, gg, b] = hexRGB(oc);
  for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
    const i = y * bw + x;
    if (op[i] || !(op[i - 1] | op[i + 1] | op[i - bw] | op[i + bw])) continue;
    const j = i * 4; d[j] = r; d[j + 1] = gg; d[j + 2] = b; d[j + 3] = 255;
  }
  g.putImageData(im, ox, oy);
}

// ---------------------------------------------------------------- poses
const mk = p => Object.assign({ hy: 74, tr: 0, hd: 0, rot: 0, aF: [0, 0], aB: [0, 0], lF: [0, 0], lB: [0, 0] }, p);
const PS = {
  idle:   mk({ hy: 70, tr: 30, hd: -18, aF: [70, 100], aB: [56, 90], lF: [30, -8], lB: [-28, -18] }),
  low:    mk({ hy: 58, tr: 50, hd: -34, aF: [76, 96], aB: [62, 88], lF: [46, -22], lB: [-14, -44] }),
  tie:    mk({ hy: 60, tr: 58, hd: -6, aF: [112, 66], aB: [102, 58], lF: [24, -10], lB: [-46, -26] }), // the A-frame: heads side by side, hands on his back
  knees:  mk({ hy: 40, tr: 46, hd: -20, aF: [20, 40], aB: [10, 30], lF: [2, -92], lB: [-6, -96] }), // knee on the ground: a fall
  reachW: mk({ hy: 68, tr: 34, hd: -22, aF: [60, 90], aB: [50, 84], lF: [30, -6], lB: [-30, -18] }),
  reach:  mk({ hy: 66, tr: 42, hd: -28, aF: [98, 100], aB: [92, 96], lF: [44, -4], lB: [-40, -22] }),
  pushW:  mk({ hy: 64, tr: 36, hd: -24, aF: [70, 80], aB: [64, 76], lF: [34, -6], lB: [-34, -20] }),
  push:   mk({ hy: 64, tr: 52, hd: -34, aF: [100, 98], aB: [96, 94], lF: [46, 0], lB: [-48, -30] }),
  pullW:  mk({ hy: 64, tr: 44, hd: -30, aF: [100, 100], aB: [92, 96], lF: [40, -6], lB: [-36, -22] }),
  pull:   mk({ hy: 60, tr: 8, hd: -4, aF: [70, 130], aB: [62, 124], lF: [50, -30], lB: [-14, -10] }),
  twistW: mk({ hy: 64, tr: 40, hd: -26, aF: [96, 100], aB: [88, 96], lF: [38, -6], lB: [-36, -22] }),
  twist:  mk({ hy: 62, tr: 20, hd: -10, aF: [120, 60], aB: [40, 120], lF: [22, -4], lB: [-48, -26] }),
  hookW:  mk({ hy: 64, tr: 40, hd: -26, aF: [96, 100], aB: [88, 96], lF: [50, -10], lB: [-30, -20] }),
  hook:   mk({ hy: 66, tr: 30, hd: -20, aF: [92, 100], aB: [86, 96], lF: [62, 20], lB: [-10, -8] }),
  hipW:   mk({ hy: 58, tr: 46, hd: -30, aF: [100, 100], aB: [70, 120], lF: [44, -14], lB: [-10, -16] }),
  hip:    mk({ hy: 56, tr: 60, hd: -40, aF: [110, 150], aB: [60, 100], lF: [50, -20], lB: [-30, -30] }),
  liftW:  mk({ hy: 52, tr: 30, hd: -16, aF: [90, 110], aB: [84, 104], lF: [62, -34], lB: [40, -50] }),
  lift:   mk({ hy: 72, tr: -8, hd: 22, aF: [172, 178], aB: [166, 174], lF: [22, -5], lB: [-25, -10] }),
  lgrabW: mk({ hy: 50, tr: 56, hd: -36, aF: [80, 70], aB: [70, 60], lF: [66, -16], lB: [-20, -40] }),
  lgrab:  mk({ hy: 46, tr: 72, hd: -40, aF: [100, 80], aB: [95, 75], lF: [70, -10], lB: [-30, -50] }),
  tripW:  mk({ hy: 56, tr: 40, hd: -26, aF: [70, 100], aB: [50, 80], lF: [60, -20], lB: [40, -40] }),
  trip:   mk({ hy: 46, tr: 50, hd: -30, aF: [90, 110], aB: [30, 40], lF: [92, 88], lB: [56, -60] }),
  brk:    mk({ hy: 68, tr: 10, hd: -4, aF: [20, 10], aB: [10, 0], lF: [20, -6], lB: [-36, -18] }),
  slam:   mk({ hy: 52, tr: 66, hd: -35, aF: [112, 140], aB: [106, 132], lF: [72, -20], lB: [-22, -42] }),
  ss:     mk({ hy: 70, tr: 24, hd: -14, aF: [62, 96], aB: [50, 88], lF: [8, -2], lB: [-8, -12] }),
  dash:   mk({ hy: 66, tr: 44, hd: -30, aF: [70, 96], aB: [40, 80], lF: [60, -30], lB: [-40, -5] }),
  bdash:  mk({ hy: 70, tr: 10, hd: -4, aF: [50, 96], aB: [40, 88], lF: [-10, -20], lB: [-50, -10] }),
  shove:  mk({ hy: 66, tr: 14, hd: -8, aF: [80, 110], aB: [70, 100], lF: [20, -4], lB: [-44, -24] }),
  palms:  mk({ hy: 54, tr: 84, hd: -30, aF: [0, 4], aB: [-6, 0], lF: [50, -40], lB: [-60, -30] }), // hands down: allowed
  hit:    mk({ hy: 72, tr: -24, hd: -22, aF: [15, -15], aB: [-25, -45], lF: [22, 0], lB: [-30, -10] }),
  airhit: mk({ hy: 74, tr: -15, hd: -20, rot: -35, aF: [150, 170], aB: [205, 215], lF: [30, 20], lB: [-10, -20] }),
  loaded: mk({ hy: 74, tr: 70, hd: -30, rot: 10, aF: [100, 60], aB: [60, 30], lF: [20, -4], lB: [-10, -20] }),
  flip:   mk({ hy: 13, tr: 0, hd: 0, rot: 270, aF: [25, 35], aB: [-15, -5], lF: [4, 0], lB: [-4, 8] }), // = down, reached by turning over forward
  down:   mk({ hy: 13, tr: 0, hd: 0, rot: -90, aF: [25, 35], aB: [-15, -5], lF: [4, 0], lB: [-4, 8] }),
  armup:  mk({ hy: 74, tr: 6, hd: -4, aF: [172, 178], aB: [30, 20], lF: [12, -4], lB: [-12, -8] }),
  under:  mk({ hy: 66, tr: 48, hd: -30, aF: [20, 10], aB: [10, 0], lF: [28, -6], lB: [-26, -16] }),
};
const ANIM = {
  reach: [PS.reachW, PS.reach], brk: [PS.tie, PS.brk], push: [PS.pushW, PS.push], pull: [PS.pullW, PS.pull],
  twist: [PS.twistW, PS.twist], hook: [PS.hookW, PS.hook], hip: [PS.hipW, PS.hip], lift: [PS.liftW, PS.lift],
  lgrab: [PS.lgrabW, PS.lgrab], trip: [PS.tripW, PS.trip],
};
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
function lerpP(a, b, t) {
  t = Math.max(0, Math.min(1, t));
  const o = {};
  for (const k in a) {
    const va = a[k], vb = b[k];
    o[k] = Array.isArray(va) ? [va[0] + (vb[0] - va[0]) * t, va[1] + (vb[1] - va[1]) * t] : va + (vb - va) * t;
  }
  return o;
}
const mod = (p, o) => Object.assign({}, p, o);
function devee(t, ph) { // the eagle dance: wings beat, knees lift high in turn
  const w = Math.sin(t * 0.09 + ph), k = Math.sin(t * 0.045 + ph);
  return mk({
    hy: 76 + w * 1.5, tr: 16, hd: -12,
    aF: [100 + w * 32, 112 + w * 44], aB: [-100 - w * 32, -112 - w * 44],
    lF: [10 + Math.max(0, k) * 70, -Math.max(0, k) * 40], lB: [-10 + Math.max(0, -k) * 70, -10 - Math.max(0, -k) * 40],
  });
}
function walkPose(base, ph, still) {
  const sw = still ? 0 : Math.sin(ph);
  return mod(base, {
    hy: base.hy + Math.abs(Math.cos(ph)) * (still ? 0 : 2),
    lF: [base.lF[0] + sw * 20, base.lF[1] - Math.max(0, sw) * 18], lB: [base.lB[0] - sw * 20, base.lB[1] - Math.max(0, -sw) * 18],
  });
}

function getPose(s, f, o) {
  const fr = s.frame;
  switch (f.st) {
    case 'intro': return devee(f.t + fr, f.idx * 2);
    case 'win': return f.t < 150 ? PS.armup : devee(f.t, f.idx * 2); // arm up for the loser to walk under, then the dance
    case 'idle': {
      const b = Math.sin(fr * 0.1 + f.idx * 2);
      return mod(PS.idle, { hy: 70 + b * 1.4, aF: [70 + b * 5, 100 + b * 5], aB: [56 - b * 4, 90 - b * 3] });
    }
    case 'walk': return walkPose(PS.idle, f.t * 0.22 * f.wd, false);
    case 'under': return walkPose(PS.under, f.t * 0.2, Math.abs(f.vx) + Math.abs(f.vz) < 0.1);
    case 'low': return walkPose(PS.low, f.t * 0.18, Math.abs(f.vx) + Math.abs(f.vz) < 0.3);
    case 'ss': { const sw = Math.sin(f.t * 0.35); return mod(PS.ss, { lF: [8 + sw * 16, -2], lB: [-8 - sw * 16, -12], hy: 70 - Math.abs(sw) * 2 }); }
    case 'dash': { const sw = Math.sin(f.t * 0.5); return mod(PS.dash, { lF: [60 * sw, -30], lB: [-60 * sw, -5] }); }
    case 'bdash': return PS.bdash;
    case 'tie': {
      const b = Math.sin(fr * 0.08 + f.idx * 2), g = f.dir <= 3 ? 10 : f.dir >= 7 ? -6 : 0; // hips drop when he holds ↓
      return mod(PS.tie, { hy: 64 + b - g, tr: 44 + f.lean * 12 + b * 2 });
    }
    case 'shove': return lerpP(PS.shove, s.tie ? PS.tie : PS.idle, (f.t - 6) / 10);
    case 'stumble': return f.t < 8 ? lerpP(PS.shove, PS.palms, f.t / 8) : f.stun < 8 ? lerpP(PS.idle, PS.palms, f.stun / 8) : PS.palms;
    case 'down': return f.part === 'ӨВДӨГ' ? PS.knees : PS.down;
    case 'getup': return lerpP(f.part === 'ӨВДӨГ' ? PS.knees : PS.down, PS.low, ease(f.t / 14));
    case 'tech': {
      const m = MV[f.mv], A = ANIM[m.an], t = f.mt, base = s.tie ? PS.tie : PS.idle, su = m.su, ac = m.ac || 0;
      if (t <= su) return lerpP(base, A[0], ease(t / su));
      if (t <= su + ac + 3) return lerpP(A[0], A[1], (t - su) / 3);
      return lerpP(A[1], base, ease((t - su - ac - 3) / Math.max(1, m.re - 3)));
    }
    case 'throw': {
      const T = f.t;
      if (f.thr === 0) {
        if (T < 18) return PS.hip;
        if (T < 32) return lerpP(PS.hip, PS.lift, ease((T - 18) / 8));
        if (T < 38) return lerpP(PS.lift, PS.slam, ease((T - 32) / 6));
        return lerpP(PS.slam, PS.idle, ease((T - 38) / 16));
      }
      if (f.thr === 1) {
        if (T < 16) return lerpP(PS.liftW, PS.lift, ease(T / 10));
        if (T < 24) return lerpP(PS.lift, PS.slam, ease((T - 16) / 8));
        return lerpP(PS.slam, PS.idle, ease((T - 24) / 20));
      }
      if (f.thr === 2) {
        if (T < 16) return PS.lgrab;
        if (T < 28) return lerpP(PS.lgrab, PS.lift, ease((T - 16) / 12));
        return lerpP(PS.slam, PS.idle, ease((T - 28) / 16));
      }
      const P = f.thr === 4 ? PS.pull : PS.hook;
      return T < 16 ? P : lerpP(P, PS.idle, ease((T - 16) / 16));
    }
    case 'thrown': {
      const T = o.t;
      if (o.thr === 0 && T < 18) return lerpP(PS.hit, PS.loaded, ease(T / 10)); // bent over his hip
      if (o.thr === 0 && T < 38) return lerpP(PS.loaded, PS.flip, ease((T - 18) / 20)); // over the top, head first, onto the back
      if (o.thr === 0) return PS.flip;
      if (o.thr === 2 && T < 16) return PS.hit;
      if (o.thr === 2) return lerpP(PS.airhit, PS.down, (T - 16) / 12);
      if (o.thr === 1) return T < 16 ? PS.hit : lerpP(PS.hit, PS.down, (T - 16) / 8); // held up, legs off the ground
      const end = f.part === 'ӨВДӨГ' ? PS.knees : PS.down;
      if (o.thr === 4) return T < 8 ? lerpP(PS.shove, PS.palms, T / 8) : lerpP(PS.palms, end, (T - 8) / 8);
      return lerpP(PS.hit, end, T / 16);
    }
  }
  return PS.idle;
}

// ---------------------------------------------------------------- body (zodog, shuudag, gutal, jangar malgai)
function seg(g, a, b, w, c) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
function dot(g, p, r, c) { g.fillStyle = c; g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill(); }
const add = (p, v, k) => ({ x: p.x + v.x * k, y: p.y + v.y * k });
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function drawBody(g, P, col, hat) {
  g.lineCap = 'round'; g.lineJoin = 'round';
  const hip = { x: 0, y: -P.hy };
  const rot = P.rot * D2R, cr = Math.cos(rot), sr = Math.sin(rot);
  const Rt = p => ({ x: hip.x + (p.x - hip.x) * cr - (p.y - hip.y) * sr, y: hip.y + (p.x - hip.x) * sr + (p.y - hip.y) * cr });
  const L = (p, a, l) => ({ x: p.x + Math.sin(a * D2R) * l, y: p.y + Math.cos(a * D2R) * l });
  const tr = P.tr * D2R;
  const up = { x: Math.sin(tr), y: -Math.cos(tr) }, back = { x: -Math.cos(tr), y: -Math.sin(tr) };
  const at = k => add(hip, up, k);
  const neck = at(56), sh = at(48);
  const ha = (P.tr + P.hd) * D2R;
  const head = { x: neck.x + Math.sin(ha) * 15, y: neck.y - Math.cos(ha) * 15 };
  const shB = { x: sh.x - 4, y: sh.y + 1 }, shF = { x: sh.x + 2, y: sh.y };
  const eF = L(shF, P.aF[0], 31), hF = L(eF, P.aF[1], 28);
  const eB = L(shB, P.aB[0], 31), hB = L(eB, P.aB[1], 28);
  const hipF = { x: hip.x + 5, y: hip.y + 2 }, hipB = { x: hip.x - 5, y: hip.y + 2 };
  const kF = L(hipF, P.lF[0], 40), fF = L(kF, P.lF[1], 39);
  const kB = L(hipB, P.lB[0], 40), fB = L(kB, P.lB[1], 39);
  const tF = L(hipF, P.lF[0], 10), tB = L(hipB, P.lB[0], 10);
  const pts = {
    hip, neck, sh, head, shB, shF, eF, hF, eB, hB, hipF, hipB, kF, fF, kB, fB, tF, tB,
    zA: add(at(52), back, 7), zB: add(at(22), back, 10), cA: add(at(30), back, 14), cB: add(at(30), back, -14), sT: at(7),
  };
  for (const k in pts) pts[k] = Rt(pts[k]);
  const p = pts;
  const fw = { x: cr, y: sr }, upv = { x: sr, y: -cr };
  const leather = '#5a3420', leatherD = '#3a2012';
  const boot = (kn, ft, w) => {
    seg(g, kn, ft, w, leather);
    g.lineCap = 'butt'; // flat bands round the boot top, gold over red
    seg(g, mix(kn, ft, 0.1), mix(kn, ft, 0.2), w + 1, K.gold);
    seg(g, mix(kn, ft, 0.2), mix(kn, ft, 0.27), w + 1, K.red);
    g.lineCap = 'round';
    g.fillStyle = leatherD; g.beginPath();
    const q = [add(add(ft, fw, -8), upv, 9), add(add(ft, fw, -8), upv, -1), add(add(ft, fw, 14), upv, -1),
      add(add(ft, fw, 22), upv, 10), add(add(ft, fw, 9), upv, 7)]; // curled gutal toe
    g.moveTo(q[0].x, q[0].y); for (let i = 1; i < q.length; i++) g.lineTo(q[i].x, q[i].y);
    g.closePath(); g.fill();
  };

  // far arm (sleeve)
  seg(g, p.shB, p.eB, 15, col.zD); seg(g, p.eB, p.hB, 13, col.zD); dot(g, p.hB, 6.5, col.skinD);
  // far leg
  seg(g, p.hipB, p.kB, 19, col.skinD); boot(p.kB, p.fB, 16);
  // torso: bare chest, zodog back and shoulders, gold-trimmed edge
  seg(g, p.hip, p.neck, 34, col.skin);
  seg(g, mix(p.hip, p.neck, 0.3), mix(p.hip, p.neck, 0.62), 4, col.skinD);
  seg(g, p.zB, p.zA, 24, col.z);
  seg(g, add(p.zB, upv, 0), mix(p.zB, p.zA, 0.15), 24, col.zD);
  dot(g, p.sh, 13, col.z);
  seg(g, p.cA, p.cB, 4, K.gold);
  // shuudag
  seg(g, p.sT, p.tF, 21, col.z); seg(g, p.sT, p.tB, 21, col.zD);
  // near leg
  seg(g, p.hipF, p.kF, 20, col.skin); boot(p.kF, p.fF, 17);
  // head: black hair, ear, eye
  seg(g, p.neck, p.head, 12, col.skin);
  const A = rot + ha, hu = { x: Math.sin(A), y: -Math.cos(A) }, hv = { x: Math.cos(A), y: Math.sin(A) };
  dot(g, add(add(p.head, hv, -3), hu, 2), 13.5, K.hair);
  dot(g, add(add(p.head, hv, 1.5), hu, -0.5), 12.5, col.skin);
  dot(g, add(add(p.head, hv, -2), hu, 7), 7, K.hair);
  dot(g, add(p.head, hv, -2), 3.5, col.skinD);
  dot(g, add(add(p.head, hv, 7.5), hu, 2), 2, '#1e1a22');
  if (hat) { // jangar malgai: navy brim, red crown, gold knot
    const base = add(p.head, hu, 9), tip = add(add(p.head, hu, 30), hv, -2);
    const b1 = add(base, hv, -15), b2 = add(base, hv, 15);
    g.fillStyle = K.red; g.beginPath(); g.moveTo(b1.x, b1.y); g.lineTo(tip.x, tip.y); g.lineTo(b2.x, b2.y); g.closePath(); g.fill();
    seg(g, b1, b2, 7, '#24307a');
    seg(g, b1, add(add(b1, hu, 8), hv, -4), 5, '#24307a'); seg(g, b2, add(add(b2, hu, 8), hv, 4), 5, '#24307a');
    dot(g, tip, 4.5, K.gold);
  }
  // near arm (sleeve, gold cuff)
  seg(g, p.shF, p.eF, 16, col.z); seg(g, p.eF, p.hF, 14, col.z);
  seg(g, mix(p.eF, p.hF, 0.76), mix(p.eF, p.hF, 0.9), 15, K.gold);
  dot(g, p.hF, 7, col.skin);
}

function colorsOf(f) { const c = CHARS[f.ci]; return Object.assign({ skin: c.skin, skinD: c.skinD }, TEAM[f.idx]); }

// ---------------------------------------------------------------- camera / projection
const FOC = 700, HOR = 62, GY = 152;
const CAM = { cx: 0, cz: 0, ca: 0, zoom: 0.44, c: 1, s: 0 };
function camUpdate(s, snapNow) {
  const [a, b] = s.p, mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
  const dist = Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);
  const zoom = Math.max(0.26, Math.min(0.46, 150 / (dist * 0.5 + 190)));
  const k = snapNow ? 1 : 0.18;
  CAM.cx += (mx - CAM.cx) * k; CAM.cz += (mz - CAM.cz) * k; CAM.zoom += (zoom - CAM.zoom) * k;
  CAM.ca = s.ca; CAM.c = Math.cos(s.ca); CAM.s = Math.sin(s.ca);
}
function toUV(x, z) { const rx = x - CAM.cx, rz = z - CAM.cz; return [rx * CAM.c + rz * CAM.s, -rx * CAM.s + rz * CAM.c]; }
function projUV(u, v, y) {
  const p = FOC / Math.max(60, FOC + v);
  return { x: LW / 2 + u * CAM.zoom * p, y: HOR + (GY - HOR) * p - (y || 0) * CAM.zoom * p, k: CAM.zoom * p, v };
}
function proj(x, z, y) { const [u, v] = toUV(x, z); return projUV(u, v, y); }

// ---------------------------------------------------------------- the Naadam ground: panorama, grass, props
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
function R(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(x | 0, y | 0, w | 0, h | 0); }

const PW = 1440, PH = HOR + 4;
function makePano() {
  const c = mkC(PW, PH), g = c.getContext('2d'), r = rng(11);
  const sky = ['#6fbfee', '#80c8f1', '#8fd0f4', '#9fd8f7', '#b2e0f9', '#c6e9fb'];
  for (let i = 0; i < sky.length; i++) R(g, 0, i * 9, PW, PH, sky[i]); // banded sky, as the village's
  for (let i = 0; i < 14; i++) { // pixel clouds
    const cx = r() * PW, cy = 6 + r() * 24, n = 3 + (r() * 4 | 0);
    for (let k = 0; k < n; k++) { const w = 10 + r() * 16; R(g, cx + k * 8 - 2, cy - 2 + (k & 1), w + 4, 7, '#ffffff'); R(g, cx + k * 8, cy + 4 + (k & 1), w, 2, '#dbeef9'); }
  }
  const ridge = (base, amp, col, colL, fq, ph) => {
    for (let x = 0; x < PW; x++) {
      const t = x / PW * TAU;
      const y = base - amp * (0.55 + 0.3 * Math.sin(t * fq + ph) + 0.15 * Math.sin(t * fq * 3.1 + ph * 2));
      R(g, x, y, 1, PH - y, col); R(g, x, y, 1, 1, colL);
    }
  };
  ridge(44, 26, '#8fa9c9', '#b7cae0', 3, 1.2);   // far blue mountains
  ridge(54, 16, '#5c9a36', '#76b947', 5, 0.4);   // green hills
  // distant gers on the hills
  for (let i = 0; i < 26; i++) {
    const x = r() * PW, y = 52 + r() * 6;
    R(g, x - 3, y - 2, 7, 3, K.felt); R(g, x - 2, y - 3, 5, 1, K.felt); R(g, x, y - 1, 1, 2, K.woodD);
  }
  // the central stadium: tiers of spectators under a blue and white roof
  const stand = (x0, w) => {
    R(g, x0 - 2, 26, w + 4, 3, K.outl); R(g, x0, 27, w, 2, '#2b52a5'); R(g, x0, 29, w, 2, '#ffffff');
    for (let y = 31; y < PH - 2; y += 3) {
      R(g, x0, y, w, 3, y % 2 ? '#a46d3b' : '#8a5a33');
      for (let x = x0 + 1; x < x0 + w - 1; x += 2) if (r() < 0.8) R(g, x, y, 1, 2, DEELS[(r() * DEELS.length) | 0]);
    }
    for (let x = x0 + 4; x < x0 + w; x += 18) { R(g, x, 14, 1, 13, '#6b4220'); R(g, x + 1, 14, 6, 4, ['#e14b3d', '#3f76db', '#f7c646'][(x / 18 | 0) % 3]); }
  };
  stand(150, 380); stand(900, 300);
  // a low wooden fence all round the ground
  R(g, 0, PH - 6, PW, 1, K.woodD); R(g, 0, PH - 3, PW, 1, K.woodD);
  for (let x = 0; x < PW; x += 12) R(g, x, PH - 7, 2, 7, K.wood);
  return c;
}

function sprite(w, h, draw) { const c = mkC(w, h), g = gx(c); draw(g); pixelate(g, w, h, K.outl); return c; }
const SPR = {
  tug: sprite(14, 52, g => { // white standard: spear tip, horse-hair tassel, pole
    R(g, 6, 4, 2, 48, '#c99257'); R(g, 7, 4, 1, 48, K.woodD);
    R(g, 6, 1, 2, 4, K.gold); R(g, 5, 4, 4, 2, K.gold);
    for (let i = 0; i < 12; i++) R(g, 3 + Math.abs(6 - i) * 0.3, 6 + i, 8 - Math.abs(6 - i) * 0.6, 1, i % 3 ? '#ffffff' : '#e6e1d6');
    R(g, 3, 8, 8, 6, '#ffffff'); R(g, 4, 14, 6, 4, '#f4efe3');
  }),
  ger: sprite(42, 28, g => {
    R(g, 3, 12, 36, 15, K.felt); R(g, 3, 24, 36, 3, K.feltD); R(g, 3, 16, 36, 1, '#b6a68a');
    for (let i = 0; i < 8; i++) R(g, 3 + i * 2, 11 - i, 36 - i * 4, 1, K.felt);
    R(g, 13, 4, 16, 2, '#f6f2e9'); R(g, 18, 2, 6, 2, K.woodD);
    R(g, 17, 16, 8, 11, '#e9a91f'); R(g, 18, 17, 6, 10, K.red); R(g, 20, 19, 2, 2, K.gold);
  }),
  flag: sprite(16, 44, g => {
    R(g, 1, 2, 2, 42, '#d9cdb5'); R(g, 0, 0, 4, 3, K.gold);
    for (let i = 0; i < 10; i++) R(g, 3, 4 + i, 12 - i, 1, i < 5 ? K.blue : K.red);
  }),
  crowd: sprite(54, 26, g => {
    const r = rng(5);
    for (let i = 0; i < 7; i++) {
      const x = 2 + i * 7.3, y = 6 + (i % 2) * 2, c = DEELS[(r() * DEELS.length) | 0];
      R(g, x, y + 6, 6, 14, c); R(g, x, y + 12, 6, 1, K.gold); R(g, x + 1, y, 4, 6, '#edbb93'); R(g, x + 1, y, 4, 2, K.hair);
      if (r() < 0.5) { R(g, x, y - 2, 6, 2, '#24307a'); R(g, x + 2, y - 4, 2, 2, K.red); }
    }
  }),
};
const PROPS = [];
(function () {
  for (let i = 0; i < 9; i++) PROPS.push({ x: -180 + i * 45, z: 640, img: SPR.tug, u: 3.2 });
  const add2 = (a, rad, img, u) => PROPS.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad, img, u });
  for (const a of [10, 55, 150, 215, 260, 320]) add2(a * D2R, 860, SPR.ger, 4.4);
  for (let a = 0; a < 360; a += 30) add2((a + 15) * D2R, 600, SPR.flag, 3.4);
  for (let a = 0; a < 360; a += 12) if (Math.abs(a - 90) > 22) add2(a * D2R, 700, SPR.crowd, 3.6);
})();
let PANO = null;

function clipV(poly, vmin) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ia = a[1] >= vmin, ib = b[1] >= vmin;
    if (ia) out.push(a);
    if (ia !== ib) { const t = (vmin - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, vmin]); }
  }
  return out;
}
function fillWorld(g, pts, col) {
  const uv = clipV(pts.map(([x, z]) => toUV(x, z)), -FOC + 90);
  if (uv.length < 3) return;
  g.fillStyle = col; g.beginPath();
  uv.forEach(([u, v], i) => { const p = projUV(u, v, 0); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); });
  g.closePath(); g.fill();
}
const RING_PTS = Array.from({ length: 48 }, (_, i) => [Math.cos(i / 48 * TAU) * RING, Math.sin(i / 48 * TAU) * RING]);
const RING_IN = Array.from({ length: 40 }, (_, i) => [Math.cos(i / 40 * TAU) * 120, Math.sin(i / 40 * TAU) * 120]);

function drawGround(g) {
  // the panorama turns with the camera: its column for world angle θ sits at −θ/τ·PW
  const look = CAM.ca + Math.PI / 2, off = Math.round(LW / 2 + (look / TAU) * PW);
  let x0 = ((off % PW) + PW) % PW - PW;
  for (; x0 < LW; x0 += PW) g.drawImage(PANO, x0, 0);
  R(g, 0, HOR, LW, LH - HOR, K.grass);
  for (let i = -20; i < 20; i += 2) fillWorld(g, [[i * 80, -1700], [i * 80 + 80, -1700], [i * 80 + 80, 1700], [i * 80, 1700]], '#6db141'); // mowing stripes
  fillWorld(g, RING_PTS, '#86c454');
  fillWorld(g, RING_IN, '#a0c766');
  g.strokeStyle = K.felt; g.lineWidth = 1; g.beginPath();
  RING_PTS.forEach(([x, z], i) => { const p = proj(x, z, 0); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); });
  g.closePath(); g.stroke();
  R(g, 0, HOR, LW, 1, '#5c9a36');
}

// ---------------------------------------------------------------- sound
let AC = null;
function ac() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (AC.state === 'suspended') AC.resume();
  return AC;
}
function sNoise(dur, gain, fq, type) {
  const a = ac(); if (!a) return;
  const n = (a.sampleRate * dur) | 0, buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.value = fq;
  const g = a.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination); src.start();
}
function sTone(f0, f1, dur, gain, type) {
  const a = ac(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
  o.type = type || 'sine';
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
}
const SFX = {
  block: () => { sNoise(0.06, 0.3, 3500, 'highpass'); sTone(900, 600, 0.05, 0.1, 'square'); },
  whoosh: b => sNoise(b ? 0.18 : 0.1, 0.14, b ? 900 : 1400, 'bandpass'),
  slam: () => { sTone(95, 32, 0.45, 0.9); sNoise(0.35, 0.55, 600); },
  land: () => sNoise(0.07, 0.15, 500),
  ko: () => { sTone(120, 30, 1.2, 0.8); sNoise(0.8, 0.45, 400); },
  call: () => { sTone(392, 392, 0.5, 0.12, 'triangle'); sTone(523, 515, 0.7, 0.08, 'sine'); }, // the herald's long note
  gong: () => { sTone(220, 200, 1.2, 0.3, 'triangle'); sTone(331, 300, 0.9, 0.12, 'sine'); },
};

// ---------------------------------------------------------------- fx state (screen space, low-res pixels)
const FX = { parts: [], shake: 0, flash: 0, ann: null, chain: [null, null], spec: [null, null], ctr: [null, null], balLag: [1, 1] };
function resetFx() { FX.parts = []; FX.shake = 0; FX.flash = 0; FX.ann = null; FX.chain = [null, null]; FX.spec = [null, null]; FX.ctr = [null, null]; FX.balLag = [1, 1]; }
let R3 = null; // the three.js view (render3d.js); false when WebGL or three.js is missing, and the pixel view draws instead
function midTie(s) { const [a, b] = s.p; return [(a.x + b.x) / 2, 112 * (CHARS[a.ci].size + CHARS[b.ci].size) / 2, (a.z + b.z) / 2]; }
function addSpark(e, big, col) {
  if (R3) { R3.spark(e.x, e.y || 100, e.z); return; }
  const p = proj(e.x, e.z, e.y), n = big ? 14 : 8;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = (big ? 3 : 2) * (0.4 + Math.random());
    FX.parts.push({ k: 'spark', x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: big ? 16 : 11, max: big ? 16 : 11, col });
  }
  FX.parts.push({ k: 'ring', x: p.x, y: p.y, r: 2, life: 10, max: 10, big, col });
}
function addDust(e, big) {
  if (R3) { R3.dust(e.x, e.z, big); return; }
  const p = proj(e.x, e.z, 0), n = big ? 14 : 6;
  for (let i = 0; i < n; i++) FX.parts.push({ k: 'dust', x: p.x + (Math.random() - 0.5) * (big ? 26 : 14) * p.k * 2, y: p.y - Math.random() * 2,
    vx: (Math.random() - 0.5) * (big ? 1.6 : 1), vy: -Math.random() * 0.5, r: 1 + Math.random() * (big ? 3 : 2), life: 28, max: 28 });
}

function drainEvents(s) {
  for (const e of s.ev) {
    switch (e.k) {
      case 'whoosh': SFX.whoosh(e.big); break;
      case 'grip': SFX.block(); if (R3) R3.spark(...midTie(s), 0xfff3c4); if (e.p >= 0) FX.spec[e.p] = { name: 'БАРИЛТ!', t: 0, small: true }; break;
      case 'brk': SFX.whoosh(false); break;
      case 'shove': addDust(e, e.big); SFX.land(); if (e.big) FX.shake = Math.max(FX.shake, 1.5); break;
      case 'palms': addDust(e, false); SFX.land(); FX.spec[e.p] = { name: 'ГАР ТУЛЛАА', t: 0, small: true }; break;
      case 'slam': addDust(e, true);
        if (R3) R3.slamRing(e.x, e.z);
        else { const p = proj(e.x, e.z, 0); FX.parts.push({ k: 'ring', x: p.x, y: p.y, r: 3, life: 14, max: 14, big: true, col: '#ffe1a8', flat: true }); }
        FX.shake = Math.max(FX.shake, 5); SFX.slam(); break;
      case 'grab': SFX.block(); break;
      case 'special': FX.spec[e.p] = { name: e.name, t: 0 }; break;
      case 'felled': FX.spec[e.p] = { name: e.name + '!', t: 0 }; break;
      case 'counter': if (R3) R3.spark(...midTie(s), 0xffd34d); FX.ctr[e.p] = { name: e.name, t: 0 }; FX.shake = Math.max(FX.shake, 2); SFX.block(); break;
      case 'chain': FX.chain[e.p] = { n: e.n, t: 0 }; break;
      case 'ann':
        if (e.clear) { FX.ann = null; break; }
        if (e.call !== undefined) { const f = s.p[e.call]; FX.ann = { text: CHARS[f.ci].name, pre: CALL[e.call] || '', t: 0, call: true }; SFX.call(); break; }
        FX.ann = { text: e.text, sub: e.sub, big: e.big, small: e.small, hold: e.hold, t: 0 }; SFX.gong(); break;
      case 'ko': FX.shake = 6; FX.flash = 10; SFX.ko(); break;
    }
  }
  s.ev.length = 0;
}

function fxUpdate() {
  for (const p of FX.parts) {
    p.life--;
    if (p.k === 'spark') { p.x += p.vx; p.y += p.vy; p.vx *= 0.86; p.vy *= 0.86; }
    else if (p.k === 'dust') { p.x += p.vx; p.y += p.vy; p.r += 0.15; p.vx *= 0.95; }
    else if (p.k === 'ring') p.r += p.big ? 2 : 1.4;
  }
  FX.parts = FX.parts.filter(p => p.life > 0);
  FX.shake *= 0.84; if (FX.shake < 0.3) FX.shake = 0;
  if (FX.flash > 0) FX.flash--;
  if (FX.ann) FX.ann.t++;
  for (let i = 0; i < 2; i++) {
    if (FX.chain[i] && ++FX.chain[i].t > 90) FX.chain[i] = null;
    if (FX.spec[i] && ++FX.spec[i].t > 60) FX.spec[i] = null;
    if (FX.ctr[i] && ++FX.ctr[i].t > 70) FX.ctr[i] = null;
    if (S) {
      const f = S.p[i], r = Math.max(0, f.bal / CHARS[f.ci].bal);
      if (FX.balLag[i] > r) FX.balLag[i] = Math.max(r, FX.balLag[i] - 0.005); else FX.balLag[i] = r;
    }
  }
}

// ---------------------------------------------------------------- render
function drawFighter(s, f, glow) {
  const o = s.p[1 - f.idx], c = CHARS[f.ci], P = proj(f.x, f.z, f.y);
  const [fx, fz] = fwd(f), fs = fx * CAM.c + fz * CAM.s >= 0 ? 1 : -1;
  const sc = P.k * c.size, half = 120 * sc;
  lg.clearRect(0, 0, LW, LH);
  lg.save(); lg.translate(P.x, P.y); lg.scale(fs * sc, sc);
  drawBody(lg, getPose(s, f, o), colorsOf(f), f.st === 'intro' || f.st === 'win');
  lg.restore();
  pixelate(lg, LW, LH, glow ? '#ffd34d' : K.outl, [P.x - half | 0, P.y - 2 * half | 0, P.x + half + 2 | 0, P.y + 30 * sc + 2 | 0]);
  sg.drawImage(layer, 0, 0);
}
function drawShadow(f) {
  const p = proj(f.x, f.z, 0), sz = CHARS[f.ci].size, k = Math.max(0.35, 1 - f.y / 260);
  sg.fillStyle = 'rgba(43,30,46,.28)';
  sg.beginPath(); sg.ellipse(Math.round(p.x), Math.round(p.y), 38 * sz * k * p.k, 7 * k * p.k, 0, 0, TAU); sg.fill();
}
function drawParts(g) {
  for (const p of FX.parts) {
    const a = p.life / p.max;
    g.globalAlpha = Math.min(1, a * 1.4);
    if (p.k === 'spark') { R(g, p.x, p.y, 2, 2, p.col); R(g, p.x - p.vx, p.y - p.vy, 1, 1, p.col); }
    else if (p.k === 'dust') { g.globalAlpha = a * 0.6; R(g, p.x - p.r / 2, p.y - p.r / 2, p.r, p.r, '#e8d3a8'); }
    else if (p.k === 'ring') {
      g.strokeStyle = p.col; g.lineWidth = 1; g.beginPath();
      if (p.flat) g.ellipse(p.x, p.y, p.r * 2, p.r * 0.5, 0, 0, TAU); else g.arc(p.x, p.y, p.r, 0, TAU);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
}

function renderScene(s) {
  const g = sg;
  g.imageSmoothingEnabled = false;
  drawGround(g);
  const items = [];
  for (const pr of PROPS) {
    const [u, v] = toUV(pr.x, pr.z);
    if (v < -260) continue;
    const p = projUV(u, v, 0), w = pr.img.width * pr.u * p.k, h = pr.img.height * pr.u * p.k;
    if (p.x + w < 0 || p.x - w > LW) continue;
    items.push({ v, draw: () => g.drawImage(pr.img, Math.round(p.x - w / 2), Math.round(p.y - h), Math.round(w), Math.round(h)) });
  }
  for (const f of s.p) drawShadow(f);
  for (const f of s.p) {
    const [, v] = toUV(f.x, f.z);
    items.push({ v: v - (f.st === 'tech' || f.st === 'throw' ? 0.5 : 0), draw: () => drawFighter(s, f, s.tie && s.adv === f.idx) }); // gold edge: the better grip
  }
  items.sort((a, b) => b.v - a.v);
  for (const it of items) it.draw();
  drawParts(g);
}

function bigText(g, t, x, y, size, fill, font) {
  g.font = `${size}px ${font || FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = Math.max(4, size / 6); g.strokeStyle = K.ink;
  g.strokeText(t, x, y); g.fillStyle = fill; g.fillText(t, x, y);
}
function frameBox(g, x, y, w, h, fill) { // Naadamy's wooden frame
  g.fillStyle = '#5a2d10'; g.fillRect(x - 5, y - 5, w + 10, h + 10);
  g.fillStyle = '#e5a157'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
  g.fillStyle = '#8a4b1f'; g.fillRect(x - 1, y - 1, w + 2, h + 2);
  if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, h); }
}
function label(g, t, x, y, size, col, align) {
  g.font = `${size}px ${PFONT}`; g.textAlign = align || 'left'; g.textBaseline = 'top';
  g.lineWidth = 4; g.lineJoin = 'round'; g.strokeStyle = K.ink; g.strokeText(t, x, y);
  g.fillStyle = col; g.fillText(t, x, y);
}

function panel(g, x, y, w, h) { // dark glass with a gold edge
  g.fillStyle = 'rgba(18,8,4,.82)'; g.fillRect(x - 4, y - 4, w + 8, h + 8);
  g.strokeStyle = K.gold; g.lineWidth = 2; g.strokeRect(x - 3, y - 3, w + 6, h + 6);
  g.fillStyle = '#2a1608'; g.fillRect(x, y, w, h);
}
function barGrad(g, y, h, a, b, c) {
  const gr = g.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, a); gr.addColorStop(0.45, b); gr.addColorStop(1, c);
  return gr;
}
function drawHUD(g, s) {
  const bw = 360, bh = 22, y = 24;
  for (let i = 0; i < 2; i++) {
    const f = s.p[i], c = CHARS[f.ci], r = Math.max(0, f.bal / c.bal), x = i === 0 ? 36 : W - 36 - bw;
    const L = i === 0, al = L ? 'left' : 'right';
    // тэнцвэр: a мэх that empties it is a fall. A slanted bar, gold-edged, as in a fighting game
    g.save(); g.translate(0, y + bh / 2); g.transform(1, 0, L ? 0.6 : -0.6, 1, 0, 0); g.translate(0, -(y + bh / 2));
    panel(g, x, y, bw, bh);
    const lw = bw * FX.balLag[i], hw = bw * r, weak = r <= 0.3;
    g.fillStyle = '#fff3c4'; g.fillRect(L ? x : x + bw - lw, y, lw, bh);
    g.fillStyle = weak ? (s.frame % 20 < 10 ? K.red : '#f39b2c') : barGrad(g, y, bh, '#d6f58a', '#6fbf3e', '#2f7a1c');
    g.fillRect(L ? x : x + bw - hw, y, hw, bh);
    g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(L ? x : x + bw - hw, y + 2, hw, 4);
    g.restore();
    label(g, 'ТЭНЦВЭР', L ? x + 12 : x + bw - 12, y + 3, 14, '#fff3c4', al);
    // team colour tag, name, title
    g.fillStyle = TEAM[i].z; g.fillRect(L ? x : x + bw - 14, y + bh + 9, 14, 14);
    g.strokeStyle = K.ink; g.lineWidth = 2; g.strokeRect(L ? x : x + bw - 14, y + bh + 9, 14, 14);
    label(g, c.name, L ? x + 20 : x + bw - 20, y + bh + 7, 18, '#ffffff', al);
    if (CALL[i]) label(g, CALL[i], L ? x + 20 : x + bw - 20, y + bh + 27, 12, K.gold, al);
    // the grip and the lean: what the next мэх can catch
    const st = [s.adv === i ? 'БАРИЛТ ДАВУУ' : '', f.lean > 0 ? 'урагш налсан' : f.lean < 0 ? 'хойш налсан' : ''].filter(Boolean).join(' · ');
    if (st && s.phase === 'fight') label(g, st, L ? x + 20 : x + bw - 20, y + bh + 44, 12, '#fff3c4', al);
    for (let w = 0; w < s.need; w++) {
      const cx = L ? x + bw - 10 - w * 24 : x + 10 + w * 24;
      dot(g, { x: cx, y: y + bh + 17 }, 8, K.ink);
      dot(g, { x: cx, y: y + bh + 17 }, 6, f.wins > w ? K.gold : '#6b4220');
    }
    // тэнхээ: every мэх costs it; tired, your мэх are weak and his land harder
    const mw = 220, mh = 10, my = H - 26, mx = L ? 36 : W - 36 - mw, tired = f.ten < TIRED;
    g.save(); g.translate(0, my + mh / 2); g.transform(1, 0, L ? -0.6 : 0.6, 1, 0, 0); g.translate(0, -(my + mh / 2));
    panel(g, mx, my, mw, mh);
    g.fillStyle = tired ? (s.frame % 16 < 8 ? K.red : '#f39b2c') : barGrad(g, my, mh, '#a8e4ff', '#4aa6e2', '#1f5f9a');
    const fw2 = mw * f.ten / 100; g.fillRect(L ? mx : mx + mw - fw2, my, fw2, mh);
    g.restore();
    label(g, tired ? 'ТЭНХЭЭ · ЯДАРЛАА' : 'ТЭНХЭЭ', L ? mx : mx + mw, my - 22, 14, tired ? '#ff9a8a' : '#e6f7ff', al);
  }
  // no clock in bukh: the bout goes on until someone falls
  frameBox(g, W / 2 - 32, 14, 64, 46, '#f6dca8');
  g.font = `34px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = K.ink;
  g.fillText(s.practice ? '∞' : String(MODE === 'naadam' ? NAADAM.davaa : s.round), W / 2, 39);
  if (!s.practice) label(g, MODE === 'naadam' ? 'ДАВАА' : 'БАРИЛДААН', W / 2, 66, 12, '#fff3c4', 'center');
}

function drawTexts(g, s) {
  for (let i = 0; i < 2; i++) {
    const x = i === 0 ? 170 : W - 170;
    const ch = FX.chain[i];
    if (ch) {
      g.globalAlpha = ch.t > 70 ? (90 - ch.t) / 20 : 1;
      const sc = ch.t < 6 ? 1.4 - ch.t * 0.066 : 1;
      g.save(); g.translate(x, 160); g.scale(sc, sc);
      bigText(g, `${ch.n} МЭХ ХОЛБОЛОО`, 0, 0, 30, K.gold);
      g.restore(); g.globalAlpha = 1;
    }
    const ct = FX.ctr[i];
    if (ct) { g.globalAlpha = Math.min(1, (70 - ct.t) / 12); bigText(g, ct.name, x, 124, 24, '#ffd34d'); g.globalAlpha = 1; }
    const sp = FX.spec[i];
    if (sp) {
      const f = s.p[i], hy = f.y + 175 * CHARS[f.ci].size, q = R3 ? null : proj(f.x, f.z, hy), p = R3 ? R3.screen(f.x, hy, f.z, W, H) : { x: q.x * PXS, y: q.y * PXS };
      g.globalAlpha = sp.t > 45 ? (60 - sp.t) / 15 : 1;
      bigText(g, sp.name, Math.max(130, Math.min(W - 130, p.x)), Math.max(100, p.y - 12), sp.small ? 15 : 20, sp.small ? '#e6f7ff' : '#fff3c4');
      g.globalAlpha = 1;
    }
  }
  const a = FX.ann;
  if (a) {
    const life = a.hold ? 1e9 : a.call ? 54 : a.small ? 50 : 85;
    if (a.t < life) {
      const sc = a.t < 8 ? 1 + (8 - a.t) / 8 * 1.2 : 1;
      g.save(); g.globalAlpha = a.t > life - 15 ? (life - a.t) / 15 : 1;
      g.translate(W / 2, H * 0.4); g.scale(sc, sc);
      if (a.call) {
        bigText(g, 'ЗАСУУЛ:', 0, -58, 20, '#fff3c4');
        if (a.pre) bigText(g, a.pre, 0, -24, 30, K.gold);
        bigText(g, a.text, 0, 20, 58, '#ffffff');
      } else {
        bigText(g, a.text, 0, 0, a.small ? 44 : a.big ? 88 : 62, a.big ? K.gold : '#ffffff');
        if (a.sub) bigText(g, a.sub, 0, 70, 46, K.gold);
      }
      g.restore(); g.globalAlpha = 1;
    }
  }
  // the keys, at the bottom, while you learn them; and a nudge to counter when he starts a мэх
  if (MODE !== 'online' && MODE !== 'local' && (MODE === 'practice' || s.frame < 1500) && s.phase !== 'over') {
    label(g, 'J барих/түлхэх · K татах/хөл шүүрэх · L дэгээ/тах · O гадна дэгээ', W / 2, H - 44, 12, '#fff3c4', 'center');
    label(g, 'U гуя · I өргөх · H мушгих · SPACE хариу', W / 2, H - 26, 12, '#fff3c4', 'center');
  }
  if ((MODE === 'cpu' || (MODE === 'naadam' && NAADAM.davaa <= 3)) && s.phase === 'fight') {
    const o = s.p[1], m = o.st === 'tech' && MV[o.mv];
    if (m && m.ctr && o.mt < m.su) bigText(g, 'SPACE — ХАРИУ!', 170, 210, 22, s.frame % 8 < 4 ? '#ff6b5c' : '#ffffff');
  }
  if (s.phase === 'over' && s.pt > 60 && MODE !== 'naadam') {
    const who = MODE === 'online' ? (s.ready[NET.isHost ? 0 : 1] ? 'Найзыгаа хүлээж байна...' : 'Дахин барилдах: 1 дар')
      : MODE === 'local' ? `Дахин: хоёулаа 1 дар  (${s.ready[0] ? '✓' : '1-р'} / ${s.ready[1] ? '✓' : '2-р'})`
        : 'Дахин барилдах: 1 дар';
    bigText(g, who, W / 2, H * 0.4 + 130, 22, '#ffffff');
    bigText(g, 'ESC — цэс', W / 2, H * 0.4 + 160, 16, '#e6f7ff');
  }
}

let VIG = null;
function makeVignette() { // darkened corners over the 3D view
  const c = mkC(W, H), g = c.getContext('2d'), gr = g.createRadialGradient(W / 2, H * 0.55, H * 0.35, W / 2, H * 0.55, W * 0.62);
  gr.addColorStop(0, 'rgba(10,6,20,0)'); gr.addColorStop(1, 'rgba(10,6,20,.42)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  return c;
}
function render() {
  const rp = replayState(), s = rp || S || DEMO;
  camUpdate(s, false);
  if (R3) { // the 3D view draws on its own canvas under this one; this one keeps the HUD
    R3.render(s, FX, !S, !!rp);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(VIG, 0, 0);
  } else {
    renderScene(s);
    ctx.imageSmoothingEnabled = false;
    const sx = FX.shake ? Math.round((Math.random() - 0.5) * FX.shake) * PXS : 0, sy = FX.shake ? Math.round((Math.random() - 0.5) * FX.shake) * PXS : 0;
    ctx.fillStyle = K.outl; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(scene, sx, sy, W, H);
  }
  if (FX.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${FX.flash / 14})`; ctx.fillRect(0, 0, W, H); }
  if (rp) { // letterbox and a label while the replay plays
    const bh = 54;
    ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(0, 0, W, bh); ctx.fillRect(0, H - bh, W, bh);
    label(ctx, '● ДАВТАН ҮЗҮҮЛБЭР', 28, 16, 18, S.frame % 40 < 28 ? '#ff6b5c' : '#ffffff');
    label(ctx, (Math.abs(RP.t - RP.land) < 18 ? '0.3×' : '0.6×') + '  ·  товч дарж алгасах', W - 28, H - bh + 18, 14, '#e6f7ff', 'right');
    if (S.p[S.fell]) bigText(ctx, S.p[S.fell].part + ' ШОРООДЛОО', W / 2, H - bh / 2, 26, K.gold);
  } else if (S) {
    drawHUD(ctx, S);
    drawTexts(ctx, S);
    if (MODE === 'online') {
      label(ctx, `ping ${NET.rtt == null ? '-' : Math.round(NET.rtt)}ms · delay ${NET.delay}f${NET.desync ? ' · DESYNC!' : ''}`, W / 2, 68, 12, '#ffffff', 'center');
      if (NET.stall > 20) bigText(ctx, 'Холболт хүлээж байна...', W / 2, H / 2 + 120, 26, '#ff9a8a');
    }
    if (MODE === 'practice') label(ctx, 'ДАСГАЛ · түнш хөдлөхгүй · тэнцвэр, тэнхээ өөрөө нөхөгдөнө · ESC — цэс', W / 2, 70, 12, '#ffffff', 'center');
  }
}

// ---------------------------------------------------------------- input
const KEYS = new Set();
const TAPPED = new Set(); // pressed since the last frame read them: a tap shorter than a frame still counts
let PRESSES = 0; // fresh key presses, so a key still held from the bout does not skip the replay
// One key, one мэх: each action key plays a short input sequence (the stick for 2 frames, then the button), the same
// bits the move tables read, so the sim, the tests and online play are unchanged. The counter key, tapped as he starts
// a мэх, holds the stick that beats it for a short window; tapped too early it whiffs and needs a moment to come back.
const MAP_SOLO = { KeyW: 'U', ArrowUp: 'U', KeyS: 'D', ArrowDown: 'D', KeyA: 'L', ArrowLeft: 'L', KeyD: 'R', ArrowRight: 'R',
  KeyJ: 'grab', KeyK: 'pull', KeyL: 'hook', KeyU: 'hip', KeyI: 'lift', KeyO: 'hookOut', KeyH: 'twist', Space: 'ctr',
  Numpad1: 'grab', Numpad2: 'pull', Numpad3: 'hook', Numpad4: 'hip', Numpad5: 'lift', Numpad6: 'hookOut', Numpad0: 'ctr', NumpadDecimal: 'twist' };
const MAP_P1 = { KeyW: 'U', KeyS: 'D', KeyA: 'L', KeyD: 'R',
  KeyF: 'grab', KeyG: 'pull', KeyH: 'hook', KeyR: 'hip', KeyT: 'lift', KeyY: 'hookOut', KeyV: 'twist', KeyQ: 'ctr' };
const MAP_P2 = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R',
  Numpad1: 'grab', Numpad2: 'pull', Numpad3: 'hook', Numpad4: 'hip', Numpad5: 'lift', Numpad6: 'hookOut', NumpadDecimal: 'twist', Numpad0: 'ctr',
  KeyK: 'grab', KeyL: 'pull', Semicolon: 'hook', KeyI: 'hip', KeyO: 'lift', KeyP: 'hookOut', Comma: 'twist', Slash: 'ctr' };
const DIRK = { U: 1, D: 1, L: 1, R: 1 };
const PL = [0, 1].map(() => ({ q: [], prev: new Set(), ctrT: 0, lock: 0 }));
const CTR_WIN = 18, CTR_LOCK = 30; // frames the counter key stays live after a tap, then a short wait before the next
function resetPads() { for (const p of PL) { p.q.length = 0; p.prev.clear(); p.ctrT = 0; p.lock = 0; } }
function actSeq(a, s, me, dirs) {
  const tied = s.tie, back = dirs & (s.left[me] ? BTN.L : BTN.R), down = dirs & BTN.D;
  switch (a) {
    case 'grab': return !tied ? [[BTN.A1, 1]] : back ? [[RB, 2], [RB | BTN.A1, 1]] : down ? [[0, 2], [BTN.A1, 1]] : [[RF, 2], [RF | BTN.A2, 1]]; // reach · break · regrip · push
    case 'pull': return tied ? [[RB, 2], [RB | BTN.A2, 1]] : [[BTN.D, 2], [BTN.D | BTN.A2, 1]]; // pull · leg grab
    case 'hook': return tied ? [[0, 1], [BTN.K1, 1]] : [[BTN.D, 2], [BTN.D | BTN.K2, 1]]; // inner hook · trip
    case 'hookOut': return [[0, 1], [BTN.K2, 1]];
    case 'hip': return [[0, 1], [BTN.A1 | BTN.A2, 1]];
    case 'lift': return [[0, 1], [BTN.K1 | BTN.K2, 1]];
    case 'twist': return [[0, 2], [BTN.A2, 1]];
  }
  return null;
}
function padOut(s, me, bits) { // RF / RB: toward him / away from him, whichever side he is on
  const left = s ? s.left[me] : true;
  let o = bits & 0xfff;
  if (bits & RF) o |= left ? BTN.R : BTN.L;
  if (bits & RB) o |= left ? BTN.L : BTN.R;
  return o;
}
/** Input bits for player `p` (0 or 1 on this keyboard), who wrestles as fighter `me` in the match. */
function readKeys(p, me) {
  const m = MODE === 'local' ? (p === 0 ? MAP_P1 : MAP_P2) : MAP_SOLO, st = PL[p], s = S;
  if (me === undefined) me = p;
  let dirs = 0; const held = new Set();
  for (const k of KEYS) { const v = m[k]; if (!v) continue; if (DIRK[v]) dirs |= BTN[v]; else held.add(v); }
  const tapped = new Set();
  for (const k of TAPPED) { const v = m[k]; if (v && !DIRK[v]) { tapped.add(v); TAPPED.delete(k); } }
  if ((dirs & BTN.L) && (dirs & BTN.R)) dirs &= ~(BTN.L | BTN.R);
  if ((dirs & BTN.U) && (dirs & BTN.D)) dirs &= ~BTN.U;
  if (st.ctrT > 0) { if (--st.ctrT === 0) st.lock = CTR_LOCK; } else if (st.lock > 0) st.lock--;
  for (const a of new Set([...held, ...tapped])) {
    if (st.prev.has(a) && !tapped.has(a)) continue;
    if (a === 'ctr') { if (!st.ctrT && !st.lock) st.ctrT = CTR_WIN; continue; }
    if (!s || st.q.length) continue;
    const seq = actSeq(a, s, me, dirs);
    if (seq) for (const [bits, n] of seq) for (let i = 0; i < n; i++) st.q.push(bits);
  }
  st.prev = held;
  if (!s) return dirs;
  if (st.ctrT > 0) { // the counter: whatever he has started, the stick that beats it
    const o = s.p[1 - me], mv = o.st === 'tech' && MV[o.mv];
    if (mv && mv.ctr) { st.q.length = 0; return padOut(s, me, CTR_IN[mv.ctr]); }
  }
  if (st.q.length) return padOut(s, me, st.q.shift());
  return dirs;
}

window.addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (!e.repeat && !KEYS.has(e.code)) { PRESSES++; TAPPED.add(e.code); }
  KEYS.add(e.code);
  if (S && (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Quote' || e.code === 'Slash')) e.preventDefault();
  if (e.code === 'Escape' && S) quitToMenu('');
  ac();
});
window.addEventListener('keyup', e => KEYS.delete(e.code));
window.addEventListener('blur', () => KEYS.clear());

// touch pad: each button holds a key code while pressed
document.querySelectorAll('#touch [data-k]').forEach(b => {
  const codes = b.dataset.k.split(' ');
  const on = e => { e.preventDefault(); codes.forEach(c => KEYS.add(c)); b.classList.add('on'); ac(); };
  const off = e => { e.preventDefault(); codes.forEach(c => KEYS.delete(c)); b.classList.remove('on'); };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
});
const TOUCH = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

// ---------------------------------------------------------------- CPU
const RF = 1 << 12, RB = 1 << 13; // forward / back, turned into ← → for the CPU's side at play time
const AI = { q: [], cd: 0, lv: 5, seen: -1 };
function aiPush(seq) { for (const [b, n] of seq) for (let i = 0; i < n; i++) AI.q.push(b); }
function aiOut(s, bits) {
  const left = s.left[1];
  let o = bits & 0xff;
  if (bits & RF) o |= left ? BTN.R : BTN.L;
  if (bits & RB) o |= left ? BTN.L : BTN.R;
  return o;
}
const AIS = {
  reach: [[BTN.A1, 1], [0, 18]],
  dashIn: [[RF, 2], [0, 2], [RF, 10]],
  shoot: [[RF, 2], [0, 2], [RF, 2], [RF | BTN.A2, 1], [0, 36]],
  legrab: [[BTN.D, 2], [BTN.D | BTN.A2, 1], [0, 36]],
  trip: [[BTN.D, 2], [BTN.D | BTN.K2, 1], [0, 28]],
  back: [[RB, 2], [0, 2], [RB, 2], [0, 14]],
  ssIn: [[BTN.U, 2], [0, 16]],
  ssOut: [[BTN.D, 2], [0, 16]],
  wait: [[0, 14]],
  low: [[BTN.D, 18]],
  push: [[RF, 2], [RF | BTN.A2, 1], [0, 18]],
  pull: [[RB, 2], [RB | BTN.A2, 1], [0, 18]],
  twist: [[BTN.A2, 1], [0, 30]],
  hookIn: [[BTN.K1, 1], [0, 36]],
  hookOut: [[BTN.K2, 1], [0, 36]],
  hip: [[BTN.A1 | BTN.A2, 1], [0, 42]],
  lift: [[BTN.K1 | BTN.K2, 1], [0, 46]],
  regrip: [[BTN.A1, 1], [0, 16]],
  brk: [[RB, 2], [RB | BTN.A1, 1], [0, 16]],
};
const CTR_IN = { u: BTN.U, d: BTN.D, f: RF, s: BTN.D | RB }; // the stick that counters each kind of мэх
function aiPick(list) {
  let tot = 0; for (const [, w] of list) tot += w;
  let r = Math.random() * tot;
  for (const [k, w] of list) { r -= w; if (r <= 0) return AIS[k]; }
  return AIS.wait;
}
function aiInput(s) {
  const me = s.p[1], o = s.p[0], lv = AI.lv, Rn = Math.random, sig = CHARS[me.ci].sig;
  if (s.phase === 'over') return MODE !== 'naadam' && s.pt > 100 && s.frame % 40 < 2 ? BTN.A1 : 0;
  if (s.phase !== 'fight' || MODE === 'practice') { AI.q.length = 0; return 0; }
  const dist = Math.sqrt((o.x - me.x) ** 2 + (o.z - me.z) ** 2);
  // read his tell and hold the counter; a stronger wrestler sees it sooner and more often
  if (o.st === 'tech' && AI.seen !== o.mvn) {
    const m = MV[o.mv];
    if (m.ctr && o.mt >= Math.max(2, 11 - lv) && o.mt < m.su) {
      AI.seen = o.mvn;
      if (Rn() < 0.08 + lv * 0.08) { AI.q.length = 0; aiPush([[CTR_IN[m.ctr], m.su - o.mt + 3]]); }
    }
  }
  if (AI.q.length) return aiOut(s, AI.q.shift());
  if (!['idle', 'walk', 'low', 'tie'].includes(me.st)) return 0;
  if (AI.cd > 0) { AI.cd--; return aiOut(s, !s.tie && dist > 170 ? RF : 0); }
  AI.cd = Math.max(2, 26 - lv * 3) + (Rn() * 14 | 0);
  const smart = Rn() < 0.2 + lv * 0.08, canLift = me.ten >= MV.lift.need; // smart: reads his lean and his guard
  let list;
  if (s.tie) {
    if (smart && o.dir <= 3) list = [['hookIn', 3], ['hookOut', 3], ['push', 2]]; // hips dropped: hooks, not hip throws
    else if (smart && o.dir >= 7) list = [['hip', 3], [canLift ? 'lift' : 'hip', 2], ['pull', 2]]; // leg up: under it
    else if (smart && o.lean > 0) list = [['pull', 3], ['hookIn', sig === 'hookIn' ? 5 : 3], ['hip', 3], ['twist', 2], ['trip', 1]];
    else if (smart && o.lean < 0) list = [['push', 3], ['hookOut', 3], ['legrab', sig === 'legrab' ? 4 : 2], [canLift ? 'lift' : 'push', sig === 'lift' ? 5 : 2]];
    else if (smart && o.ten < TIRED && canLift) list = [['lift', 3], ['hip', 2]];
    else list = [['push', 3], ['pull', 3], ['wait', 2], [s.adv === 0 ? 'regrip' : 'wait', 2], ['brk', s.adv === 0 ? 1 : 0.2], ['hookIn', 1], ['hip', 1]];
  } else if (dist > 260) list = [['dashIn', 5], ['ssIn', 1], ['wait', 1]];
  else if (dist > 150) list = [['dashIn', 4], ['shoot', sig === 'legrab' ? 3 : 1], ['ssIn', 1], ['ssOut', 1], ['wait', 1]];
  else list = [['reach', 6], ['legrab', sig === 'legrab' ? 3 : 1], [moving(o) ? 'trip' : 'reach', 2], ['back', 1], ['low', 1], ['wait', 1]];
  aiPush(aiPick(list));
  return AI.q.length ? aiOut(s, AI.q.shift()) : 0;
}

// ---------------------------------------------------------------- online (PeerJS lockstep)
const PREFIX = 'bokh-barildaan-v3-'; // v3: the grip-and-мэх rules, not compatible with v2
const NET = { peer: null, conn: null, isHost: false, started: false, delay: 4, frame: 0, local: [], remote: [], remoteMax: -1,
  rtt: null, stall: 0, myChar: 0, remoteChar: null, remoteTitle: '', myHash: {}, theirHash: {}, desync: false, pingTimer: 0 };
const $ = id => document.getElementById(id);
function netStatus(h) { $('netStatus').innerHTML = h; }
function netSend(o) { if (NET.conn && NET.conn.open) NET.conn.send(o); }
function netClose() {
  clearInterval(NET.pingTimer);
  try { if (NET.conn) NET.conn.close(); } catch (e) { /* ignore */ }
  try { if (NET.peer) NET.peer.destroy(); } catch (e) { /* ignore */ }
  Object.assign(NET, { peer: null, conn: null, started: false, remoteChar: null, rtt: null, stall: 0, myHash: {}, theirHash: {}, desync: false });
}
function genCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += A[(Math.random() * A.length) | 0]; return s; }
function needPeer() { if (typeof Peer === 'undefined') { netStatus('PeerJS ачаалагдсангүй — интернэтээ шалга.'); return false; } return true; }

function hostRoom() {
  if (!needPeer()) return;
  netClose();
  const code = genCode();
  NET.isHost = true;
  netStatus('Сервертэй холбогдож байна...');
  NET.peer = new Peer(PREFIX + code);
  NET.peer.on('open', () => netStatus(`Өрөөний код: <b>${code}</b><br>Энэ кодыг найздаа явуул. Хүлээж байна...`));
  NET.peer.on('connection', conn => { if (NET.conn) { conn.close(); return; } setupConn(conn); });
  NET.peer.on('error', e => netStatus(e.type === 'unavailable-id' ? 'Код давхцлаа, дахин үүсгэ.' : 'Алдаа: ' + e.type));
}
function joinRoom(code) {
  if (!needPeer()) return;
  code = code.toUpperCase().trim();
  if (code.length < 5) { netStatus('5 тэмдэгттэй код оруул.'); return; }
  netClose();
  NET.isHost = false;
  netStatus('Холбогдож байна...');
  NET.peer = new Peer();
  NET.peer.on('open', () => setupConn(NET.peer.connect(PREFIX + code, { reliable: true, serialization: 'json' })));
  NET.peer.on('error', e => netStatus(e.type === 'peer-unavailable' ? 'Өрөө олдсонгүй. Кодоо шалга.' : 'Алдаа: ' + e.type));
}
function setupConn(conn) {
  NET.conn = conn;
  conn.on('open', () => {
    netStatus('Холбогдлоо! Эхэлж байна...');
    netSend({ t: 'hello', c: NET.myChar, ttl: myTitle() });
    netSend({ t: 'ping', ts: performance.now(), hs: 1 });
    NET.pingTimer = setInterval(() => netSend({ t: 'ping', ts: performance.now() }), 1000);
  });
  conn.on('data', onNet);
  conn.on('close', () => { if (MODE === 'online' || NET.conn === conn) quitToMenu('Холболт тасарлаа.'); });
  conn.on('error', () => quitToMenu('Холболтын алдаа.'));
}
function onNet(d) {
  switch (d.t) {
    case 'hello': NET.remoteChar = d.c | 0; NET.remoteTitle = String(d.ttl || '').slice(0, 24); maybeStart(); break;
    case 'ping': netSend({ t: 'pong', ts: d.ts, hs: d.hs }); break;
    case 'pong': NET.rtt = performance.now() - d.ts; if (d.hs) maybeStart(); break;
    case 'start': startOnline(d); break;
    case 'in': {
      const n = d.i.length;
      for (let k = 0; k < n; k++) { const fr = d.f - n + 1 + k; if (fr >= 0) NET.remote[fr] = d.i[k]; }
      if (d.f > NET.remoteMax) NET.remoteMax = d.f;
      break;
    }
    case 'hash':
      NET.theirHash[d.f] = d.h;
      if (NET.myHash[d.f] !== undefined && NET.myHash[d.f] !== d.h) NET.desync = true;
      break;
  }
}
function maybeStart() {
  if (!NET.isHost || NET.started || NET.remoteChar == null || NET.rtt == null) return;
  const delay = Math.max(2, Math.min(8, Math.round(NET.rtt / 2 / 16.67) + 2));
  const msg = { t: 'start', c1: NET.myChar, c2: NET.remoteChar, delay };
  netSend(msg);
  startOnline(msg);
}
function startOnline(d) {
  NET.started = true; NET.delay = d.delay; NET.frame = 0; NET.local = []; NET.remote = []; NET.remoteMax = -1;
  NET.myHash = {}; NET.theirHash = {}; NET.desync = false;
  for (let i = 0; i < d.delay; i++) { NET.local[i] = 0; NET.remote[i] = 0; }
  MODE = 'online';
  const mine = myTitle(), theirs = NET.remoteTitle;
  CALL = NET.isHost ? [mine, theirs] : [theirs, mine];
  begin(newMatch(CHARS[d.c1] ? d.c1 : 0, CHARS[d.c2] ? d.c2 : 0, 2));
}
function netTick() {
  for (let k = 0; k < 2; k++) {
    const tf = NET.frame + NET.delay;
    if (NET.local[tf] === undefined) {
      NET.local[tf] = readKeys(0, NET.isHost ? 0 : 1);
      netSend({ t: 'in', f: tf, i: [NET.local[tf - 2] || 0, NET.local[tf - 1] || 0, NET.local[tf]] });
    }
    if (NET.remote[NET.frame] === undefined) { NET.stall++; return; }
    const mine = NET.local[NET.frame], theirs = NET.remote[NET.frame];
    if (NET.isHost) step(S, mine, theirs); else step(S, theirs, mine);
    delete NET.local[NET.frame - 10]; delete NET.remote[NET.frame - 10];
    NET.frame++; NET.stall = 0;
    if (S.frame % 120 === 0) {
      const h = hashState(S);
      NET.myHash[S.frame] = h;
      netSend({ t: 'hash', f: S.frame, h });
      if (NET.theirHash[S.frame] !== undefined && NET.theirHash[S.frame] !== h) NET.desync = true;
    }
    if (NET.remoteMax - NET.frame <= NET.delay + 1) return; // only catch up when clearly behind
  }
}

// ---------------------------------------------------------------- Naadam: 9 rounds, titles as in the village
const TITLES = [[5, 'Начин'], [6, 'Харцага'], [7, 'Заан'], [8, 'Гарьд'], [9, 'Арслан']];
const SAVE_KEY = 'naadamy.bukh3d';
function loadSave() { try { const v = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); return { best: v.best | 0, champ: v.champ | 0 }; } catch (e) { return { best: 0, champ: 0 }; } }
function writeSave(v) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(v)); } catch (e) { /* private mode */ } }
function titleFor(best, champ) {
  if (champ >= 2) return 'Аварга';
  let t = ''; for (const [n, name] of TITLES) if (best >= n) t = name;
  return t;
}
function myTitle() { const v = loadSave(); const t = titleFor(v.best, v.champ); return t ? t.toUpperCase() : ''; }
const NAADAM = { davaa: 1, ci: 0, opp: 0 };
function oppTitle(davaa) { return davaa >= 8 ? 'ЗААН' : davaa >= 6 ? 'ХАРЦАГА' : davaa >= 4 ? 'НАЧИН' : ''; }

// ---------------------------------------------------------------- menus
let MODE = null, S = null, CALL = ['', ''], RESULT_SHOWN = false;
const DEMO = newMatch(2, 1);
DEMO.p[0].x = -95; DEMO.p[1].x = 95;

function hideAll() { document.querySelectorAll('.ov').forEach(e => e.classList.add('hidden')); }
function show(id) { document.querySelectorAll('.ov').forEach(e => e.classList.toggle('hidden', e.id !== id)); $('touch').classList.add('hidden'); }
function begin(s) {
  resetPads();
  S = s; AI.q = []; AI.cd = 20; RESULT_SHOWN = false; resetFx(); hideAll(); camUpdate(S, true);
  $('touch').classList.toggle('hidden', !TOUCH || MODE === 'local');
}
function quitToMenu(msg) {
  if (MODE === 'online' || NET.peer) netClose();
  MODE = null; S = null; resetFx();
  $('msg').textContent = msg || '';
  refreshTitle();
  show('menu');
}
function refreshTitle() {
  const v = loadSave(), t = titleFor(v.best, v.champ);
  $('myTitle').textContent = t ? `Таны цол: ${t}` + (v.champ ? ` · ${v.champ} удаа түрүүлсэн` : '') : (v.best ? `Наадамд хамгийн ихдээ ${v.best} даваа давсан` : 'Цолгүй бөх');
}

const cards = $('cards'), previews = [];
CHARS.forEach((c, i) => {
  const d = document.createElement('div');
  d.className = 'card';
  const st = (v, a) => '★'.repeat(Math.max(1, Math.min(5, Math.round((v - 1) * a + 3))));
  d.innerHTML = `<canvas width="80" height="84"></canvas><div class="nm">${c.name}</div><div class="tt">${c.title}<br>Хурд ${st(c.spd, 7)} · Хүч ${st(c.pow, 7)}<br><b>${c.sigName}</b> ${c.sigHow}</div>`;
  d.onclick = () => pickChar(i);
  cards.appendChild(d);
  previews.push(d.querySelector('canvas'));
});
let PICK = { mode: null, c: [] };
function selTitle() {
  $('selTitle').textContent = PICK.mode === 'local' ? (PICK.c.length === 0 ? '1-р тоглогч (улаан) бөхөө сонго' : '2-р тоглогч (цэнхэр) бөхөө сонго') : 'Бөхөө сонго';
}
function openSelect(mode) { PICK = { mode, c: [] }; selTitle(); show('select'); ac(); }
function pickChar(i) {
  PICK.c.push(i);
  if (PICK.mode === 'local' && PICK.c.length < 2) { selTitle(); return; }
  if (PICK.mode === 'online') { NET.myChar = i; netStatus('Өрөө үүсгэ, эсвэл найзынхаа кодоор нэгд.'); show('online'); return; }
  MODE = PICK.mode;
  if (MODE === 'naadam') { NAADAM.davaa = 1; NAADAM.ci = i; startBout(); return; }
  let c2 = PICK.c[1];
  if (MODE === 'cpu') { c2 = (i + 1 + ((Math.random() * (CHARS.length - 1)) | 0)) % CHARS.length; AI.lv = 5; CALL = [myTitle(), 'НАЧИН']; }
  else if (MODE === 'practice') { c2 = (i + 1) % CHARS.length; CALL = ['', '']; }
  else CALL = ['', ''];
  const s = newMatch(PICK.c[0], c2, 2);
  if (MODE === 'practice') { s.practice = true; s.p[1].dummy = true; s.phase = 'fight'; for (const f of s.p) f.st = 'idle'; }
  begin(s);
}
function startBout() {
  const d = NAADAM.davaa;
  NAADAM.opp = (NAADAM.ci + d) % CHARS.length;
  AI.lv = Math.min(9, d);
  CALL = [myTitle(), oppTitle(d)];
  begin(newMatch(NAADAM.ci, NAADAM.opp, 1));
}
function naadamResult(won) {
  const v = loadSave(), d = NAADAM.davaa, beaten = won ? d : d - 1;
  let head, body, next = false;
  if (won && d >= 9) {
    v.champ++; v.best = Math.max(v.best, 9);
    head = v.champ >= 2 ? 'АВАРГА!' : 'АРСЛАН!';
    body = v.champ >= 2 ? `Та ${v.champ} дахь удаагаа түрүүлж, Монголын хамгийн дээд цол Аварга хүртлээ!` : 'Та Наадамд түрүүлж, Арслан цол хүртлээ! Дахин түрүүлбэл Аварга болно.';
  } else {
    const before = titleFor(v.best, v.champ);
    v.best = Math.max(v.best, beaten);
    const after = titleFor(v.best, v.champ);
    if (won) { head = `${d}-Р ДАВАА ДАВЛАА!`; next = true; body = after !== before && after ? `Шинэ цол: ${after}!` : `Дараагийнх нь ${d + 1}-р даваа.`; }
    else { head = 'УНАЛАА'; body = `Та ${beaten} даваа давлаа.` + (after ? ` Таны цол: ${after}.` : ''); }
    const nxt = TITLES.find(([n]) => n > v.best);
    if (!won && nxt) body += ` ${nxt[0]} давбал «${nxt[1]}» цол хүртэнэ.`;
  }
  writeSave(v);
  $('resHead').textContent = head; $('resBody').textContent = body;
  $('resNext').classList.toggle('hidden', !next);
  $('resAgain').classList.toggle('hidden', next);
  show('result');
}
document.querySelectorAll('#menu button[data-mode]').forEach(b => { b.onclick = () => openSelect(b.dataset.mode); });
$('btnMoves').onclick = () => show('moves');
$('movesBack').onclick = () => show('menu');
$('selBack').onclick = () => show('menu');
$('netBack').onclick = () => { netClose(); show('menu'); };
$('btnHost').onclick = hostRoom;
$('btnJoin').onclick = () => joinRoom($('joinCode').value);
$('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom($('joinCode').value); });
$('resNext').onclick = () => { NAADAM.davaa++; MODE = 'naadam'; startBout(); };
$('resAgain').onclick = () => { MODE = 'naadam'; NAADAM.davaa = 1; startBout(); };
$('resMenu').onclick = () => quitToMenu('');
refreshTitle();

function drawPreviews(fr) {
  if ($('select').classList.contains('hidden')) return;
  if (R3) { previews.forEach((cvs, i) => R3.portrait(cvs, i, PICK.mode === 'local' && PICK.c.length === 1 ? 1 : 0, fr)); return; }
  previews.forEach((cvs, i) => {
    const g = gx(cvs);
    g.clearRect(0, 0, cvs.width, cvs.height);
    const P = devee(fr, i * 2), c = CHARS[i], k = 0.42 * c.size;
    g.save(); g.translate(40, 80); g.scale(k, k);
    drawBody(g, P, Object.assign({ skin: c.skin, skinD: c.skinD }, TEAM[PICK.mode === 'local' && PICK.c.length === 1 ? 1 : 0]), true);
    g.restore();
    pixelate(g, cvs.width, cvs.height, K.outl);
  });
}

// ---------------------------------------------------------------- replay: after a fall, the throw again, slowly
// Snapshots of the last few seconds; when a bout ends in a fall the sim waits while they play back at half speed (slower
// still around the moment he lands) from a low, close camera. Not online: both sides would have to wait together.
const REC = [], REC_N = 150, RP = { on: false, t: 0, buf: null, land: 0, done: false };
function snapState(s) { return Object.assign({}, s, { ev: [], p: s.p.map(f => Object.assign({}, f)) }); }
function replayTick() {
  if (!S || MODE === 'online') return false;
  if (RP.on) {
    const near = Math.abs(RP.t - RP.land) < 18;
    RP.t += near ? 0.3 : 0.6;
    if (RP.t >= RP.buf.length - 1 || (RP.t > 20 && PRESSES !== RP.keys)) { RP.on = false; RP.buf = null; if (R3) R3.cut(); }
    return RP.on;
  }
  if (S.phase !== 'ko') RP.done = false;
  if (S.phase === 'fight' || S.phase === 'ko') { REC.push(snapState(S)); if (REC.length > REC_N) REC.shift(); }
  if (S.phase === 'ko' && S.pt === 50 && !RP.done && REC.length > 60) {
    RP.done = true; RP.on = true; RP.buf = REC.slice(-130); RP.t = 0; RP.land = RP.buf.length - 51; RP.keys = PRESSES; // the fall started the ko 50 frames ago
    if (R3) R3.cut();
  }
  return false;
}
function replayState() { return RP.on ? RP.buf[Math.min(RP.buf.length - 1, Math.floor(RP.t))] : null; }

// ---------------------------------------------------------------- main loop
function init3D() {
  if (R3 !== null) return;
  R3 = false;
  const gl = $('gl');
  try { if (gl && window.THREE && window.makeBokh3D) R3 = window.makeBokh3D({ canvas: gl, getPose, devee, CHARS, TEAM, RING, fwd }) || false; }
  catch (e) { console.warn('3D view off:', e); R3 = false; }
  if (gl) gl.classList.toggle('hidden', !R3);
  if (!R3) return;
  cv.style.imageRendering = 'auto';
  VIG = makeVignette();
  for (const c of previews) { c.width = 200; c.height = 210; c.style.imageRendering = 'auto'; }
}
function tick() {
  if (replayTick()) { fxUpdate(); return; }
  if (MODE === 'online' && NET.started) netTick();
  else if (S && MODE) step(S, readKeys(0), MODE === 'local' ? readKeys(1) : aiInput(S));
  else { DEMO.frame++; DEMO.ca = wrapA(DEMO.ca + 0.003); for (const f of DEMO.p) f.t++; }
  if (S) {
    drainEvents(S);
    if (MODE === 'naadam' && S.phase === 'over' && S.pt > 120 && !RESULT_SHOWN) { RESULT_SHOWN = true; naadamResult(S.champ === 0); }
  }
  fxUpdate();
}
let last = performance.now(), acc = 0, rf = 0;
function loop(now) {
  acc += Math.min(100, now - last); last = now;
  while (acc >= 1000 / 60) { tick(); acc -= 1000 / 60; }
  init3D();
  if (!PANO && !R3) { PANO = makePano(); }
  render();
  if (++rf % 2 === 0) drawPreviews(rf);
  requestAnimationFrame(loop);
}
camUpdate(DEMO, true);
requestAnimationFrame(loop);
})();
