/* Monopoly 3D client: networking, event playback, HUD, lobby, auctions, trades. */
(() => {
'use strict';
const { TILES, GROUP_COLORS, GROUP_TILES, PLAYER_COLORS } = BOARD, R = RULES, SC = SCENE;
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Math.round(n).toLocaleString('en-US');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MOBILE = () => innerWidth <= 820;

/* ---------------- identity ---------------- */
const KEY = (() => {
  let k = localStorage.getItem('mono-key');
  if (!k || !/^[A-Za-z0-9_-]{8,64}$/.test(k)) { k = [...crypto.getRandomValues(new Uint8Array(20))].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 28); localStorage.setItem('mono-key', k); }
  return k;
})();
const S = { cheat: null, victim: -1, hide: false, want: false, room: null, s: null, me: -1, wait: false, applied: false, fast: false, auc: null, modal: null, draft: null };
const urlRoom = (location.pathname.match(/^\/r\/([A-Za-z0-9]{3,8})\/?$/) || [])[1];

/* ---------------- sound: small synth with a shared reverb and limiter, no audio files ---------------- */
let AC = null, muted = localStorage.getItem('mono-mute') === '1', OUT = null, VERB = null, NBUF = null;
function ac() {
  if (!AC) {
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      const comp = AC.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 20; comp.ratio.value = 4; comp.attack.value = .004; comp.release.value = .22;
      OUT = AC.createGain(); OUT.gain.value = 1.6; OUT.connect(comp); comp.connect(AC.destination);
      /* small warm room: decaying stereo noise run through a one-pole low-pass */
      const len = (AC.sampleRate * 1.6) | 0, ir = AC.createBuffer(2, len, AC.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++) { lp += ((Math.random() * 2 - 1) - lp) * .35; d[i] = lp * Math.pow(1 - i / len, 3.4); } }
      VERB = AC.createConvolver(); VERB.buffer = ir; const wet = AC.createGain(); wet.gain.value = .5; VERB.connect(wet); wet.connect(OUT);
      NBUF = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const nd = NBUF.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    } catch (e) { AC = null; }
  }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
const rr = (a, b) => a + Math.random() * (b - a);
/* route a node to the dry bus and (optionally) the reverb send; pan in -1..1 */
function bus(a, node, send, pan) {
  let n = node;
  if (pan && a.createStereoPanner) { const p = a.createStereoPanner(); p.pan.value = pan; n.connect(p); n = p; }
  n.connect(OUT);
  if (send) { const g = a.createGain(); g.gain.value = send; n.connect(g); g.connect(VERB); }
}
/* pitched voice: soft attack, exponential decay, optional pitch glide */
function osc(f, t0, o = {}) {
  if (muted) return; const a = ac(); if (!a) return;
  const { type = 'sine', d = .25, v = .1, att = .006, glide = 1, send = .2, pan = 0, det = 0 } = o, t = a.currentTime + t0;
  const x = a.createOscillator(), g = a.createGain();
  x.type = type; x.frequency.setValueAtTime(f, t); if (glide !== 1) x.frequency.exponentialRampToValueAtTime(Math.max(25, f * glide), t + d); x.detune.value = det;
  g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(v, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + d);
  x.connect(g); bus(a, g, send, pan); x.start(t); x.stop(t + d + .05);
}
/* filtered noise burst: clicks, swishes, rattles */
function nz(t0, o = {}) {
  if (muted) return; const a = ac(); if (!a) return;
  const { d = .05, v = .1, f = 2000, f2 = 0, q = 1.2, type = 'bandpass', send = .12, pan = 0, att = .002 } = o, t = a.currentTime + t0;
  const s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain();
  s.buffer = NBUF; s.loop = true; fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + d);
  g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(v, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + d);
  s.connect(fl); fl.connect(g); bus(a, g, send, pan); s.start(t, Math.random() * .8); s.stop(t + d + .05);
}
/* a wooden "tok": body thump plus a tiny click */
function knock(t0, o = {}) {
  const { f = 220, v = .12, d = .07, bright = 1600, send = .14, pan = 0 } = o;
  osc(f, t0, { d, v, glide: .5, att: .001, send, pan });
  nz(t0, { d: .018, v: v * .7, f: bright, q: .9, send: .05, pan });
}
/* struck bell / glass: inharmonic partials with shorter decay up high */
function bell(f, t0, o = {}) {
  const { v = .08, d = 1, send = .35, pan = 0 } = o;
  [[1, 1, 1], [2.76, .32, .55], [5.4, .12, .3]].forEach(([r, k, dd]) => osc(f * r, t0, { d: d * dd, v: v * k, att: .002, send, pan }));
}
const SFX = {
  /* piece lands on a tile */
  hop: () => { const p = rr(.94, 1.07); knock(0, { f: 300 * p, v: .14, d: .06, bright: 2200 * p, send: .08 }); },
  /* dice bounce, rattle and settle on the table */
  dice: () => {
    let t = 0, gap = rr(.15, .18), vol = .15;
    for (let i = 0; i < 11; i++) {
      knock(t, { f: rr(150, 260), v: vol, d: .075, bright: rr(900, 2400), pan: rr(-.35, .35) });
      for (let k = 0; k < 2; k++) nz(t + rr(.01, .05), { d: .02, v: vol * .35, f: rr(3000, 6000), q: 2, send: .05 });
      t += gap * rr(.65, 1.05); gap *= .85; vol *= .88;
    }
    knock(t + .04, { f: 130, v: .06, d: .09, bright: 800 });
  },
  /* money in: bright two-note bell */
  coin: () => { const p = rr(.985, 1.015); bell(1568 * p, 0, { v: .06, d: .55 }); bell(2349 * p, .075, { v: .05, d: .8 }); },
  /* money out: lower, softer, falling */
  pay: () => { const p = rr(.985, 1.015); bell(1175 * p, 0, { v: .055, d: .5 }); bell(880 * p, .08, { v: .05, d: .6 }); },
  /* property bought: register chime then a stamp */
  buy: () => { knock(0, { f: 120, v: .13, d: .09, bright: 700 }); bell(1319, .06, { v: .06, d: .7 }); bell(1760, .14, { v: .055, d: .9 }); bell(2637, .22, { v: .04, d: 1.1 }); },
  /* card slide and flip */
  card: () => { nz(0, { d: .16, v: .09, f: 1800, f2: 7000, q: .7, send: .1, att: .03 }); nz(.17, { d: .035, v: .1, f: 3200, q: 1.2, send: .08 }); osc(392, .15, { type: 'triangle', d: .22, v: .03, send: .3 }); },
  /* house / hotel placed: two hammer taps and a little glint */
  build: () => { knock(0, { f: 250, v: .12, d: .08, bright: 1400 }); knock(.14, { f: 200, v: .11, d: .09, bright: 1200 }); bell(1976, .2, { v: .04, d: .6 }); },
  sell: () => { knock(0, { f: 210, v: .09, d: .07 }); bell(1568, .07, { v: .05, d: .5 }); },
  mort: () => { knock(0, { f: 180, v: .08, d: .07 }); bell(1047, .06, { v: .05, d: .5 }); },
  /* soft notification: single mallet note pair */
  ping: () => { bell(1047, 0, { v: .06, d: .7 }); bell(1568, .11, { v: .055, d: .9 }); },
  /* your turn: rising three-note mallet figure */
  turn: () => { [[784, 0], [988, .09], [1319, .18]].forEach(([f, t]) => bell(f, t, { v: .06, d: .8 })); },
  /* refused action: dull wooden bonk, no harsh buzz */
  bad: () => { osc(196, 0, { type: 'triangle', d: .18, v: .12, glide: .75, send: .1 }); knock(0, { f: 140, v: .12, d: .09, bright: 500 }); },
  /* to jail: door clang and a low thud */
  jail: () => { knock(0, { f: 90, v: .16, d: .22, bright: 500, send: .3 }); [[1, 1], [2.32, .5], [3.7, .3]].forEach(([r, k]) => osc(420 * r, .02, { type: 'square', d: .5 / r, v: .03 * k, send: .35 })); nz(.01, { d: .3, v: .05, f: 2500, q: 3, send: .3 }); },
  /* bankrupt: slow falling minor figure */
  bankrupt: () => { [[440, 0], [349, .22], [294, .44], [220, .7]].forEach(([f, t]) => osc(f, t, { type: 'triangle', d: .6, v: .07, send: .45 })); },
  /* auction: bid tick and gavel */
  bid: () => { knock(0, { f: 360, v: .12, d: .05, bright: 2600 }); bell(1976, .02, { v: .05, d: .4 }); },
  gavel: () => { knock(0, { f: 170, v: .16, d: .09, bright: 900 }); knock(.2, { f: 160, v: .17, d: .1, bright: 800 }); },
  /* trade offer received / trade completes */
  trade: () => { bell(880, 0, { v: .05, d: .6 }); bell(1175, .1, { v: .05, d: .6 }); bell(1760, .2, { v: .05, d: .9 }); },
  /* game start: short bright fanfare */
  start: () => { [[523, 0], [659, .1], [784, .2], [1047, .32]].forEach(([f, t]) => { bell(f, t, { v: .06, d: 1 }); osc(f / 2, t, { type: 'triangle', d: .4, v: .03, send: .3 }); }); },
  /* winner: arpeggio into a held chord */
  win: () => { [523, 659, 784, 1047, 1319].forEach((f, i) => bell(f, i * .13, { v: .07, d: 1.4 })); [523, 659, 784, 1047].forEach(f => osc(f, .72, { type: 'triangle', d: 1.6, v: .035, send: .5 })); bell(2093, .75, { v: .05, d: 2 }); },
};
const sfx = k => { if (!S.fast && SFX[k]) SFX[k](); };
addEventListener('pointerdown', () => { if (!muted) ac(); }, { once: true });

