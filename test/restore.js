'use strict';
/* Server restart mid-game: clients hold sealed snapshots, send them back, the room returns identical. */
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');
const PORT = 3114, URL = 'ws://127.0.0.1:' + PORT + '/ws';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let child = null;
async function boot() {
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('server did not start')), 8000); child.stdout.on('data', d => { if (/Monopoly server/.test(d)) { clearTimeout(t); res(); } }); });
}
async function stop() { if (!child) return; const c = child; child = null; await new Promise(r => { c.once('exit', r); c.kill(); }); }
function client(key, name) {
  const c = { key, name, msgs: [], last: null, snap: null, you: -1 };
  c.ws = new WebSocket(URL);
  c.ws.on('message', b => { const m = JSON.parse(b); c.msgs.push(m); if (m.t === 'u') { c.last = m.s; c.you = m.you; } if (m.t === 'snap') c.snap = m.blob; });
  c.open = new Promise(r => c.ws.on('open', r));
  c.send = o => c.ws.send(JSON.stringify(o));
  c.wait = async (pred, ms = 6000) => { const t0 = Date.now(); for (;;) { const m = c.msgs.find(pred); if (m) return m; if (Date.now() - t0 > ms) throw new Error('timeout waiting for message'); await sleep(40); } };
  c.clear = () => { c.msgs.length = 0; };
  return c;
}
const fp = s => JSON.stringify({ ph: s.phase, rules: s.rules, supply: s.supply, pool: s.pool, turn: [s.turn.pi, s.turn.phase], players: s.players.map(p => [p.name, p.cash, p.pos, p.jail, p.color, p.shape, p.bankrupt]), props: s.props });
function ok(c, msg) { if (!c) { console.error('FAIL:', msg); process.exitCode = 1; throw new Error(msg); } console.log('ok  ', msg); }

(async () => {
  await boot();
  const A = client('keyAAAAAAAAAA', 'Alice'), B = client('keyBBBBBBBBBB', 'Bob');
  await A.open; await B.open;
  A.send({ t: 'create', key: A.key, name: A.name });
  const code = (await A.wait(m => m.t === 'created')).code;
  B.send({ t: 'join', room: code, key: B.key, name: B.name });
  await B.wait(m => m.t === 'u' && m.s.players.length === 2);
  A.send({ t: 'a', a: 'start' });
  await A.wait(m => m.t === 'u' && m.s.phase === 'playing');
  /* play one roll (+ settle whatever it landed on) so there is real state to lose */
  await sleep(300);
  const mover = A.last.turn.pi === A.you ? A : B;
  mover.send({ t: 'a', a: 'roll' });
  await sleep(1200);
  const pend = mover.last.turn.phase;
  if (pend === 'buy') mover.send({ t: 'a', a: 'buy' });
  await sleep(3400);                      // let the periodic snapshot go out
  ok(A.snap && B.snap, 'both clients received a sealed snapshot');
  ok(!/keyAAAA|keyBBBB|Alice/.test(Buffer.from(A.snap, 'base64').toString('latin1')), 'snapshot does not expose player keys or names');
  const before = fp(A.last), blobA = A.snap, blobB = B.snap;
  ok(JSON.parse(before).players.some(p => p[2] !== 0), 'captured real in-progress state (someone has moved)');

  await stop(); A.ws.terminate(); B.ws.terminate();
  await boot();                           // fresh process: all rooms gone

  const A2 = client(A.key, A.name); await A2.open;
  A2.send({ t: 'join', room: code, key: A.key, name: A.name });
  await A2.wait(m => m.t === 'nope');
  ok(true, 'restarted server reports the room as gone');
  A2.send({ t: 'restore', room: code, key: A.key, name: A.name, blob: blobA });
  const u = await A2.wait(m => m.t === 'u');
  ok(u.s.code === code, 'room came back under the same code');
  ok(fp(u.s) === before, 'players, cash, positions, properties, turn all identical after restore');
  ok(u.you === A.you, 'restoring player got their own seat back');

  const B2 = client(B.key, B.name); await B2.open;
  B2.send({ t: 'join', room: code, key: B.key, name: B.name });
  const ub = await B2.wait(m => m.t === 'u' || m.t === 'nope');
  ok(ub.t === 'u' && ub.you === B.you, 'second player simply rejoins the restored room');
  B2.send({ t: 'restore', room: code, key: B.key, name: B.name, blob: blobB });   // late restore must not clobber the live room
  await sleep(300);
  ok(fp(A2.last) === before, 'late duplicate restore does not clobber the live room');

  /* the restored game keeps working: drive a few turns, expect the turn to pass on and no errors */
  const startTurn = A2.last.turn.pi; let advanced = false, errs = 0;
  for (let i = 0; i < 14 && !advanced; i++) {
    await sleep(900);
    const s = A2.last, mv = s.turn.pi === A2.you ? A2 : B2, ph = s.turn.phase;
    mv.clear(); if (process.env.DBG) console.log('step', i, 'phase', ph, 'turn', s.turn.pi, 'auction', !!s.auction);
    if (s.auction) { A2.send({ t: 'a', a: 'pass' }); B2.send({ t: 'a', a: 'pass' }); }
    else if (ph === 'roll') mv.send({ t: 'a', a: 'roll' });
    else if (ph === 'buy') mv.send({ t: 'a', a: 'decline' });
    else mv.send({ t: 'a', a: 'endTurn' });
    await sleep(300);
    errs += mv.msgs.filter(m => m.t === 'err').length; if (process.env.DBG) console.log('   errs', mv.msgs.filter(m => m.t === 'err').map(m => m.m));
    if (A2.last.turn.pi !== startTurn) advanced = true;
  }
  ok(advanced, 'restored game plays on: turn passed to the next player');
  ok(A2.last.players.every(p => p.cash >= 0 || p.bankrupt), 'no negative cash after restore');

  /* refusals */
  await stop(); A2.ws.terminate(); B2.ws.terminate(); await boot();
  const bad = async (what, o) => { const c = client(o.key || 'keyZZZZZZZZZZ', 'x'); await c.open; c.send({ t: 'restore', room: code, name: 'x', blob: blobA, ...o }); const m = await c.wait(m => m.t === 'nope' || m.t === 'u'); ok(m.t === 'nope', what); c.ws.terminate(); };
  const flip = blobA.slice(0, 40) + (blobA[40] === 'A' ? 'B' : 'A') + blobA.slice(41);
  await bad('tampered snapshot is refused', { key: A.key, blob: flip });
  await bad('garbage snapshot is refused', { key: A.key, blob: 'AAAA' });
  await bad('a stranger (not seated in that game) cannot revive it', { key: 'keyStranger1' });
  await bad('snapshot for a different room code is refused', { key: A.key, room: 'ZZZZZ' });
  await stop();
  if (!process.exitCode) console.log('RESTORE TESTS PASSED');
})().catch(async e => { console.error('ERROR', e.message); process.exitCode = 1; await stop(); });
