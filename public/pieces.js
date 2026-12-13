/* Monopoly 3D pieces: eight vehicle tokens built from code (no external assets).
   window.PIECES = { NAMES, build(shape,color)->THREE.Group, icon(shape,color,W,H)->dataURL, dispose(obj) }
   Every piece faces +z, stands on y=0, is centred on x/z and fits a ~0.7 unit box. */
(function () {
'use strict';
const T = THREE, PI = Math.PI;
const NAMES = ['Car', 'Bicycle', 'Scooter', 'Plane', 'Helicopter', 'Ship', 'Truck', 'Train'];

/* ---------- geometry helpers ---------- */

/* polygon with filleted corners; r = number or per-vertex array (0 = sharp) */
function rpoly(pts, r) {
  const n = pts.length, s = new T.Shape(), rad = i => Array.isArray(r) ? r[i] : r, at = i => pts[(i + n) % n];
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), rr = rad(i);
    if (rr <= 0) { i ? s.lineTo(p1[0], p1[1]) : s.moveTo(p1[0], p1[1]); continue; }
    const l0 = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]), l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const t0 = Math.min(.5, rr / l0), t2 = Math.min(.5, rr / l2);
    const a = [p1[0] + (p0[0] - p1[0]) * t0, p1[1] + (p0[1] - p1[1]) * t0], b = [p1[0] + (p2[0] - p1[0]) * t2, p1[1] + (p2[1] - p1[1]) * t2];
    i ? s.lineTo(a[0], a[1]) : s.moveTo(a[0], a[1]);
    s.quadraticCurveTo(p1[0], p1[1], b[0], b[1]);
  }
  s.closePath(); return s;
}
/* extrusion of total thickness w with a rounded bevel that stays inside the outline; centred on z=0 */
function extr(shape, w, bev, seg) {
  bev = bev || 0;
  const d = Math.max(.001, w - 2 * bev);
  const g = new T.ExtrudeGeometry(shape, { depth: d, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 3, curveSegments: seg || 8 });
  g.translate(0, 0, -d / 2); return g;
}
/* side silhouette: shape x -> world +z (forward), shape y -> up, thickness along world x */
function side(shape, w, bev) { const g = extr(shape, w, bev); g.rotateY(-PI / 2); return g; }
/* plan view: shape x -> world x, shape y -> world +z, extruded upward from y=0 */
function top(shape, h, bev) { const g = extr(shape, h, bev); g.rotateX(PI / 2); g.translate(0, h / 2, 0); return g; }
const lathe = (pts, seg) => new T.LatheGeometry(pts.map(p => new T.Vector2(p[0], p[1])), seg || 40);
const cyl = (rt, rb, h, seg) => new T.CylinderGeometry(rt, rb, h, seg || 20);
const box = (x, y, z) => new T.BoxGeometry(x, y, z);
const ball = (r, ws, hs) => new T.SphereGeometry(r, ws || 14, hs || 10);

