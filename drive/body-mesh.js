// Turns the implicit body into a structured, curvature-adaptive mesh and cuts it along exact outlines (arches, glass, lamps, grilles).
// Everything works on the car's left half (x >= 0); the caller mirrors it.
import { clamp, lerp } from './shared.js';

const TAU = Math.PI / 2;
// Capsule ray cast: flat loops along the car, hemispherical ones wrapping the nose and tail, so mesh lines follow the bumpers round.
export function shellGrid(S, { loops = 150, around = 62 } = {}) {
  const core = S.moulded ? .5 * S.W2 : 0, qx = core ? .45 : 1; if (core && loops > 100) { loops = Math.round(loops * 1.45); around = Math.round(around * 1.55); } // a sculpted car is sampled from a wide core, so rays drop into valleys instead of skimming past them
  const { zN, zT, H } = S, yM = S.y0 + (S.sculpted ? .26 : .44) * (S.belt - S.y0) + .02, za = zN - .52, zb = zT + (S.boxTail ? .62 : .5), yA = z => { const w = clamp((S.zr + .5 - z) / (S.zr + .5 - zb), 0, 1); return lerp(yM, S.sculpted ? Math.min(S.poleY, yM + .10) : S.poleY, w * w * (3 - 2 * w)); };
  // cap loops are scaled copies of the full section, so they run parallel to the bonnet and boot edges instead of crossing them
  let secF = null, secB = null; const NS = 180, sec = (t, a) => { const q = clamp((a + TAU) / Math.PI * NS, 0, NS - 1e-6), i = q | 0, f = q - i, g = k => t[Math.max(0, Math.min(NS, k))], p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2); return p1 + .5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0))); };
  const dir = (s, a, o) => { // s: < 0 nose cap angle, 0..1 along, > 1 tail cap
    let z = s < 0 ? za : s > 1 ? zb : lerp(za, zb, s), ph = s < 0 ? -s : s > 1 ? 1 - s : 0;
    const c = Math.cos(ph) * (s < 0 && secF ? sec(secF, a) : s > 1 && secB ? sec(secB, a) : .5), e = Math.sin(ph) * .5, n = Math.hypot(c, e) || 1;
    o[4] = core * Math.cos(ph) * Math.cos(a); o[0] = z; o[1] = c / n * Math.cos(a) * qx; o[2] = c / n * Math.sin(a); o[3] = e / n; return o;
  };
  const o = [0, 0, 0, 0, 0], cast = (s, a, near = 0) => { // distance along the ray to the outermost crossing (marching out from the axis)
    dir(s, a, o); const y = yA(o[0]), g = t => S.f(o[4] + o[1] * t, y + o[2] * t, o[0] + o[3] * t); let lo, hi;
    if (near) { lo = near - .012; hi = near + .012; let i = 0; while (g(lo) > 0 && i++ < 12) { hi = lo; lo -= .03; } i = 0; while (g(hi) < 0 && i++ < 12) { lo = hi; hi += .03; } }
    else { lo = .08; hi = lo; let v = g(lo); for (let i = 0; i < 120; i++) { hi = lo + clamp(-v * .75, .012, .16); v = g(hi); if (v > 0) break; lo = hi; } }
    let a0 = g(lo), b0 = g(hi); for (let i = 0; i < 14 && hi - lo > 1e-6; i++) { let m = i % 3 === 2 ? (lo + hi) / 2 : lo - a0 * (hi - lo) / (b0 - a0); if (!(m > lo && m < hi)) m = (lo + hi) / 2; const v = g(m); if (v < 0) { lo = m; a0 = v; } else { hi = m; b0 = v; } if (Math.abs(v) < 2e-7) { lo = hi = m; break; } }
    return (lo + hi) / 2;
  };
  const at = (s, a, t) => { dir(s, a, o); return [o[4] + o[1] * t, yA(o[0]) + o[2] * t, o[0] + o[3] * t]; };
  const section = s => { const t = Array.from({ length: NS + 1 }, (_, i) => cast(s, -TAU + Math.PI * i / NS)); for (let k = 0; k < 4; k++) for (let i = 1; i < NS; i++) t[i] = (t[i - 1] + 2 * t[i] + t[i + 1]) / 4; return t; };
  { const a = section(0), b = section(1); secF = a; secB = b; }
  // 1. place the loops: equal arc length measured on several rays, denser where the surface bends
  const FN = 260, probe = [-.45, 0, .25, .5, .8, 1.15, 1.56], cum = [0], ss = []; let prev = null, prevD = null;
  const sOf = i => { const q = i / FN; return q < .16 ? -(1 - q / .16) * TAU : q > .84 ? 1 + (q - .84) / .16 * TAU : (q - .16) / .68; };
  for (let i = 0; i <= FN; i++) {
    const s = sOf(i), pts = probe.map(a => at(s, a, cast(s, a))); ss.push(s); let ds = 0, dirs = [];
    if (prev) { pts.forEach((p, j) => { const v = [p[0] - prev[j][0], p[1] - prev[j][1], p[2] - prev[j][2]], n = Math.hypot(...v) || 1e-9; dirs.push(v.map(c => c / n)); const turn = prevD?.[j] ? Math.acos(clamp(v[0] / n * prevD[j][0] + v[1] / n * prevD[j][1] + v[2] / n * prevD[j][2], -1, 1)) : 0; ds = Math.max(ds, Math.min(n, .06) + Math.min(turn, .30) * .24); }); cum.push(cum[i - 1] + ds); prevD = dirs; }
    prev = pts;
  }
  const sm = cum.slice(); for (let p = 0; p < 3; p++) for (let i = 1; i < FN; i++) sm[i] = (sm[i - 1] + cum[i] * 2 + cum[i + 1]) / 4;
  const S2 = []; for (let i = 0, j = 0; i <= loops; i++) { const t = sm[FN] * i / loops; while (j < FN - 1 && sm[j + 1] < t) j++; S2.push(lerp(ss[j], ss[j + 1], clamp((t - sm[j]) / (sm[j + 1] - sm[j] || 1), 0, 1))); }
  S2[0] = -TAU; S2[loops] = 1 + TAU;
  // 2. angles per loop from a coarse cast, equalised by arc length and curvature, smoothed along the car
  const C = 84, A = i => -TAU + Math.PI * i / C, w = [], rad = [];
  for (let i = 0; i <= loops; i++) {
    const s = S2[i], r = [], pts = []; let near = 0; for (let j = 0; j <= C; j++) { near = cast(s, A(j), 0); r.push(near); pts.push(at(s, A(j), near)); } rad.push(r);
    const W = []; for (let j = 0; j < C; j++) {
      const p = pts[j], q = pts[j + 1], b = pts[j - 1] || p, n = pts[j + 2] || q, d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      const turn = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]], m = Math.hypot(...u) * Math.hypot(...v); return m < 1e-12 ? 0 : Math.acos(clamp((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / m, -1, 1)); };
      const low = A(j) < -.75 ? .3 : 1; W.push((d + .07 * Math.min(.7, turn(b, p, q) + turn(p, q, n))) * low + .0035);
    } const tot = W.reduce((a, b) => a + b); w.push(W.map(v => v / tot));
  }
  const nv = around + 1, P = new Float64Array((loops + 1) * nv * 3), Nn = new Float64Array(P.length), uv = new Float64Array((loops + 1) * nv * 2), tmp = [0, 0, 0];
  for (let i = 0; i <= loops; i++) {
    const W = new Float64Array(C); let tot = 0; for (let e = -3; e <= 3; e++) { const g = 4 - Math.abs(e), row = w[clamp(i + e, 0, loops)]; for (let j = 0; j < C; j++) W[j] += row[j] * g; } for (const v of W) tot += v;
    let j = 0, acc = 0; const s = S2[i];
    for (let n = 0; n <= around; n++) {
      const t = tot * n / around; while (j < C - 1 && acc + W[j] < t) acc += W[j++];
      const fr = n === around ? 1 : clamp((t - acc) / W[j], 0, 1), a = n === around ? TAU : n === 0 ? -TAU : lerp(A(j), A(j + 1), fr), r = cast(s, a, lerp(rad[i][j], rad[i][j + 1], fr)), p = at(s, a, r), id = i * nv + n;
      if (n === 0 || n === around) p[0] = 0; if (i === 0 || i === loops) p[0] = Math.abs(p[0]) < 1e-9 ? 0 : p[0];
      S.normal(p[0], p[1], p[2], tmp); if (p[0] === 0) { tmp[0] = 0; }
      P.set(p, id * 3); Nn.set(tmp, id * 3); uv[id * 2] = i / loops; uv[id * 2 + 1] = n / around;
    }
  }
  const tris = [];
  for (let i = 0; i < loops; i++) for (let n = 0; n < around; n++) {
    const pole = q => q < nv ? 0 : q >= loops * nv ? loops * nv : q, a = pole(i * nv + n), b = pole(i * nv + n + 1), c = pole((i + 1) * nv + n), e = pole((i + 1) * nv + n + 1); // split quads along the shorter diagonal
    const d1 = Math.hypot(P[a * 3] - P[e * 3], P[a * 3 + 1] - P[e * 3 + 1], P[a * 3 + 2] - P[e * 3 + 2]), d2 = Math.hypot(P[b * 3] - P[c * 3], P[b * 3 + 1] - P[c * 3 + 1], P[b * 3 + 2] - P[c * 3 + 2]);
    const add = (x, y, z) => { if (x !== y && y !== z && x !== z && dist(P, x, y) > 1e-7 && dist(P, y, z) > 1e-7 && dist(P, x, z) > 1e-7) tris.push(x, y, z); };
    if (d1 < d2) { add(a, e, b); add(a, c, e); } else { add(a, c, b); add(b, c, e); }
  }
  const m = new Half(S); m.p = Array.from(P); m.n = Array.from(Nn); m.uv = Array.from(uv); m.grid = { loops, around, nv, P }; m.tris = tris; return m;
}
const dist = (P, a, b) => Math.abs(P[a * 3] - P[b * 3]) + Math.abs(P[a * 3 + 1] - P[b * 3 + 1]) + Math.abs(P[a * 3 + 2] - P[b * 3 + 2]);

