// The island map as sharp shapes, not one stretched picture: land under it, then buildings and roads drawn at the size they are seen,
// and a route along real roads with the turns in it. Used by the round map and the full map.
import { clamp } from './shared.js';

const RANK = [3, 2, 4, 1, 3.5, .5, 0, 0, 1.5];                                   // which road lies on top
const WIDE = [15, 10.5, 12, 7.5, 11, 8, 34, 92, 9];                              // drawn width in metres
const LEAST = [2.6, 1.3, 2.8, 1.1, 2.4, 1, 1.5, 1.5, 1.1];                       // and never thinner than this many pixels
const TINT = ['#c3cedd', '#7f8ea3', '#f0bd62', '#94a2b4', '#f39a45', '#a98761', '#4b5564', '#454f5d', '#7f8ea3'];
const ROOF = ['#313d4f', '#3c4a5f', '#4c5d77'], TILE = 160;

export function createMap(net, builds, places, { size, half, terrain }) {
  let land = null, tiles = null, roads = null; const near = { e: null, rs: 0 };
  const look = () => {
    if (roads) return; tiles = new Map(); roads = [];
    for (const e of net.edges) { const p = new Path2D(), st = e.type < 2 && e.curveFree ? e.n : 2, b = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; ; i += st) { const o = e.i0 + Math.min(i, e.n - 1), x = net.X[o], z = net.Z[o]; p[i ? 'lineTo' : 'moveTo'](x, z); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], z); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], z); if (i >= e.n - 1) break; } roads.push({ e, p, b, type: e.type }); }
    roads.sort((a, b) => RANK[a.type] - RANK[b.type]);
    for (const b of builds) { const i = Math.floor((b.x + half) / TILE), j = Math.floor((b.z + half) / TILE), k = j * 64 + i; let t = tiles.get(k); if (!t) tiles.set(k, t = { x: (i + .5) * TILE - half, z: (j + .5) * TILE - half, p: [null, null, null] }); const c = b.h > 60 ? 2 : b.h > 25 ? 1 : 0, p = t.p[c] ??= new Path2D(), cs = Math.cos(b.yaw), sn = Math.sin(b.yaw); [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([u, v], q) => { const x = u * b.hw, z = v * b.hd; p[q ? 'lineTo' : 'moveTo'](b.x + x * cs + z * sn, b.z - x * sn + z * cs); }); p.closePath(); }
  };
  // x, z: the spot shown at pixel cx, cy; k: pixels a metre; rot: turn of the map; reach: metres worth drawing
  function paint(g, { x, z, k, rot = 0, cx, cy, reach }) {
    look(); g.save(); g.translate(cx, cy); g.rotate(rot); g.scale(k, k); g.translate(-x, -z); land ??= terrain(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(land, -half, -half, size, size);
    const seen = b => b[0] < x + reach && b[2] > x - reach && b[1] < z + reach && b[3] > z - reach, vis = roads.filter(r => seen(r.b)); g.lineJoin = g.lineCap = 'round';
    if (k > .16) { const T = [...tiles.values()].filter(t => Math.abs(t.x - x) < reach + TILE && Math.abs(t.z - z) < reach + TILE), d = 1.6; if (k > .45) { g.save(); g.translate(d * (Math.cos(rot) + Math.sin(rot)), d * (Math.cos(rot) - Math.sin(rot))); g.fillStyle = '#0a101a90'; for (const t of T) for (const p of t.p) if (p) g.fill(p); g.restore(); } for (let c = 0; c < 3; c++) { g.fillStyle = ROOF[c]; for (const t of T) if (t.p[c]) g.fill(t.p[c]); } }
    const wide = t => Math.max(WIDE[t], LEAST[t] / k); g.strokeStyle = '#0d141f'; for (const r of vis) { if (r.type === 6 || r.type === 7) g.lineCap = 'butt'; g.lineWidth = wide(r.type) + Math.min(4, 2.4 / k); g.stroke(r.p); g.lineCap = 'round'; }
    for (const r of vis) { if (r.type === 5) g.setLineDash([14, 11]); if (r.type === 6 || r.type === 7) g.lineCap = 'butt'; g.strokeStyle = TINT[r.type]; g.lineWidth = wide(r.type); g.stroke(r.p); g.setLineDash([]); g.lineCap = 'round'; }
    g.restore(); return vis;
  }
  // road names along the roads, for the full map
  function names(g, vis, to, k, font, w, h) {
    if (k < .4) return; const put = []; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 3.5; g.strokeStyle = '#0d141fe0'; g.fillStyle = '#e8eef6';
    for (let q = vis.length - 1; q >= 0; q--) { const { e } = vis[q]; if (!e.name || e.len * k < 70) continue; for (let s = e.len / 2, n = 0; n < 1; n++) { const p = net.eAt(e, s), [x, y] = to(p.x, p.z); if (x < 40 || y < 20 || x > w - 40 || y > h - 20 || put.some(o => Math.hypot(o[0] - x, o[1] - y) < (o[2] === e.name ? 330 : 46))) continue; let a = Math.atan2(p.tz, p.tx); if (a > Math.PI / 2) a -= Math.PI; if (a <= -Math.PI / 2) a += Math.PI; put.push([x, y, e.name]); g.save(); g.translate(x, y); g.rotate(a); g.strokeText(e.name, 0, 0); g.fillText(e.name, 0, 0); g.restore(); } } g.textBaseline = 'alphabetic';
  }
  // quickest way by road from a to b; yaw: which way the car points, so it is not told to turn round for nothing
  function route(ax, az, yaw, bx, bz) {
    const p = net.nearest(ax, az, { ...near }), q = net.nearest(bx, bz, { ...near }), v = e => (e.limit || 22) / 3.6, best = new Map(), from = new Map(), done = new Set(), fw = Math.sin(yaw) * p.tx + Math.cos(yaw) * p.tz, back = 90;
    const add = (n, c, f) => { if (c < (best.get(n) ?? 1e9)) { best.set(n, c); from.set(n, f); } };
    add(p.e.B, (p.e.len - p.rs + (fw < -.2 ? back : 0)) / v(p.e), { e: p.e, a: p.rs, b: p.e.len }); add(p.e.A, (p.rs + (fw > .2 ? back : 0)) / v(p.e), { e: p.e, a: p.rs, b: 0 });
    for (; ;) { let n = null, c = 1e9; for (const [m, d] of best) if (!done.has(m) && d < c) { c = d; n = m; } if (!n) break; done.add(n); for (const { e, end } of n.arms) { const o = end ? e.A : e.B; if (!done.has(o)) add(o, c + e.len / v(e) + 1.5, { e, a: end ? e.len : 0, b: end ? 0 : e.len, prev: n }); } }
    const ends = [[q.e.A, q.rs, 0], [q.e.B, q.e.len - q.rs, q.e.len]].filter(o => best.has(o[0])).map(([n, d, s]) => ({ n, s, c: best.get(n) + d / v(q.e) })); let segs = [];
    if (!ends.length && best.size) { let n = null, d = 1e9; for (const m of best.keys()) { const l = Math.hypot(m.x - q.x, m.z - q.z); if (l < d) { d = l; n = m; } } ends.push({ n, s: q.rs, c: best.get(n) }); q.x = n.x; q.z = n.z; }   // no road goes there: the nearest place one does
    const here = q.e === p.e ? (Math.abs(q.rs - p.rs) + ((q.rs - p.rs) * fw < -.2 ? back : 0)) / v(p.e) : 1e9, e = ends.sort((a, b) => a.c - b.c)[0]; if (here <= (e?.c ?? 1e9)) { if (here > 1e8) return null; segs = [{ e: p.e, a: p.rs, b: q.rs }]; } else { segs = [{ e: q.e, a: e.s, b: q.rs, at: e.n }]; for (let n = e.n; n;) { const f = from.get(n); segs.unshift({ e: f.e, a: f.a, b: f.b, at: f.prev }); n = f.prev; } }
    segs = segs.filter(s => Math.abs(s.a - s.b) > .5); const X = [], Z = [], S = [], turns = []; let len = 0; const pt = (x, z) => { if (X.length) len += Math.hypot(x - X.at(-1), z - Z.at(-1)); X.push(x); Z.push(z); S.push(len); };
    segs.forEach((s, i) => { const d = Math.sign(s.b - s.a), L = Math.abs(s.b - s.a), n = Math.max(1, Math.ceil(L / 7)); if (i && s.at) { const o = segs[i - 1], od = Math.sign(o.b - o.a), u = net.eAt(o.e, o.b - od * Math.min(16, Math.abs(o.b - o.a)), {}), w = net.eAt(s.e, s.a + d * Math.min(16, L), {}), ux = u.tx * od, uz = u.tz * od, wx = w.tx * d, wz = w.tz * d, a = Math.atan2(ux * wz - uz * wx, ux * wx + uz * wz); if (s.at.arms.length > 2 && Math.abs(a) > .5) turns.push({ s: len, a, name: s.e.name }); } for (let j = i ? 1 : 0; j <= n; j++) { const c = net.eAt(s.e, s.a + d * L * j / n); pt(c.x, c.z); } });
    if (X.length < 2) return null; return { X, Z, S, len, turns, i: 0, at: 0, off: 0, end: [q.x, q.z] };
  }
  // where the car is on the route
  function follow(r, x, z, yaw) { const hx = yaw == null ? 0 : Math.sin(yaw), hz = yaw == null ? 0 : Math.cos(yaw); let b = 1e9, bd = 1e9, bi = r.i, bt = 0; const n = r.X.length; for (let i = Math.max(0, r.i - 6); i < Math.min(n - 1, r.i + 40); i++) { const dx = r.X[i + 1] - r.X[i], dz = r.Z[i + 1] - r.Z[i], l = dx * dx + dz * dz || 1, t = clamp(((x - r.X[i]) * dx + (z - r.Z[i]) * dz) / l, 0, 1), d = Math.hypot(x - r.X[i] - dx * t, z - r.Z[i] - dz * t), c = d + (dx * hx + dz * hz < -.3 * Math.sqrt(l) ? 9 : 0); if (c < b - .01) { b = c; bd = d; bi = i; bt = t; } } r.i = bi; r.t = bt; r.at = r.S[bi] + (r.S[bi + 1] - r.S[bi]) * bt; r.off = bd; return r; }
  function drawRoute(g, r, to, w) { g.beginPath(); g.lineJoin = g.lineCap = 'round'; const t = r.t || 0; g.moveTo(...to(r.X[r.i] + (r.X[r.i + 1] - r.X[r.i]) * t, r.Z[r.i] + (r.Z[r.i + 1] - r.Z[r.i]) * t)); for (let i = r.i + 1; i < r.X.length; i++) g.lineTo(...to(r.X[i], r.Z[i])); g.strokeStyle = '#ffffff'; g.lineWidth = w * 1.5; g.stroke(); g.strokeStyle = '#ff2f4c'; g.lineWidth = w; g.stroke(); }
  return { size, minX: -half, minZ: -half, places, paint, names, route, follow, drawRoute, roadAt(x, z) { const n = net.nearest(x, z); return n.over < 8 ? n.e.road : null; } };
}
