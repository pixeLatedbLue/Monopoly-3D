'use strict';
// Cheat module tests against the real engine (no network). Run: node test/cheat.js
const assert = require('assert');
const { Game, CHANCE, CHEST } = require('../server/engine.js');
const cheat = require('../server/cheat.js');

const KA = 'keyAAAAAAAAAA', KB = 'keyBBBBBBBBBB';
function mk() {
  const g = new Game();
  g.addPlayer(KA, 'naval286'); g.addPlayer(KB, 'Other');
  g.setRules(0, { shuffle: false, auctions: false });
  const room = { game: g, clients: new Set() };
  cheat.attach(room);
  assert.ok(g.start(0).ok, 'start');
  g.players.forEach(p => { p.cash = 1e7; });
  return { g, room };
}
const stOf = room => { let s = room.cheat.st.get(KA); if (!s) { room.cheat.st.set(KA, s = { tile: null, hit: false, card: { chance: null, chest: null }, opp: new Map() }); } return s; };

/* ---- 1. planner: every start x target, incl. jail starts, reaches the exact tile ---- */
let trials = 0, fails = 0, maxTurns = 0, multiTurn = 0, tripleJail = 0;
const failLog = [];
for (const jailStart of [false, true]) {
  for (let start = 0; start < 40; start++) {
    if (jailStart && start !== 10) continue;
    for (let target = 0; target < 40; target++) {
      for (let rep = 0; rep < (jailStart ? 8 : 3); rep++) {
        const { g, room } = mk(), st = stOf(room), a = g.players[0];
        room.cheat.admins.add(KA);
        a.pos = start; if (jailStart) { a.jail = true; a.jailTurns = 0; }
        st.tile = target;
        // spy: when the planner reports an exact hit, check the dice really land on target
        const orig = g.hooks.dice; let exactChecked = false, hitOK = false, rolls = 0, adminTurns = 0;
        g.hooks.dice = (gg, pi) => {
          const pos = gg.players[pi].pos, d = orig(gg, pi);
          if (pi === 0 && d) { rolls++; if (st.hit) { exactChecked = true; hitOK = (pos + d[0] + d[1]) % 40 === target; } }
          return d;
        };
        let lastTurnPi = -1, steps = 0;
        while (steps++ < 3000 && !exactChecked) {
          if (g.phase !== 'playing') break;
          if (g.turn.pi === 0 && lastTurnPi !== 0) adminTurns++;
          lastTurnPi = g.turn.pi;
          const actors = g.actors(); if (!actors.length) break;
          g.autoStep(actors[0]);
          if (adminTurns > 14) break;
        }
        trials++;
        if (g.logs.some(l => /rolled doubles three times/.test(l) && /naval286/.test(l))) tripleJail++;
        if (!exactChecked || !hitOK) { fails++; if (failLog.length < 8) failLog.push({ start, target, jailStart, exactChecked, hitOK, adminTurns }); }
        else { maxTurns = Math.max(maxTurns, adminTurns); if (adminTurns > 1) multiTurn++; }
      }
    }
  }
}
console.log(`planner: ${trials} trials, ${fails} not hit, max admin turns ${maxTurns}, multi-turn ${multiTurn}, triple-double jail ${tripleJail}`);
if (failLog.length) console.log(failLog);
assert.strictEqual(tripleJail, 0, 'cheat must never cause a third-double jail');
assert.ok(fails / trials < 0.01, 'planner hit rate too low');

/* ---- 2. long trip really uses a double first (distance 30 from GO) ---- */
{
  const { g, room } = mk(), st = stOf(room); room.cheat.admins.add(KA);
  g.players[0].pos = 0; st.tile = 30 - 1;           // 29 away
  const seen = [];
  const orig = g.hooks.dice; g.hooks.dice = (gg, pi) => { const d = orig(gg, pi); if (pi === 0 && d) seen.push(d.slice()); return d; };
  for (let i = 0; i < 400 && !st.hit; i++) { const act = g.actors(); if (!act.length) break; g.autoStep(act[0]); }
  assert.ok(st.hit, 'long trip hits');
  assert.ok(seen.length >= 3, 'needs >=3 rolls for 29 squares: ' + JSON.stringify(seen));
  assert.ok(seen.slice(0, -1).some(d => d[0] === d[1]), 'long trips chain through doubles: ' + JSON.stringify(seen));
  console.log('long trip dice', JSON.stringify(seen));
}

/* ---- 3. a non-admin is never rigged, and arming does nothing for them ---- */
{
  const { g, room } = mk();
  const st = { tile: 7, hit: false, card: { chance: null, chest: null }, opp: new Map() }; room.cheat.st.set(KB, st);   // not admin
  let rigged = 0, n = 0;
  for (let i = 0; i < 300; i++) { g.players[1].pos = 0; const d = g.hooks.dice(g, 1); n++; if (d) rigged++; }
  assert.strictEqual(rigged, 0, 'non-admin dice are untouched');
}