/* ---------------- toasts, banner, popups ---------------- */
function toast(msg, ms = 3200) {
  const d = document.createElement('div'); d.textContent = msg; $('#toast').appendChild(d); setTimeout(() => d.remove(), ms);
}
let bannerT = 0;
function say(msg, ms = 1900) {
  if (S.fast) return;
  const b = $('#banner'); b.textContent = msg; b.classList.add('show'); clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove('show'), ms);
}
function popupAt(x, y, text, cls = 'up') {
  if (S.fast) return;
  const d = document.createElement('div'); d.className = 'pop ' + cls; d.textContent = text; d.style.left = (x - 40) + 'px'; d.style.top = y + 'px'; $('#fly').appendChild(d);
  d.animate([{ transform: 'translateY(0) scale(.7)', opacity: 0 }, { transform: 'translateY(-18px) scale(1.1)', opacity: 1, offset: .2 }, { transform: 'translateY(-70px) scale(1)', opacity: 0 }], { duration: 1500, easing: 'ease-out' }).onfinish = () => d.remove();
}
function tokenXY(pi) {
  const t = SC.tokens[pi]; if (!t) return { x: innerWidth / 2, y: innerHeight / 2 };
  const q = SC.project(t.position.x, t.position.y + 1.8, t.position.z); return q;
}
const popupToken = (pi, text, cls) => { const q = tokenXY(pi); popupAt(q.x, q.y, text, cls); };
const playerEl = i => document.querySelector(`.pc[data-i="${i}"]`);
function centerOf(el) { if (!el) return { x: innerWidth / 2, y: innerHeight / 2 }; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
function fly(el, from, to, { dur = 900, arc = 90, s0 = 1, s1 = .5, rot = 0, fade = true } = {}) {
  const w = el.offsetWidth || 70, h = el.offsetHeight || 90;
  el.style.left = '0'; el.style.top = '0'; $('#fly').appendChild(el);
  const pos = (p, s, r, dy = 0) => `translate(${p.x - w / 2}px,${p.y - h / 2 + dy}px) scale(${s}) rotate(${r}deg)`;
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const a = el.animate([{ transform: pos(from, s0, 0), opacity: 1 }, { transform: pos(mid, (s0 + s1) / 2 + .15, rot, -arc), opacity: 1, offset: .5 }, { transform: pos(to, s1, rot * 2), opacity: fade ? 0 : 1 }], { duration: dur, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
  return a.finished.then(() => el.remove()).catch(() => el.remove());
}
function tileCardEl(t, cls = 'fc') {
  const T = TILES[t], col = T.t === 'prop' ? GROUP_COLORS[T.g] : T.t === 'rail' ? '#7d7d7d' : '#cfcfcf';
  const d = document.createElement('div'); d.className = cls; d.innerHTML = `<i style="background:${col}"></i><span>${esc(T.n)}</span>`; return d;
}
function coinEl(amt) { const d = document.createElement('div'); d.className = 'coin'; d.textContent = money(amt); return d; }
function tileXY(t) { const c = SC.tileCenter(t), q = SC.project(c.x, .2, c.z); return q; }
async function flyCoin(from, to, amt) {
  if (S.fast || amt <= 0) return; const e = coinEl(amt); await fly(e, from, to, { dur: 850, arc: 70, s0: .9, s1: .6 });
}

/* ---------------- networking ---------------- */
let ws = null, retry = 0;
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => { retry = 0; $('#conn').classList.add('hidden'); if (S.room && S.want) send({ t: 'join', room: S.room, key: KEY, name: getName() }); };
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } onMsg(m); };
  ws.onclose = () => { $('#conn').classList.remove('hidden'); setTimeout(connect, Math.min(4000, 400 * 2 ** retry++)); };
}
const getName = () => (($('#name').value || localStorage.getItem('mono-name') || 'Player').trim().slice(0, 14)) || 'Player';
function onMsg(m) {
  switch (m.t) {
    case 'created': S.room = m.code; localStorage.setItem('mono-room', m.code); history.replaceState(null, '', '/r/' + m.code); break;
    case 'u': S.restoring = false; enqueue(m); break;
    case 'snap': try { localStorage.setItem('mono-snap', m.blob); localStorage.setItem('mono-snap-room', m.room); } catch (e) { } break;
    case 'err': S.wait = false; toast(m.m); sfx('bad'); if (S.s) renderActions(); break;
    case 'chat': addFeed(`<b>${esc(m.from)}</b>: ${esc(m.text)}`, 'chat'); if (!$('#side').offsetParent) toast(`${m.from}: ${m.text}`); break;
    case 'nope': {
      /* server lost the room (restart / redeploy / sleep): bring it back from our saved copy */
      const sb = localStorage.getItem('mono-snap');
      if (S.room && sb && localStorage.getItem('mono-snap-room') === S.room && !S.restoring) { S.restoring = true; toast('Server restarted. Restoring your game…', 2500); send({ t: 'restore', room: S.room, key: KEY, name: getName(), blob: sb }); break; }
      S.restoring = false;
    } S.room = null; S.s = null; localStorage.removeItem('mono-room'); history.replaceState(null, '', '/'); showLanding('That room does not exist (any more).'); break;
    case 'kicked': localStorage.removeItem('mono-room'); location.href = '/'; break;
    case 'x': if (m.op === 'auth') { if (navigator.vibrate) navigator.vibrate(m.ok ? 20 : [60, 40, 60]); toast(m.ok ? '✓' : '✗', 900); if (m.ok) S.hide = false; } break;
  }
}
const act = (a, x) => { S.wait = true; send({ t: 'a', a, ...x }); renderActions(); setTimeout(() => { if (S.wait) { S.wait = false; S.s && renderActions(); } }, 4000); };

/* ---------------- event queue: every client plays the same animations in order ---------------- */
const queue = []; let pumping = false;
function enqueue(m) { queue.push(m); if (!pumping) pump(); }
async function pump() {
  pumping = true;
  while (queue.length) {
    const m = queue.shift();
    S.fast = queue.length >= 3 || document.hidden;
    try {
      if (m.snap) applySnapshot(m, true);
      else { SC.setPlayers(m.s.players); S.me = m.you; for (const e of m.ev) await playEvent(e, m.s); applySnapshot(m, false); }
    } catch (err) { console.error(err); try { applySnapshot(m, true); } catch (e2) { console.error(e2); } }
  }
  S.fast = false; pumping = false;
}
const wait = ms => S.fast ? Promise.resolve() : sleep(ms);

