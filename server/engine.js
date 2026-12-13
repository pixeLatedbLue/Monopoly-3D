'use strict';
/*
 * Authoritative Monopoly rules engine. No I/O, no timers: the server calls methods,
 * then drains this.ev (events for client animation) and sends view() to everyone.
 * Every player-facing method returns { ok: true } or { err: 'message' }.
 */
const crypto = require('crypto');
const { TILES, GROUP_TILES, RAILS, UTILS } = require('../shared/board.js');
const R = require('../shared/rules.js');

const DEFAULT_RULES = {
  startCash: 1500,
  freeParking: false,   // house rule: taxes and fines go to a pot, collected on Free Parking
  doubleGo: false,      // house rule: landing exactly on GO pays $400
  auctions: true,       // official: unbought property goes to auction
  rentInJail: true,     // official: rent is still collected while the owner sits in jail
  shuffle: true,        // randomise seating order at start
  auctionSecs: 15       // auction ends this long after the last bid
};

const CHANCE = [
  { k: 'moveTo', to: 0, text: 'Advance to GO. Collect $200.' },
  { k: 'moveTo', to: 24, text: 'Advance to Illinois Avenue. If you pass GO, collect $200.' },
  { k: 'moveTo', to: 11, text: 'Advance to St. Charles Place. If you pass GO, collect $200.' },
  { k: 'nearest', what: 'util', text: 'Advance to the nearest Utility. If unowned you may buy it. If owned, roll the dice and pay the owner 10 times the amount rolled.' },
  { k: 'nearest', what: 'rail', text: 'Advance to the nearest Railroad. If owned, pay the owner double the normal rent.' },
  { k: 'nearest', what: 'rail', text: 'Advance to the nearest Railroad. If owned, pay the owner double the normal rent.' },
  { k: 'gain', amt: 50, text: 'The bank pays you a dividend of $50.' },
  { k: 'jailcard', text: 'Get Out of Jail Free. Keep this card until you need it or trade it.' },
  { k: 'back', n: 3, text: 'Go back 3 spaces.' },
  { k: 'gojail', text: 'Go directly to Jail. Do not pass GO, do not collect $200.' },
  { k: 'repairs', h: 25, H: 100, text: 'Make general repairs on all your property: $25 per house, $100 per hotel.' },
  { k: 'fine', amt: 15, text: 'Speeding fine. Pay $15.' },
  { k: 'moveTo', to: 5, text: 'Take a trip to Reading Railroad. If you pass GO, collect $200.' },
  { k: 'moveTo', to: 39, text: 'Advance to Boardwalk.' },
  { k: 'payEach', amt: 50, text: 'You have been elected chairman of the board. Pay each player $50.' },
  { k: 'gain', amt: 150, text: 'Your building loan matures. Collect $150.' }
];
const CHEST = [
  { k: 'moveTo', to: 0, text: 'Advance to GO. Collect $200.' },
  { k: 'gain', amt: 200, text: 'Bank error in your favor. Collect $200.' },
  { k: 'fine', amt: 50, text: "Doctor's fee. Pay $50." },
  { k: 'gain', amt: 50, text: 'From sale of stock you get $50.' },
  { k: 'jailcard', text: 'Get Out of Jail Free. Keep this card until you need it or trade it.' },
  { k: 'gojail', text: 'Go directly to Jail. Do not pass GO, do not collect $200.' },
  { k: 'gain', amt: 100, text: 'Holiday fund matures. Receive $100.' },
  { k: 'gain', amt: 20, text: 'Income tax refund. Collect $20.' },
  { k: 'collectEach', amt: 10, text: 'It is your birthday. Collect $10 from every player.' },
  { k: 'gain', amt: 100, text: 'Life insurance matures. Collect $100.' },
  { k: 'fine', amt: 100, text: 'Hospital fees. Pay $100.' },
  { k: 'fine', amt: 50, text: 'School fees. Pay $50.' },
  { k: 'gain', amt: 25, text: 'Receive a $25 consultancy fee.' },
  { k: 'repairs', h: 40, H: 115, text: 'You are assessed for street repairs: $40 per house, $115 per hotel.' },
  { k: 'gain', amt: 10, text: 'You have won second prize in a beauty contest. Collect $10.' },
  { k: 'gain', amt: 100, text: 'You inherit $100.' }
];

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const ok = () => ({ ok: true });
const err = m => ({ err: m });

const SAVE_FIELDS = ['rules', 'players', 'phase', 'logs', 'nextTradeId', 'props', 'supply', 'turn', 'auction', 'auctionQueue', 'debt', 'pending', 'trades', 'pool', 'winner', 'decks'];

class Game {
  constructor() {
    this.rules = { ...DEFAULT_RULES };
    this.players = [];
    this.phase = 'lobby';
    this.ev = [];
    this.logs = [];
    this.now = Date.now();
    this.nextTradeId = 1;
    this.hooks = {};                 // optional server-side plug-ins (dice, card); see server/cheat.js
    this.resetGame();
  }

