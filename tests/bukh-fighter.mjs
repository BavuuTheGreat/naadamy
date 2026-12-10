// Bukh fighter (games/bukh-fighter): the deterministic simulation — grips, push and pull leans, мэх and their counters,
// the Khalkha fall rule, the judges' set grip, and that two runs on the same inputs stay identical (online lockstep).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const G = createRequire(import.meta.url)('../games/bukh-fighter/game.js');
const { newMatch, step, hashState, BTN, MV, CHARS, STALL } = G;
const { U, D, L, R, A1, A2, K1, K2 } = BTN;

/** A match already in the fight, both standing `gap` apart (player 0 on the left, so R is forward for p0). */
function fight(gap = 110, c1 = 2, c2 = 2) {
  const s = newMatch(c1, c2, 2);
  s.phase = 'fight';
  for (const f of s.p) { f.st = 'idle'; f.t = 0; }
  s.p[0].x = -gap / 2; s.p[1].x = gap / 2;
  return s;
}
/** Runs a script: each entry is [p0 input, p1 input, frames]. */
function run(s, script) { for (const [a, b, n] of script) for (let i = 0; i < n; i++) step(s, a, b); }
/** p0 reaches and takes the grip. */
function gripped(c1 = 2, c2 = 2) { const s = fight(110, c1, c2); run(s, [[A1, 0, 1], [0, 0, 30]]); return s; }
const bal = (s, i) => s.p[i].bal, full = i => CHARS[2].bal;

// no strikes in bukh: every move is a grip, a push or pull, or a мэх
for (const id of Object.keys(MV)) assert.ok(!/jab|kick|punch|elbow|head|upper/i.test(id + MV[id].an), id);

