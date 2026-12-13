'use strict';
/* End-to-end cheat test over real websockets: auth, leak check, steered roll, forced card, lockout. */
const { spawn } = require('child_process');
const WebSocket = require('ws');
const assert = require('assert');
const { TILES } = require('../shared/board.js');
const { CHANCE } = require('../server/engine.js');
const PORT = 3113, PASS = '0105';
const srv = spawn('node', ['server/server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
function client(name, key) {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const c = { ws, name, key, last: null, evs: [], errs: [], you: -1, cheat: undefined, raw: [], xs: [] };
  ws.on('message', b => {
    const txt = b.toString(); c.raw.push(txt); const m = JSON.parse(txt);
    if (m.t === 'u') { c.last = m.s; c.you = m.you; c.evs.push(...m.ev); if ('cheat' in m) c.cheat = m.cheat; }
    else if (m.t === 'err') c.errs.push(m.m); else if (m.t === 'x') c.xs.push(m); else c.msg = m;
  });
  c.send = o => ws.send(JSON.stringify(o));
  c.act = (a, x) => c.send({ t: 'a', a, ...x });
  c.x = o => c.send({ t: 'x', ...o });
  c.open = new Promise(r => ws.on('open', r));
  return c;
}
(async () => {
  try {
    await sleep(700);
    const A = client('naval286', 'keyAAAAAAAA1'), B = client('Meera', 'keyBBBBBBBB2');
    await Promise.all([A.open, B.open]);
    A.send({ t: 'create', key: A.key, name: A.name }); await sleep(200);
    const code = A.msg.code;
    B.send({ t: 'join', room: code, key: B.key, name: B.name }); await sleep(200);
    A.act('rules', { rules: { auctions: false } }); await sleep(100);
    A.act('start'); await sleep(250);
    const me = A.you, other = B;
    const playTurn = async c => {            // plain turn for client c: roll, decline buys, end
      for (let i = 0; i < 12 && A.last.turn.pi === c.you; i++) {
        const t = A.last.turn;
        if (t.phase === 'roll') c.act('roll'); else if (t.phase === 'buy') c.act('decline'); else if (t.phase === 'end') c.act('endTurn');
        await sleep(90);
      }
    };
    const untilTurn = async c => { for (let i = 0; i < 40 && A.last.turn.pi !== c.you; i++) { await playTurn(A.last.turn.pi === A.you ? A : B); } assert.equal(A.last.turn.pi, c.you); };

    /* non-admin can't arm, gets no cheat data */
    B.x({ op: 'arm', tile: 5 }); B.x({ op: 'card', deck: 'chance', i: 1 }); await sleep(150);
    assert.strictEqual(B.cheat, undefined); assert.strictEqual(A.cheat, undefined);

    /* right code but the wrong name -> refused */
    B.x({ op: 'auth', pass: PASS }); await sleep(150);
    assert.equal(B.xs.at(-1).ok, false); assert.strictEqual(B.cheat, undefined);

    /* wrong key -> refused, still nothing */
    A.x({ op: 'auth', pass: 'nope' }); await sleep(150);
    assert.equal(A.xs.at(-1).ok, false); assert.strictEqual(A.cheat, undefined);

    /* right key */
    A.x({ op: 'auth', pass: PASS }); await sleep(250);
    assert.equal(A.xs.at(-1).ok, true);
    assert.ok(A.cheat && A.cheat.tile === -1 && A.cheat.cards.chance.length === 16 && A.cheat.avail.chance.length === 16, 'admin payload');
    console.log('auth ok');

    /* steer to a plain tile 5..11 squares ahead */
    await untilTurn(A);
    let pos = A.last.players[me].pos, tgt = -1;
    for (let d = 5; d <= 11; d++) { const T = TILES[(pos + d) % 40]; if (['prop', 'rail', 'util', 'tax'].includes(T.t)) { tgt = (pos + d) % 40; break; } }
    assert.ok(tgt >= 0);
    A.x({ op: 'arm', tile: tgt }); await sleep(150); assert.equal(A.cheat.tile, tgt);
    A.evs.length = 0; B.evs.length = 0;
    A.act('roll'); await sleep(250);
    assert.equal(A.last.players[me].pos, tgt, `steered to ${tgt} (${TILES[tgt].n})`);
    const dA = A.evs.find(e => e.t === 'dice'), dB = B.evs.find(e => e.t === 'dice');
    assert.equal(JSON.stringify(dA), JSON.stringify(dB), 'other player sees the same ordinary dice event');
    assert.ok(!B.evs.some(e => e.t === 'log' && /cheat|rig|admin/i.test(e.text)), 'no tell-tale logs');
    assert.equal(A.cheat.tile, -1, 'target cleared after landing');
    console.log('steered roll ok ->', TILES[tgt].n, 'dice', dA.v);

    /* force a Chance card: Boardwalk (#13) */
    while (A.last.turn.pi === me) await playTurn(A);
    let found = -1;
    for (let tries = 0; tries < 60 && found < 0; tries++) {
      await untilTurn(A); await sleep(60);
      if (A.last.players[me].jail || A.last.turn.phase !== 'roll') { await playTurn(A); continue; }
      pos = A.last.players[me].pos;
      for (const ct of [7, 22, 36]) { const d = (ct - pos + 40) % 40; if (d >= 2 && d <= 12) found = ct; }
      if (found < 0) await playTurn(A);
    }
    assert.ok(found >= 0, 'a Chance tile within reach');
    A.x({ op: 'card', deck: 'chance', i: 13, tile: found }); await sleep(150);
    assert.equal(A.cheat.card.chance, 13); assert.equal(A.cheat.tile, found);
    A.evs.length = 0; B.evs.length = 0; A.act('roll'); await sleep(300);
    const cardEv = A.evs.find(e => e.t === 'card');
    assert.ok(cardEv && cardEv.text === CHANCE[13].text, 'forced card: ' + (cardEv && cardEv.text));
    assert.equal(JSON.stringify(B.evs.find(e => e.t === 'card')), JSON.stringify(cardEv), 'other sees normal card event');
    assert.equal(A.cheat.card.chance, null, 'card pick consumed');
    console.log('forced card ok ->', cardEv.text);

    /* brute force: 5 wrong codes lock the player out even for the right code */
    for (let i = 0; i < 5; i++) A.x({ op: 'auth', pass: 'guess' + i });
    await sleep(150); A.x({ op: 'auth', pass: PASS }); await sleep(150);
    assert.equal(A.xs.at(-1).ok, false, 'locked out');

    /* leak scan: nothing cheat-related ever reached the other player */
    assert.ok(!B.raw.some(r => /"cheat"|avail|"op":"auth"/.test(r) && !/"t":"x"/.test(r)), 'no cheat data in B traffic');
    assert.ok(!B.raw.some(r => r.includes('"cheat"')), 'B never received a cheat field');

    /* reconnect keeps admin */
    A.ws.close(); await sleep(200);
    const A2 = client('naval286', A.key); await A2.open; A2.send({ t: 'join', room: code, key: A.key, name: 'naval286' }); await sleep(300);
    assert.ok(A2.cheat && Array.isArray(A2.cheat.avail.chance), 'admin survives reconnect');
    console.log('CHEAT NET TESTS PASSED');
  } catch (e) { console.error('FAIL', e); process.exitCode = 1; }
  srv.kill(); setTimeout(() => process.exit(), 100);
})();