  resetGame() {
    this.props = TILES.map(() => ({ o: -1, h: 0, m: false }));
    this.supply = { houses: 32, hotels: 12 };
    this.turn = { pi: 0, phase: 'roll', dice: null, doubles: 0, extra: false, rolls: 0, toJail: false };
    this.auction = null; this.auctionQueue = [];
    this.debt = null; this.pending = []; this.after = [];
    this.trades = []; this.pool = 0; this.winner = -1;
    this.decks = { chance: shuffle(CHANCE.map((c, i) => ({ ...c, id: 'c' + i }))), chest: shuffle(CHEST.map((c, i) => ({ ...c, id: 'h' + i }))) };
  }

  /* ---------- save / restore (so a server restart does not end a game) ---------- */
  quiet() { return !this.after.length && !this.afterAuctions; }
  dump() { const o = {}; for (const f of SAVE_FIELDS) o[f] = this[f]; return JSON.parse(JSON.stringify(o)); }
  restore(o) {
    if (!o || !Array.isArray(o.players) || !o.players.length || o.players.length > 8 || !Array.isArray(o.props) || o.props.length !== TILES.length) throw new Error('bad snapshot');
    if (!['lobby', 'playing', 'ended'].includes(o.phase)) throw new Error('bad phase');
    for (const p of o.players) if (!p || typeof p.key !== 'string' || typeof p.name !== 'string' || !Number.isFinite(p.cash) || !Number.isInteger(p.pos)) throw new Error('bad player');
    if (!o.turn || !Number.isInteger(o.turn.pi) || o.turn.pi < 0 || o.turn.pi >= o.players.length) throw new Error('bad turn');
    if (!o.decks || !Array.isArray(o.decks.chance) || !Array.isArray(o.decks.chest) || !o.supply) throw new Error('bad decks');
    for (const f of SAVE_FIELDS) if (o[f] !== undefined) this[f] = o[f];
    this.rules = { ...DEFAULT_RULES, ...(o.rules || {}) };
    this.after = []; this.afterAuctions = null; this.ev = [];
    if (this.auction) this.auction.ends = this.now + this.rules.auctionSecs * 1000;
    this.view();                       // throws if the state is unusable
  }

  /* ---------- plumbing ---------- */
  emit(e) { this.ev.push(e); }
  say(text) { this.logs.push(text); if (this.logs.length > 60) this.logs.shift(); this.emit({ t: 'log', text }); }
  drain() { const e = this.ev; this.ev = []; return e; }
  rollDie() { return crypto.randomInt(1, 7); }          // single choke point for dice randomness
  rollDice(pi) {
    if (pi !== undefined && this.hooks.dice) {
      try { const d = this.hooks.dice(this, pi); if (d && d.length === 2 && d.every(x => Number.isInteger(x) && x >= 1 && x <= 6)) return [d[0], d[1]]; } catch (e) { }
    }
    return [this.rollDie(), this.rollDie()];
  }
  seed() { return crypto.randomInt(1, 2 ** 31 - 1); }
  cur() { return this.players[this.turn.pi]; }
  active() { return this.players.filter(p => !p.bankrupt); }
  idxOfKey(key) { return this.players.findIndex(p => p.key === key); }
  nm(i) { return i < 0 ? 'the bank' : this.players[i].name; }

  /* ---------- lobby ---------- */
  addPlayer(key, name, color, shape) {
    if (this.phase !== 'lobby') return err('Game already started');
    if (this.players.length >= 8) return err('Table is full');
    const used = new Set(this.players.map(p => p.color)), usedS = new Set(this.players.map(p => p.shape));
    const palette = require('../shared/board.js').PLAYER_COLORS;
    if (!color || used.has(color)) color = palette.find(c => !used.has(c));
    if (shape === undefined || usedS.has(shape)) { shape = 0; while (usedS.has(shape)) shape++; }
    let base = String(name || 'Player').trim().slice(0, 14) || 'Player', nm = base, n = 2;
    while (this.players.some(p => p.name.toLowerCase() === nm.toLowerCase())) nm = base + ' ' + n++;
    this.players.push({ key, name: nm, color, shape, cash: 0, pos: 0, jail: false, jailTurns: 0, cards: { chance: 0, chest: 0 }, bankrupt: false, connected: true, host: this.players.length === 0 });
    return ok();
  }
  setup(pi, color, shape) {
    if (this.phase !== 'lobby') return err('Game already started');
    const p = this.players[pi]; if (!p) return err('No such player');
    if (color && this.players.some((q, i) => i !== pi && q.color === color)) return err('Color taken');
    if (shape !== undefined && this.players.some((q, i) => i !== pi && q.shape === shape)) return err('Token taken');
    if (color) p.color = color;
    if (shape !== undefined && shape >= 0 && shape < 8) p.shape = shape | 0;
    return ok();
  }
  setRules(pi, r) {
    if (this.phase !== 'lobby') return err('Game already started');
    if (!this.players[pi] || !this.players[pi].host) return err('Only the host can change rules');
    const o = {};
    if ([1000, 1500, 2000, 2500].includes(r.startCash)) o.startCash = r.startCash;
    ['freeParking', 'doubleGo', 'auctions', 'rentInJail', 'shuffle'].forEach(k => { if (typeof r[k] === 'boolean') o[k] = r[k]; });
    if (r.auctionSecs >= 8 && r.auctionSecs <= 45) o.auctionSecs = r.auctionSecs | 0;
    Object.assign(this.rules, o);
    return ok();
  }
  removePlayer(idx) {
    if (this.phase === 'lobby') {
      const wasHost = this.players[idx] && this.players[idx].host;
      this.players.splice(idx, 1);
      if (wasHost && this.players[0]) this.players[0].host = true;
      return ok();
    }
    return err('Use bankruptcy during a game');
  }
  start(pi) {
    if (this.phase !== 'lobby') return err('Already started');
    if (!this.players[pi] || !this.players[pi].host) return err('Only the host can start');
    if (this.players.length < 2) return err('Need at least 2 players');
    this.resetGame();
    if (this.rules.shuffle) shuffle(this.players);
    this.players.forEach(p => { p.cash = this.rules.startCash; p.pos = 0; p.jail = false; p.jailTurns = 0; p.cards = { chance: 0, chest: 0 }; p.bankrupt = false; });
    this.phase = 'playing';
    this.turn.pi = 0;
    this.emit({ t: 'start' });
    this.say('Game on! ' + this.players[0].name + ' goes first.');
    this.emit({ t: 'turn', pi: 0 });
    return ok();
  }
  backToLobby(pi) {
    if (!this.players[pi] || !this.players[pi].host) return err('Only the host can do this');
    if (this.phase === 'lobby') return ok();
    this.phase = 'lobby'; this.resetGame();
    this.players.forEach(p => { p.bankrupt = false; p.cash = 0; p.pos = 0; });
    this.emit({ t: 'lobby' });
    return ok();
  }