async function playEvent(e, s) {
  const P = s.players, nm = i => (P[i] ? P[i].name : 'Bank');
  switch (e.t) {
    case 'log': addFeed(esc(e.text)); break;
    case 'start': SC.setAuto(false); SC.camReset(); say('Game on!'); sfx('start'); await wait(600); break;
    case 'turn': SC.unfollow(); SC.setActive(e.pi); flashTurn(e.pi); if (e.pi === S.me) { say('Your turn!'); sfx('turn'); } else say(nm(e.pi) + "'s turn"); await wait(500); break;
    case 'dice': {
      SC.unfollow(); say(nm(e.pi) + ' rolls…', 2600); sfx('dice');
      if (S.fast) SC.showDice(e.v); else { await SC.throwDice(e.v, e.seed, SC.seatAngle(e.pi)); }
      say(`${e.v[0]} + ${e.v[1]} = ${e.v[0] + e.v[1]}${e.v[0] === e.v[1] ? ' · doubles!' : ''}`, 1700); await wait(650); break;
    }
    case 'move':
      if (S.fast) { SC.placeToken(e.pi, e.to); break; }
      SC.follow(e.pi);
      if (e.jump) await SC.jumpTo(e.pi, e.to); else await SC.hopPath(e.pi, e.path, e.dir);
      await wait(250); break;
    case 'cash': popupToken(e.pi, '+' + money(e.amt) + (e.why === 'GO' ? ' GO' : ''), 'up'); sfx('coin'); await wait(550); break;
    case 'pay': {
      const a = playerEl(e.from), b = e.to >= 0 ? playerEl(e.to) : $('#bank');
      popupToken(e.from, '-' + money(e.amt), 'dn'); if (e.to >= 0) setTimeout(() => popupToken(e.to, '+' + money(e.amt), 'up'), 500);
      sfx(e.to === S.me ? 'coin' : 'pay'); await flyCoin(centerOf(a), centerOf(b), e.amt); await wait(120); break;
    }
    case 'buy': {
      SC.setOwner(e.tile, e.pi, true); sfx('buy'); popupToken(e.pi, '-' + money(e.price), 'dn');
      if (!S.fast) await fly(tileCardEl(e.tile), tileXY(e.tile), centerOf(playerEl(e.pi)), { dur: 950, arc: 110, s0: 1.3, s1: .45 });
      break;
    }
    case 'auctionStart': say('Auction: ' + TILES[e.tile].n, 2200); sfx('gavel'); break;
    case 'bid': sfx('bid'); break;
    case 'auctionEnd': if (e.winner >= 0) say(`${nm(e.winner)} wins it for ${money(e.bid)}`, 2000); else say('No bids', 1400); await wait(400); break;
    case 'build': SC.setHouses(e.tile, e.level, true); sfx('build'); await wait(900); break;
    case 'sell': SC.setHouses(e.tile, e.level, false); popupToken(e.pi, '+' + money(e.refund), 'up'); sfx('sell'); await wait(350); break;
    case 'mortgage': SC.setMort(e.tile, e.on); sfx('mort'); await wait(300); break;
    case 'card': await showCard(e, nm(e.pi)); break;
    case 'jail': say(nm(e.pi) + ' goes to JAIL!', 2000); sfx('jail'); await wait(500); break;
    case 'free': say(nm(e.pi) + ' is out of jail', 1500); sfx('ping'); break;
    case 'tradeOffer': if (e.to === S.me) { toast(nm(e.from) + ' sent you a trade offer'); sfx('trade'); setTimeout(() => { if (!S.modal && S.s) openTrade('offers'); }, 200); } break;
    case 'trade': await tradeCeremony(e, s); break;
    case 'bankrupt': say(nm(e.pi) + ' is bankrupt!', 2400); sfx('bankrupt'); await wait(900); break;
    case 'win': SC.unfollow(); SC.setAuto(true); sfx('win'); await wait(400); break;
    case 'lobby': SC.camReset(); break;
  }
}
function flashTurn(i) { const c = playerEl(i); if (c) c.animate([{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 400 }); }

async function showCard(e, who) {
  const box = $('#cardflip'); sfx('card');
  box.innerHTML = `<div class="cf ${e.deck}"><small>${e.deck === 'chance' ? 'Chance' : 'Community Chest'} · ${esc(who)}</small><b>${esc(e.text)}</b></div>`;
  box.classList.remove('hidden'); await wait(Math.min(4200, 1500 + e.text.length * 38)); box.classList.add('hidden');
}

/* trade ceremony: everyone watches the cards cross the table */
async function tradeCeremony(e, s) {
  const A = s.players[e.from], B = s.players[e.to];
  const finish = () => {
    e.give.tiles.forEach(t => SC.setOwner(t, e.to, !S.fast)); e.get.tiles.forEach(t => SC.setOwner(t, e.from, !S.fast));
  };
  if (S.fast) { finish(); return; }
  const stage = $('#tradeStage'), items = (x, side) => {
    const out = []; x.tiles.forEach(t => out.push(tileCardEl(t))); if (x.cash) out.push(coinEl(x.cash));
    for (let i = 0; i < x.jail; i++) { const d = document.createElement('div'); d.className = 'fc jailc'; d.innerHTML = '<i style="background:#fff"></i><span>Get out of jail free</span>'; out.push(d); }
    return out;
  };
  stage.innerHTML = `<div class="pn ts"><h2><span class="tk" style="background:${A.color}"></span> ${esc(A.name)} &nbsp;⇄&nbsp; ${esc(B.name)} <span class="tk" style="background:${B.color}"></span></h2>
   <div class="cols"><div><div class="who">${esc(A.name)} gives</div><div class="col" id="tsA"></div></div><div class="mid">⇄</div><div><div class="who">${esc(B.name)} gives</div><div class="col" id="tsB"></div></div></div></div>`;
  const colA = $('#tsA'), colB = $('#tsB'), ia = items(e.give), ib = items(e.get);
  ia.forEach(x => colA.appendChild(x)); ib.forEach(x => colB.appendChild(x));
  if (!ia.length) colA.innerHTML = '<span class="mute">nothing</span>'; if (!ib.length) colB.innerHTML = '<span class="mute">nothing</span>';
  stage.classList.remove('hidden'); sfx('trade'); await sleep(900);
  const ra = colA.getBoundingClientRect(), rb = colB.getBoundingClientRect(), dx = rb.left - ra.left;
  const anims = [];
  const cross = (list, dir) => list.forEach((el, i) => {
    const r = el.getBoundingClientRect(), target = dir > 0 ? rb : ra, n = list.length, col = i % 3, row = (i / 3) | 0, off = (col - (Math.min(n, 3) - 1) / 2) * 86, tx = target.left + target.width / 2 + off - (r.left + r.width / 2), ty = target.top + 18 + row * 104 - r.top;
    anims.push(el.animate([{ transform: 'none' }, { transform: `translate(${tx / 2}px,${ty / 2 - 110}px) rotate(${dir * 10}deg) scale(1.15)`, offset: .5 }, { transform: `translate(${tx}px,${ty + i * 6}px) rotate(0) scale(1)` }], { duration: 1100, delay: i * 140, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished);
  });
  cross(ia, 1); cross(ib, -1); sfx('card'); await Promise.all(anims).catch(() => { });
  stage.querySelectorAll('.who').forEach((w, k) => { w.textContent = (k ? B.name : A.name) + ' receives'; });
  await sleep(900); stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300 }).finished.catch(() => { }).then(() => { stage.classList.add('hidden'); stage.innerHTML = ''; });
  finish(); sfx('buy'); const ca = playerEl(e.from), cb = playerEl(e.to); [ca, cb].forEach(c => c && c.animate([{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 500 }));
  await sleep(450);
}

/* ---------------- applying a snapshot ---------------- */
function applySnapshot(m, instant) {
  const s = m.s; S.s = s; S.me = m.you; S.wait = false; S.cheat = m.cheat || null;
  localStorage.setItem('mono-room', s.code); if (!S.room) S.room = s.code;
  SC.setPlayers(s.players);
  s.players.forEach((p, i) => SC.placeToken(i, p.pos));
  s.props.forEach((P, t) => { if (TILES[t].p) { SC.setOwner(t, P.o, false); SC.setHouses(t, P.h, false); SC.setMort(t, P.m); } });
  SC.setSupply(s.supply.houses, s.supply.hotels);
  SC.setActive(s.phase === 'lobby' ? -1 : s.turn.pi);
  if (instant && s.phase !== 'lobby' && s.turn.dice) SC.showDice(s.turn.dice);
  SC.setAuto(s.phase !== 'playing');
  if (instant) { $('#feed').innerHTML = ''; s.logs.slice(-30).forEach(l => addFeed(esc(l), '', true)); }
  S.applied = true; renderAll();
}
function renderAll() {
  const s = S.s; if (!s) return;
  showScreens();
  if (s.phase === 'lobby') { renderLobby(); closeWin(); }
  else { renderPlayers(); renderBank(); renderActions(); renderDebt(); renderAuction(); renderWin(); }
  refreshModal(); renderAdm();
}
function showScreens() {
  const s = S.s, inRoom = !!s;
  $('#landing').classList.toggle('hidden', inRoom);
  $('#lobby').classList.toggle('hidden', !(inRoom && s.phase === 'lobby'));
  $('#hud').classList.toggle('hidden', !(inRoom && s.phase !== 'lobby'));
  setInsets();
}
function setInsets() {
  const s = S.s, hud = s && s.phase !== 'lobby';
  if (!hud) SC.setInsets({ l: 0, r: 0, t: 0, b: 0 });
  else if (MOBILE()) SC.setInsets({ l: 0, r: 0, t: 104, b: 96 });
  else SC.setInsets({ l: 270, r: 300, t: 56, b: 100 });
}
addEventListener('resize', setInsets);

/* ---------------- HUD renderers ---------------- */
const cashEls = new WeakMap();
function countTo(el, to) {
  const from = cashEls.has(el) ? cashEls.get(el) : to; cashEls.set(el, to);
  if (from === to || S.fast) { el.textContent = money(to); return; }
  const t0 = performance.now(), d = 700; el.style.color = to > from ? 'var(--good)' : 'var(--bad)';
  const f = now => { const u = Math.min(1, (now - t0) / d); el.textContent = money(from + (to - from) * (1 - Math.pow(1 - u, 3))); if (u < 1) requestAnimationFrame(f); else el.style.color = ''; };
  requestAnimationFrame(f);
}
const tileDot = t => TILES[t].t === 'prop' ? GROUP_COLORS[TILES[t].g] : TILES[t].t === 'rail' ? '#6b6b6b' : '#d6d6d6';
function renderPlayers() {
  const box = $('#players'), s = S.s;
  while (box.children.length > s.players.length) box.lastChild.remove();
  s.players.forEach((p, i) => {
    let c = box.children[i];
    if (!c) { c = document.createElement('div'); c.className = 'pc pn'; c.dataset.i = i; c.innerHTML = '<div class="h"><span class="tk"></span><span class="nm"></span><span class="me">YOU</span><span class="st"></span><span class="cash"></span></div><div class="dots"></div>'; box.appendChild(c); }
    c.classList.toggle('mine', i === S.me); c.classList.toggle('vic', i === S.victim && admOn()); c.classList.toggle('turn', s.phase === 'playing' && s.turn.pi === i); c.classList.toggle('out', p.bankrupt);
    c.querySelector('.tk').style.background = p.color; c.querySelector('.nm').textContent = p.name;
    c.querySelector('.me').style.display = i === S.me ? '' : 'none';
    c.querySelector('.st').textContent = (p.bankrupt ? '⛔' : '') + (p.jail ? '🔒' : '') + (!p.connected ? '💤' : '') + (p.cards.chance + p.cards.chest > 0 ? '🎟' : '');
    countTo(c.querySelector('.cash'), p.cash);
    const dots = []; s.props.forEach((P, t) => { if (P.o === i) dots.push(`<i class="${P.m ? 'm' : ''}" style="background:${tileDot(t)}" title="${esc(TILES[t].n)}${P.h ? ' · ' + (P.h === 5 ? 'hotel' : P.h + ' house' + (P.h > 1 ? 's' : '')) : ''}"></i>`); });
    c.querySelector('.dots').innerHTML = dots.join('');
    c.onclick = () => { if (i === S.me && isAdminName(p.name)) return adminBox(); if (i !== S.me && admOn() && !p.bankrupt) return pickVictim(i); openTrade('new', i); };
  });
}
function renderBank() {
  const s = S.s; $('#bh').textContent = s.supply.houses; $('#bo').textContent = s.supply.hotels; $('#rc').textContent = s.code;
  $('#pot').classList.toggle('hidden', !s.rules.freeParking); $('#pv').textContent = money(s.pool);
}
function addFeed(html, cls = '', quiet) {
  const ol = $('#feed'), li = document.createElement('li'); li.innerHTML = html; if (cls) li.className = cls; if (!quiet) li.classList.add('new');
  ol.prepend(li); while (ol.children.length > 80) ol.lastChild.remove();
}

function renderActions() {
  const s = S.s, a = $('#actions'); if (!s || s.phase === 'lobby') return;
  if (s.phase === 'ended') { a.innerHTML = ''; return; }
  const me = S.me;
  if (me < 0) { a.innerHTML = '<div class="info">👀 Watching. You are not seated at this table.</div>'; return; }
  const p = s.players[me], t = s.turn;
  if (p.bankrupt) { a.innerHTML = '<div class="info">You are out of the game. Enjoy the show!</div>'; return; }
  const my = t.pi === me && !s.auction && !s.debt, btn = [], dis = S.wait ? ' disabled' : '';
  if (my) {
    if (t.phase === 'roll') {
      btn.push(`<button class="b big" id="aRoll"${dis}>🎲 Roll dice</button>`);
      if (p.jail && t.rolls === 0) {
        if (p.cards.chance + p.cards.chest > 0) btn.push(`<button class="b" id="aCard"${dis}>🎟 Use jail card</button>`);
        btn.push(`<button class="b" id="aBail"${dis || (p.cash < 50 ? ' disabled' : '')}>Pay $50 bail</button>`);
      }
    } else if (t.phase === 'buy') {
      const T = TILES[t.buyTile];
      btn.push(`<button class="b big" id="aBuy"${S.wait || p.cash < T.p ? ' disabled' : ''}>Buy ${esc(T.n)} · ${money(T.p)}</button>`);
      btn.push(`<button class="b" id="aPass"${dis}>${s.rules.auctions ? 'Auction it' : 'Pass'}</button>`);
    } else if (t.phase === 'end') btn.push(`<button class="b big" id="aEnd"${dis}>End turn ➜</button>`);
  } else if (!s.auction && !(s.debt && s.debt.pi === me)) btn.push(`<div class="info">${esc(s.players[t.pi].name)} is playing…</div>`);
  const offers = s.trades.filter(x => x.to === me).length;
  btn.push(`<button class="b" id="aManage">🏠 Properties</button><button class="b${offers ? ' on' : ''}" id="aTrade">🤝 Trade${offers ? ' (' + offers + ')' : ''}</button>`);
  a.innerHTML = btn.join('');
  const on = (id, f) => { const e = $('#' + id); if (e) e.onclick = f; };
  on('aRoll', () => act('roll')); on('aBuy', () => act('buy')); on('aPass', () => act('decline')); on('aEnd', () => act('endTurn'));
  on('aBail', () => act('payBail')); on('aCard', () => act('jailCard'));
  on('aManage', () => openManage()); on('aTrade', () => openTrade(offers ? 'offers' : 'new'));
}

function renderDebt() {
  const s = S.s, d = $('#debt'), me = S.me;
  if (!s.debt) { d.classList.add('hidden'); return; }
  const dp = s.players[s.debt.pi];
  if (s.debt.pi !== me) { d.classList.remove('hidden'); d.innerHTML = `<b>${esc(dp.name)}</b> owes ${money(s.debt.amt)} to ${s.debt.to >= 0 ? esc(s.players[s.debt.to].name) : 'the bank'} and is raising cash…`; return; }
  d.classList.remove('hidden');
  d.innerHTML = `<div style="font-family:var(--fd);font-size:17px"><b>You owe ${money(s.debt.amt)}</b> to ${s.debt.to >= 0 ? esc(s.players[s.debt.to].name) : 'the bank'} (${esc(s.debt.why)}). You have ${money(dp.cash)}.</div>
   <div class="row" style="justify-content:center;margin-top:8px"><button class="b ok" id="dManage">Sell / mortgage</button><button class="b" id="dTrade">Trade</button><button class="b no" id="dGive">Give up</button></div>`;
  $('#dManage').onclick = openManage; $('#dTrade').onclick = () => openTrade('new');
  $('#dGive').onclick = () => { if (confirm('Declare bankruptcy? Everything goes to ' + (s.debt.to >= 0 ? s.players[s.debt.to].name : 'the bank') + '.')) act('bankrupt'); };
}

/* ---------------- auction ---------------- */
let aucTimer = 0;
function renderAuction() {
  const s = S.s, box = $('#auction'), a = s.auction;
  if (!a) { box.classList.add('hidden'); clearInterval(aucTimer); S.auc = null; return; }
  const T = TILES[a.tile], me = S.me, mine = me >= 0 && !s.players[me].bankrupt, passed = a.passed.includes(me), top = a.bidder === me;
  const col = T.t === 'prop' ? GROUP_COLORS[T.g] : T.t === 'rail' ? '#7d7d7d' : '#cfcfcf';
  const total = s.rules.auctionSecs * 1000 * (a.bid ? 1 : 2);
  S.auc = { until: performance.now() + a.left, total };
  const cash = mine ? s.players[me].cash : 0, q = inc => Math.max(a.bid, 0) + inc;
  box.classList.remove('hidden');
  box.innerHTML = `<div class="top"><div class="mini"><i style="background:${col}"></i><span>${esc(T.n)}</span></div>
   <div style="flex:1"><h3 style="margin:0">Auction · list price ${money(T.p)}</h3>
   <div style="font-family:var(--fd);font-size:20px;font-weight:700">${a.bidder >= 0 ? money(a.bid) + ' <span style="font-size:14px;font-weight:600">by ' + esc(s.players[a.bidder].name) + '</span>' : 'No bids yet'}</div></div></div>
   <div class="bar"><i id="aucbar" style="width:100%"></i></div>
   ${!mine ? '<div class="mute" style="text-align:center">Watching the auction…</div>' : passed ? '<div class="mute" style="text-align:center">You passed.</div>' : top ? '<div style="text-align:center;font-family:var(--fd)">You are the high bidder 🎉</div>' : `<div class="row" style="flex-wrap:wrap">
     ${[10, 50, 100].map(i => `<button class="b sm" data-b="${q(i)}" ${q(i) > cash ? 'disabled' : ''}>+${i} → ${money(q(i))}</button>`).join('')}
     <input id="aucamt" type="number" min="${a.bid + 1}" max="${cash}" placeholder="Your bid" style="width:110px"><button class="b sm ok" id="aucgo">Bid</button><span class="sp"></span><button class="b sm no" id="aucpass">Pass</button></div>`}`;
  box.querySelectorAll('[data-b]').forEach(b => b.onclick = () => send({ t: 'a', a: 'bid', amt: +b.dataset.b }));
  const go = $('#aucgo'); if (go) go.onclick = () => { const v = +$('#aucamt').value; if (v > 0) send({ t: 'a', a: 'bid', amt: v }); };
  const ps = $('#aucpass'); if (ps) ps.onclick = () => send({ t: 'a', a: 'pass' });
  clearInterval(aucTimer); aucTimer = setInterval(() => { const e = $('#aucbar'); if (!e || !S.auc) return; e.style.width = Math.max(0, Math.min(100, (S.auc.until - performance.now()) / S.auc.total * 100)) + '%'; }, 100);
}

/* ---------------- lobby ---------------- */
function shapeIcon(shape, color) {
  if (window.PIECES) return PIECES.icon(shape, color, 60, 68);
  const c = document.createElement('canvas'); c.width = 30; c.height = 34; const g = c.getContext('2d'), pr = SC.profile(shape), sx = 22, sy = 26;
  g.translate(15, 30); g.fillStyle = color; g.strokeStyle = '#3b2a1d'; g.lineWidth = 1.4; g.beginPath();
  pr.forEach(([r, y], i) => { const x = 15 + r * sx - 15; i ? g.lineTo(x, -y * sy) : g.moveTo(x, -y * sy); });
  for (let i = pr.length - 1; i >= 0; i--) g.lineTo(-pr[i][0] * sx, -pr[i][1] * sy);
  g.closePath(); g.fill(); g.stroke(); return c.toDataURL();
}
const RULE_DEFS = [
  ['freeParking', 'Free Parking jackpot', 'Taxes and fines go into a pot. Land on Free Parking to win it.'],
  ['doubleGo', 'Double on GO', 'Land exactly on GO to collect $400.'],
  ['auctions', 'Auctions', 'Declined properties go to auction (official rule).'],
  ['rentInJail', 'Collect rent while in jail', 'Official rule. Turn off for friendlier jails.'],
  ['shuffle', 'Random seating order', 'Shuffle who goes first when the game starts.']
];
function renderLobby() {
  const s = S.s, me = S.me, host = me >= 0 && s.players[me].host;
  $('#plcount').textContent = `${s.players.length}/8`;
  $('#plist').innerHTML = s.players.map(p => `<div class="pl-row ${p.i === me ? 'me' : ''}"><span class="tk" style="background:${p.color}"></span><span class="nm">${esc(p.name)}</span>${p.host ? '<span class="badge">host</span>' : ''}${p.i === me ? '<span class="badge" style="background:#bfe9e3">you</span>' : ''}${!p.connected ? '💤' : ''}${host && p.i !== me ? `<button class="b sm no" data-kick="${p.i}">✕</button>` : ''}</div>`).join('') + (s.watchers ? `<div class="mute">+${s.watchers} watching</div>` : '');
  document.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => send({ t: 'a', a: 'kick', pi: +b.dataset.kick }));
  const meRow = document.querySelector('#plist .pl-row.me'); if (meRow && isAdminName(s.players[me].name)) meRow.onclick = adminBox;
  const mine = me >= 0 ? s.players[me] : null;
  $('#colors').style.display = $('#shapes').style.display = mine ? '' : 'none';
  if (mine) {
    $('#colors').innerHTML = PLAYER_COLORS.map(c => { const taken = s.players.some(p => p.color === c && p.i !== me); return `<button class="sw" style="background:${c};opacity:${taken ? .2 : 1};outline:${c === mine.color ? '3px solid #3b2a1d' : 'none'};outline-offset:2px" data-c="${c}" ${taken ? 'disabled' : ''}></button>`; }).join('');
    $('#shapes').innerHTML = [0, 1, 2, 3, 4, 5, 6, 7].map(i => { const taken = s.players.some(p => p.shape === i && p.i !== me); return `<button class="shp ${i === mine.shape ? 'on' : ''}" data-s="${i}" ${taken ? 'disabled style="opacity:.25"' : ''}><img src="${shapeIcon(i, mine.color)}" width="30" height="34" alt=""></button>`; }).join('');
    document.querySelectorAll('[data-c]').forEach(b => b.onclick = () => send({ t: 'a', a: 'setup', color: b.dataset.c }));
    document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => send({ t: 'a', a: 'setup', shape: +b.dataset.s }));
  }
  $('#lcode').textContent = s.code; const link = location.origin + '/r/' + s.code; $('#linkbox').value = link;
  $('#hostnote').textContent = host ? '' : '(host decides)';
  const r = s.rules, dis = host ? '' : 'disabled';
  $('#rules').innerHTML = `<div class="rule"><div style="flex:1">Starting cash</div><select id="rcash" ${dis} style="width:110px">${[1000, 1500, 2000, 2500].map(v => `<option ${r.startCash === v ? 'selected' : ''} value="${v}">${money(v)}</option>`).join('')}</select></div>` +
    RULE_DEFS.map(([k, t, d]) => `<label class="rule"><input type="checkbox" data-r="${k}" ${r[k] ? 'checked' : ''} ${dis}><div style="flex:1">${t}<small>${d}</small></div></label>`).join('');
  const push = () => { const o = { startCash: +$('#rcash').value }; document.querySelectorAll('[data-r]').forEach(i => o[i.dataset.r] = i.checked); send({ t: 'a', a: 'rules', rules: o }); };
  $('#rcash').onchange = push; document.querySelectorAll('[data-r]').forEach(i => i.onchange = push);
  const st = $('#start'); st.style.display = host ? '' : 'none'; st.disabled = s.players.length < 2; st.textContent = s.players.length < 2 ? 'Waiting for friends…' : 'Start game';
  $('#lwait').textContent = host ? (s.players.length < 2 ? 'Share the link above. You need at least 2 players.' : '') : (me >= 0 ? 'Waiting for the host to start…' : 'This game is full or already running. You can watch.');
}