// Editable half mesh. Regions are signed distance functions of a surface point (negative inside).
export class Half {
  constructor(S) { this.S = S; this.p = []; this.n = []; this.uv = []; this.tris = []; }
  pos(i) { return [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]]; }
  nor(i) { return [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]]; }
  mid(a, b, t, snap = true) { // new vertex on the edge, pulled onto the true surface
    const { p, n, uv, S } = this, q = [0, 1, 2].map(c => lerp(p[a * 3 + c], p[b * 3 + c], t)), m = [0, 0, 0], mid = q[0] < 1e-9, onP = p[a * 3] === 0 && p[b * 3] === 0;
    for (let i = 0; i < (snap ? 2 : 0); i++) { S.normal(q[0], q[1], q[2], m); const d = clamp(S.f(q[0], q[1], q[2]), -.01, .01); if (onP) m[0] = 0; q[0] -= m[0] * d; q[1] -= m[1] * d; q[2] -= m[2] * d; }
    S.normal(q[0], q[1], q[2], m); if (onP) { q[0] = 0; m[0] = 0; }
    p.push(...q); n.push(...m); uv.push(lerp(uv[a * 2], uv[b * 2], t), lerp(uv[a * 2 + 1], uv[b * 2 + 1], t)); return p.length / 3 - 1;
  }
  // Split triangles only where an outline curves inside them, conforming across neighbours.
  refine(tris, sdf, tol = .0009, passes = 2) {
    for (let k = 0; k < passes; k++) {
      const val = new Map(), V = i => { let v = val.get(i); if (v === undefined) val.set(i, v = sdf(...this.pos(i), this.nor(i))); return v; }, cut = new Map(), key = (a, b) => a < b ? a * 4194304 + b : b * 4194304 + a;
      const test = (a, b) => { const id = key(a, b); if (cut.has(id)) return; const L = Math.hypot(this.p[a * 3] - this.p[b * 3], this.p[a * 3 + 1] - this.p[b * 3 + 1], this.p[a * 3 + 2] - this.p[b * 3 + 2]), va = V(a), vb = V(b); if (L < .007 || Math.min(Math.abs(va), Math.abs(vb)) > L * 1.1) { cut.set(id, 0); return; } const q = [0, 1, 2].map(c => (this.p[a * 3 + c] + this.p[b * 3 + c]) / 2), m = [0, 1, 2].map(c => (this.n[a * 3 + c] + this.n[b * 3 + c]) / 2), v = sdf(...q, m); cut.set(id, Math.abs(v - (va + vb) / 2) > tol && Math.abs(v) < L ? -1 : 0); };
      for (let i = 0; i < tris.length; i += 3) { test(tris[i], tris[i + 1]); test(tris[i + 1], tris[i + 2]); test(tris[i + 2], tris[i]); }
      const get = (a, b) => { const id = key(a, b), v = cut.get(id); if (!v) return 0; if (v > 0) return v; const m = this.mid(a, b, .5); cut.set(id, m); return m; }, out = []; let any = 0;
      for (let i = 0; i < tris.length; i += 3) {
        const a = tris[i], b = tris[i + 1], c = tris[i + 2], x = get(a, b), y = get(b, c), z = get(c, a), n = !!x + !!y + !!z; if (!n) { out.push(a, b, c); continue; } any = 1;
        if (n === 3) out.push(a, x, z, x, b, y, z, y, c, x, y, z);
        else if (n === 1) x ? out.push(a, x, c, x, b, c) : y ? out.push(a, b, y, a, y, c) : out.push(a, b, z, z, b, c);
        else !x ? out.push(z, y, c, a, b, y, a, y, z) : !y ? out.push(a, x, z, x, b, c, x, c, z) : out.push(x, b, y, a, x, y, a, y, c);
      }
      tris = out; if (!any) break;
    }
    return tris;
  }
  // Cut along sdf = 0. Returns inside and outside triangles plus the outline as ordered chains of vertex ids (inside on the left).
  cut(tris, sdf, refine = true, tol) {
    if (refine) tris = tol ? this.refine(tris, sdf, tol, tol < .01 ? 3 : 1) : this.refine(tris, sdf);
    const val = new Map(), V = i => { let v = val.get(i); if (v === undefined) { v = sdf(...this.pos(i), this.nor(i)); if (Math.abs(v) < 2e-5) v = 0; val.set(i, v); } return v; }, edge = new Map(), inside = [], outside = [], segs = [];
    const x = (a, b) => { const id = a < b ? a * 4194304 + b : b * 4194304 + a; let v = edge.get(id); if (v !== undefined) return v; if (a > b) [a, b] = [b, a]; let va = V(a), vb = V(b), t = va / (va - vb); for (let i = 0; i < 2; i++) { const q = [0, 1, 2].map(c => lerp(this.p[a * 3 + c], this.p[b * 3 + c], t)), m = [0, 1, 2].map(c => lerp(this.n[a * 3 + c], this.n[b * 3 + c], t)), f = sdf(...q, m); t = clamp(t + f / (va - vb), .002, .998); } v = this.mid(a, b, t); val.set(v, 0); edge.set(id, v); return v; };
    for (let i = 0; i < tris.length; i += 3) {
      const T = [tris[i], tris[i + 1], tris[i + 2]], s = T.map(j => Math.sign(V(j)));
      if (s.every(v => v <= 0)) { inside.push(...T); for (let e = 0; e < 3; e++) if (s[e] === 0 && s[(e + 1) % 3] === 0 && s[(e + 2) % 3] < 0) segs.push([T[e], T[(e + 1) % 3]]); continue; }
      if (s.every(v => v >= 0)) { outside.push(...T); continue; }
      const inn = [], out = [], on = [];
      for (let e = 0; e < 3; e++) { const a = T[e], b = T[(e + 1) % 3], sa = s[e], sb = s[(e + 1) % 3]; if (sa <= 0) inn.push(a); if (sa >= 0) out.push(a); if (sa === 0) on.push([a, inn.length - 1]); if (sa * sb < 0) { const m = x(a, b); inn.push(m); out.push(m); on.push([m, inn.length - 1]); } }
      for (let e = 1; e < inn.length - 1; e++) inside.push(inn[0], inn[e], inn[e + 1]); for (let e = 1; e < out.length - 1; e++) outside.push(out[0], out[e], out[e + 1]);
      if (on.length === 2) { const [p, q] = on; (p[1] + 1) % inn.length === q[1] ? segs.push([p[0], q[0]]) : segs.push([q[0], p[0]]); }
    }
    return { inside, outside, chains: chain(segs) };
  }
}
function chain(segs) {
  const next = new Map(), prev = new Map(), out = []; for (const [a, b] of segs) if (a !== b) { next.set(a, b); prev.set(b, a); }
  const seen = new Set(), run = a => { const c = [a]; seen.add(a); let b = next.get(a); while (b !== undefined && !seen.has(b)) { c.push(b); seen.add(b); b = next.get(b); } return { ids: c, closed: b === a && c.length > 2 }; };
  for (const a of next.keys()) if (!prev.has(a) && !seen.has(a)) out.push(run(a)); for (const a of next.keys()) if (!seen.has(a)) out.push(run(a));
  return out.filter(c => c.ids.length > 1);
}
// ---- 2D outlines
export const roundPoly = (pts, r = 0) => { // signed distance to a polygon with rounded corners (points in any order round, r = corner radius)
  let area = 0; const n = pts.length; for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; } const P = area < 0 ? pts.slice().reverse() : pts.slice(), R = Array.isArray(r) ? (area < 0 ? r.slice().reverse() : r) : P.map(() => r);
  // replace each corner by an arc, then use a plain polygon distance
  const q = []; for (let i = 0; i < n; i++) {
    const a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n], u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(...u), lv = Math.hypot(...v), cs = clamp((u[0] * v[0] + u[1] * v[1]) / (lu * lv || 1), -.9999, .9999), half = Math.acos(cs) / 2, t = Math.min(R[i] / Math.tan(half), lu * .48, lv * .48);
    if (t < .001) { q.push(b); continue; } const s = [b[0] + u[0] / lu * t, b[1] + u[1] / lu * t], e = [b[0] + v[0] / lv * t, b[1] + v[1] / lv * t], N = 8; for (let j = 0; j <= N; j++) { const w = j / N, k = (1 - w) * (1 - w), m = 2 * w * (1 - w) * .86 + 0, o = w * w, z = k + m + o; q.push([(s[0] * k + b[0] * m + e[0] * o) / z, (s[1] * k + b[1] * m + e[1] * o) / z]); }
  }
  return polyDist(q);
};
export const polyDist = q => { const n = q.length; const f = (x, y) => { let d = 1e9, s = 1; for (let i = 0, j = n - 1; i < n; j = i++) { const ax = q[i][0], ay = q[i][1], ex = q[j][0] - ax, ey = q[j][1] - ay, wx = x - ax, wy = y - ay, t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12), 0, 1), bx = wx - ex * t, by = wy - ey * t; d = Math.min(d, bx * bx + by * by); const c1 = y >= ay, c2 = y < q[j][1], c3 = ex * wy > ey * wx; if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s; } return s * Math.sqrt(d); }; f.pts = q; return f; };