/* smooth normals across nearly-coplanar neighbours so bevels and curves shade round while hard edges stay hard */
function smooth(g, deg) {
  const cosT = Math.cos((deg || 38) * PI / 180), P = g.attributes.position.array, N = g.attributes.normal.array, c = g.attributes.position.count, map = new Map();
  for (let i = 0; i < c; i++) {
    const k = Math.round(P[i * 3] * 2e3) + '_' + Math.round(P[i * 3 + 1] * 2e3) + '_' + Math.round(P[i * 3 + 2] * 2e3);
    let a = map.get(k); if (!a) map.set(k, a = []); a.push(i);
  }
  const O = new Float32Array(N.length);
  map.forEach(a => {
    for (const i of a) {
      const ix = N[i * 3], iy = N[i * 3 + 1], iz = N[i * 3 + 2]; let x = 0, y = 0, z = 0;
      for (const j of a) { if (ix * N[j * 3] + iy * N[j * 3 + 1] + iz * N[j * 3 + 2] >= cosT) { x += N[j * 3]; y += N[j * 3 + 1]; z += N[j * 3 + 2]; } }
      const l = Math.hypot(x, y, z) || 1; O[i * 3] = x / l; O[i * 3 + 1] = y / l; O[i * 3 + 2] = z / l;
    }
  });
  N.set(O);
}
function merge(list) {
  let n = 0; list.forEach(g => n += g.attributes.position.count);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  list.forEach(g => { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; });
  const r = new T.BufferGeometry(); r.setAttribute('position', new T.BufferAttribute(pos, 3)); r.setAttribute('normal', new T.BufferAttribute(nor, 3)); return r;
}
/* collects parts per material and merges them: one draw call per material */
const _m = new T.Matrix4(), _q = new T.Quaternion(), _e = new T.Euler(), _p = new T.Vector3(), _s = new T.Vector3();
function Builder() {
  const parts = new Map();
  return {
    add(geo, mat, x, y, z, rx, ry, rz, sx, sy, sz) {
      _e.set(rx || 0, ry || 0, rz || 0); _q.setFromEuler(_e); _p.set(x || 0, y || 0, z || 0); _s.set(sx || 1, sy || sx || 1, sz || sx || 1); _m.compose(_p, _q, _s);
      this.addM(geo, mat, _m);
    },
    addM(geo, mat, m) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      g.deleteAttribute('uv'); smooth(g); g.applyMatrix4(m);
      let l = parts.get(mat); if (!l) parts.set(mat, l = []); l.push(g); geo.dispose();
    },
    done() {
      const grp = new T.Group();
      parts.forEach((l, mat) => { const m = new T.Mesh(merge(l), mat); m.castShadow = true; grp.add(m); });
      return grp;
    }
  };
}

/* cylinder between two points [x,y,z] */
const _up = new T.Vector3(0, 1, 0), _d = new T.Vector3(), _m2 = new T.Matrix4();
function tube(B, mat, a, b, r, seg) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz);
  _q.setFromUnitVectors(_up, _d.set(dx / L, dy / L, dz / L)); _p.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); _s.set(1, 1, 1);
  _m2.compose(_p, _q, _s); B.addM(new T.CylinderGeometry(r, r, L, seg || 8, 1), mat, _m2);
}

/* ---------- materials from the player's colour ---------- */
function palette(col) {
  const c = new T.Color(col), M = (color, r, m) => new T.MeshStandardMaterial({ color, roughness: r, metalness: m || 0 });
  return {
    body: M(c, .36, .12), dark: M(c.clone().multiplyScalar(.5), .5, .1), light: M(c.clone().lerp(new T.Color(1, 1, 1), .5), .42, .08),
    black: M(0x1c1c22, .5), white: M(0xf3eee2, .45), steel: M(0xc4cbd3, .3, .4), glass: M(0x1d2a3a, .15, .3),
    brass: M(0xe2b34c, .32, .35), red: M(0xd23b2f, .45), wood: M(0x8a5a2e, .7), sole: M(0x2b2119, .6)
  };
}