  /* ---------- turn flow ---------- */
  guard(pi, phase) {
    if (this.phase !== 'playing') return err('Game is not running');
    if (this.auction) return err('Auction in progress');
    if (this.debt) return err('A debt must be settled first');
    if (this.turn.pi !== pi) return err('Not your turn');
    if (phase && this.turn.phase !== phase) return err('Not allowed right now');
    return null;
  }

  roll(pi) {
    const e = this.guard(pi, 'roll'); if (e) return e;
    const t = this.turn, p = this.players[pi];
    const [a, b] = this.rollDice(pi), dbl = a === b;
    t.dice = [a, b]; t.rolls++; t.extra = false;
    this.emit({ t: 'dice', v: [a, b], seed: this.seed(), pi });
    if (p.jail) {
      if (dbl) {
        p.jail = false; p.jailTurns = 0; t.noExtra = true;
        this.say(`${p.name} rolled doubles and leaves jail.`);
        this.emit({ t: 'free', pi, how: 'doubles' });
        this.moveBy(pi, a + b);
        return this.settle();
      }
      p.jailTurns++;
      if (p.jailTurns >= 3) {
        p.jail = false; p.jailTurns = 0; t.noExtra = true;
        this.say(`${p.name} missed three times and must pay $50 to leave jail.`);
        this.emit({ t: 'free', pi, how: 'fine' });
        this.queuePay(pi, -1, 50, 'jail fine');
        this.after.push(() => { if (!this.players[pi].bankrupt) this.moveBy(pi, a + b); });
        return this.settle();
      }
      this.say(`${p.name} rolled ${a}+${b}, no doubles. Still in jail (${p.jailTurns}/3).`);
      t.phase = 'end';
      return ok();
    }
    if (dbl) {
      t.doubles++;
      if (t.doubles >= 3) {
        this.say(`${p.name} rolled doubles three times and goes to jail.`);
        this.sendToJail(pi);
        return this.settle();
      }
      t.extra = true;
    }
    this.moveBy(pi, a + b);
    return this.settle();
  }

  payBail(pi) {
    const e = this.guard(pi, 'roll'); if (e) return e;
    const p = this.players[pi];
    if (!p.jail) return err('You are not in jail');
    if (this.turn.rolls > 0) return err('Too late');
    if (p.cash < 50) return err('Not enough cash');
    p.cash -= 50; if (this.rules.freeParking) this.pool += 50;
    p.jail = false; p.jailTurns = 0;
    this.emit({ t: 'pay', from: pi, to: -1, amt: 50, why: 'bail' });
    this.emit({ t: 'free', pi, how: 'bail' });
    this.say(`${p.name} pays $50 bail.`);
    return ok();
  }
  useJailCard(pi) {
    const e = this.guard(pi, 'roll'); if (e) return e;
    const p = this.players[pi];
    if (!p.jail) return err('You are not in jail');
    const deck = p.cards.chance > 0 ? 'chance' : p.cards.chest > 0 ? 'chest' : null;
    if (!deck) return err('You have no Get Out of Jail Free card');
    p.cards[deck]--;
    this.decks[deck].push({ k: 'jailcard', text: 'Get Out of Jail Free. Keep this card until you need it or trade it.', id: 'jail-' + deck });
    p.jail = false; p.jailTurns = 0;
    this.emit({ t: 'free', pi, how: 'card' });
    this.say(`${p.name} uses a Get Out of Jail Free card.`);
    return ok();
  }