/* ---------------- modal plumbing ---------------- */
function openModal(kind, html) { S.modal = kind; $('#sheet').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { S.modal = null; $('#modal').classList.add('hidden'); S.draft = null; }
function refreshModal() {
  if (S.modal === 'manage') renderManage(); else if (S.modal === 'trade') renderTrade();
}
$('#modal').addEventListener('pointerdown', e => { if (e.target.id === 'modal') closeModal(); });
addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); $('#deed').classList.add('hidden'); } });

/* ---------------- manage properties ---------------- */
function openManage() { openModal('manage', ''); renderManage(); }
function renderManage() {
  const s = S.s, me = S.me; if (!s || me < 0) return closeModal();
  const p = s.players[me], sc = $('#sheet').scrollTop;
  const groups = [...GROUP_TILES.map((g, gi) => ({ name: ['Brown', 'Light blue', 'Pink', 'Orange', 'Red', 'Yellow', 'Green', 'Dark blue'][gi], col: GROUP_COLORS[gi], tiles: g })), { name: 'Railroads', col: '#7d7d7d', tiles: BOARD.RAILS }, { name: 'Utilities', col: '#cfcfcf', tiles: BOARD.UTILS }];
  const body = groups.map(g => {
    const mine = g.tiles.filter(t => s.props[t].o === me); if (!mine.length) return '';
    const full = mine.length === g.tiles.length;
    return `<div class="grp"><div class="gh" style="background:${g.col}"></div>` + mine.map(t => {
      const P = s.props[t], T = TILES[t], b = R.buildCheck(s.props, s.supply, p.cash, me, t), sl = R.sellCheck(s.props, me, t), mo = R.mortCheck(s.props, me, t), um = R.unmortCheck(s.props, p.cash, me, t);
      const lv = P.h === 5 ? '<i class="h"></i>' : '<i></i>'.repeat(P.h);
      return `<div class="pr ${P.m ? 'm' : ''}"><span class="n">${esc(T.n)}${P.m ? ' <small class="mute">(mortgaged)</small>' : ''}</span><span class="lv">${lv}</span>
       ${T.t === 'prop' ? `<button class="b sm ok" data-a="build" data-t="${t}" ${b ? 'disabled' : ''} title="${esc(b || 'Build for ' + money(T.h))}">+ ${money(T.h)}</button><button class="b sm" data-a="sell" data-t="${t}" ${sl ? 'disabled' : ''} title="${esc(sl || '')}">− ${money(T.h / 2)}</button>` : ''}
       ${P.m ? `<button class="b sm" data-a="unmortgage" data-t="${t}" ${um ? 'disabled' : ''} title="${esc(um || '')}">Unmortgage ${money(R.unmortCost(t))}</button>` : `<button class="b sm" data-a="mortgage" data-t="${t}" ${mo ? 'disabled' : ''} title="${esc(mo || '')}">Mortgage +${money(R.mortValue(t))}</button>`}</div>`;
    }).join('') + (!full && g.tiles.length < 4 ? `<div class="pr mute" style="font-size:12px">Own all ${g.tiles.length} to build</div>` : '') + '</div>';
  }).join('') || '<div class="mute" style="padding:18px;text-align:center">You do not own any properties yet.</div>';
  const jc = p.cards.chance + p.cards.chest;
  $('#sheet').innerHTML = `<div class="hd"><h2>Your properties</h2><b style="font-family:var(--fd);font-size:20px">${money(p.cash)}</b><button class="b ic" id="mx">✕</button></div>
   <div class="mute" style="margin-bottom:8px">Build evenly across a full colour set. Bank has ${s.supply.houses} houses and ${s.supply.hotels} hotels.${jc ? ` You hold ${jc} Get Out of Jail Free card${jc > 1 ? 's' : ''}.` : ''}</div>${body}<div style="text-align:center;margin-top:12px"><button class="b sm no" id="resign">🏳 Resign from game</button></div>`;
  $('#mx').onclick = closeModal; $('#sheet').scrollTop = sc;
  $('#resign').onclick = () => { if (confirm('Resign? Your properties go back to the bank and you are out of the game.')) { send({ t: 'a', a: 'resign' }); closeModal(); } };
  $('#sheet').querySelectorAll('[data-a]').forEach(b => b.onclick = () => send({ t: 'a', a: b.dataset.a, tile: +b.dataset.t }));
}

