// Vertex builders: paint, trim and glass streams, plus smooth solids (tubes, lofted grids) used by every fitted part.
import * as THREE from 'three';
import { clamp, lerp } from './shared.js';
import { CH, PAT } from './body-mats.js';

export const V = { add: (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len: a => Math.hypot(a[0], a[1], a[2]), norm: a => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; }, mix: (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)] };
const lin = {}; export const rgb = h => { if (Array.isArray(h)) return h; if (!lin[h]) { const c = new THREE.Color(h); lin[h] = [c.r, c.g, c.b]; } return lin[h]; };
export const M = { // finish presets for trim: colour, roughness, metalness
  black: { c: '#141516', r: .62, m: 0 }, gloss: { c: '#08090a', r: .06, m: 0 }, rubber: { c: '#0c0c0d', r: .85, m: 0 }, void: { c: '#030303', r: 1, m: 0 }, chrome: { c: '#e2e5e8', r: .07, m: 1 }, satin: { c: '#9fa3a8', r: .32, m: 1 }, dark: { c: '#2b2d30', r: .35, m: .9 }, steel: { c: '#8d8f92', r: .38, m: 1 }, carbon: { c: '#16181a', r: .25, m: .2, pat: PAT.carbon }, liner: { c: '#0a0a0a', r: .95, m: 0 }, leather: { c: '#181716', r: .6, m: 0 },
};
// A triangle stream with named per-vertex attributes. Built for the left half, then mirrored.
export class Stream {
  constructor(kind) { this.kind = kind; this.p = []; this.n = []; this.a = kind === 'paint' ? { aLuv: [], aAo: [] } : kind === 'trim' ? { color: [], aMat: [], aPat: [] } : { color: [], aGl: [] }; this.size = { aLuv: 2, aAo: 1, color: 3, aMat: 4, aPat: 2, aGl: 4 }; this.t = []; this.st = {}; }
  get count() { return this.p.length / 3; }
  style(s) { this.st = s; return this; }
  v(p, n, ex) {
    const s = this.st; this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]);
    if (this.kind === 'paint') { this.a.aLuv.push(ex?.[0] ?? -1, ex?.[1] ?? -1); this.a.aAo.push(ex?.[2] ?? s.ao ?? 1); }
    else if (this.kind === 'trim') { const c = rgb(ex?.c || s.c); this.a.color.push(c[0], c[1], c[2]); this.a.aMat.push(s.r ?? .6, s.m ?? 0, ex?.ch ?? s.ch ?? 0, ex?.em ?? s.em ?? 0); this.a.aPat.push(s.pat || 0, ex?.ao ?? s.ao ?? 1); }
    else { const c = rgb(s.c || '#ffffff'); this.a.color.push(c[0], c[1], c[2]); this.a.aGl.push(s.k ?? 0, ex ?? .1, s.ch ?? 0, s.em ?? 0); }
    return this.count - 1;
  }
  tri(a, b, c) { this.t.push(a, b, c); }
  // smooth lofted grid: fn(u, v) -> point. Normals from finite differences; flip reverses the outside.
  grid(fn, nu, nv, { flip = false, wrapU = false, wrapV = false, ex, nrm } = {}) {
    const base = this.count, e = 1e-3, id = (i, j) => base + (wrapU ? i % nu : i) * (wrapV ? nv : nv + 1) + (wrapV ? j % nv : j);
    for (let i = 0; i < (wrapU ? nu : nu + 1); i++) for (let j = 0; j < (wrapV ? nv : nv + 1); j++) {
      const u = i / nu, v = j / nv, p = fn(u, v); let n;
      if (nrm) n = nrm(u, v, p); else {
        const w = (q, wr) => wr ? q : clamp(q, 0, 1), du = V.sub(fn(w(u + e, wrapU), v), fn(w(u - e, wrapU), v)); let dv = V.sub(fn(u, w(v + e, wrapV)), fn(u, w(v - e, wrapV))), a = du;
        if (V.len(a) < 1e-7) a = V.sub(fn(clamp(u + (u < .5 ? .02 : -.02), 0, 1), v + e), fn(clamp(u + (u < .5 ? .02 : -.02), 0, 1), v - e)), n = V.cross(V.sub(fn(clamp(u + .02, 0, 1), v), fn(clamp(u - .02, 0, 1), v)), a);
        else if (V.len(dv) < 1e-7) { const v2 = clamp(v + (v < .5 ? .02 : -.02), 0, 1); n = V.cross(V.sub(fn(u + e, v2), fn(u - e, v2)), V.sub(fn(u, clamp(v + .02, 0, 1)), fn(u, clamp(v - .02, 0, 1)))); }
        else n = V.cross(a, dv);
        n = V.norm(n); if (flip) n = [-n[0], -n[1], -n[2]];
      }
      this.v(p, n, typeof ex === 'function' ? ex(u, v, p) : ex);
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1); flip ? this.t.push(a, d, c, a, c, b) : this.t.push(a, b, c, a, c, d); }
    return this;
  }
  // tube with rounded section along points; radius may be a function of t; flat squashes across the up axis
  tube(pts, rad, { seg = 8, caps = true, flat = 1, up = [0, 1, 0], ex } = {}) {
    const n = pts.length, T = pts.map((p, i) => V.norm(V.sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]))), base = this.count, R = t => typeof rad === 'function' ? rad(t) : rad;
    for (let i = 0; i < n; i++) { const s = V.norm(V.cross(up, T[i])), u = V.cross(T[i], s), r = R(i / (n - 1)); for (let j = 0; j < seg; j++) { const a = j / seg * Math.PI * 2, c = Math.cos(a), q = Math.sin(a); this.v([0, 1, 2].map(k => pts[i][k] + (s[k] * c + u[k] * q * flat) * r), V.norm([0, 1, 2].map(k => s[k] * c * flat + u[k] * q)), ex); } }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const a = base + i * seg + j, b = base + i * seg + (j + 1) % seg; this.t.push(a, b, b + seg, a, b + seg, a + seg); }
    if (caps) for (const e of [0, n - 1]) { const nn = V.norm(T[e].map(c => e ? c : -c)), c = this.v(V.add(pts[e], nn, R(e ? 1 : 0) * .3), nn, ex), f = this.count; for (let j = 0; j < seg; j++) { const q = (base + e * seg + j) * 3; this.v([this.p[q], this.p[q + 1], this.p[q + 2]], nn, ex); } for (let j = 0; j < seg; j++) e ? this.t.push(c, f + j, f + (j + 1) % seg) : this.t.push(c, f + (j + 1) % seg, f + j); }
    return this;
  }
  // solid of revolution round an axis: profile [[along, radius], ...], smooth unless the point is repeated
  lathe(o, axis, prof, seg = 24, { a0 = 0, a1 = Math.PI * 2, ex } = {}) {
    axis = V.norm(axis); const s = V.norm(V.cross(Math.abs(axis[1]) > .9 ? [1, 0, 0] : [0, 1, 0], axis)), u = V.cross(axis, s), base = this.count, n = prof.length, full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
    for (let i = 0; i < n; i++) {
      const sm = i > 0 && prof[i - 1][0] === prof[i][0] && prof[i - 1][1] === prof[i][1], sp = i < n - 1 && prof[i + 1][0] === prof[i][0] && prof[i + 1][1] === prof[i][1], a = prof[sm ? i : Math.max(0, i - 1)], b = prof[sp ? i : Math.min(n - 1, i + 1)], dx = b[0] - a[0], dr = b[1] - a[1], l = Math.hypot(dx, dr) || 1, na = -dr / l, nr = dx / l;
      for (let j = 0; j <= seg; j++) { const t = lerp(a0, a1, j / seg), c = Math.cos(t), q = Math.sin(t); this.v([0, 1, 2].map(k => o[k] + axis[k] * prof[i][0] + (s[k] * c + u[k] * q) * prof[i][1]), [0, 1, 2].map(k => axis[k] * na + (s[k] * c + u[k] * q) * nr), typeof ex === 'function' ? ex(i, j / seg) : ex); }
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const a = base + i * (seg + 1) + j, b = a + 1, c = a + seg + 1; if (prof[i][0] === prof[i + 1][0] && prof[i][1] === prof[i + 1][1]) continue; this.t.push(a, b, c + 1, a, c + 1, c); }
    return this;
  }
  // rounded box / pebble: superellipsoid with size [x, y, z] half extents and squareness e (1 = ellipsoid, .3 = soft box)
  pebble(o, half, e = .5, { nu = 12, nv = 8, bend, ex } = {}) { const s = (c, p) => Math.sign(c) * Math.pow(Math.abs(c), p); const f = (u, v) => { const a = u * Math.PI * 2, b = (v - .5) * Math.PI, cb = s(Math.cos(b), e); let p = [half[0] * cb * s(Math.cos(a), e), half[1] * s(Math.sin(b), e), half[2] * cb * s(Math.sin(a), e)]; if (bend) p = bend(p); return V.add(o, p); }; return this.grid(f, nu, nv, { wrapU: true, flip: false, ex, nrm: (u, v) => { const a = u * Math.PI * 2, b = (v - .5) * Math.PI, q = 2 - e, cb = s(Math.cos(b), q); let n = [cb * s(Math.cos(a), q) / half[0], s(Math.sin(b), q) / half[1], cb * s(Math.sin(a), q) / half[2]]; if (bend) { const p = f(u, v); const d = V.norm(n); const eps = .004; n = d; } return V.norm(n); } }); }
  mirrored() { // left + right halves; indicator channels swap sides
    const o = new Stream(this.kind), n = this.count; o.p = this.p.slice(); o.n = this.n.slice(); for (const k in this.a) o.a[k] = this.a[k].slice(); o.t = this.t.slice();
    for (let i = 0; i < n; i++) { o.p.push(-this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]); o.n.push(-this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]); }
    for (const k in this.a) { const c = this.a[k].slice(); if (k === 'aMat' || k === 'aGl') for (let i = 2; i < c.length; i += 4) c[i] = c[i] === CH.indL ? CH.indR : c[i] === CH.indR ? CH.indL : c[i]; for (let i = 0; i < c.length; i++) o.a[k].push(c[i]); }
    for (let i = 0; i < this.t.length; i += 3) o.t.push(this.t[i] + n, this.t[i + 2] + n, this.t[i + 1] + n); return o;
  }
  join(s) { const b = this.count; for (let i = 0; i < s.p.length; i++) { this.p.push(s.p[i]); this.n.push(s.n[i]); } for (const k in this.a) for (let i = 0; i < s.a[k].length; i++) this.a[k].push(s.a[k][i]); for (let i = 0; i < s.t.length; i++) this.t.push(s.t[i] + b); return this; }
  // make winding agree with the normals everywhere, so two-sided shading is right
  orient() { const { p, n, t } = this; for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]; if ((uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]) < 0) { const q = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = q; } } return this; }
  geometry() { this.orient(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); for (const k in this.a) g.setAttribute(k, new THREE.Float32BufferAttribute(this.a[k], this.size[k])); g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.t, 1) : new THREE.Uint16BufferAttribute(this.t, 1)); return g; }
}
// Copy surface triangles from the half mesh into a stream, optionally pushed inward.
export const tally = {}; const note = (k, o, n) => { tally[k] = (tally[k] || 0) + (o.t.length - n) / 3; };
// calm normals for a second-colour panel: averaged over the mesh itself, so its reflections flow like the painted skin's
export function calm(m, tris, rounds = 3) {
  const n = new Map(), get = i => { let v = n.get(i); if (!v) n.set(i, v = [0, 0, 0]); return v; }; for (let i = 0; i < tris.length; i += 3) { const [a, b, c] = [m.pos(tris[i]), m.pos(tris[i + 1]), m.pos(tris[i + 2])], f = V.cross(V.sub(b, a), V.sub(c, a)); for (let k = 0; k < 3; k++) { const v = get(tris[i + k]); v[0] += f[0]; v[1] += f[1]; v[2] += f[2]; } }
  for (const [i, v] of n) { let u = V.norm(v); const o = m.nor(i); if (V.dot(u, o) < 0) u = u.map(c => -c); if (m.p[i * 3] < 1e-6) u[0] = 0; n.set(i, V.norm(u)); }
  for (let r = 0; r < rounds; r++) { const s = new Map(); for (const [i, v] of n) s.set(i, v.map(c => c * 2)); for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { const a = s.get(tris[i + k]); for (const q of [tris[i + (k + 1) % 3], tris[i + (k + 2) % 3]]) { const v = n.get(q); if (V.dot(v, n.get(tris[i + k])) > .75) { a[0] += v[0]; a[1] += v[1]; a[2] += v[2]; } } } for (const [i, v] of s) { if (m.p[i * 3] < 1e-6) v[0] = 0; n.set(i, V.norm(v)); } }
  return n;
}
export function copyTris(m, tris, out, { depth = 0, ex, flip = false, along, nor } = {}) {
  const map = new Map(), id = i => { let v = map.get(i); if (v === undefined) { const p = m.pos(i), n = nor?.get(i) || m.nor(i), d = typeof depth === 'function' ? depth(p, n) : depth, w = along || n; map.set(i, v = out.v([p[0] - w[0] * d, p[1] - w[1] * d, p[2] - w[2] * d], n, typeof ex === 'function' ? ex(p, n, i) : ex)); } return v; };
  const n0 = out.t.length;
  for (let i = 0; i < tris.length; i += 3) flip ? out.tri(id(tris[i]), id(tris[i + 2]), id(tris[i + 1])) : out.tri(id(tris[i]), id(tris[i + 1]), id(tris[i + 2])); note('copy ' + out.kind, out, n0);
}
// Sweep a small section along an outline. rows: [towards the opening (m), out of the surface (m), normal blend 0 = surface .. 1 = facing the opening]
export function sweep(m, chain, out, rows, { ex, side = 1, dir } = {}) {
  const ids = thin(m, chain), n = ids.length, P = ids.map(i => m.pos(i)), N = ids.map(i => m.nor(i)), base = out.count, R = rows.length, cl = chain.closed;
  for (let i = 0; i < n; i++) {
    const a = P[cl ? (i + n - 1) % n : Math.max(0, i - 1)], b = P[cl ? (i + 1) % n : Math.min(n - 1, i + 1)], T = V.norm(V.sub(b, a)); let I = V.norm(V.cross(N[i], T)); if (side < 0) I = I.map(c => -c); if (P[i][0] < 1e-6) { I[0] = 0; I = V.norm(I); }
    for (const [x, y, k] of rows) { const o = dir ? dir(P[i], N[i], I) : N[i], p = [0, 1, 2].map(c => P[i][c] + I[c] * x + (y < 0 ? o[c] : N[i][c]) * y), nn = V.norm([0, 1, 2].map(c => N[i][c] * Math.cos(k * Math.PI / 2) + I[c] * Math.sin(k * Math.PI / 2))); out.v(p, nn, typeof ex === 'function' ? ex(P[i], y) : ex); }
  }
  const n0 = out.t.length; for (let i = 0; i < (cl ? n : n - 1); i++) for (let r = 0; r < R - 1; r++) { const a = base + i * R + r, b = base + ((i + 1) % n) * R + r; side > 0 ? out.t.push(a, b, b + 1, a, b + 1, a + 1) : out.t.push(a, b + 1, b, a, a + 1, b + 1); } note('sweep ' + out.kind, out, n0);
}
// drop outline points that add nothing: keeps corners, thins straights
function thin(m, { ids, closed }) {
  const n = ids.length; if (n < 8) return ids; const out = [ids[0]], P = i => m.pos(ids[(i + n) % n]); let last = P(0), ld = V.norm(V.sub(P(1), P(0)));
  for (let i = 1; i < n - 1; i++) { const p = P(i), d = V.sub(P(i + 1), p), nd = V.len(d) > 1e-5 ? V.norm(d) : ld, L = V.len(V.sub(p, last)); if (L < .004 && !(p[0] < 1e-6)) continue; if (L > .045 || V.dot(nd, ld) < .9925 && L > .006) { out.push(ids[i]); last = p; ld = nd; } }
  if (!closed || V.len(V.sub(P(n - 1), last)) > .003) out.push(ids[n - 1]); return out;
}
