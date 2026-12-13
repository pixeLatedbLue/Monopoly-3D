/* Pure rule checks shared by the server (authoritative) and the client (button states). */
(function (root) {
  'use strict';
  const B = (typeof module !== 'undefined' && module.exports) ? require('./board.js') : root.BOARD;
  const { TILES, GROUP_TILES, RAILS, UTILS } = B;

  /* props[t] = { o: ownerIndex or -1, h: 0..5 (5 = hotel), m: mortgaged } */

  function buildCheck(props, supply, cash, pi, t) {
    const T = TILES[t], P = props[t];
    if (T.t !== 'prop') return 'Only streets can have houses';
    if (P.o !== pi) return 'You do not own this';
    const g = GROUP_TILES[T.g];
    if (!g.every(x => props[x].o === pi)) return 'Own the full color set first';
    if (g.some(x => props[x].m)) return 'Unmortgage the whole set first';
    if (P.h >= 5) return 'Already has a hotel';
    if (P.h > Math.min(...g.map(x => props[x].h))) return 'Build evenly across the set';
    if (P.h === 4) { if (supply.hotels < 1) return 'The bank has no hotels left'; }
    else if (supply.houses < 1) return 'The bank has no houses left';
    if (cash < T.h) return 'Not enough cash';
    return null;
  }

  function sellCheck(props, pi, t) {
    const T = TILES[t], P = props[t];
    if (T.t !== 'prop' || P.o !== pi || P.h < 1) return 'No building to sell here';
    if (P.h < Math.max(...GROUP_TILES[T.g].map(x => props[x].h))) return 'Sell evenly across the set';
    return null;
  }

  function mortCheck(props, pi, t) {
    const T = TILES[t], P = props[t];
    if (!T.p) return 'Not ownable';
    if (P.o !== pi) return 'You do not own this';
    if (P.m) return 'Already mortgaged';
    if (T.t === 'prop' && GROUP_TILES[T.g].some(x => props[x].h > 0)) return 'Sell the buildings in this set first';
    return null;
  }

  const mortValue = t => TILES[t].p / 2;
  const unmortCost = t => Math.ceil(TILES[t].p / 2 * 1.1);

  function unmortCheck(props, cash, pi, t) {
    const P = props[t];
    if (!TILES[t].p || P.o !== pi) return 'You do not own this';
    if (!P.m) return 'Not mortgaged';
    if (cash < unmortCost(t)) return 'Not enough cash';
    return null;
  }

  /* rent owed for landing on t; diceSum only matters for utilities */
  function rentFor(props, t, diceSum) {
    const T = TILES[t], P = props[t];
    if (T.t === 'prop') {
      if (P.h > 0) return T.r[P.h];
      return GROUP_TILES[T.g].every(x => props[x].o === P.o) ? T.r[0] * 2 : T.r[0];
    }
    if (T.t === 'rail') return 25 * Math.pow(2, RAILS.filter(x => props[x].o === P.o).length - 1);
    if (T.t === 'util') return diceSum * (UTILS.filter(x => props[x].o === P.o).length === 2 ? 10 : 4);
    return 0;
  }

  const api = { buildCheck, sellCheck, mortCheck, unmortCheck, rentFor, mortValue, unmortCost };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RULES = api;
})(typeof window !== 'undefined' ? window : globalThis);