// 1 reaches for the zodog: the grip, and the better grip goes to whoever got there first
{
  const s = gripped();
  assert.equal(s.tie, true); assert.equal(s.adv, 0);
  assert.equal(s.p[0].st, 'tie'); assert.equal(s.p[1].st, 'tie');
  const t = fight(); run(t, [[0, 0, 1], [0, R, 1], [0, 0, 1], [0, R, 1], [A1, 0, 1], [0, 0, 30]]);
  assert.equal(t.tie, false, 'a backdash takes you out of reach');
}
// a push makes him push back (lean forward); a pull then catches that lean for double; a hook finishes it
{
  const s = gripped();
  run(s, [[R, 0, 2], [R | A2, 0, 1], [0, 0, 20]]);
  assert.equal(s.p[1].lean, 1, 'pushed, he leans forward');
  const after1 = bal(s, 1);
  run(s, [[L, 0, 2], [L | A2, 0, 1], [0, 0, 20]]);
  assert.ok(full(1) - after1 < after1 - bal(s, 1), 'the pull into his lean takes more than the push');
  assert.equal(s.p[1].lean, 1, 'pulled while leaning forward, he comes forward');
  run(s, [[K1, 0, 1], [0, 0, 40]]);
  assert.equal(s.fell, 1); assert.equal(s.winner, 0); assert.equal(s.p[0].wins, 1); assert.equal(s.phase, 'ko');
}
// one мэх on a fresh wrestler is not a fall: he lands on his palms, which Khalkha rules allow
{
  const s = gripped(); run(s, [[A1 | A2, 0, 1], [0, 0, 24]]);
  assert.equal(s.fell, -1); assert.ok(bal(s, 1) < full(1)); assert.equal(s.p[1].st, 'stumble');
  assert.equal(s.tie, false);
}
// counters: ↑ lifts the hooked leg and counter-hooks; ↓ drops the hips under a hip throw
{
  const s = gripped(); run(s, [[K1, U, 1], [0, U, 30]]);
  assert.equal(bal(s, 1), full(1)); assert.ok(bal(s, 0) < full(0)); assert.equal(s.adv, 1, 'the counter takes the grip');
  const t = gripped(); run(t, [[A1 | A2, D, 1], [0, D, 30]]);
  assert.equal(bal(t, 1), full(1)); assert.ok(bal(t, 0) < full(0));
  const u = gripped(); u.p[0].bal = 10; run(u, [[K1, U, 1], [0, U, 60]]);
  assert.equal(u.fell, 0, 'a counter-hook fells an attacker with no тэнцвэр left');
}
// the leg grab: a sprawl (↓ back) beats it, just going low only softens it
{
  const s = fight(90); run(s, [[D, 0, 2], [D | A2, 0, 1], [0, 0, 30]]);
  const plain = full(1) - bal(s, 1);
  assert.ok(plain > 0);
  const t = fight(90); run(t, [[D, D | R, 2], [D | A2, D | R, 1], [0, D | R, 30]]);
  assert.equal(bal(t, 1), full(1)); assert.ok(bal(t, 0) < full(0), 'sprawl');
  const u = fight(90); run(u, [[D, D, 2], [D | A2, D, 1], [0, D, 30]]);
  assert.ok(full(1) - bal(u, 1) < plain && bal(u, 1) < full(1), 'low hips only soften it');
}
// a trip catches a foot as it steps: twice as strong on a walking wrestler
{
  const s = fight(90); run(s, [[D, 0, 2], [D | K2, 0, 1], [0, 0, 30]]);
  const t = fight(120); run(t, [[D, L, 2], [D | K2, L, 1], [0, L, 30]]);
  assert.ok(full(1) - bal(t, 1) > (full(1) - bal(s, 1)) * 1.8);
}
// the lift needs тэнхээ; the big man lifts a small one harder than the reverse
{
  const s = gripped(); s.p[0].ten = 10; run(s, [[K1 | K2, 0, 1], [0, 0, 30]]);
  assert.equal(bal(s, 1), full(1), 'too tired to lift');
  const big = gripped(1, 0); run(big, [[K1 | K2, 0, 1], [0, 0, 60]]);
  const small = gripped(0, 1); run(small, [[K1 | K2, 0, 1], [0, 0, 30]]);
  assert.ok(CHARS[0].bal - big.p[1].bal > CHARS[1].bal - small.p[1].bal);
}
// ← 1 breaks the grip
{
  const s = gripped(); run(s, [[0, R, 2], [0, R | A1, 1], [0, 0, 20]]); // R is back for the wrestler on the right
  assert.equal(s.tie, false);
}
// stalling: nobody attacks, the judges set the grip (барилцаа)
{
  const s = fight(200); run(s, [[0, 0, STALL + 2]]);
  assert.equal(s.tie, true); assert.equal(s.adv, -1);
}
// after the fall the loser walks under the winner's raised arm
{
  const s = gripped(); s.p[1].bal = 5; run(s, [[A1 | A2, 0, 1], [0, 0, 200]]);
  assert.equal(s.p[0].st, 'win'); assert.equal(s.p[1].st, 'under');
}
// determinism and sanity on long random play: same inputs, same state; nobody leaves the ring or turns NaN
{
  const lcg = seed => () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 16;
  const play = () => {
    const s = newMatch(0, 1, 2), r = lcg(42), keys = [U, D, L, R, A1, A2, K1, K2];
    let i0 = 0, i1 = 0;
    for (let f = 0; f < 20000; f++) {
      if (f % 6 === 0) { i0 = keys[r() % 8] | (r() % 3 ? 0 : keys[r() % 8]); i1 = keys[r() % 8] | (r() % 3 ? 0 : keys[r() % 8]); }
      step(s, i0, i1);
      for (const p of s.p) {
        assert.ok(Number.isFinite(p.x + p.z + p.y + p.bal + p.ten + p.ang), 'finite at frame ' + f);
        assert.ok(Math.hypot(p.x, p.z) <= 431, 'inside the ring');
      }
    }
    return [hashState(s), s.round, s.p[0].wins + s.p[1].wins];
  };
  const a = play(), b = play();
  assert.deepEqual(a, b);
  assert.ok(a[1] > 1, 'bouts finish under random play: ' + a[1]);
}
console.log('bukh-fighter: ok');
