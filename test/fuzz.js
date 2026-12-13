'use strict';
/* Random-bot fuzz test: plays full games through the public engine API and checks invariants every step. */
const { Game } = require('../server/engine.js');
const { TILES, GROUP_TILES } = require('../shared/board.js');
const R = require('../shared/rules.js');

const rnd = n => Math.floor(Math.random() * n);
const chance = p => Math.random() < p;

function invariants(g, ctx) {
  const fail = m => { throw new Error(`[${ctx}] invariant: ${m}`); };
  let houses = 0, hotels = 0;
  g.props.forEach((P, t) => {
    if (P.o < -1 || P.o >= g.players.length) fail('bad owner ' + t);
    if (P.o >= 0 && g.players[P.o].bankrupt) fail('bankrupt player owns ' + TILES[t].n);
    if (P.o < 0 && (P.h || P.m)) fail('unowned property has state ' + TILES[t].n);
    if (P.m && P.h) fail('mortgaged property has buildings ' + TILES[t].n);
    if (P.h === 5) hotels++; else houses += P.h;
    if (P.h && TILES[t].t !== 'prop') fail('building on non-street');
  });
  if (houses + g.supply.houses !== 32) fail(`houses ${houses}+${g.supply.houses}`);
  if (hotels + g.supply.hotels !== 12) fail(`hotels ${hotels}+${g.supply.hotels}`);
  GROUP_TILES.forEach(grp => {
    const hs = grp.map(t => g.props[t].h);
    if (!g.shortage && Math.max(...hs) - Math.min(...hs) > 1) fail('uneven group ' + hs.join(','));
    if (Math.max(...hs) > 0 && !grp.every(t => g.props[t].o === g.props[grp[0]].o)) fail('buildings in broken set');
  });
  g.players.forEach(p => {
    if (!Number.isFinite(p.cash)) fail('NaN cash');
    if (p.cash < 0 && !p.bankrupt) fail(`negative cash ${p.name} ${p.cash}`);
    if (p.cards.chance < 0 || p.cards.chest < 0 || p.cards.chance > 1 || p.cards.chest > 1) fail('bad jail cards ' + JSON.stringify(p.cards));
    if (p.pos < 0 || p.pos > 39) fail('bad pos');
    if (p.bankrupt && (p.cash !== 0)) fail('bankrupt player has cash');
  });
  const jc = g.players.reduce((s, p) => s + p.cards.chance + p.cards.chest, 0);
  const inDeck = g.decks.chance.concat(g.decks.chest).filter(c => c.k === 'jailcard').length;
  if (jc + inDeck !== 2) fail(`jail cards ${jc}+${inDeck}`);
  if (g.phase === 'playing' && g.players[g.turn.pi].bankrupt && !g.auction && !g.debt) fail('bankrupt player holds the turn');
}

function randomTrade(g, pi) {
  const others = g.players.map((p, i) => i).filter(i => i !== pi && !g.players[i].bankrupt);
  if (!others.length) return;
  const to = others[rnd(others.length)];
  const mine = g.props.map((P, t) => P.o === pi ? t : -1).filter(t => t >= 0);
  const theirs = g.props.map((P, t) => P.o === to ? t : -1).filter(t => t >= 0);
  const pick = (a, n) => a.slice().sort(() => Math.random() - .5).slice(0, n);
  g.proposeTrade(pi, to, {
    give: { tiles: pick(mine, rnd(3)), cash: rnd(300), jail: 0 },
    get: { tiles: pick(theirs, rnd(3)), cash: rnd(200), jail: 0 }
  });
}