  endTurn(pi) {
    const e = this.guard(pi, 'end'); if (e) return e;
    this.nextTurn();
    return ok();
  }

  nextTurn() {
    const n = this.players.length;
    let i = this.turn.pi;
    for (let k = 0; k < n; k++) { i = (i + 1) % n; if (!this.players[i].bankrupt) break; }
    this.turn = { pi: i, phase: 'roll', dice: null, doubles: 0, extra: false, rolls: 0, toJail: false };
    this.emit({ t: 'turn', pi: i });
    const p = this.players[i];
    this.say(`${p.name}'s turn.${p.jail ? ' (in jail)' : ''}`);
  }

  /* after all effects of a landing have been queued: pay up, run follow-ups, choose next phase */
  settle() {
    for (; ;) {
      if (!this.flush()) return ok();            // blocked on a debt
      if (this.after.length) { this.after.shift()(); continue; }
      break;
    }
    this.endLanding();
    return ok();
  }

  endLanding() {
    if (this.auction || this.debt || this.phase !== 'playing') return;
    const t = this.turn, p = this.players[t.pi];
    if (t.phase === 'buy') return;
    if (p.bankrupt) { this.afterBankruptTurn(); return; }
    if (t.extra && !p.jail && !t.noExtra && !t.toJail) { t.phase = 'roll'; this.say(`${p.name} rolled doubles and goes again.`); }
    else t.phase = 'end';
  }

  /* ---------- movement and landing ---------- */
  moveBy(pi, steps) {
    const p = this.players[pi];
    this.moveTo(pi, (p.pos + steps + 40) % 40, { dir: steps < 0 ? -1 : 1 });
  }

  moveTo(pi, to, ctx = {}) {
    const p = this.players[pi], from = p.pos, dir = ctx.dir === -1 ? -1 : 1;
    const path = [];
    for (let i = from; i !== to;) { i = (i + dir + 40) % 40; path.push(i); }
    p.pos = to;
    this.emit({ t: 'move', pi, from, to, path, dir });
    const passed = dir === 1 && (to < from || (to === 0 && from !== 0));
    if (passed) {
      const amt = (to === 0 && this.rules.doubleGo) ? 400 : 200;
      p.cash += amt;
      this.emit({ t: 'cash', pi, amt, why: 'GO' });
      this.say(`${p.name} collects $${amt} for ${to === 0 ? 'landing on' : 'passing'} GO.`);
    }
    this.land(pi, ctx);
  }

  sendToJail(pi) {
    const p = this.players[pi], from = p.pos;
    p.pos = 10; p.jail = true; p.jailTurns = 0;
    this.turn.toJail = true; this.turn.extra = false;
    this.emit({ t: 'move', pi, from, to: 10, path: [10], dir: 1, jump: true });
    this.emit({ t: 'jail', pi });
    this.say(`${p.name} goes to jail.`);
  }

  land(pi, ctx = {}) {
    const p = this.players[pi], tile = p.pos, T = TILES[tile], P = this.props[tile];
    this.say(`${p.name} lands on ${T.n}.`);
    switch (T.t) {
      case 'prop': case 'rail': case 'util': {
        if (P.o < 0) { this.turn.phase = 'buy'; this.turn.buyTile = tile; return; }
        if (P.o === pi || P.m) return;
        const owner = this.players[P.o];
        if (owner.jail && !this.rules.rentInJail) { this.say(`${owner.name} is in jail and collects no rent.`); return; }
        let dice = this.turn.dice ? this.turn.dice[0] + this.turn.dice[1] : 7, amt;
        if (T.t === 'util' && ctx.utilMult) {
          const [a, b] = this.rollDice(); this.emit({ t: 'dice', v: [a, b], seed: this.seed(), pi, extra: true });
          amt = (a + b) * 10;
        } else {
          amt = R.rentFor(this.props, tile, dice);
          if (T.t === 'rail' && ctx.railMult) amt *= 2;
        }
        this.queuePay(pi, P.o, amt, 'rent');
        return;
      }
      case 'tax': this.queuePay(pi, -1, T.p, T.n.toLowerCase()); return;
      case 'chance': this.draw(pi, 'chance'); return;
      case 'chest': this.draw(pi, 'chest'); return;
      case 'gojail': this.sendToJail(pi); return;
      case 'park':
        if (this.rules.freeParking && this.pool > 0) {
          p.cash += this.pool; this.emit({ t: 'cash', pi, amt: this.pool, why: 'jackpot' });
          this.say(`${p.name} wins the Free Parking pot of $${this.pool}!`); this.pool = 0;
        }
        return;
      default: return;
    }
  }