/* ---- 4. card picker: every card of both decks can be forced to the top ---- */
for (const deck of ['chance', 'chest']) {
  const list = deck === 'chance' ? CHANCE : CHEST;
  for (let i = 0; i < list.length; i++) {
    const { g, room } = mk(), st = stOf(room); room.cheat.admins.add(KA);
    st.card[deck] = i;
    const events = []; g.drain();
    g.players[0].pos = deck === 'chance' ? 7 : 2;
    g.draw(0, deck);
    const ev = g.drain().find(e => e.t === 'card');
    assert.ok(ev && ev.text === list[i].text, `${deck} #${i} forced -> got ${ev && ev.text}`);
    assert.strictEqual(st.card[deck], null, 'pick consumed');
  }
}
/* picked card is held by someone else (jail card): silently ignored, deck still sane */
{
  const { g, room } = mk(), st = stOf(room); room.cheat.admins.add(KA);
  const jc = CHANCE.findIndex(c => c.k === 'jailcard');
  g.decks.chance = g.decks.chance.filter(x => x.k !== 'jailcard');
  st.card.chance = jc; g.draw(0, 'chance');
  assert.strictEqual(g.decks.chance.length, 15 + 0, 'deck unchanged size after unavailable pick');
  const avail = cheat.payload(room, { key: KA }).avail.chance;
  assert.strictEqual(avail[jc], false, 'held jail card shows unavailable');
}
/* non-admin pick ignored */
{
  const { g, room } = mk(); room.cheat.st.set(KB, { tile: null, hit: false, card: { chance: 13, chest: null }, opp: new Map() });
  const top = g.decks.chance[0]; g.drain(); g.draw(1, 'chance');
  const ev = g.drain().find(e => e.t === 'card');
  assert.strictEqual(ev.text, top.text, 'non-admin draw order untouched');
}

/* ---- 5. handle(): name + code gating, validation, lockout ---- */
{
  const { g, room } = mk(); const sent = []; const ws = { key: KA, readyState: 1, send: m => sent.push(JSON.parse(m)) };
  assert.strictEqual(cheat.handle(room, 0, { op: 'arm', tile: 5 }, ws), false, 'arm before auth ignored');
  assert.strictEqual(cheat.payload(room, ws), undefined, 'no payload before auth');
  assert.strictEqual(cheat.handle(room, 0, { op: 'auth', pass: 'wrong' }, ws), false); assert.strictEqual(sent.at(-1).ok, false);
  assert.strictEqual(cheat.payload(room, ws), undefined, 'still no payload');
  // right code, wrong name: refused
  const wsB = { key: KB, readyState: 1, send: m => sent.push(JSON.parse(m)) };
  assert.strictEqual(cheat.handle(room, 1, { op: 'auth', pass: cheat.KEY }, wsB), false, 'other name cannot unlock');
  assert.strictEqual(sent.at(-1).ok, false);
  // right name + right code
  assert.strictEqual(cheat.handle(room, 0, { op: 'auth', pass: '0105' }, ws), true);
  assert.strictEqual(sent.at(-1).ok, true);
  assert.strictEqual(cheat.handle(room, 0, { op: 'arm', tile: 39 }, ws), true);
  assert.strictEqual(cheat.payload(room, ws).tile, 39);
  assert.strictEqual(cheat.handle(room, 0, { op: 'arm', tile: 40 }, ws), false);
  assert.strictEqual(cheat.handle(room, 0, { op: 'arm', tile: '5' }, ws), false);
  assert.strictEqual(cheat.handle(room, 0, { op: 'card', deck: 'chance', i: 13, tile: 22 }, ws), true);
  const pl = cheat.payload(room, ws); assert.strictEqual(pl.tile, 22); assert.strictEqual(pl.card.chance, 13);
  assert.strictEqual(cheat.handle(room, 0, { op: 'card', deck: 'nope', i: 1 }, ws), false);
  cheat.handle(room, 0, { op: 'clear' }, ws); assert.strictEqual(cheat.payload(room, ws).tile, -1);
  // lockout is per player key: 5 wrong, then even the right code is refused
  const r2 = mk(); const w2 = { key: KA, readyState: 1, send: () => { } };
  for (let i = 0; i < 5; i++) cheat.handle(r2.room, 0, { op: 'auth', pass: '99' + i }, w2);
  assert.strictEqual(cheat.handle(r2.room, 0, { op: 'auth', pass: '0105' }, { ...w2 }), false, 'locked out even on a fresh socket');
  console.log('auth + lockout ok');
}
console.log('CHEAT TESTS PASSED');