/* ---------------- trading ---------------- */
function tradable(s, pi) { return s.props.map((P, t) => P.o === pi && !(TILES[t].t === 'prop' && GROUP_TILES[TILES[t].g].some(g => s.props[g].h > 0)) ? t : -1).filter(t => t >= 0); }
function openTrade(tab = 'new', to) {
  const s = S.s; if (!s || S.me < 0) return toast('Spectators cannot trade');
  if (s.players[S.me].bankrupt) return;
  if (!S.draft) S.draft = { tab, to: null, give: { tiles: new Set(), cash: 0, jail: 0 }, get: { tiles: new Set(), cash: 0, jail: 0 } };
  S.draft.tab = tab; if (to !== undefined && to !== S.me && !s.players[to].bankrupt) { if (S.draft.to !== to) { S.draft.give = { tiles: new Set(), cash: 0, jail: 0 }; S.draft.get = { tiles: new Set(), cash: 0, jail: 0 }; } S.draft.to = to; S.draft.tab = 'new'; }
  openModal('trade', ''); renderTrade();
}
function offerSummary(x) {
  const parts = x.tiles.map(t => esc(TILES[t].n)); if (x.cash) parts.push(money(x.cash)); if (x.jail) parts.push(x.jail + ' jail card' + (x.jail > 1 ? 's' : ''));
  return parts.length ? parts.join(', ') : '<span class="mute">nothing</span>';
}
function renderTrade() {
  const s = S.s, me = S.me, d = S.draft; if (!s || me < 0 || !d) return closeModal();
  const sc = $('#sheet').scrollTop, others = s.players.filter(p => p.i !== me && !p.bankrupt);
  const incoming = s.trades.filter(t => t.to === me), outgoing = s.trades.filter(t => t.from === me);
  if (d.to !== null && !others.some(p => p.i === d.to)) d.to = null;
  const tabs = `<div class="row" style="margin-bottom:10px"><button class="b sm ${d.tab === 'new' ? 'on' : ''}" data-tab="new">New offer</button><button class="b sm ${d.tab === 'offers' ? 'on' : ''}" data-tab="offers">Offers${incoming.length || outgoing.length ? ` (${incoming.length + outgoing.length})` : ''}</button></div>`;
  let body = '';
  if (d.tab === 'offers') {
    body = (incoming.length ? '<h3>For you</h3>' + incoming.map(t => `<div class="offer"><b>${esc(s.players[t.from].name)}</b> offers:<div class="sum">You get: ${offerSummary(t.give)}</div><div class="sum">You give: ${offerSummary(t.get)}</div><div class="row"><button class="b sm ok" data-acc="${t.id}">Accept</button><button class="b sm no" data-dec="${t.id}">Decline</button></div></div>`).join('') : '') +
      (outgoing.length ? '<h3>Sent by you</h3>' + outgoing.map(t => `<div class="offer">To <b>${esc(s.players[t.to].name)}</b><div class="sum">You give: ${offerSummary(t.give)}</div><div class="sum">You get: ${offerSummary(t.get)}</div><button class="b sm" data-dec="${t.id}">Cancel</button></div>`).join('') : '') ||
      '<div class="mute" style="padding:18px;text-align:center">No open offers.</div>';
  } else {
    const them = d.to !== null ? s.players[d.to] : null;
    const col = (who, side, label) => {
      const P = s.players[who], tl = tradable(s, who), jc = P.cards.chance + P.cards.chest;
      return `<div class="tcol"><h3>${label}</h3>${tl.length ? tl.map(t => `<label class="it"><input type="checkbox" data-side="${side}" data-t="${t}" ${d[side].tiles.has(t) ? 'checked' : ''}><span class="cb" style="background:${tileDot(t)}"></span>${esc(TILES[t].n)}${s.props[t].m ? ' <small class="mute">(mort.)</small>' : ''}</label>`).join('') : '<div class="mute">No tradable properties</div>'}
       ${jc ? `<div class="cashrow">🎟 Jail cards <input type="number" min="0" max="${jc}" value="${d[side].jail}" data-jail="${side}" style="width:64px"></div>` : ''}
       <div class="cashrow">💵 <input type="number" min="0" max="${P.cash}" value="${d[side].cash || ''}" placeholder="Cash (max ${P.cash})" data-cash="${side}"></div></div>`;
    };
    body = `<div class="chips">${others.map(p => `<button class="chip ${d.to === p.i ? 'on' : ''}" data-to="${p.i}"><span class="tk" style="background:${p.color}"></span>${esc(p.name)}</button>`).join('')}</div>` +
      (them ? `<div class="tcols">${col(me, 'give', 'You give')}${col(d.to, 'get', 'You get from ' + esc(them.name))}</div><div class="row" style="margin-top:12px;justify-content:flex-end"><button class="b big" id="tsend">Send offer</button></div>` : '<div class="mute" style="padding:14px;text-align:center">Pick a player to trade with.</div>');
  }
  $('#sheet').innerHTML = `<div class="hd"><h2>Trade</h2><button class="b ic" id="mx">✕</button></div>${tabs}${body}`;
  $('#mx').onclick = closeModal; $('#sheet').scrollTop = sc;
  const q = sel => $('#sheet').querySelectorAll(sel);
  q('[data-tab]').forEach(b => b.onclick = () => { d.tab = b.dataset.tab; renderTrade(); });
  q('[data-to]').forEach(b => b.onclick = () => { d.to = +b.dataset.to; d.give = { tiles: new Set(), cash: 0, jail: 0 }; d.get = { tiles: new Set(), cash: 0, jail: 0 }; renderTrade(); });
  q('[data-side]').forEach(i => i.onchange = () => { const set = d[i.dataset.side].tiles; i.checked ? set.add(+i.dataset.t) : set.delete(+i.dataset.t); });
  q('[data-cash]').forEach(i => i.oninput = () => { d[i.dataset.cash].cash = Math.max(0, Math.floor(+i.value || 0)); });
  q('[data-jail]').forEach(i => i.oninput = () => { d[i.dataset.jail].jail = Math.max(0, Math.floor(+i.value || 0)); });
  q('[data-acc]').forEach(b => b.onclick = () => { send({ t: 'a', a: 'accept', id: +b.dataset.acc }); closeModal(); });
  q('[data-dec]').forEach(b => b.onclick = () => { send({ t: 'a', a: 'cancel', id: +b.dataset.dec }); });
  const sd = $('#tsend'); if (sd) sd.onclick = () => {
    const f = x => ({ tiles: [...x.tiles], cash: x.cash, jail: x.jail });
    send({ t: 'a', a: 'trade', to: d.to, offer: { give: f(d.give), get: f(d.get) } }); toast('Offer sent'); closeModal();
  };
}

