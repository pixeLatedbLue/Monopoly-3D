'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Game } = require('./engine.js');
const cheat = require('./cheat.js');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const AFK_MS = 20000;        // disconnected actor gets auto-played after this long
const AUTO_GAP_MS = 2600;    // pause between autopilot steps so everyone can watch
const ROOM_TTL = 3 * 3600e3; // drop rooms nobody has touched for this long

/* ---------------- static files ---------------- */
const cache = new Map();
function load(file) {
  let c = cache.get(file);
  const st = fs.statSync(file);
  if (c && c.mtime === st.mtimeMs) return c;
  const raw = fs.readFileSync(file), ext = path.extname(file);
  c = { mtime: st.mtimeMs, raw, gz: /html|javascript|css|json|svg/.test(MIME[ext] || '') ? zlib.gzipSync(raw, { level: 6 }) : null, type: MIME[ext] || 'application/octet-stream', etag: '"' + crypto.createHash('md5').update(raw).digest('hex').slice(0, 16) + '"' };
  cache.set(file, c); return c;
}
function serve(req, res) {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (url === '/' || /^\/r\/[A-Za-z0-9]{3,8}\/?$/.test(url)) url = '/index.html';
  let file;
  if (url.startsWith('/shared/')) file = path.join(ROOT, url);
  else file = path.join(ROOT, 'public', url);
  const ok = file.startsWith(path.join(ROOT, 'public')) || file.startsWith(path.join(ROOT, 'shared'));
  if (!ok || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
  const c = load(file);
  const h = { 'content-type': c.type, etag: c.etag, 'cache-control': url.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache', vary: 'accept-encoding' };
  if (req.headers['if-none-match'] === c.etag) { res.writeHead(304, h); return res.end(); }
  if (c.gz && /gzip/.test(req.headers['accept-encoding'] || '')) { h['content-encoding'] = 'gzip'; res.writeHead(200, h); return res.end(c.gz); }
  res.writeHead(200, h); res.end(c.raw);
}

/* ---------------- snapshots ----------------
 * Rooms live in memory, so a restart (redeploy, free-tier sleep, crash) would end every game.
 * Each client keeps an encrypted copy of its room; after a restart it sends that back and the
 * room is rebuilt under the same code. The blob is AES-GCM sealed with a server secret, so
 * clients cannot read player keys inside it or edit it. Set SNAPSHOT_SECRET for a private secret. */
const SNAP_KEY = crypto.createHash('sha256').update('mono-snap|' + (process.env.SNAPSHOT_SECRET || process.env.ADMIN_KEY || 'monopoly-3d')).digest();
function seal(obj) {
  const raw = zlib.deflateSync(Buffer.from(JSON.stringify(obj))), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', SNAP_KEY, iv);
  const enc = Buffer.concat([c.update(raw), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function unseal(b64) {
  try {
    const buf = Buffer.from(String(b64), 'base64'); if (buf.length < 30) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', SNAP_KEY, buf.subarray(0, 12)); d.setAuthTag(buf.subarray(12, 28));
    const raw = Buffer.concat([d.update(buf.subarray(28)), d.final()]);
    return JSON.parse(zlib.inflateSync(raw, { maxOutputLength: 4e6 }).toString());
  } catch { return null; }
}
const SNAP_GAP_MS = 2500;

/* ---------------- rooms ---------------- */
const rooms = new Map();
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (let n = 0; n < 50; n++) {
    let c = ''; for (let i = 0; i < 5; i++) c += ALPHA[crypto.randomInt(ALPHA.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}

class Room {
  constructor(code) {
    this.code = code; this.game = new Game();
    this.clients = new Set();           // ws sockets (players and spectators)
    this.touched = Date.now(); this.lastAuto = 0; this.discAt = new Map();
    this.blob = null; this.snapDirty = false; this.snapAt = 0;
    cheat.attach(this);
  }
  /* rebuild this room from a sealed snapshot; everyone starts as disconnected and gets the usual 20 s grace */
  load(data, now) {
    try { const g = this.game; g.now = now; g.restore(data); for (const p of g.players) { p.connected = false; this.discAt.set(p.key, now); } }
    catch (e) { return false; }
    this.snapDirty = true; return true;
  }
  sendSnap(now, force) {
    const g = this.game;
    if (!this.snapDirty && !force) return;
    if (!force && now - this.snapAt < SNAP_GAP_MS) return;
    if (!g.quiet()) return;
    this.snapDirty = false; this.snapAt = now;
    this.blob = seal({ v: 1, code: this.code, t: now, g: g.dump() });
    for (const w of this.clients) this.send(w, { t: 'snap', room: this.code, blob: this.blob });
  }
  idxOf(ws) { return ws.key ? this.game.idxOfKey(ws.key) : -1; }
  send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
  /* broadcast current state plus any events produced since the last push */
  push(extra) {
    cheat.afterAction(this);
    const g = this.game, ev = g.drain(), s = g.view();
    s.code = this.code; s.watchers = [...this.clients].filter(w => this.idxOf(w) < 0).length;
    for (const ws of this.clients) {
      const m = { t: 'u', you: this.idxOf(ws), s, ev, ...(extra || {}) }, c = cheat.payload(this, ws);
      if (c) m.cheat = c;
      this.send(ws, m);
    }
    this.touched = Date.now(); this.snapDirty = true;
  }
  sync(ws) {
    const g = this.game, s = g.view(); s.code = this.code; s.watchers = 0;
    const m = { t: 'u', you: this.idxOf(ws), s, ev: [], snap: true }, c = cheat.payload(this, ws);
    if (c) m.cheat = c;
    this.send(ws, m);
    if (this.blob) this.send(ws, { t: 'snap', room: this.code, blob: this.blob });
  }

  join(ws, key, name) {
    ws.key = key; ws.room = this;
    this.clients.add(ws);
    const g = this.game, i = g.idxOfKey(key);
    if (i >= 0) { g.players[i].connected = true; this.discAt.delete(key); }
    else if (g.phase === 'lobby') {
      const r = g.addPlayer(key, name);
      if (r.err) { this.send(ws, { t: 'err', m: r.err }); }
    }
    this.sync(ws); this.push();
  }
  leave(ws) {
    this.clients.delete(ws);
    const i = this.idxOf(ws);
    if (i >= 0 && ![...this.clients].some(w => w.key === ws.key)) {
      const g = this.game;
      if (g.phase === 'lobby') {
        g.removePlayer(i);
      } else { g.players[i].connected = false; this.discAt.set(ws.key, Date.now()); }
      this.push();
    }
  }

  act(ws, m) {
    const g = this.game, pi = this.idxOf(ws);
    g.now = Date.now();
    if (pi < 0) return this.send(ws, { t: 'err', m: 'You are watching this game' });
    let r;
    switch (m.a) {
      case 'roll': r = g.roll(pi); break;
      case 'buy': r = g.buy(pi); break;
      case 'decline': r = g.decline(pi); break;
      case 'endTurn': r = g.endTurn(pi); break;
      case 'payBail': r = g.payBail(pi); break;
      case 'jailCard': r = g.useJailCard(pi); break;
      case 'build': r = g.build(pi, m.tile | 0); break;
      case 'sell': r = g.sell(pi, m.tile | 0); break;
      case 'mortgage': r = g.mortgage(pi, m.tile | 0); break;
      case 'unmortgage': r = g.unmortgage(pi, m.tile | 0); break;
      case 'bid': r = g.bid(pi, +m.amt); break;
      case 'pass': r = g.passAuction(pi); break;
      case 'trade': r = g.proposeTrade(pi, m.to | 0, m.offer || {}); break;
      case 'accept': r = g.acceptTrade(pi, m.id | 0); break;
      case 'cancel': r = g.cancelTrade(pi, m.id | 0); break;
      case 'bankrupt': r = g.bankrupt(pi, false); break;
      case 'resign': r = g.bankrupt(pi, true); break;
      case 'setup': r = g.setup(pi, typeof m.color === 'string' ? m.color.slice(0, 9) : undefined, m.shape === undefined ? undefined : m.shape | 0); break;
      case 'rules': r = g.setRules(pi, m.rules || {}); break;
      case 'start': r = g.start(pi); break;
      case 'lobby': r = g.backToLobby(pi); break;
      case 'kick': {
        if (!g.players[pi].host) { r = { err: 'Only the host can remove players' }; break; }
        const t = m.pi | 0;
        if (!g.players[t] || t === pi) { r = { err: 'Invalid player' }; break; }
        const key = g.players[t].key;
        if (g.phase === 'lobby') r = g.removePlayer(t); else r = g.bankrupt(t, true);
        for (const w of this.clients) if (w.key === key && g.phase === 'lobby') { this.send(w, { t: 'kicked' }); w.key = null; }
        break;
      }
      default: r = { err: 'Unknown action' };
    }
    if (r && r.err) return this.send(ws, { t: 'err', m: r.err });
    this.push();
  }

  /* called twice a second */
  tick(now) {
    const g = this.game;
    g.now = now;
    let dirty = g.tick(now);
    if (g.phase === 'playing') {
      const actors = g.actors().filter(i => !g.players[i].connected && now - (this.discAt.get(g.players[i].key) || now) > AFK_MS);
      if (actors.length && now - this.lastAuto > AUTO_GAP_MS) {
        this.lastAuto = now;
        const r = g.autoStep(actors[0]);
        if (r && !r.err) dirty = true;
      }
    }
    if (dirty) this.push();
    this.sendSnap(now);
  }
}

/* ---------------- http + websocket ---------------- */
const server = http.createServer(serve);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 128 * 1024 });

wss.on('connection', ws => {
  ws.isAlive = true; ws.budget = 30; ws.key = null; ws.room = null;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', buf => {
    if (--ws.budget < 0) return;
    let m; try { m = JSON.parse(buf.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const send = o => ws.readyState === 1 && ws.send(JSON.stringify(o));
    const okKey = k => typeof k === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(k);
    if (m.t === 'create') {
      if (!okKey(m.key)) return;
      if (rooms.size >= 300) return send({ t: 'err', m: 'Server is busy, try again later' });
      const code = newCode(); if (!code) return;
      const room = new Room(code); rooms.set(code, room);
      room.join(ws, m.key, m.name);
      return send({ t: 'created', code });
    }
    if (m.t === 'join') {
      if (!okKey(m.key)) return;
      const room = rooms.get(String(m.room || '').toUpperCase());
      if (!room) return send({ t: 'nope' });
      if (ws.room) ws.room.leave(ws);
      return room.join(ws, m.key, m.name);
    }
    if (m.t === 'restore') {
      if (!okKey(m.key) || typeof m.blob !== 'string' || m.blob.length > 120000) return;
      const code = String(m.room || '').toUpperCase();
      let room = rooms.get(code);
      if (!room) {
        if (rooms.size >= 300) return send({ t: 'err', m: 'Server is busy, try again later' });
        const d = unseal(m.blob);
        /* only a seated player holding a genuine snapshot of this very room can bring it back */
        if (!d || d.v !== 1 || d.code !== code || !d.g || !Array.isArray(d.g.players) || !d.g.players.some(p => p && p.key === m.key)) return send({ t: 'nope' });
        room = new Room(code);
        if (!room.load(d.g, Date.now())) return send({ t: 'nope' });
        rooms.set(code, room); console.log('[restore] room', code, 'phase', room.game.phase);
      }
      if (ws.room) ws.room.leave(ws);
      return room.join(ws, m.key, m.name);
    }
    const room = ws.room; if (!room) return;
    if (m.t === 'a') return room.act(ws, m);
    if (m.t === 'chat') {
      const i = room.idxOf(ws), txt = String(m.text || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 120);
      if (!txt) return;
      const who = i >= 0 ? room.game.players[i].name : 'Spectator';
      for (const w of room.clients) room.send(w, { t: 'chat', from: who, i, text: txt });
      return;
    }
    if (m.t === 'x') { const i = room.idxOf(ws); if (i >= 0 && cheat.handle(room, i, m, ws)) room.push(); return; }
  });
  ws.on('close', () => { if (ws.room) ws.room.leave(ws); });
  ws.on('error', () => { });
});

setInterval(() => { wss.clients.forEach(w => { w.budget = Math.min(30, w.budget + 15); }); }, 1000);
setInterval(() => {
  wss.clients.forEach(ws => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; ws.ping(); });
}, 20000);
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    if (r.clients.size === 0 && now - r.touched > ROOM_TTL) rooms.delete(code);
    else r.tick(now);
  }
}, 500);

server.listen(PORT, '0.0.0.0', () => console.log('Monopoly server on http://localhost:' + PORT));

module.exports = { server, rooms };
