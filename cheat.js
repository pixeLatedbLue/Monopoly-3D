'use strict';
/*
 * Hidden admin tricks. Everything here is server-side; other players never receive any
 * cheat data (the `cheat` field is attached only to admin sockets) and every forced roll /
 * card looks like a normal one in events and logs.
 *
 * Unlock: be seated under the name ADMIN_NAME (default "naval286", case-insensitive),
 * click your own name, enter ADMIN_KEY (default "0105"). Override either with env vars.
 *
 * Client messages (all `{t:'x', op, ...}`):
 *   auth  {pass}                 become admin (per player key, survives reconnects)
 *   arm   {tile}                 next rolls steer the admin's token to this tile (-1 clears)
 *   card  {deck, i, tile?}       next draw from `deck` ('chance'|'chest') is card #i;
 *                                with `tile` also arms that tile; i = -1 clears
 *   clear {}                     drop target and picked cards
 */
const crypto = require('crypto');
const { CHANCE, CHEST } = require('./engine.js');
const { TILES } = require('../shared/board.js');

const ADMIN_NAME = String(process.env.ADMIN_NAME || 'naval286').toLowerCase();
const KEY = String(process.env.ADMIN_KEY || '0105');
const H = s => crypto.createHash('sha256').update(String(s).slice(0, 200)).digest();
const KEYHASH = H(KEY);
const DECKS = { chance: CHANCE, chest: CHEST };
const PREFIX = { chance: 'c', chest: 'h' };
const CARD_TEXT = { chance: CHANCE.map(c => c.text), chest: CHEST.map(c => c.text) };
const GO_TO_JAIL = 30;

console.log('[cheat] unlock name:', ADMIN_NAME);

/* ---------- per-room state ---------- */
function attach(room) {
  room.cheat = { admins: new Set(), st: new Map(), fails: new Map() };
  room.game.hooks.dice = (g, pi) => rig(room, g, pi);
  room.game.hooks.card = (g, pi, deck) => pickCard(room, g, pi, deck);
}
function stOf(room, key) {
  let s = room.cheat.st.get(key);
  if (!s) room.cheat.st.set(key, s = { tile: null, hit: false, card: { chance: null, chest: null } });
  return s;
}
const isAdmin = (room, key) => !!key && room.cheat.admins.has(key);

/* ---------- dice planner ---------- */
function landingCost(g, pi, tile) {
  const T = TILES[tile], P = g.props[tile];
  if (T.t === 'prop' || T.t === 'rail' || T.t === 'util') return P.o >= 0 && P.o !== pi && !P.m ? 25 : 0;
  if (T.t === 'tax') return 10;
  if (T.t === 'chance' || T.t === 'chest') return 2;
  return 0;
}
/*
 * Pick the next two dice so the token ends on `target`, or moves toward it.
 *  - exact hit whenever the distance is 2..12 (prefers non-doubles)
 *  - farther away: roll a double (extra roll in the same turn) and recompute from the new
 *    square; the turn limit of 2 doubles is respected, so very long trips span several turns
 *  - never rolls a third double (jail), never overshoots, avoids stopping on Go To Jail and
 *    on squares that would leave an unrollable remainder (1, or 2 with no doubles left)
 *  - in jail only doubles are rolled (free exit)
 */
function planRoll(g, pi, target) {
  const p = g.players[pi], pos = p.pos, jail = p.jail, dbl0 = g.turn.doubles || 0;
  let d = ((target - pos) % 40 + 40) % 40; if (d === 0) d = 40;
  let best = null;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) {
    const s = a + b, dbl = a === b;
    if (s > d) continue;
    if (jail && !dbl) continue;
    if (!jail && dbl && dbl0 >= 2) continue;
    const np = (pos + s) % 40, exact = s === d;
    let score;
    if (exact) score = dbl ? 5 : 0;
    else {
      const r = d - s;
      if (r < 2 || np === GO_TO_JAIL) continue;
      if (!jail && dbl && dbl0 + 1 >= 2 && r === 2) continue;
      score = 100 + (dbl && !jail ? 0 : 10) + (12 - s) * 0.6 + landingCost(g, pi, np);
    }
    score += Math.random() * 2.5;
    if (!best || score < best.score) best = { score, dice: [a, b], exact };
  }
  if (best) return best;
  // Nothing fits (e.g. 1 square away, or 3 away from jail where only doubles may roll):
  // overshoot on purpose and come round again, keeping the remaining lap as short as possible.
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) {
    const s = a + b, dbl = a === b;
    if (s <= d || (jail && !dbl) || (!jail && dbl && dbl0 >= 2) || (pos + s) % 40 === GO_TO_JAIL) continue;
    const d2 = (((d - s) % 40) + 40) % 40;
    if (d2 < 2) continue;
    const score = d2 + Math.random() * 2.5;
    if (!best || score < best.score) best = { score, dice: [a, b], exact: false };
  }
  return best;
}
function rig(room, g, pi) {
  const p = g.players[pi];
  if (!p || !isAdmin(room, p.key)) return null;
  const st = room.cheat.st.get(p.key);
  if (!st || st.tile === null) return null;
  const plan = planRoll(g, pi, st.tile);
  if (plan) { st.hit = plan.exact; return plan.dice; }
  if (!p.jail && (g.turn.doubles || 0) >= 2) {           // no valid plan: at least never roll a third double
    let a, b; do { a = crypto.randomInt(1, 7); b = crypto.randomInt(1, 7); } while (a === b);
    return [a, b];
  }
  return null;
}