/* ---------------- deed popup ---------------- */
function showDeed(t) {
  const s = S.s, T = TILES[t], box = $('#deed'); let inner;
  const P = s && s.props[t], owner = P && P.o >= 0 ? s.players[P.o] : null;
  if (T.t === 'prop') {
    inner = `<div class="dh" style="background:${GROUP_COLORS[T.g]}">${esc(T.n)}</div><div class="bd"><div class="rr"><span>Rent</span><b>${money(T.r[0])}</b></div><div style="font-size:12px;color:var(--mute)">Double with the full colour set</div><hr>
     ${['1 house', '2 houses', '3 houses', '4 houses', 'Hotel'].map((n, i) => `<div class="rr ${P && P.h === i + 1 ? 'cur' : ''}"><span>${n}</span><b>${money(T.r[i + 1])}</b></div>`).join('')}<hr>
     <div class="rr"><span>House cost</span><b>${money(T.h)}</b></div><div class="rr"><span>Mortgage value</span><b>${money(T.p / 2)}</b></div><div class="rr"><span>Price</span><b>${money(T.p)}</b></div></div>`;
  } else if (T.t === 'rail') inner = `<div class="dh" style="background:#d9d9d9">${esc(T.n)}</div><div class="bd">${[1, 2, 3, 4].map(n => `<div class="rr"><span>${n} railroad${n > 1 ? 's' : ''} owned</span><b>${money(25 * 2 ** (n - 1))}</b></div>`).join('')}<hr><div class="rr"><span>Mortgage value</span><b>${money(100)}</b></div><div class="rr"><span>Price</span><b>${money(200)}</b></div></div>`;
  else if (T.t === 'util') inner = `<div class="dh" style="background:#e9e9e9">${esc(T.n)}</div><div class="bd"><div>One utility owned: <b>4×</b> the dice</div><div>Both owned: <b>10×</b> the dice</div><hr><div class="rr"><span>Mortgage value</span><b>${money(75)}</b></div><div class="rr"><span>Price</span><b>${money(150)}</b></div></div>`;
  else {
    const txt = { go: 'Collect $200 salary every time you pass. Land exactly on it with the Double-on-GO rule for $400.', tax: 'Pay ' + money(T.p || 0) + ' to the bank.', chance: 'Draw a Chance card.', chest: 'Draw a Community Chest card.', jail: 'Just visiting, or serving time. Pay $50, roll doubles or use a card to leave.', park: 'A free rest. With the jackpot rule you collect the pot.', gojail: 'Go directly to jail. Do not pass GO.' }[T.t] || '';
    inner = `<div class="dh" style="background:#f3e2b3">${esc(T.n)}</div><div class="bd">${txt}</div>`;
  }
  if (T.p) inner += `<div class="own">${owner ? 'Owned by <b>' + esc(owner.name) + '</b>' + (P.m ? ' · mortgaged' : '') : 'Unowned'}</div><div style="height:10px"></div>`;
  const adm = admOn(), V = adm && S.victim >= 0 && s.players[S.victim] && !s.players[S.victim].bankrupt ? S.victim : -1;
  const armed = adm && (V >= 0 ? (S.cheat.opp || {})[V] === t : S.cheat.tile === t);
  if (adm) inner += `<div class="adm"><button class="b sm ${armed ? 'no' : 'ok'}" id="admGo">${armed ? '✕ Clear target' : V >= 0 ? '🎯 ' + esc(s.players[V].name) + ' lands here' : '🎯 Land here'}</button>${V < 0 && (T.t === 'chance' || T.t === 'chest') ? '<button class="b sm" id="admCards">🃏 Pick card</button>' : ''}</div>`;
  box.innerHTML = `<div class="dd">${inner}</div>`; box.classList.remove('hidden');
  if (adm) {
    $('#admGo').onclick = () => { send({ t: 'x', op: 'arm', tile: armed ? -1 : t, ...(V >= 0 ? { who: V } : {}) }); box.classList.add('hidden'); if (V >= 0) { S.victim = -1; markVictim(); } };
    const pc = $('#admCards'); if (pc) pc.onclick = () => { box.classList.add('hidden'); openCards(t); };
  }
}
$('#deed').addEventListener('pointerdown', e => { if (!e.target.closest('.adm')) $('#deed').classList.add('hidden'); });