function playOne(seed, opts) {
  const g = new Game();
  const n = 2 + rnd(7);
  for (let i = 0; i < n; i++) g.addPlayer('k' + i, 'P' + i);
  Object.assign(g.rules, opts);
  const r = g.start(0); if (r.err) throw new Error(r.err);
  let clock = 1e6; g.now = clock;
  let steps = 0, stuck = 0, turns = 0;
  const stat = { trades: 0, builds: 0, auctions: 0, bankrupt: 0, jail: 0, mort: 0 };
  while (g.phase === 'playing' && steps < 60000) {
    steps++; clock += 500; g.now = clock;
    for (const e of g.drain()) {
      if (e.t === 'trade') stat.trades++; if (e.t === 'build') stat.builds++; if (e.t === 'auctionStart') stat.auctions++;
      if (e.t === 'bankrupt') stat.bankrupt++; if (e.t === 'jail') stat.jail++; if (e.t === 'mortgage') stat.mort++; if (e.t === 'turn') turns++;
    }
    invariants(g, `seed ${seed} step ${steps}`);
    // random side actions by any live player
    const live = g.players.map((p, i) => i).filter(i => !g.players[i].bankrupt);
    if (chance(.25)) {
      const pi = live[rnd(live.length)], t = rnd(40), k = rnd(6);
      if (k === 0) g.build(pi, t); else if (k === 1) g.sell(pi, t); else if (k === 2) g.mortgage(pi, t);
      else if (k === 3) g.unmortgage(pi, t); else if (k === 4) randomTrade(g, pi);
      else { const tr = g.trades[rnd(g.trades.length || 1)]; if (tr) (chance(.6) ? g.acceptTrade(tr.to, tr.id) : g.cancelTrade(tr.to, tr.id)); }
      invariants(g, `seed ${seed} step ${steps} side`);
    }
    if (g.tick(clock)) continue;
    if (g.phase !== 'playing') break;
    // main actor
    const actors = g.actors();
    if (!actors.length) { stuck++; throw new Error(`[seed ${seed}] no actors in phase ${JSON.stringify({ t: g.turn, a: g.auction, d: g.debt })}`); }
    const pi = actors[rnd(actors.length)], p = g.players[pi];
    let res;
    if (g.debt) {
      // humans would sell/mortgage; random bot: try raise via autoStep half of the time
      res = g.autoStep(pi);
    } else if (g.auction) {
      if (chance(.5) && p.cash > g.auction.bid + 10) res = g.bid(pi, g.auction.bid + 1 + rnd(Math.min(80, p.cash - g.auction.bid)));
      else res = g.passAuction(pi);
    } else if (g.turn.phase === 'roll') {
      if (p.jail && chance(.3)) res = (p.cards.chance || p.cards.chest) ? g.useJailCard(pi) : g.payBail(pi);
      if (!res || res.err) res = g.roll(pi);
    } else if (g.turn.phase === 'buy') {
      res = chance(.7) && p.cash >= TILES[g.turn.buyTile].p ? g.buy(pi) : g.decline(pi);
    } else if (g.turn.phase === 'end') {
      // build a bit before ending
      for (let k = 0; k < 3; k++) if (chance(.5)) g.build(pi, rnd(40));
      res = g.endTurn(pi);
    }
    if (res && res.err) { stuck++; if (stuck > 400) throw new Error(`[seed ${seed}] stuck: ${res.err} ${JSON.stringify(g.turn)}`); } else stuck = 0;
  }
  invariants(g, `seed ${seed} end`);
  return { steps, turns, finished: g.phase === 'ended', winner: g.winner, n, stat, g };
}

const N = +process.argv[2] || 120;
let fin = 0, tot = { trades: 0, builds: 0, auctions: 0, bankrupt: 0, jail: 0, mort: 0 };
const t0 = Date.now();
for (let s = 0; s < N; s++) {
  const opts = { freeParking: chance(.5), doubleGo: chance(.5), auctions: chance(.8), rentInJail: chance(.7), startCash: [1000, 1500, 2500][rnd(3)] };
  const r = playOne(s, opts);
  if (r.finished) fin++;
  Object.keys(tot).forEach(k => tot[k] += r.stat[k]);
}
console.log(`games ${N}, finished ${fin}, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log('events', JSON.stringify(tot));
console.log('ALL INVARIANTS HELD');