  draw(pi, deckName) {
    if (this.hooks.card) { try { this.hooks.card(this, pi, deckName); } catch (e) { } }
    const p = this.players[pi], deck = this.decks[deckName], card = deck.shift();
    this.emit({ t: 'card', deck: deckName, text: card.text, pi });
    this.say(`${p.name} draws ${deckName === 'chance' ? 'Chance' : 'Community Chest'}: ${card.text}`);
    if (card.k !== 'jailcard') deck.push(card);
    switch (card.k) {
      case 'moveTo': this.moveTo(pi, card.to, {}); break;
      case 'nearest': {
        const list = card.what === 'rail' ? RAILS : UTILS;
        const to = list.find(x => x > p.pos) ?? list[0];
        this.moveTo(pi, to, card.what === 'rail' ? { railMult: 2 } : { utilMult: 10 });
        break;
      }
      case 'back': this.moveTo(pi, (p.pos - card.n + 40) % 40, { dir: -1 }); break;
      case 'gojail': this.sendToJail(pi); break;
      case 'gain': p.cash += card.amt; this.emit({ t: 'cash', pi, amt: card.amt, why: 'card' }); break;
      case 'fine': this.queuePay(pi, -1, card.amt, 'card'); break;
      case 'jailcard': p.cards[deckName]++; break;
      case 'repairs': {
        let h = 0, H = 0;
        this.props.forEach(x => { if (x.o === pi) { if (x.h === 5) H++; else h += x.h; } });
        const amt = h * card.h + H * card.H;
        if (amt > 0) this.queuePay(pi, -1, amt, 'repairs'); else this.say(`${p.name} owns no buildings, nothing to pay.`);
        break;
      }
      case 'payEach': this.players.forEach((q, i) => { if (i !== pi && !q.bankrupt) this.queuePay(pi, i, card.amt, 'card'); }); break;
      case 'collectEach': this.players.forEach((q, i) => { if (i !== pi && !q.bankrupt) this.queuePay(i, pi, card.amt, 'card'); }); break;
    }
  }

  /* ---------- money ---------- */
  queuePay(from, to, amt, why) { if (amt > 0) this.pending.push({ from, to, amt, why }); }

  flush() {
    while (this.pending.length) {
      const q = this.pending[0], p = this.players[q.from];
      if (p.bankrupt) { this.pending.shift(); continue; }
      if (q.to >= 0 && this.players[q.to].bankrupt) { this.pending.shift(); continue; }
      if (p.cash >= q.amt) {
        p.cash -= q.amt;
        if (q.to >= 0) this.players[q.to].cash += q.amt; else if (this.rules.freeParking) this.pool += q.amt;
        this.emit({ t: 'pay', from: q.from, to: q.to, amt: q.amt, why: q.why });
        this.say(`${p.name} pays $${q.amt} to ${this.nm(q.to)} (${q.why}).`);
        this.pending.shift();
      } else {
        this.debt = { pi: q.from, to: q.to, amt: q.amt, why: q.why };
        this.say(`${p.name} owes $${q.amt} to ${this.nm(q.to)} and must raise cash.`);
        return false;
      }
    }
    return true;
  }

  /* called after any action that changes cash: resolves a debt automatically once affordable */
  checkDebt() {
    if (!this.debt) return;
    if (this.players[this.debt.pi].cash >= this.debt.amt) { this.debt = null; this.settle(); }
  }

  /* ---------- buying and auctions ---------- */
  buy(pi) {
    const e = this.guard(pi, 'buy'); if (e) return e;
    const tile = this.turn.buyTile, T = TILES[tile], p = this.players[pi];
    if (p.cash < T.p) return err('Not enough cash');
    p.cash -= T.p; this.props[tile].o = pi;
    this.emit({ t: 'buy', pi, tile, price: T.p });
    this.say(`${p.name} buys ${T.n} for $${T.p}.`);
    this.turn.phase = 'roll'; this.endLanding();
    return ok();
  }
  decline(pi) {
    const e = this.guard(pi, 'buy'); if (e) return e;
    const tile = this.turn.buyTile;
    this.turn.phase = 'roll';
    this.say(`${this.players[pi].name} passes on ${TILES[tile].n}.`);
    if (this.rules.auctions) this.startAuction(tile); else this.endLanding();
    return ok();
  }