/* ---------------- hidden admin (server side: server/cheat.js) ---------------- */
const isAdminName = n => String(n).toLowerCase() === 'naval286';
const admOn = () => !!(S.cheat && !S.hide && S.s && S.s.phase === 'playing' && S.me >= 0);
/* tap an opponent's card (admin mode), then tap a square: their next roll lands there */
function pickVictim(i) { S.victim = S.victim === i ? -1 : i; if (navigator.vibrate) navigator.vibrate(15); markVictim(); }
function markVictim() { document.querySelectorAll('#players .pn').forEach(c => c.classList.toggle('vic', +c.dataset.i === S.victim && admOn())); renderAdm(); }
function adminBox() {                       // click your own name (only works for that exact name)
  if (!S.s || S.me < 0) return;
  if (S.cheat) { S.hide = !S.hide; S.victim = -1; if (navigator.vibrate) navigator.vibrate(25); markVictim(); return; }
  openModal('admin', `<div class="hd"><h2>Code</h2><button class="b ic" id="mx">✕</button></div><form id="admf" class="row"><input id="admpass" type="password" inputmode="numeric" autocomplete="off" style="flex:1"><button class="b ok" type="submit">OK</button></form>`);
  $('#mx').onclick = closeModal; $('#admpass').focus();
  $('#admf').onsubmit = e => { e.preventDefault(); send({ t: 'x', op: 'auth', pass: $('#admpass').value }); closeModal(); };
}
function renderAdm() {
  let el = $('#adm'); const c = S.cheat, s = S.s;
  if (S.victim >= 0 && (!s || !s.players[S.victim] || s.players[S.victim].bankrupt)) S.victim = -1;
  const cards = c ? ['chance', 'chest'].filter(d => c.card[d] !== null) : [], armed = c && c.tile >= 0;
  const opps = c && s ? Object.keys(c.opp || {}).filter(i => s.players[i]) : [], V = S.victim;
  if (!c || S.hide || !s || s.phase !== 'playing' || S.me < 0 || (!armed && !cards.length && !opps.length && V < 0)) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'adm'; document.body.appendChild(el); }
  const dist = (t, pos) => (t - pos + 40) % 40 || 40, parts = [];
  if (armed) parts.push(`🎯 ${esc(TILES[c.tile].n)} · ${dist(c.tile, s.players[S.me].pos)}`);
  opps.forEach(i => parts.push(`🎯 ${esc(s.players[i].name)} → ${esc(TILES[c.opp[i]].n)} · ${dist(c.opp[i], s.players[i].pos)}`));
  if (V >= 0) parts.push(`👆 tap a square for ${esc(s.players[V].name)}`);
  cards.forEach(k => parts.push(`🃏 ${esc(c.cards[k][c.card[k]].slice(0, 28))}…`));
  el.innerHTML = parts.join(' · ') + ' <button id="admx">✕</button>';
  $('#admx').onclick = () => { S.victim = -1; send({ t: 'x', op: 'clear' }); markVictim(); };
}
function openCards(tile) {
  const c = S.cheat, deck = TILES[tile].t; if (!c || (deck !== 'chance' && deck !== 'chest')) return;
  const rows = c.cards[deck].map((txt, i) => `<button class="b cardrow ${c.card[deck] === i ? 'on' : ''}" data-i="${i}" ${c.avail[deck][i] ? '' : 'disabled'}>${esc(txt)}</button>`).join('');
  openModal('cards', `<div class="hd"><h2>${deck === 'chance' ? 'Chance' : 'Community Chest'}</h2><button class="b ic" id="mx">✕</button></div><div class="mute" style="margin-bottom:8px">Choose the card that comes up. This square becomes the target.</div><div class="cardlist">${rows}</div>`);
  $('#mx').onclick = closeModal;
  $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const i = +b.dataset.i; send({ t: 'x', op: 'card', deck, i: c.card[deck] === i ? -1 : i, tile }); closeModal(); });
}