/* ---------- the eight pieces ---------- */
const BUILD = [

  /* 0 car */
  (B, P) => {
    const body = rpoly([[-.34, .07], [.34, .07], [.355, .13], [.315, .19], [.14, .225], [-.02, .235], [-.3, .235], [-.355, .19], [-.355, .1]], [.02, .02, .03, .04, .03, .03, .04, .04, .03]);
    B.add(side(body, .25, .025), P.body, 0, 0, 0);
    B.add(side(rpoly([[-.2, .21], [.08, .21], [0, .345], [-.14, .345]], [0, 0, .02, .02]), .2, .015), P.glass);
    B.add(box(.2, .022, .16), P.body, 0, .352, -.07);
    for (const sx of [-1, 1]) {
      for (const z of [.2, -.2]) {
        B.add(cyl(.095, .095, .07, 24), P.black, sx * .15, .095, z, 0, 0, PI / 2);
        B.add(cyl(.05, .05, .076, 16), P.steel, sx * .15, .095, z, 0, 0, PI / 2);
      }
      B.add(ball(.03, 12, 8), P.white, sx * .08, .152, .352, 0, 0, 0, 1, 1, .7);
      B.add(box(.05, .035, .012), P.red, sx * .09, .16, -.357);
      B.add(box(.02, .075, .02), P.dark, sx * .085, .27, -.3);
    }
    B.add(box(.27, .02, .1), P.dark, 0, .315, -.315);
    B.add(box(.15, .04, .012), P.black, 0, .12, .357);
  },

  /* 1 bicycle */
  (B, P) => {
    const wy = .185, R = .165;
    for (const z of [-.26, .26]) {
      B.add(new T.TorusGeometry(R, .017, 8, 36), P.black, 0, wy, z, 0, PI / 2);
      B.add(new T.TorusGeometry(R - .013, .006, 6, 36), P.steel, 0, wy, z, 0, PI / 2);
      B.add(cyl(.02, .02, .045, 10), P.steel, 0, wy, z, 0, 0, PI / 2);
      for (let k = 0; k < 10; k++) { const a = k * PI / 5; tube(B, P.steel, [0, wy, z], [0, wy + Math.cos(a) * (R - .01), z + Math.sin(a) * (R - .01)], .0032, 4); }
    }
    const BB = [0, .16, -.03], S = [0, .42, -.12], H = [0, .42, .17], H2 = [0, .33, .19], Rw = [0, wy, -.26], Fw = [0, wy, .26];
    tube(B, P.body, BB, S, .015); tube(B, P.body, S, H, .014); tube(B, P.body, BB, H2, .017); tube(B, P.body, BB, Rw, .012); tube(B, P.body, S, Rw, .011);
    tube(B, P.dark, H2, Fw, .013); tube(B, P.body, H, H2, .021);
    tube(B, P.steel, H, [0, .5, .16], .011);
    B.add(cyl(.011, .011, .28, 8), P.steel, 0, .5, .16, 0, 0, PI / 2);
    for (const sx of [-1, 1]) B.add(cyl(.017, .017, .055, 8), P.black, sx * .14, .5, .16, 0, 0, PI / 2);
    tube(B, P.steel, S, [0, .47, -.133], .01);
    B.add(ball(1, 14, 8), P.black, 0, .485, -.14, 0, 0, 0, .042, .02, .09);
    B.add(cyl(.056, .056, .008, 20), P.steel, .03, .16, -.03, 0, 0, PI / 2);
    tube(B, P.steel, [.04, .16, -.03], [.04, .09, -.03], .009); tube(B, P.steel, [-.04, .16, -.03], [-.04, .23, -.03], .009);
    B.add(box(.055, .012, .04), P.black, .07, .09, -.03); B.add(box(.055, .012, .04), P.black, -.07, .23, -.03);
    B.add(box(.14, .075, .1), P.light, 0, .4, .3);
    tube(B, P.dark, [-.05, .365, .27], [-.015, .335, .245], .008); tube(B, P.dark, [.05, .365, .27], [.015, .335, .245], .008);
  },

  /* 2 scooter */
  (B, P) => {
    const body = rpoly([[-.31, .16], [.10, .16], [.25, .17], [.27, .32], [.23, .47], [.165, .47], [.14, .24], [-.04, .2], [-.06, .36], [-.14, .41], [-.27, .4], [-.33, .3]],
      [.04, .03, .04, .04, .03, .03, .03, .03, .05, .05, .05, .06]);
    B.add(side(body, .2, .025), P.body);
    B.add(box(.17, .012, .17), P.black, 0, .21, .05);
    B.add(box(.15, .05, .24), P.black, 0, .435, -.165);
    for (const z of [.27, -.25]) {
      B.add(cyl(.09, .09, .065, 26), P.black, 0, .09, z, 0, 0, PI / 2);
      B.add(cyl(.045, .045, .075, 14), P.steel, 0, .09, z, 0, 0, PI / 2);
    }
    tube(B, P.steel, [0, .46, .21], [0, .09, .27], .015);
    B.add(new T.TorusGeometry(.108, .02, 6, 20, PI), P.dark, 0, .09, .27, 0, PI / 2);
    tube(B, P.steel, [0, .46, .21], [0, .52, .2], .013);
    B.add(cyl(.011, .011, .27, 8), P.steel, 0, .52, .2, 0, 0, PI / 2);
    for (const sx of [-1, 1]) B.add(cyl(.017, .017, .055, 8), P.black, sx * .135, .52, .2, 0, 0, PI / 2);
    B.add(ball(.04, 14, 10), P.white, 0, .49, .275, 0, 0, 0, 1, 1, .8);
    B.add(box(.05, .035, .012), P.red, 0, .3, -.337);
    B.add(cyl(.022, .026, .22, 10), P.steel, .115, .13, -.2, PI / 2);
  },

  /* 3 plane */
  (B, P) => {
    const cy = .17;
    B.add(lathe([[0, -.37], [.025, -.36], [.065, -.31], [.09, -.22], [.1, -.1], [.1, .12], [.092, .25], [.065, .32], [.03, .36], [0, .375]], 36), P.white, 0, cy, 0, PI / 2);
    B.add(cyl(.1025, .1025, .05, 30), P.body, 0, cy, .16, PI / 2);
    B.add(cyl(.1025, .1025, .03, 30), P.body, 0, cy, .06, PI / 2);
    B.add(top(rpoly([[-.34, -.13], [-.34, -.08], [0, .1], [.34, -.08], [.34, -.13], [0, -.07]], .008), .022, .006), P.body, 0, .115, 0);
    B.add(side(rpoly([[-.37, cy + .03], [-.25, cy + .05], [-.33, .4], [-.39, .4]], .01), .022, .006), P.body);
    B.add(top(rpoly([[-.15, -.31], [-.15, -.26], [0, -.2], [.15, -.26], [.15, -.31], [0, -.27]], .006), .016, .004), P.body, 0, cy - .005, 0);
    for (const sx of [-1, 1]) {
      B.add(cyl(.034, .034, .13, 16), P.steel, sx * .175, .085, .0, PI / 2);
      B.add(cyl(.024, .024, .02, 16), P.dark, sx * .175, .085, .068, PI / 2);
      B.add(box(.022, .035, .07), P.steel, sx * .175, .115, -.01);
      for (let i = 0; i < 7; i++) B.add(ball(.011, 6, 5), P.glass, sx * .098, cy + .035, -.12 + i * .045);
      tube(B, P.steel, [sx * .07, .13, 0], [sx * .07, .035, 0], .008);
      B.add(cyl(.032, .032, .022, 12), P.black, sx * .07, .032, 0, 0, 0, PI / 2);
    }
    B.add(ball(1, 14, 10), P.glass, 0, cy + .045, .265, 0, 0, 0, .06, .03, .07);
    tube(B, P.steel, [0, .1, .22], [0, .032, .22], .008);
    B.add(cyl(.032, .032, .022, 12), P.black, 0, .032, .22, 0, 0, PI / 2);
  },

  /* 4 helicopter */
  (B, P, X) => {
    B.add(ball(1, 26, 18), P.body, 0, .21, .04, 0, 0, 0, .115, .115, .19);
    B.add(ball(1, 22, 16), P.glass, 0, .228, .125, 0, 0, 0, .097, .085, .115);
    B.add(cyl(.055, .018, .31, 16), P.body, 0, .235, -.27, PI / 2);
    B.add(side(rpoly([[-.40, .225], [-.3, .235], [-.36, .4], [-.435, .4]], .008), .02, .006), P.body);
    B.add(box(.15, .012, .05), P.dark, 0, .25, -.345);
    B.add(box(.009, .12, .016), P.black, .03, .31, -.41); B.add(box(.009, .016, .12), P.black, .03, .31, -.41);
    B.add(ball(.016, 8, 6), P.dark, .03, .31, -.41);
    for (const sx of [-1, 1]) {
      tube(B, P.steel, [sx * .1, .035, -.14], [sx * .1, .035, .2], .012);
      tube(B, P.steel, [sx * .1, .035, .2], [sx * .1, .06, .24], .012);
      tube(B, P.steel, [sx * .1, .035, .1], [sx * .075, .15, .09], .01);
      tube(B, P.steel, [sx * .1, .035, -.05], [sx * .075, .15, -.04], .01);
    }
    B.add(ball(1, 12, 8), P.dark, 0, .315, 0, 0, 0, 0, .06, .04, .08);
    B.add(cyl(.016, .022, .09, 10), P.dark, 0, .34, .04);
    B.add(cyl(.032, .032, .03, 14), P.dark, 0, .395, .04);
    const R = Builder();
    R.add(box(.66, .008, .045), P.black, 0, 0, 0); R.add(box(.045, .008, .66), P.black, 0, 0, 0);
    X.spin = R.done(); X.spin.position.set(0, .415, .04); X.rate = 11;
  },

  /* 5 ship */
  (B, P) => {
    const half = [[0, .37], [.07, .3], [.12, .14], [.135, -.1], [.13, -.3], [.1, -.34]];
    const hull = k => rpoly(half.concat(half.slice().reverse().map(p => [-p[0], p[1]])).map(p => [p[0] * k, p[1]]), [.05, .05, .03, .02, .02, .02, .02, .02, .02, .03, .03, .05].map(v => v * k));
    B.add(top(hull(.96), .05, .012), P.dark);
    B.add(top(hull(1), .1, .015), P.body, 0, .05, 0);
    B.add(top(hull(.86), .022, .008), P.light, 0, .15, 0);
    B.add(box(.16, .09, .17), P.body, 0, .2, -.08);
    B.add(box(.11, .07, .11), P.white, 0, .28, -.085);
    B.add(box(.125, .026, .006), P.black, 0, .215, .0);
    B.add(box(.085, .02, .006), P.black, 0, .29, -.03);
    B.add(cyl(.035, .05, .13, 18), P.dark, 0, .215, -.205);
    B.add(cyl(.037, .037, .02, 18), P.black, 0, .285, -.205);
    B.add(cyl(.008, .008, .2, 8), P.steel, 0, .42, -.085);
    B.add(box(.1, .012, .022), P.steel, 0, .52, -.085);
    const turret = (z, y, dir) => {
      B.add(cyl(.055, .06, .04, 20), P.dark, 0, y, z);
      for (const sx of [-1, 1]) B.add(cyl(.011, .011, .12, 8), P.black, sx * .022, y + .005, z + dir * .082, PI / 2);
    };
    turret(.215, .17, 1);
    B.add(cyl(.05, .055, .03, 16), P.dark, 0, .165, .115);
    turret(.115, .2, 1);
    turret(-.275, .17, -1);
  },

  /* 6 truck */
  (B, P) => {
    B.add(box(.22, .05, .7), P.dark, 0, .115, 0);
    B.add(side(rpoly([[.0, .14], [.34, .14], [.35, .21], [.32, .29], [.24, .44], [.04, .44], [.0, .41]], [.01, .03, .03, .02, .03, .03, .02]), .24, .02), P.body);
    B.add(side(rpoly([[.06, .3], [.215, .3], [.17, .41], [.06, .41]], .012), .252, .005), P.glass);
    B.add(box(.2, .17, .01), P.glass, 0, .366, .284, -.49);
    B.add(side(rpoly([[-.35, .14], [-.03, .14], [-.03, .46], [-.35, .46]], .02), .27, .02), P.light);
    for (let i = 0; i < 4; i++) B.add(box(.282, .31, .018), P.body, 0, .3, -.07 - i * .08);
    for (const sx of [-1, 1]) for (const z of [.22, -.2]) {
      B.add(cyl(.09, .09, .065, 26), P.black, sx * .145, .09, z, 0, 0, PI / 2);
      B.add(cyl(.045, .045, .072, 14), P.steel, sx * .145, .09, z, 0, 0, PI / 2);
      B.add(ball(.03, 10, 8), P.white, sx * .085, .225, .35, 0, 0, 0, 1, 1, .6);
    }
    B.add(box(.25, .03, .03), P.steel, 0, .155, .355);
    B.add(box(.14, .07, .012), P.black, 0, .225, .351);
    for (const sx of [-1, 1]) B.add(cyl(.016, .016, .3, 8), P.steel, sx * .13, .3, -.022);
  },

  /* 7 train */
  (B, P) => {
    B.add(box(.22, .04, .72), P.dark, 0, .115, 0);
    B.add(cyl(.1, .1, .46, 30), P.body, 0, .25, .08, PI / 2);
    B.add(cyl(.105, .105, .07, 30), P.black, 0, .25, .335, PI / 2);
    for (const z of [-.02, .19]) B.add(cyl(.103, .103, .018, 30), P.brass, 0, .25, z, PI / 2);
    B.add(lathe([[0, 0], [.032, 0], [.03, .1], [.052, .14], [.054, .152], [0, .152]], 22), P.black, 0, .345, .27);
    B.add(cyl(.056, .056, .014, 20), P.brass, 0, .49, .27);
    B.add(ball(.05, 16, 10), P.brass, 0, .35, .07, 0, 0, 0, 1, .8, 1);
    B.add(ball(.032, 12, 8), P.brass, 0, .35, -.04, 0, 0, 0, 1, .8, 1);
    B.add(cyl(.032, .032, .04, 16), P.brass, 0, .3, .37, PI / 2);
    B.add(box(.24, .27, .2), P.light, 0, .285, -.25);
    B.add(box(.29, .025, .27), P.dark, 0, .43, -.25);
    B.add(box(.252, .085, .09), P.glass, 0, .335, -.25);
    for (const sx of [-1, 1]) {
      for (const z of [-.05, .12]) {
        B.add(cyl(.085, .085, .035, 26), P.black, sx * .12, .09, z, 0, 0, PI / 2);
        B.add(cyl(.05, .05, .04, 18), P.body, sx * .12, .09, z, 0, 0, PI / 2);
        B.add(cyl(.018, .018, .046, 10), P.steel, sx * .12, .09, z, 0, 0, PI / 2);
      }
      B.add(cyl(.05, .05, .035, 20), P.black, sx * .12, .05, .27, 0, 0, PI / 2);
      B.add(box(.012, .016, .2), P.steel, sx * .145, .09, .035);
    }
    B.add(top(rpoly([[-.1, 0], [.1, 0], [0, .07]], .008), .03, .008), P.dark, 0, .075, .31);
  }
];