  startAuction(tile) {
    this.auction = { tile, bid: 0, bidder: -1, passed: [], ends: this.now + this.rules.auctionSecs * 2000 };
    this.emit({ t: 'auctionStart', tile });
    this.say(`Auction for ${TILES[tile].n}!`);
  }
  bid(pi, amt) {
    const a = this.auction; if (!a) return err('No auction');
    const p = this.players[pi]; if (!p || p.bankrupt) return err('Not allowed');
    amt = Math.floor(amt);
    if (a.passed.includes(pi)) return err('You passed on this auction');
    if (!(amt > a.bid)) return err('Bid must be higher than the current bid');
    if (amt > p.cash) return err('You cannot bid more than your cash');
    a.bid = amt; a.bidder = pi;
    a.ends = this.now + this.rules.auctionSecs * 1000;
    this.emit({ t: 'bid', pi, amt });
    this.checkAuctionEnd();
    return ok();
  }
  passAuction(pi) {
    const a = this.auction; if (!a) return err('No auction');
    if (a.bidder === pi) return err('You are the high bidder');
    if (!a.passed.includes(pi)) a.passed.push(pi);
    this.checkAuctionEnd();
    return ok();
  }
  checkAuctionEnd() {
    const a = this.auction; if (!a) return;
    const others = this.players.map((p, i) => i).filter(i => !this.players[i].bankrupt && i !== a.bidder);
    if (others.every(i => a.passed.includes(i))) this.endAuction();
  }
  endAuction() {
    const a = this.auction; if (!a) return;
    this.auction = null;
    if (a.bidder >= 0 && this.players[a.bidder].cash < a.bid) {      // cannot happen (cash is locked during auctions); stay safe
      this.emit({ t: 'auctionEnd', tile: a.tile, winner: -1, bid: 0 });
      this.say(`${this.players[a.bidder].name} can no longer cover the bid. ${TILES[a.tile].n} stays with the bank.`);
    } else if (a.bidder >= 0) {
      const p = this.players[a.bidder];
      p.cash -= a.bid; this.props[a.tile].o = a.bidder;
      this.emit({ t: 'auctionEnd', tile: a.tile, winner: a.bidder, bid: a.bid });
      this.emit({ t: 'buy', pi: a.bidder, tile: a.tile, price: a.bid, auction: true });
      this.say(`${p.name} wins ${TILES[a.tile].n} for $${a.bid}.`);
      if (this.rules.freeParking) { /* auction proceeds go to the bank, not the pot */ }
    } else {
      this.emit({ t: 'auctionEnd', tile: a.tile, winner: -1, bid: 0 });
      this.say(`No bids. ${TILES[a.tile].n} stays with the bank.`);
    }
    this.nextAuctionOrContinue();
  }
  nextAuctionOrContinue() {
    if (this.auctionQueue.length) { this.startAuction(this.auctionQueue.shift()); return; }
    if (this.afterAuctions) { const f = this.afterAuctions; this.afterAuctions = null; f(); return; }
    this.endLanding();
  }

  /* periodic: auction timer */
  tick(now) {
    this.now = now;
    if (this.auction && now >= this.auction.ends) { this.endAuction(); return true; }
    return false;
  }

  /* ---------- buildings and mortgages ---------- */
  inGame(pi) { const p = this.players[pi]; return this.phase === 'playing' && p && !p.bankrupt; }

  build(pi, tile) {
    if (!this.inGame(pi)) return err('Not allowed');
    if (this.auction) return err('Finish the auction first');      // bids are backed by cash
    const p = this.players[pi], why = R.buildCheck(this.props, this.supply, p.cash, pi, tile);
    if (why) return err(why);
    const P = this.props[tile], T = TILES[tile];
    if (P.h === 4) { this.supply.hotels--; this.supply.houses += 4; } else this.supply.houses--;
    P.h++; p.cash -= T.h;
    if (this.rules.freeParking) { /* building costs go to the bank */ }
    this.emit({ t: 'build', pi, tile, level: P.h });
    this.say(`${p.name} builds ${P.h === 5 ? 'a hotel' : 'house ' + P.h} on ${T.n}.`);
    this.checkDebt();
    return ok();
  }
  sell(pi, tile) {
    if (!this.inGame(pi)) return err('Not allowed');
    const why = R.sellCheck(this.props, pi, tile); if (why) return err(why);
    const P = this.props[tile], T = TILES[tile], p = this.players[pi];
    let refund = T.h / 2;
    if (P.h === 5) {
      this.supply.hotels++;
      const give = Math.min(4, this.supply.houses);
      if (give < 4) this.shortage = true;   // bank ran out of houses: group may end up uneven
      this.supply.houses -= give; refund += (4 - give) * T.h / 2;
      P.h = give;
    } else { P.h--; this.supply.houses++; }
    p.cash += refund;
    this.emit({ t: 'sell', pi, tile, level: P.h, refund });
    this.say(`${p.name} sells a building on ${T.n} for $${refund}.`);
    this.checkDebt();
    return ok();
  }
  mortgage(pi, tile) {
    if (!this.inGame(pi)) return err('Not allowed');
    const why = R.mortCheck(this.props, pi, tile); if (why) return err(why);
    const p = this.players[pi];
    this.props[tile].m = true; p.cash += R.mortValue(tile);
    this.emit({ t: 'mortgage', pi, tile, on: true });
    this.say(`${p.name} mortgages ${TILES[tile].n} for $${R.mortValue(tile)}.`);
    this.checkDebt();
    return ok();
  }
  unmortgage(pi, tile) {
    if (!this.inGame(pi)) return err('Not allowed');
    if (this.auction) return err('Finish the auction first');
    const p = this.players[pi], why = R.unmortCheck(this.props, p.cash, pi, tile); if (why) return err(why);
    p.cash -= R.unmortCost(tile); this.props[tile].m = false;
    this.emit({ t: 'mortgage', pi, tile, on: false });
    this.say(`${p.name} pays $${R.unmortCost(tile)} to lift the mortgage on ${TILES[tile].n}.`);
    return ok();
  }

