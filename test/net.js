'use strict';
/* Boots the server, connects 3 websocket clients, plays through lobby -> turns -> reconnect. */
const { spawn } = require('child_process');
const WebSocket = require('ws');
const assert = require('assert');
const PORT = 3111;
const srv = spawn('node', ['server/server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
function client(name, key) {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const c = { ws, name, key, last: null, evs: [], errs: [], you: -1 };
  ws.on('message', b => { const m = JSON.parse(b); if (m.t === 'u') { c.last = m.s; c.you = m.you; c.evs.push(...m.ev); } else if (m.t === 'err') c.errs.push(m.m); else c.msg = m; });
  c.send = o => ws.send(JSON.stringify(o));
  c.act = (a, x) => c.send({ t: 'a', a, ...x });
  c.open = new Promise(r => ws.on('open', r));
  return c;
}
(async () => {
  try {
    await sleep(700);
    const a = client('Naval', 'keyAAAAAAAA1'), b = client('Meera', 'keyBBBBBBBB2'), c = client('Aarav', 'keyCCCCCCCC3');
    await Promise.all([a.open, b.open, c.open]);
    a.send({ t: 'create', key: a.key, name: a.name }); await sleep(200);
    const code = a.msg.code; assert.match(code, /^[A-Z2-9]{5}$/); console.log('room', code);
    b.send({ t: 'join', room: code, key: b.key, name: b.name }); c.send({ t: 'join', room: code, key: c.key, name: c.name }); await sleep(200);
    assert.equal(a.last.players.length, 3); assert.ok(a.last.players[0].host);
    b.act('start'); await sleep(100); assert.ok(b.errs.pop().includes('host'));
    a.act('rules', { rules: { freeParking: true, startCash: 2000 } }); await sleep(100); assert.equal(c.last.rules.freeParking, true);
    b.act('setup', { color: '#ffffff', shape: 3 }); await sleep(100);
    a.act('start'); await sleep(200);
    assert.equal(a.last.phase, 'playing'); assert.equal(a.last.players[0].cash, 2000);
    const mover = [a, b, c].find(x => x.you === a.last.turn.pi);
    console.log('first mover', mover.name);
    const other = [a, b, c].find(x => x !== mover);
    other.act('roll'); await sleep(100); assert.ok(other.errs.pop().includes('Not your turn'));
    mover.evs.length = 0; mover.act('roll'); await sleep(200);
    const evs = mover.evs; assert.ok(evs.find(e => e.t === 'dice'), 'dice event'); assert.ok(evs.find(e => e.t === 'move'), 'move event');
    // everyone got same events
    assert.equal(JSON.stringify(a.evs.filter(e => e.t === 'dice')), JSON.stringify(c.evs.filter(e => e.t === 'dice')));
    // spectator
    const w = client('Watcher', 'keyWWWWWWWW4'); await w.open; w.send({ t: 'join', room: code, key: w.key, name: 'W' }); await sleep(200);
    assert.equal(w.you, -1); assert.equal(w.last.players.length, 3);
    // reconnect: drop b, rejoin with same key
    b.ws.close(); await sleep(250); assert.equal(a.last.players.find(p => p.name === 'Meera').connected, false);
    const b2 = client('Meera', b.key); await b2.open; b2.send({ t: 'join', room: code, key: b.key, name: 'Meera' }); await sleep(250);
    assert.ok(b2.you >= 0); assert.equal(a.last.players.find(p => p.name === 'Meera').connected, true);
    // bad room, bad json
    const z = client('Z', 'keyZZZZZZZZ5'); await z.open; z.send({ t: 'join', room: 'NOPE1', key: z.key }); await sleep(150); assert.equal(z.msg.t, 'nope');
    z.ws.send('{{{{'); await sleep(50);
    // chat + cheat hook is inert
    let chat; a.ws.on('message', m => { const j = JSON.parse(m); if (j.t === 'chat') chat = j; }); c.send({ t: 'chat', text: 'hello <b>' }); await sleep(150); assert.equal(chat.text, 'hello b');
    a.send({ t: 'x', cmd: 'anything' }); await sleep(100);
    // http
    const res = await fetch(`http://localhost:${PORT}/r/${code}`); assert.equal(res.status, 200, '/r/CODE serves index.html'); assert.match(await res.text(), /<canvas/);
    console.log('NET TESTS PASSED');
  } catch (e) { console.error('FAIL', e); process.exitCode = 1; }
  srv.kill(); process.exit();
})();
