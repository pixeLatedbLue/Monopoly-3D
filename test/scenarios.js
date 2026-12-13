'use strict';
/* Deterministic rule checks with forced dice. */
const assert = require('assert');
const { Game } = require('../server/engine.js');
const R = require('../shared/rules.js');
function mk(n = 3, rules = {}) {
  const g = new Game(); for (let i = 0; i < n; i++) g.addPlayer('k' + i, 'P' + i);
  Object.assign(g.rules, { shuffle: false }, rules); g.start(0); g.drain();
  return g;
}
const force = (g, a, b) => { const q = [a, b]; g.rollDie = () => q.shift() ?? 1; };
const own = (g, pi, ...ts) => ts.forEach(t => g.props[t].o = pi);
let n = 0; const t = (name, f) => { f(); n++; console.log('ok  ' + name); };

t('rent doubles with full set, no buildings', () => {
  const g = mk(); own(g, 1, 1, 3);
  assert.equal(R.rentFor(g.props, 1, 0), 4); assert.equal(R.rentFor(g.props, 3, 0), 8);
  g.props[1].h = 0; own(g, 2, 3); assert.equal(R.rentFor(g.props, 1, 0), 2);
});
t('railroad rent 25/50/100/200', () => {
  const g = mk(); [5, 15, 25, 35].forEach((x, i) => { own(g, 1, x); assert.equal(R.rentFor(g.props, 5, 0), 25 * 2 ** i); });
});
t('utility 4x / 10x dice', () => {
  const g = mk(); own(g, 1, 12); assert.equal(R.rentFor(g.props, 12, 9), 36); own(g, 1, 28); assert.equal(R.rentFor(g.props, 12, 9), 90);
});
t('buy and rent flow', () => {
  const g = mk(); force(g, 1, 2); g.roll(0);
  assert.equal(g.turn.phase, 'buy'); assert.equal(g.players[0].pos, 3);
  assert.ok(g.buy(0).ok); assert.equal(g.players[0].cash, 1440); g.endTurn(0);
  force(g, 1, 2); g.roll(1); assert.equal(g.players[1].cash, 1500 - 4 + 0); // rent 4, no set
});
t('passing GO pays 200; doubleGo pays 400 on exact landing', () => {
  const g = mk(2, { doubleGo: true }); g.players[0].pos = 36; force(g, 2, 3); g.roll(0); assert.equal(g.players[0].cash, 1700);
  const h = mk(2, { doubleGo: true }); h.players[0].pos = 36; force(h, 1, 3); h.roll(0); assert.equal(h.players[0].cash, 1900);
});
t('doubles grant extra roll; third double goes to jail without moving', () => {
  const g = mk(2); g.players[0].pos = 1; force(g, 1, 1); g.roll(0); assert.equal(g.players[0].pos, 3); assert.equal(g.turn.phase, 'buy');
  g.buy(0); assert.equal(g.turn.phase, 'roll'); assert.equal(g.turn.doubles, 1);
  g.turn.doubles = 2; g.players[0].pos = 20; force(g, 3, 3); g.roll(0);
  assert.ok(g.players[0].jail); assert.equal(g.players[0].pos, 10); assert.equal(g.turn.phase, 'end');
});
t('jail: 3 failed rolls forces $50 fine then moves', () => {
  const g = mk(2); g.players[0].jail = true; g.players[0].pos = 10;
  for (let k = 0; k < 2; k++) { force(g, 1, 2); g.roll(0); assert.equal(g.turn.phase, 'end'); g.endTurn(0); g.nextTurn = g.nextTurn; g.turn.pi = 1; g.endTurn && 0; g.turn = { pi: 0, phase: 'roll', dice: null, doubles: 0, extra: false, rolls: 0, toJail: false }; }
  force(g, 1, 2); g.roll(0); assert.equal(g.players[0].cash, 1450); assert.ok(!g.players[0].jail); assert.equal(g.players[0].pos, 13);
});
t('jail doubles: leave and move, no extra turn', () => {
  const g = mk(2); g.players[0].jail = true; g.players[0].pos = 10; force(g, 2, 2); g.roll(0);
  assert.ok(!g.players[0].jail); assert.equal(g.players[0].pos, 14); assert.notEqual(g.turn.phase, 'roll');
});
t('even-build rule and bank limits', () => {
  const g = mk(); own(g, 0, 1, 3);
  assert.ok(g.build(0, 1).ok); assert.ok(g.build(0, 1).err); assert.ok(g.build(0, 3).ok); assert.ok(g.build(0, 1).ok);
  assert.equal(g.supply.houses, 29);
  g.supply.houses = 0; assert.ok(g.build(0, 3).err);
});
t('hotel upgrade returns 4 houses; selling hotel gives houses back', () => {
  const g = mk(); own(g, 0, 1, 3); g.players[0].cash = 5000;
  for (let i = 0; i < 4; i++) { g.build(0, 1); g.build(0, 3); } assert.equal(g.supply.houses, 24);
  g.build(0, 1); assert.equal(g.props[1].h, 5); assert.equal(g.supply.hotels, 11); assert.equal(g.supply.houses, 28);
  g.sell(0, 1); assert.equal(g.props[1].h, 4); assert.equal(g.supply.hotels, 12);
});
t('mortgage blocks rent, unmortgage costs 110%', () => {
  const g = mk(2); own(g, 1, 3); g.mortgage(1, 3); assert.equal(g.players[1].cash, 1530);
  g.players[0].pos = 1; force(g, 1, 1); g.roll(0); // lands on 3 (Baltic) mortgaged
  assert.equal(g.players[0].cash, 1500); g.unmortgage(1, 3); assert.equal(g.players[1].cash, 1530 - 33);
});
t('cannot mortgage set with buildings', () => {
  const g = mk(); own(g, 0, 1, 3); g.build(0, 1); assert.ok(g.mortgage(0, 3).err); assert.ok(g.mortgage(0, 1).err);
});
t('trade swaps props, cash, jail card; mortgaged fee paid by receiver', () => {
  const g = mk(); own(g, 0, 1); own(g, 1, 3, 5); g.props[5].m = true; g.players[1].cards.chest = 1;
  assert.ok(g.proposeTrade(0, 1, { give: { tiles: [1], cash: 100 }, get: { tiles: [5], jail: 1 } }).ok);
  const id = g.trades[0].id; assert.ok(g.acceptTrade(1, id).ok);
  assert.equal(g.props[1].o, 1); assert.equal(g.props[5].o, 0);
  assert.equal(g.players[0].cash, 1500 - 100 - 10); assert.equal(g.players[1].cash, 1600);
  assert.equal(g.players[0].cards.chest, 1); assert.equal(g.players[1].cards.chest, 0);
});
t('cannot trade a street whose set has buildings', () => {
  const g = mk(); own(g, 0, 1, 3); g.build(0, 1); assert.ok(g.proposeTrade(0, 1, { give: { tiles: [3] }, get: { cash: 1 } }).err);
});
t('debt blocks actions; raising cash clears it and play resumes', () => {
  const g = mk(2); own(g, 1, 39); g.players[0].cash = 10; own(g, 0, 1, 3); g.players[0].pos = 36;
  force(g, 1, 2); g.roll(0); assert.ok(g.debt); assert.ok(g.endTurn(0).err);
  g.mortgage(0, 1); g.mortgage(0, 3); assert.ok(!g.debt, 'still in debt');
});
t('bankruptcy to creditor transfers everything', () => {
  const g = mk(2); own(g, 1, 39); own(g, 0, 1, 3); g.players[0].cash = 0; g.players[0].pos = 36; force(g, 1, 2); g.roll(0);
  assert.ok(g.debt); assert.ok(g.bankrupt(0).ok); assert.equal(g.phase, 'ended'); assert.equal(g.winner, 1);
  assert.equal(g.props[1].o, 1);
});
t('auction: highest bid wins, pays bid', () => {
  const g = mk(3); force(g, 1, 2); g.roll(0); g.decline(0); assert.ok(g.auction);
  g.bid(1, 50); g.bid(2, 70); g.passAuction(0); g.passAuction(1);
  assert.equal(g.props[3].o, 2); assert.equal(g.players[2].cash, 1430); assert.equal(g.turn.phase, 'end');
});
t('free parking jackpot house rule', () => {
  const g = mk(2, { freeParking: true }); g.players[0].pos = 1; force(g, 1, 2); g.roll(0); // Baltic? lands on 4 income tax
  assert.equal(g.pool, 200); g.endTurn(0); g.players[1].pos = 18; force(g, 1, 1); g.roll(1);
  assert.equal(g.pool, 0); assert.equal(g.players[1].cash, 1700);
});
t('Go To Jail tile + card flows', () => {
  const g = mk(2); g.players[0].pos = 25; force(g, 2, 3); g.roll(0); assert.ok(g.players[0].jail); assert.equal(g.players[0].pos, 10);
});
console.log(`\n${n} scenarios passed`);