  /* ---------- trading ---------- */
  cleanOffer(o) {
    const c = x => ({ tiles: [...new Set((x && x.tiles || []).map(n => n | 0))].slice(0, 28), cash: Math.max(0, Math.floor(x && x.cash || 0)), jail: Math.max(0, Math.min(2, Math.floor(x && x.jail || 0))) });
    return { give: c(o.give), get: c(o.get) };
  }
  /* returns an error string or null */
  tradeCheck(tr) {
    const A = this.players[tr.from], Bp = this.players[tr.to];
    if (!A || !Bp || A.bankrupt || Bp.bankrupt || tr.from === tr.to) return 'Invalid players';
    const side = (who, other, x) => {
      for (const t of x.tiles) {
        if (!(t >= 0 && t < 40) || !TILES[t].p) return 'Invalid property';
        if (this.props[t].o !== who) return `${this.nm(who)} no longer owns ${TILES[t].n}`;
        if (TILES[t].t === 'prop' && GROUP_TILES[TILES[t].g].some(g => this.props[g].h > 0)) return `${TILES[t].n} is in a set with buildings. Sell them first`;
      }
      if (x.jail > this.players[who].cards.chance + this.players[who].cards.chest) return `${this.nm(who)} lacks that many Get Out of Jail Free cards`;
      return null;
    };
    const e = side(tr.from, tr.to, tr.give) || side(tr.to, tr.from, tr.get);
    if (e) return e;
    const empty = x => !x.tiles.length && !x.cash && !x.jail;
    if (empty(tr.give) && empty(tr.get)) return 'Offer something';
    const fee = (x) => x.tiles.reduce((s, t) => s + (this.props[t].m ? Math.ceil(TILES[t].p / 2 * 0.1) : 0), 0);
    const aNet = A.cash - tr.give.cash + tr.get.cash - fee(tr.get), bNet = Bp.cash - tr.get.cash + tr.give.cash - fee(tr.give);
    if (aNet < 0) return `${A.name} cannot afford this`;
    if (bNet < 0) return `${Bp.name} cannot afford this`;
    return null;
  }
  proposeTrade(pi, to, offer) {
    if (!this.inGame(pi)) return err('Not allowed');
    if (this.trades.filter(t => t.from === pi).length >= 3) return err('Too many open offers. Cancel one first');
    const tr = { id: this.nextTradeId++, from: pi, to, ...this.cleanOffer(offer || {}) };
    const e = this.tradeCheck(tr); if (e) return err(e);
    this.trades.push(tr);
    this.emit({ t: 'tradeOffer', id: tr.id, from: pi, to });
    this.say(`${this.nm(pi)} offers ${this.nm(to)} a trade.`);
    return ok();
  }
  cancelTrade(pi, id) {
    const i = this.trades.findIndex(t => t.id === id && (t.from === pi || t.to === pi));
    if (i < 0) return err('No such offer');
    const tr = this.trades.splice(i, 1)[0];
    if (tr.to === pi) this.say(`${this.nm(pi)} declines ${this.nm(tr.from)}'s offer.`);
    return ok();
  }
  acceptTrade(pi, id) {
    if (!this.inGame(pi)) return err('Not allowed');
    if (this.auction) return err('Finish the auction first');
    const i = this.trades.findIndex(t => t.id === id && t.to === pi);
    if (i < 0) return err('No such offer');
    const tr = this.trades[i], e = this.tradeCheck(tr);
    if (e) { this.trades.splice(i, 1); return err(e); }
    this.trades.splice(i, 1);
    const A = this.players[tr.from], Bp = this.players[tr.to];
    const move = (x, src, dst, dstIdx) => {
      x.tiles.forEach(t => {
        this.props[t].o = dstIdx;
        if (this.props[t].m) { const f = Math.ceil(TILES[t].p / 2 * 0.1); dst.cash -= f; }
      });
      src.cash -= x.cash; dst.cash += x.cash;
      let j = x.jail;
      for (const d of ['chance', 'chest']) { const n = Math.min(j, src.cards[d]); src.cards[d] -= n; dst.cards[d] += n; j -= n; }
    };
    move(tr.give, A, Bp, tr.to); move(tr.get, Bp, A, tr.from);
    this.emit({ t: 'trade', id: tr.id, from: tr.from, to: tr.to, give: tr.give, get: tr.get });
    this.say(`Trade done: ${A.name} and ${Bp.name} swap assets.`);
    this.trades = this.trades.filter(x => !this.tradeCheck(x));
    this.checkDebt();
    return ok();
  }

