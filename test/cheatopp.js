'use strict';
/* Admin "steer an opponent" over real websockets: only the admin can set it, the victim's next rolls land exactly on the chosen square,
   far squares are reached across rolls without jail, nothing leaks to the victim, clear works. */
const { spawn } = require('child_process');
const WebSocket = require('ws');
const assert = require('assert');
const { TILES } = require('../shared/board.js');
const PORT = 3116, PASS = '0105';
const srv = spawn('node', ['server/server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
function client(name, key) {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const c = { ws, name, key, last: null, evs: [], you: -1, cheat: undefined, raw: [], xs: [] };
  ws.on('message', b => {
    const txt = b.toString(); c.raw.push(txt); const m = JSON.parse(txt);
    if (m.t === 'u') { c.last = m.s; c.you = m.you; c.evs.push(...m.ev); if ('cheat' in m) c.cheat = m.cheat; }
    else if (m.t === 'x') c.xs.push(m); else c.msg = m;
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
    const A = client('naval286', 'keyAAAAAAAA1'), B = client('Meera', 'keyBBBBBBBB2'), C = client('Rohan', 'keyCCCCCCCC3');
    await Promise.all([A.open, B.open, C.open]);
    A.send({ t: 'create', key: A.key, name: A.name }); await sleep(200);
    const code = A.msg.code;
    B.send({ t: 'join', room: code, key: B.key, name: B.name }); await sleep(150);
    C.send({ t: 'join', room: code, key: C.key, name: C.name }); await sleep(150);
    A.act('rules', { rules: { auctions: false, random: false } }); await sleep(100);
    A.act('start'); await sleep(250);
    const byIdx = { [A.you]: A, [B.you]: B, [C.you]: C };
    const st = () => A.last, turnPi = () => st().turn.pi;
    const playTurn = async c => {
      for (let i = 0; i < 14 && turnPi() === c.you; i++) {
        const t = st().turn;
        if (t.phase === 'roll') c.act('roll'); else if (t.phase === 'buy') c.act('decline'); else if (t.phase === 'end') c.act('endTurn');
        await sleep(80);
      }
    };
    const untilTurn = async idx => { for (let i = 0; i < 60 && turnPi() !== idx; i++) await playTurn(byIdx[turnPi()]); assert.equal(turnPi(), idx); };
    A.x({ op: 'auth', pass: PASS }); await sleep(250);
    assert.ok(A.cheat && JSON.stringify(A.cheat.opp) === '{}', 'admin payload has empty opp');

    /* a non-admin cannot steer anyone and sees nothing */
    await untilTurn(A.you);
    B.x({ op: 'arm', tile: 9, who: C.you }); await sleep(150);
    assert.strictEqual(B.cheat, undefined); assert.deepEqual(A.cheat.opp, {});

    /* invalid targets are ignored without breaking anything */
    A.x({ op: 'arm', tile: 9, who: 99 }); A.x({ op: 'arm', tile: 9, who: 'x' }); A.x({ op: 'arm', tile: 77, who: B.you }); await sleep(150);
    assert.deepEqual(A.cheat.opp, {}); assert.equal(A.cheat.tile, -1);

    /* near square: B's next roll lands on it exactly */
    await untilTurn(B.you);
    let pos = st().players[B.you].pos, tgt = -1;
    for (let d = 5; d <= 11; d++) { const T = TILES[(pos + d) % 40]; if (['prop', 'rail', 'util', 'tax'].includes(T.t)) { tgt = (pos + d) % 40; break; } }
    assert.ok(tgt >= 0);
    A.x({ op: 'arm', tile: tgt, who: B.you }); await sleep(150);
    assert.equal(A.cheat.opp[B.you], tgt, 'armed for opponent');
    assert.strictEqual(B.cheat, undefined, 'victim never receives cheat data');
    assert.ok(!B.raw.some(r => /"opp"|"cheat"/.test(r)), 'no cheat fields on the wire to the victim');
    A.evs.length = 0; B.evs.length = 0;
    B.act('roll'); await sleep(300);
    assert.equal(st().players[B.you].pos, tgt, `victim steered to ${tgt} (${TILES[tgt].n})`);
    const dA = A.evs.find(e => e.t === 'dice'), dB = B.evs.find(e => e.t === 'dice');
    assert.equal(JSON.stringify(dA), JSON.stringify(dB));
    assert.deepEqual(A.cheat.opp, {}, 'target cleared after landing');
    console.log('opponent steered ->', TILES[tgt].n, 'dice', dA.v);

    /* own steering and opponent steering at the same time */
    await playTurn(B);
    await untilTurn(A.you);
    const pa = st().players[A.you].pos, pc = st().players[C.you].pos;
    let ta = -1, tc = -1;
    for (let d = 4; d <= 11; d++) { const T = TILES[(pa + d) % 40]; if (['prop', 'rail', 'util'].includes(T.t)) { ta = (pa + d) % 40; break; } }
    for (let d = 6; d <= 11; d++) { const T = TILES[(pc + d) % 40]; if (['prop', 'rail', 'util'].includes(T.t)) { tc = (pc + d) % 40; break; } }
    A.x({ op: 'arm', tile: ta }); A.x({ op: 'arm', tile: tc, who: C.you }); await sleep(150);
    assert.equal(A.cheat.tile, ta); assert.equal(A.cheat.opp[C.you], tc);
    A.act('roll'); await sleep(300);
    assert.equal(st().players[A.you].pos, ta, 'admin own target still works');
    assert.equal(A.cheat.opp[C.you], tc, 'opponent target survives the admin turn');
    await playTurn(A);
    await untilTurn(C.you);
    C.act('roll'); await sleep(300);
    assert.equal(st().players[C.you].pos, tc, 'second opponent steered');
    console.log('own + opponent targets ok');

    /* far square: several rolls, always lands exactly, never jailed on the way */
    await playTurn(C);
    await untilTurn(B.you);
    pos = st().players[B.you].pos;
    const far = [...Array(40).keys()].find(t => { const d = (t - pos + 40) % 40; return d >= 22 && d <= 30 && ['prop', 'rail', 'util', 'tax'].includes(TILES[t].t); });
    assert.ok(far !== undefined);
    A.x({ op: 'arm', tile: far, who: B.you }); await sleep(150);
    let tries = 0;
    while (st().players[B.you].pos !== far && tries++ < 8) {
      await untilTurn(B.you);
      for (let i = 0; i < 14 && turnPi() === B.you; i++) {
        const t = st().turn;
        if (t.phase === 'roll') B.act('roll'); else if (t.phase === 'buy') B.act('decline'); else if (t.phase === 'end') B.act('endTurn');
        await sleep(90);
        if (st().players[B.you].pos === far) break;
      }
      assert.ok(!st().players[B.you].jail, 'never jailed while being steered');
    }
    assert.equal(st().players[B.you].pos, far, `far target reached (${TILES[far].n})`);
    assert.deepEqual(A.cheat.opp, {}); console.log('far square reached in', tries, 'step(s)');

    /* clear: drops opponent targets */
    A.x({ op: 'arm', tile: 5, who: C.you }); await sleep(120); assert.equal(A.cheat.opp[C.you], 5);
    A.x({ op: 'arm', tile: -1, who: C.you }); await sleep(120); assert.deepEqual(A.cheat.opp, {});
    A.x({ op: 'arm', tile: 5, who: C.you }); A.x({ op: 'arm', tile: 6, who: B.you }); await sleep(120);
    assert.equal(Object.keys(A.cheat.opp).length, 2);
    A.x({ op: 'clear' }); await sleep(120); assert.deepEqual(A.cheat.opp, {});
    console.log('clear ok');
    console.log('CHEAT OPPONENT TESTS PASSED');
    srv.kill(); process.exit(0);
  } catch (e) { console.error('FAIL', e); srv.kill(); process.exit(1); }
})();