/* centre on x/z, drop onto y=0 and shrink if it would exceed the slot size */
function fit(grp, maxXZ, maxY) {
  const box3 = new T.Box3().setFromObject(grp), sz = box3.getSize(new T.Vector3()), c = box3.getCenter(new T.Vector3());
  grp.position.set(-c.x, -box3.min.y, -c.z);
  const inner = new T.Group(); inner.add(grp);
  inner.scale.setScalar(Math.min(1, maxXZ / Math.max(sz.x, sz.z), maxY / sz.y));
  const out = new T.Group(); out.add(inner); return out;
}
function build(shape, color) {
  const B = Builder(), P = palette(color), X = {};
  BUILD[((shape | 0) % 8 + 8) % 8](B, P, X);
  const g = B.done(); if (X.spin) g.add(X.spin);
  const out = fit(g, .66, .68);
  if (X.spin) { out.userData.spin = X.spin; out.userData.spinRate = X.rate || 10; }
  return out;
}
function dispose(o) {
  o.traverse(n => { if (n.geometry) n.geometry.dispose(); if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => m.dispose()); });
}

/* ---------- lobby icon: small shaded render of the real model, drawn with the 2D canvas ---------- */
const iconCache = {};
function icon(shape, color, W, H) {
  W = W || 60; H = H || 68;
  const key = shape + '|' + color + '|' + W + 'x' + H; if (iconCache[key]) return iconCache[key];
  const grp = build(shape, color); grp.updateMatrixWorld(true);
  const yaw = PI / 2 - .55, pit = .3, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pit), sp = Math.sin(pit);
  const tris = []; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const v = new T.Vector3();
  grp.traverse(o => {
    if (!o.isMesh) return;
    const P = o.geometry.attributes.position, col = o.material.color, pr = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
      const x = v.x * cy + v.z * sy, z = -v.x * sy + v.z * cy, y2 = v.y * cp - z * sp, z2 = v.y * sp + z * cp;
      pr[i * 3] = x; pr[i * 3 + 1] = y2; pr[i * 3 + 2] = z2;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y2 < y0) y0 = y2; if (y2 > y1) y1 = y2;
    }
    for (let i = 0; i + 2 < P.count; i += 3) {
      const a = i * 3, b = a + 3, c = a + 6;
      const ux = pr[b] - pr[a], uy = pr[b + 1] - pr[a + 1], uz = pr[b + 2] - pr[a + 2], wx = pr[c] - pr[a], wy = pr[c + 1] - pr[a + 1], wz = pr[c + 2] - pr[a + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (nz < -.02) continue;
      const lit = Math.max(0, nx * -.3 + ny * .6 + nz * .75), k = .5 + .62 * lit;
      tris.push({ z: (pr[a + 2] + pr[b + 2] + pr[c + 2]) / 3, a: [pr[a], pr[a + 1]], b: [pr[b], pr[b + 1]], c: [pr[c], pr[c + 1]], r: Math.min(255, col.r * 255 * k) | 0, g: Math.min(255, col.g * 255 * k) | 0, bl: Math.min(255, col.b * 255 * k) | 0 });
    }
  });
  dispose(grp);
  tris.sort((p, q) => p.z - q.z);
  const pad = 4, s = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0)), ox = W / 2 - (x0 + x1) / 2 * s, oy = H - pad + y0 * s;
  const A = document.createElement('canvas'); A.width = W; A.height = H; const g = A.getContext('2d'); g.lineJoin = 'round'; g.lineWidth = .8;
  for (const t of tris) {
    const css = 'rgb(' + t.r + ',' + t.g + ',' + t.bl + ')'; g.fillStyle = css; g.strokeStyle = css;
    g.beginPath(); g.moveTo(ox + t.a[0] * s, oy - t.a[1] * s); g.lineTo(ox + t.b[0] * s, oy - t.b[1] * s); g.lineTo(ox + t.c[0] * s, oy - t.c[1] * s); g.closePath(); g.fill(); g.stroke();
  }
  /* dark outline: tinted silhouette stamped around the shaded render */
  const Bc = document.createElement('canvas'); Bc.width = W; Bc.height = H; const h = Bc.getContext('2d');
  h.drawImage(A, 0, 0); h.globalCompositeOperation = 'source-in'; h.fillStyle = '#2b1d12'; h.fillRect(0, 0, W, H);
  const O = document.createElement('canvas'); O.width = W; O.height = H; const q = O.getContext('2d'), d = Math.max(1, W / 30);
  for (let a = 0; a < 16; a++) q.drawImage(Bc, Math.cos(a / 16 * 2 * PI) * d, Math.sin(a / 16 * 2 * PI) * d);
  q.drawImage(A, 0, 0);
  return iconCache[key] = O.toDataURL();
}

window.PIECES = { NAMES, build, icon, dispose };
})();