  /* ---------- bankruptcy ---------- */
  bankrupt(pi, byHost) {
    if (this.phase !== 'playing') return err('Game is not running');
    const p = this.players[pi]; if (!p || p.bankrupt) return err('Not allowed');
    if (!byHost && !(this.debt && this.debt.pi === pi)) return err('You can only give up when you owe more than you have');
    const creditor = this.debt && this.debt.pi === pi ? this.debt.to : -1;
    // sell all buildings back to the bank at half price
    this.props.forEach((P, t) => {
      if (P.o === pi && P.h > 0) {
        if (P.h === 5) this.supply.hotels++; else this.supply.houses += P.h;
        p.cash += (P.h === 5 ? 5 : P.h) * TILES[t].h / 2; P.h = 0;
      }
    });
    this.pending = this.pending.filter(q => q.from !== pi);
    this.trades = this.trades.filter(t => t.from !== pi && t.to !== pi);
    const owned = this.props.map((P, t) => P.o === pi ? t : -1).filter(t => t >= 0);
    p.bankrupt = true; this.debt = null;
    this.emit({ t: 'bankrupt', pi, to: creditor });
    if (creditor >= 0) {
      const c = this.players[creditor];
      c.cash += p.cash; p.cash = 0;
      owned.forEach(t => { this.props[t].o = creditor; if (this.props[t].m) c.cash -= Math.min(c.cash, Math.ceil(TILES[t].p / 2 * 0.1)); });
      c.cards.chance += p.cards.chance; c.cards.chest += p.cards.chest;
      this.say(`${p.name} is bankrupt! Everything goes to ${c.name}.`);
    } else {
      p.cash = 0;
      for (const d of ['chance', 'chest']) {
        for (let i = 0; i < p.cards[d]; i++) this.decks[d].push({ k: 'jailcard', text: 'Get Out of Jail Free. Keep this card until you need it or trade it.', id: 'jail-' + d });
      }
      owned.forEach(t => { this.props[t].o = -1; this.props[t].m = false; });
      this.say(`${p.name} is bankrupt! Their properties return to the bank.`);
      if (this.rules.auctions) this.auctionQueue.push(...owned);
    }
    p.cards = { chance: 0, chest: 0 };
    if (this.active().length <= 1) { this.finish(); return ok(); }
    const wasTurn = this.turn.pi === pi;
    const proceed = () => {
      this.settle();
      if (wasTurn || this.players[this.turn.pi].bankrupt) this.afterBankruptTurn();
    };
    if (this.auctionQueue.length) { this.afterAuctions = proceed; this.startAuction(this.auctionQueue.shift()); }
    else proceed();
    return ok();
  }
  afterBankruptTurn() {
    if (this.phase !== 'playing') return;
    if (this.auction || this.debt) return;
    if (this.players[this.turn.pi].bankrupt) this.nextTurn();
  }
  finish() {
    const w = this.players.findIndex(p => !p.bankrupt);
    this.phase = 'ended'; this.winner = w; this.auction = null; this.debt = null; this.pending = []; this.trades = [];
    this.emit({ t: 'win', pi: w });
    this.say(`${this.players[w].name} wins the game!`);
  }

  /* ---------- AFK help: the server calls this for disconnected actors ---------- */
  actors() {
    if (this.phase !== 'playing') return [];
    if (this.debt) return [this.debt.pi];
    if (this.auction) return this.players.map((p, i) => i).filter(i => !this.players[i].bankrupt && i !== this.auction.bidder && !this.auction.passed.includes(i));
    return [this.turn.pi];
  }
  autoStep(pi) {
    if (this.debt && this.debt.pi === pi) return this.autoRaise(pi);
    if (this.auction) return this.passAuction(pi);
    if (this.turn.pi !== pi) return err('not actor');
    const ph = this.turn.phase;
    if (ph === 'roll') return this.roll(pi);
    if (ph === 'buy') return this.decline(pi);
    if (ph === 'end') return this.endTurn(pi);
    return err('nothing');
  }

  /* sell buildings, then mortgage, until the debt is payable; give up only if impossible */
  autoRaise(pi) {
    const p = this.players[pi];
    for (let guard = 0; guard < 400 && this.debt && this.debt.pi === pi; guard++) {
      let t = -1, best = -1;
      this.props.forEach((P, i) => { if (P.o === pi && P.h > 0 && !R.sellCheck(this.props, pi, i) && P.h > best) { best = P.h; t = i; } });
      if (t >= 0) { this.sell(pi, t); continue; }
      t = this.props.findIndex((P, i) => P.o === pi && !R.mortCheck(this.props, pi, i));
      if (t >= 0) { this.mortgage(pi, t); continue; }
      return this.bankrupt(pi);
    }
    return ok();
  }

  /* ---------- what clients see ---------- */
  view() {
    return {
      phase: this.phase, rules: this.rules, winner: this.winner, pool: this.pool,
      players: this.players.map((p, i) => ({ i, name: p.name, color: p.color, shape: p.shape, cash: p.cash, pos: p.pos, jail: p.jail, jailTurns: p.jailTurns, cards: p.cards, bankrupt: p.bankrupt, connected: p.connected, host: p.host })),
      props: this.props, supply: this.supply,
      turn: this.turn,
      auction: this.auction ? { ...this.auction, left: Math.max(0, this.auction.ends - this.now) } : null,
      debt: this.debt, trades: this.trades,
      logs: this.logs.slice(-30)
    };
  }
}

module.exports = { Game, DEFAULT_RULES, CHANCE, CHEST };