/* ---------- card picker ---------- */
const cardId = (deck, i) => PREFIX[deck] + i;
function deckIndex(g, deck, i) {
  const c = DECKS[deck][i];
  return g.decks[deck].findIndex(x => c.k === 'jailcard' ? x.k === 'jailcard' : x.id === cardId(deck, i));
}
function pickCard(room, g, pi, deck) {
  const p = g.players[pi];
  if (!p || !isAdmin(room, p.key)) return;
  const st = room.cheat.st.get(p.key);
  if (!st || st.card[deck] === null) return;
  const i = st.card[deck]; st.card[deck] = null;
  const at = deckIndex(g, deck, i);
  if (at > 0) { const D = g.decks[deck]; D.unshift(D.splice(at, 1)[0]); }
}

/* ---------- plumbing used by server.js ---------- */
function afterAction(room) {
  const g = room.game;
  for (const st of room.cheat.st.values()) {
    if (st.hit || g.phase !== 'playing') { st.tile = null; st.hit = false; }
    if (g.phase !== 'playing') st.card = { chance: null, chest: null };
  }
}
function payload(room, ws) {
  if (!isAdmin(room, ws.key)) return undefined;
  const st = stOf(room, ws.key), g = room.game, avail = {};
  for (const d of ['chance', 'chest']) avail[d] = DECKS[d].map((c, i) => deckIndex(g, d, i) >= 0);
  return { tile: st.tile === null ? -1 : st.tile, card: st.card, avail, cards: CARD_TEXT };
}
function handle(room, pi, msg, ws) {
  const p = room.game.players[pi]; if (!p) return false;
  if (msg.op === 'auth') {
    const now = Date.now(), C = room.cheat;
    const reply = ok => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'x', op: 'auth', ok })); };
    if (p.name.toLowerCase() !== ADMIN_NAME) { reply(false); return false; }
    const f = C.fails.get(p.key) || { n: 0, locks: 0, until: 0 };
    if (now < f.until) { reply(false); return false; }
    const good = typeof msg.pass === 'string' && crypto.timingSafeEqual(H(msg.pass), KEYHASH);
    if (good) { C.fails.delete(p.key); C.admins.add(p.key); reply(true); return true; }
    if (++f.n >= 5) { f.n = 0; f.until = now + Math.min(3600e3, 60e3 * 2 ** f.locks++); }   // 1 min, 2 min, 4 min ...
    C.fails.set(p.key, f);
    reply(false); return false;
  }
  if (!isAdmin(room, p.key)) return false;                  // silent for everyone else
  const st = stOf(room, p.key);
  switch (msg.op) {
    case 'arm': {
      const t = Number.isInteger(msg.tile) ? msg.tile : -2;
      if (t === -1) { st.tile = null; st.hit = false; return true; }
      if (t < 0 || t > 39) return false;
      st.tile = t; st.hit = false; return true;
    }
    case 'card': {
      const deck = msg.deck;
      if (deck !== 'chance' && deck !== 'chest') return false;
      const i = Number.isInteger(msg.i) ? msg.i : -2;
      if (i === -1) st.card[deck] = null;
      else if (i >= 0 && i < DECKS[deck].length) st.card[deck] = i;
      else return false;
      if (Number.isInteger(msg.tile) && msg.tile >= 0 && msg.tile <= 39) { st.tile = msg.tile; st.hit = false; }
      return true;
    }
    case 'clear': st.tile = null; st.hit = false; st.card = { chance: null, chest: null }; return true;
  }
  return false;
}

module.exports = { attach, handle, payload, afterAction, planRoll, ADMIN_NAME, KEY };