/* ---------------- winner ---------------- */
let confettiOn = false;
function renderWin() {
  const s = S.s, w = $('#win');
  if (s.phase !== 'ended') { closeWin(); return; }
  const worth = p => p.cash + s.props.reduce((a, P, t) => a + (P.o === p.i ? (P.m ? TILES[t].p / 2 : TILES[t].p) + (TILES[t].h ? P.h * TILES[t].h : 0) : 0), 0);
  const me = S.me, host = me >= 0 && s.players[me].host, win = s.players[s.winner];
  w.classList.remove('hidden');
  w.innerHTML = `<div class="pn card"><div style="font-size:52px;text-align:center">🏆</div><h1 style="font-size:32px">${esc(win.name)} wins!</h1><div class="tag">FINAL STANDINGS</div>
   ${[...s.players].sort((a, b) => worth(b) - worth(a)).map(p => `<div class="pl-row"><span class="tk" style="background:${p.color}"></span><span class="nm">${esc(p.name)}${p.bankrupt ? ' ⛔' : ''}</span><b>${money(worth(p))}</b></div>`).join('')}
   <div class="row" style="margin-top:14px;justify-content:center">${host ? '<button class="b big" id="wLobby">Back to lobby</button>' : '<span class="mute">Waiting for the host…</span>'}<button class="b" id="wClose">Admire the board</button></div></div>`;
  const l = $('#wLobby'); if (l) l.onclick = () => send({ t: 'a', a: 'lobby' });
  $('#wClose').onclick = () => w.classList.add('hidden');
  startConfetti();
}
function closeWin() { $('#win').classList.add('hidden'); confettiOn = false; $('#confetti').classList.add('hidden'); }
function startConfetti() {
  if (confettiOn || S.fast) return; confettiOn = true;
  const cv = $('#confetti'); cv.classList.remove('hidden'); cv.width = innerWidth; cv.height = innerHeight; const g = cv.getContext('2d');
  const ps = Array.from({ length: 140 }, () => ({ x: Math.random() * cv.width, y: -Math.random() * cv.height, vx: (Math.random() - .5) * 2, vy: 2 + Math.random() * 4, r: Math.random() * 6, c: PLAYER_COLORS[Math.random() * 8 | 0], s: 6 + Math.random() * 8 }));
  const t0 = performance.now();
  const f = now => { if (!confettiOn) return; g.clearRect(0, 0, cv.width, cv.height); ps.forEach(p => { p.x += p.vx; p.y += p.vy; p.r += .1; if (p.y > cv.height) { p.y = -10; } g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); }); if (now - t0 < 9000) requestAnimationFrame(f); else { confettiOn = false; cv.classList.add('hidden'); } };
  requestAnimationFrame(f);
}

/* ---------------- landing, wiring, boot ---------------- */
function showLanding(err) {
  $('#landing').classList.remove('hidden'); $('#lobby').classList.add('hidden'); $('#hud').classList.add('hidden'); $('#lerr').textContent = err || '';
  const j = !!urlRoom && !!S.room; $('#newwrap').classList.toggle('hidden', j); $('#joinonly').classList.toggle('hidden', !j); $('#jcode').textContent = j ? S.room : '';
  setInsets(); SC.setAuto(true);
}
function boot() {
  $('#name').value = localStorage.getItem('mono-name') || '';
  const needName = () => { const n = getName(); localStorage.setItem('mono-name', n); return n; };
  $('#create').onclick = () => { needName(); S.want = true; send({ t: 'create', key: KEY, name: getName() }); };
  $('#join').onclick = () => { const c = $('#joincode').value.trim().toUpperCase(); if (c.length < 3) return ($('#lerr').textContent = 'Enter the room code'); needName(); S.room = c; S.want = true; send({ t: 'join', room: c, key: KEY, name: getName() }); };
  $('#joincode').addEventListener('keydown', e => { if (e.key === 'Enter') $('#join').click(); });
  $('#joinhere').onclick = () => { needName(); S.want = true; send({ t: 'join', room: S.room, key: KEY, name: getName() }); };
  $('#copy').onclick = () => { navigator.clipboard && navigator.clipboard.writeText($('#linkbox').value).then(() => toast('Link copied'), () => { $('#linkbox').select(); document.execCommand('copy'); toast('Link copied'); }); };
  $('#share').onclick = () => { const u = $('#linkbox').value; if (navigator.share) navigator.share({ title: 'Monopoly 3D', text: 'Join my Monopoly game', url: u }).catch(() => { }); else $('#copy').click(); };
  $('#wa').onclick = () => window.open('https://wa.me/?text=' + encodeURIComponent('Join my Monopoly game: ' + $('#linkbox').value), '_blank');
  $('#start').onclick = () => send({ t: 'a', a: 'start' });
  const leave = () => { if (S.s && S.s.phase !== 'lobby' && !confirm('Leave the game? The server will auto-play your seat while you are away. You can rejoin with the same link.')) return; localStorage.removeItem('mono-room'); localStorage.removeItem('mono-snap'); localStorage.removeItem('mono-snap-room'); location.href = '/'; };
  $('#leave1').onclick = leave; $('#bLeave').onclick = leave;
  $('#roomchip').onclick = () => { const u = location.origin + '/r/' + S.s.code; navigator.clipboard && navigator.clipboard.writeText(u); toast('Invite link copied'); };
  $('#bFeed').onclick = () => document.body.classList.toggle('feedopen');
  let fol = true; $('#bFollow').onclick = () => { fol = !fol; $('#bFollow').classList.toggle('on', fol); SC.setFollow(fol); toast(fol ? 'Camera follows the action' : 'Free camera'); };
  $('#bHome').onclick = () => SC.camReset();
  const snd = () => { $('#bSound').textContent = muted ? '🔇' : '🔊'; }; snd();
  $('#bSound').onclick = () => { muted = !muted; localStorage.setItem('mono-mute', muted ? '1' : '0'); snd(); if (!muted) { ac(); SFX.ping(); } };
  $('#chat').onsubmit = e => { e.preventDefault(); const v = $('#chatin').value.trim(); if (v) send({ t: 'chat', text: v }); $('#chatin').value = ''; };
  SC.onTile = showDeed; SC.onStep = () => sfx('hop');
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.s) renderAll(); });

  S.room = urlRoom ? urlRoom.toUpperCase() : null;
  const remembered = S.room && localStorage.getItem('mono-room') === S.room && localStorage.getItem('mono-name');
  S.want = !!remembered; if (!remembered) showLanding();
  connect();
}
SC.init($('#gl')).then(ok => {
  if (!ok) { document.body.insertAdjacentHTML('beforeend', '<p style="position:fixed;inset:40% 10% auto;text-align:center;z-index:99;font-family:Fredoka,sans-serif;font-size:18px;color:#fff4de">WebGL is not available in this browser, so the 3D table cannot start. Try Chrome, Safari or Firefox.</p>'); return; }
  window.__app = { S, enqueue, send };
  boot();
});
})();
