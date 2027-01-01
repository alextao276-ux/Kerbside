// Buildings: footprints with rounded corners swept into tiers, setbacks, cornices and roof plant, and one facade shader
// that gives every wall real window depth (recess parallax, then a room behind the glass by interior mapping).
import * as THREE from 'three';
import { clamp, lerp, rng, patch, probeU } from './shared.js';
import { worldMat, W, WEATHER } from './world-mat.js';

// ---------- footprints: a list of runs, each a run of points [x, z, nx, nz] ----------
// Points run anticlockwise seen from above with +x right and +z up the page; normals point out.
export function rpoly(P, R, seg = 5) {
  const n = P.length, runs = []; let area = 0; for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; } if (area < 0) { P = [...P].reverse(); if (Array.isArray(R)) R = [...R].reverse(); }
  const C = P.map((b, i) => { const a = P[(i + n - 1) % n], c = P[(i + 1) % n], r0 = Math.max(.12, Array.isArray(R) ? R[i] : R); let ux = a[0] - b[0], uz = a[1] - b[1], vx = c[0] - b[0], vz = c[1] - b[1]; const ul = Math.hypot(ux, uz), vl = Math.hypot(vx, vz); ux /= ul; uz /= ul; vx /= vl; vz /= vl; const h = Math.acos(clamp(ux * vx + uz * vz, -1, 1)) / 2, t = Math.min(r0 / Math.tan(h), ul * .49, vl * .49), r = t * Math.tan(h), cv = -(ux * vz - uz * vx) > 0 ? 1 : -1; const bl = Math.hypot(ux + vx, uz + vz) || 1, cx = b[0] + (ux + vx) / bl * r / Math.sin(h), cz = b[1] + (uz + vz) / bl * r / Math.sin(h); return { r, cv, cx, cz, a: [b[0] + ux * t, b[1] + uz * t], b: [b[0] + vx * t, b[1] + vz * t] }; });
  for (let i = 0; i < n; i++) {
    const c = C[i], e = C[(i + 1) % n], a0 = Math.atan2(c.a[1] - c.cz, c.a[0] - c.cx); let da = Math.atan2(c.b[1] - c.cz, c.b[0] - c.cx) - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const k = Math.max(1, c.r < .3 ? Math.min(2, seg) : Math.min(seg, Math.ceil(c.r * 2))), arc = []; for (let j = 0; j <= k; j++) { const t = a0 + da * j / k, x = Math.cos(t), z = Math.sin(t); arc.push([c.cx + x * c.r, c.cz + z * c.r, x * c.cv, z * c.cv]); } runs.push(arc);
    const dx = e.a[0] - c.b[0], dz = e.a[1] - c.b[1], l = Math.hypot(dx, dz); if (l > .02) runs.push([[c.b[0], c.b[1], dz / l, -dx / l], [e.a[0], e.a[1], dz / l, -dx / l]]);
  }
  return runs;
}
export const rect = (w, d, r = .15, seg = 5) => rpoly([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], r, seg);
const ell = (w, d, seg = 36) => { const o = []; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, x = Math.cos(a), z = Math.sin(a); let nx = x / w, nz = z / d; const l = Math.hypot(nx, nz); o.push([x * w / 2, z * d / 2, nx / l, nz / l]); } return [o]; };
const xf = (fp, s, rot = 0, dx = 0, dz = 0) => { const c = Math.cos(rot), n = Math.sin(rot); return fp.map(r => r.map(([x, z, a, b]) => [(x * c - z * n) * s + dx, (x * n + z * c) * s + dz, a * c - b * n, a * n + b * c])); };
const off = (fp, t) => fp.map(r => r.map(([x, z, a, b]) => [x + a * t, z + b * t, a, b]));

// ---------- builder ----------
// Kinds: 0 windows, 1 trim, 2 flat roof, 3 shopfront, 4 glowing, 5 plant metal, 6 tiles, 7 timber, 8 plain wall, 9 balcony glass
export class Geo {
  constructor(lod = 0) { this.lod = lod; this.p = []; this.n = []; this.f = []; this.k = []; this.i = []; }
  v(x, y, z, a, b, c, u, len, y0, y1, k) { this.p.push(x, y, z); this.n.push(a, b, c); this.f.push(u, len, y0, y1); this.k.push(k); return this.p.length / 3 - 1; }
  band(A, ya, B, yb, kind, y0 = ya, y1 = yb) {
    if (kind === 0 || kind === 3) kind += .03 * ((this.nb = (this.nb || 0) + 1) % 9); // a small offset tells neighbouring units apart, so shops differ
    A.forEach((ra, ri) => { const rb = B[ri]; let len = 0; for (let i = 1; i < ra.length; i++) len += Math.hypot(ra[i][0] - ra[i - 1][0], ra[i][1] - ra[i - 1][1]); if (len < 1e-4) return; let u = 0, pa, pb;
      ra.forEach((q, i) => { if (i) u += Math.hypot(q[0] - ra[i - 1][0], q[1] - ra[i - 1][1]); const w = rb[i], sl = (q[0] - w[0]) * q[2] + (q[1] - w[1]) * q[3], dy = yb - ya, l = Math.hypot(dy, sl) || 1, a = q[2] * dy / l, c = q[3] * dy / l, b = sl / l;
        const e = this.v(q[0], ya, q[1], a, b, c, len - u, len, y0, y1, kind), g = this.v(w[0], yb, w[1], (q[2] + w[2]) / 2 * dy / l, b, (q[3] + w[3]) / 2 * dy / l, len - u, len, y0, y1, kind); if (i) this.i.push(pa, pb, e, e, pb, g); pa = e; pb = g; }); });
  }
  cap(fp, y, kind, up = 1) { const P = fp.flat().filter((q, i, a) => i === 0 || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > .01); if (Math.hypot(P[0][0] - P.at(-1)[0], P[0][1] - P.at(-1)[1]) < .01) P.pop(); const c = P.map(q => new THREE.Vector2(q[0], q[1])), T = THREE.ShapeUtils.triangulateShape(c, []), b = this.p.length / 3; for (const q of P) this.v(q[0], y, q[1], 0, up, 0, q[0], 99, q[1], 0, kind); for (const t of T) { const [a, d, e] = t, z = (c[d].x - c[a].x) * (c[e].y - c[a].y) - (c[d].y - c[a].y) * (c[e].x - c[a].x); (z > 0) === (up > 0) ? this.i.push(b + a, b + e, b + d) : this.i.push(b + a, b + d, b + e); } }
  // profile: list of [outset, y]
  ledge(fp, prof, kind) { for (let i = 1; i < prof.length; i++) this.band(off(fp, prof[i - 1][0]), prof[i - 1][1], off(fp, prof[i][0]), prof[i][1], kind); }
  cornice(fp, y, h, o, kind = 1) { if (this.lod) return this.ledge(fp, [[0, y - h], [o, y - h * .4], [o, y], [-.05, y]], kind); this.ledge(fp, [[0, y - h], [o * .35, y - h * .92], [o * .42, y - h * .55], [o * .95, y - h * .38], [o, y - h * .3], [o, y - .06], [o - .05, y], [0, y]], kind); }
  parapet(fp, y, h, th = .35, kind = 1) { if (this.lod) { this.band(fp, y, fp, y + h, kind); return this.cap(fp, y + h - .3, 2); } this.ledge(fp, [[0, y], [0, y + h - .05], [-.05, y + h], [-th + .05, y + h], [-th, y + h - .05], [-th, y]], kind); this.cap(off(fp, -th + .02), y + .05, 2); }
  box(x, y, z, w, h, d, kind = 5, r = .06, rot = 0) { if (this.lod) { const f = xf(rect(w, d, .12, 1), 1, rot, x, z); this.band(f, y, f, y + h, kind, y, y + h); return this.cap(f, y + h, kind); } const f = xf(rect(w, d, Math.max(.03, r), Math.max(w, d) < 3 || r < .15 ? 1 : 3), 1, rot, x, z), b = Math.min(r, h * .3); this.band(f, y, f, y + h - b, kind, y, y + h); this.band(f, y + h - b, off(f, -b), y + h, kind); this.cap(off(f, -b), y + h, kind); }
  cyl(x, y, z, r, h, kind = 5, seg = 12, r2 = r) { const f = xf(ell(2, 2, seg), r, 0, x, z), t = xf(ell(2, 2, seg), r2, 0, x, z); this.band(f, y, t, y + h, kind); if (r2 > .03) this.cap(t, y + h, kind); }
  dome(x, y, z, r, h, kind, seg = 16, k = 5) { let a = xf(ell(2, 2, seg), r, 0, x, z), ya = y; for (let i = 1; i <= k; i++) { const t = i / k * Math.PI / 2, b = xf(ell(2, 2, seg), Math.max(.02, r * Math.cos(t)), 0, x, z), yb = y + h * Math.sin(t); this.band(a, ya, b, yb, kind); a = b; ya = yb; } }
  // hip or gable roof over a w x d rectangle, with eaves thickness
  gable(w, d, y, h, ov, kind, hip = 0, x = 0, z = 0, gk = 8) {
    const W = w / 2 + ov, D = d / 2 + ov, k = h / (w / 2), yo = y - ov * k, t = .16, R = Math.max(0, d / 2 + ov - hip * W), q = (a, b, c, e, kd) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), C = new THREE.Vector3(...c), n = B.clone().sub(A).cross(C.clone().sub(A)).normalize(), l = Math.hypot(B.x - A.x, B.z - A.z), s = Math.hypot(C.x - B.x, C.y - B.y, C.z - B.z), b0 = this.p.length / 3; [[a, 0, 0], [b, l, 0], [c, l, s], ...(e ? [[e, 0, s]] : [])].forEach(([p, u, v]) => this.v(p[0] + x, p[1], p[2] + z, n.x, n.y, n.z, u, 99, v, 0, kd)); this.i.push(b0, b0 + 1, b0 + 2); if (e) this.i.push(b0, b0 + 2, b0 + 3); };
    for (const o of [0, t]) { const yy = yo + o, top = y + h + o, kd = o ? kind : 7; const f = (a, b, c, e) => o ? q(a, b, c, e, kd) : q(b, a, e || c, e ? c : undefined, kd); f([W, yy, D], [W, yy, -D], [0, top, -R], [0, top, R]); f([-W, yy, -D], [-W, yy, D], [0, top, R], [0, top, -R]); if (hip) { f([-W, yy, D], [W, yy, D], [0, top, R]); f([W, yy, -D], [-W, yy, -D], [0, top, -R]); } }
    const ed = [[W, yo, D], [W, yo, -D], ...(hip ? [] : [[0, y + h, -D]]), [-W, yo, -D], [-W, yo, D], ...(hip ? [] : [[0, y + h, D]])]; ed.forEach((a, i) => { const b = ed[(i + 1) % ed.length]; q(a, b, [b[0], b[1] + t, b[2]], [a[0], a[1] + t, a[2]], 7); });
    if (!hip) for (const s of [1, -1]) { const a = [s * w / 2, y, s * d / 2], b = [-s * w / 2, y, s * d / 2], c = [0, y + h, s * d / 2]; q(b, a, c, null, gk); }
  }
  geometry(scale = 1) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('aF', new THREE.Float32BufferAttribute(this.f, 4)); g.setAttribute('aK', new THREE.Float32BufferAttribute(this.k, 1)); g.setIndex(this.i); return g; }
}
const roofPlant = (g, r, w, d, y, lod, k = 1) => { if (lod > 1) return; const n = 2 + (r() * 3 * k | 0); g.box((r() - .5) * w * .3, y, (r() - .5) * d * .3, w * .3, 2.6 + r(), d * .28, 8, .1); for (let i = 0; i < n; i++) { const x = (r() - .5) * w * .7, z = (r() - .5) * d * .7; if (r() < .6) { g.box(x, y + .25, z, 1.6 + r() * 2, 1.1 + r() * .8, 1.3 + r(), 5, .08); if (!lod) g.cyl(x, y + 1.6, z, .45, .5, 5, 10); } else g.cyl(x, y, z, .35, 1.4 + r(), 5, 8); } };
const antenna = (g, y, h, x = 0, z = 0) => { g.cyl(x, y, z, .28, h * .45, 5, 6, .18); g.cyl(x, y + h * .45, z, .14, h * .55, 5, 5, .04); };

/* Prototypes. Each returns geometry in metres, front facing +z, base at y = 0 with a skirt below ground. lod 0 near, 1 far.
   w, d, h: nominal size for placement; styles: facade styles it suits (0 curtain wall, 1 brick, 2 concrete, 3 deco, 4 render, 5 sandstone, 6 timber) */
export const PROTOS = {
  slab: { w: 30, d: 24, h: 74, styles: [0, 2], make(g, L, r) { const s = L ? 2 : 6, a = rect(30, 24, 2.6, s), b = rect(26, 20, 4.5, s); g.band(a, -1, a, 5.2, 3, 0, 5.2); if (!L) g.ledge(a, [[0, 5.2], [.5, 5.25], [.55, 5.4], [.5, 5.75], [0, 5.8]], 1); g.band(a, 5.8, a, 14.2, 0); g.parapet(a, 14.2, .9); g.band(b, 14.2, b, 66, 0); g.ledge(b, [[0, 66], [-.6, 66.05], [-.6, 67.4], [0, 67.45], [0, 70]], 1); g.band(b, 70, off(b, -1.6), 74, 0, 70, 74); g.cap(off(b, -1.6), 73.6, 2); roofPlant(g, r, 20, 14, 73.6, L); } },
  bow: { w: 34, d: 26, h: 96, styles: [0], make(g, L) { const s = L ? 18 : 40, a = ell(34, 26, s), q = [[1, 0], [1, 6], [.985, 30], [.95, 60], [.90, 82], [.86, 90]]; g.band(a, -1, a, 6, 3, 0, 6); if (!L) g.ledge(a, [[0, 6], [.9, 6.05], [.95, 6.25], [.9, 6.5], [0, 6.55]], 1); for (let i = 1; i < q.length - 1; i++) g.band(xf(a, q[i][0]), i === 1 ? 6.4 : q[i][1], xf(a, q[i + 1][0]), q[i + 1][1], 0, 6, 90); const t = xf(a, .86); g.ledge(t, [[0, 90], [.25, 90.05], [.25, 95], [0, 96], [-.5, 96], [-.5, 91]], 0); g.cap(off(t, -.45), 91, 2); if (!L) g.cyl(0, 91, 0, 4.5, 3.4, 8, 20); antenna(g, 94, 18); } },
  deco: { w: 28, d: 26, h: 92, styles: [3, 5], make(g, L, r) { const c = 2.2, o = (w, d) => rpoly([[-w / 2 + c, -d / 2], [w / 2 - c, -d / 2], [w / 2, -d / 2 + c], [w / 2, d / 2 - c], [w / 2 - c, d / 2], [-w / 2 + c, d / 2], [-w / 2, d / 2 - c], [-w / 2, -d / 2 + c]], .18, L ? 1 : 2), T = [[28, 26, 0, 26], [23, 21, 26, 50], [18, 16, 50, 68], [13, 11.5, 68, 79]]; T.forEach(([w, d, y0, y1], i) => { const f = o(w, d); if (!i) { g.band(f, -1, f, 6, 3, 0, 6); g.cornice(f, 6.7, .8, .5); g.band(f, 6.7, f, y1, 0, 6.7, y1); } else g.band(f, y0, f, y1, 0); if (!L) { g.cornice(f, y1 + .9, 1.1, .45); const m = i < 3 ? 5 : 3; for (const sg of [1, -1]) for (let k = 0; k < m; k++) { const x = lerp(-w / 2 + c + .3, w / 2 - c - .3, k / (m - 1)), hh = i ? y1 - y0 : y1 - 6.7; g.box(x, i ? y0 : 6.7, sg * (d / 2 + .12), .62, hh + 1.9, .5, 1, .1); const z = lerp(-d / 2 + c + .3, d / 2 - c - .3, k / (m - 1)); g.box(sg * (w / 2 + .12), i ? y0 : 6.7, z, .5, hh + 1.9, .62, 1, .1); } } g.parapet(f, y1 + (L ? 0 : .9), .8); }); const e = rect(8, 7, 1.6, L ? 2 : 5); let y = 79.8; for (const [k, h] of [[1, 3], [.74, 3], [.5, 3.2], [.28, 3.4]]) { const f = xf(e, k); g.band(f, y, xf(e, k * .92), y + h, 4, y, y + h); g.cap(xf(e, k * .92), y + h, 1); y += h; } antenna(g, y - .4, 13); } },
  ware: { w: 26, d: 22, h: 22, styles: [1], make(g, L, r) { const f = rect(26, 22, .4, L ? 1 : 3); g.band(f, -1, f, 5, 3, 0, 5); g.cornice(f, 5.5, .6, .35); g.band(f, 5.5, f, 21, 0); if (!L) { for (let i = 0; i <= 5; i++) for (const s of [1, -1]) g.box(-12.7 + i * 5.08, 5.5, s * 11.02, .7, 15.6, .34, 8, .08); g.ledge(f, [[0, 20.9], [.18, 20.95], [.18, 21.3], [0, 21.3]], 1); } g.cornice(f, 22.6, 1.3, .8); g.parapet(f, 22.6, .7); roofPlant(g, r, 18, 14, 22.6, L); if (!L) { const x = -7, z = -4; for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) g.cyl(x + a, 22.6, z + b, .12, 3, 5, 5); g.cyl(x, 25.5, z, 1.7, 3.1, 7, 16, 1.62); g.cyl(x, 28.6, z, 1.85, 1.3, 5, 16, .05); } } },
  corner: { w: 24, d: 24, h: 30, styles: [1, 5, 3], make(g, L, r) { const f = rpoly([[-12, -12], [12, -12], [12, 12], [-12, 12]], [.3, .3, 6.5, .3], L ? 4 : 12); g.band(f, -1, f, 5.4, 3, 0, 5.4); g.cornice(f, 6.1, .8, .55); g.band(f, 6.1, f, 27, 0, 6.1, 27); if (!L) g.ledge(f, [[0, 22.9], [.22, 22.95], [.3, 23.1], [.22, 23.3], [0, 23.35]], 1); g.cornice(f, 28.6, 1.7, 1.15); g.parapet(f, 28.6, .9); g.cyl(6.2, 28.6, 6.2, 4.2, 3.6, 0, L ? 10 : 24); g.dome(6.2, 32.2, 6.2, 4.5, 3.8, 5, L ? 10 : 24); if (!L) g.cyl(6.2, 35.9, 6.2, .2, 2.2, 5, 6, .04); roofPlant(g, r, 14, 12, 28.6, L); } },
  office: { w: 32, d: 22, h: 44, styles: [2], make(g, L, r) { const f = rect(32, 22, 3.4, L ? 2 : 5), n = 10, fh = 3.75; const c = rect(29, 19, 2.6, L ? 2 : 5); g.band(c, -1, c, 5, 3, 0, 5); for (let i = 0; i < n; i++) { const y = 5 + i * fh; if (L) { g.band(f, y, f, y + fh, 0, 5, 5 + n * fh); } else { g.ledge(f, [[-1.6, y], [-.03, y], [0, y + .06], [0, y + 1.18], [-.55, y + 1.2]], 1); g.band(off(f, -.55), y + 1.2, off(f, -.55), y + fh, 0, y + 1.0, y + fh + .15); } } if (L) g.cap(f, 5, 1, -1); const y = 5 + n * fh; g.ledge(f, [[-1.2, y], [-.05, y], [0, y + .05], [0, y + 1.6], [-.05, y + 1.65], [-.4, y + 1.65], [-.4, y]], 1); g.cap(off(f, -.4), y + .1, 2); roofPlant(g, r, 24, 14, y + .1, L, 1.5); } },
  twist: { w: 26, d: 26, h: 118, styles: [0], make(g, L) { const n = L ? 9 : 22, b = rect(25, 25, 7, L ? 2 : 5); g.band(b, -1, b, 7, 3, 0, 7); g.ledge(b, [[0, 7], [.7, 7.05], [.7, 7.6], [0, 7.65]], 1); let A = b, ya = 7.4; for (let i = 1; i <= n; i++) { const t = i / n, B = xf(b, 1 - .22 * t * t, t * 1.15), yb = 7.4 + t * 104; g.band(A, ya, B, yb, 0, 7.4, 111.4); A = B; ya = yb; } g.ledge(A, [[0, ya], [.2, ya + .05], [.2, ya + 4], [-.3, ya + 4], [-.3, ya + .2]], 1); g.cap(off(A, -.2), ya + .4, 2); if (!L) g.box(0, ya + .4, 0, 8, 3, 8, 8, .6, 1.15); antenna(g, ya + 1, 14); } },
  hotel: { w: 36, d: 18, h: 40, styles: [4, 2], make(g, L, r) { const f = rpoly([[-18, -9], [18, -9], [18, 5], [10, 9], [-10, 9], [-18, 5]], 2.2, L ? 2 : 5), n = 10, fh = 3.3; g.band(f, -1, f, 5, 3, 0, 5); g.ledge(f, [[0, 5], [1.6, 5.02], [1.65, 5.2], [1.6, 5.4], [0, 5.45]], 1); g.band(f, 5.4, f, 5.4 + n * fh, 0, 5.4, 5.4 + n * fh); if (!L) for (let i = 1; i < n; i++) { const y = 5.4 + i * fh, q = f.filter((_, j) => j >= 4 && j <= 11); g.ledge(q, [[0, y - .16], [1.27, y - .13], [1.3, y + .03], [0, y + .04]], 1); g.ledge(q, [[1.24, y], [1.22, y + 1.02], [1.18, y]], 9); } const y = 5.4 + n * fh; g.cornice(f, y + .6, .7, .5); g.parapet(f, y + .6, .8); const p = rpoly([[-13, -7], [13, -7], [13, 2], [8, 5], [-8, 5], [-13, 2]], 2, L ? 2 : 4); g.band(p, y + .6, p, y + 4, 0); g.ledge(p, [[0, y + 4], [1.2, y + 4.02], [1.25, y + 4.15], [1.2, y + 4.3], [0, y + 4.32]], 1); g.cap(off(p, .1), y + 4.3, 2); } },
  row: { w: 24, d: 16, h: 11, styles: [1, 4, 5], make(g, L, r) { for (let i = 0; i < 3; i++) { const h = 9 + [0, 1.6, .7][i], f = xf(rect(7.94, 16, .16, L ? 1 : 2), 1, 0, -8 + i * 8, [0, .25, -.1][i]); g.band(f, -1, f, 4.2, 3, 0, 4.2); g.cornice(f, 4.8, .65, .32); g.band(f, 4.8, f, h, 0); g.cornice(f, h + .8, .9, .6); if (i === 1 && !L) { g.parapet(f, h + .8, .9); g.box(-8 + i * 8, h + .8, 8 + .1, 3.4, 1.9, .5, 1, .12); g.cyl(-8 + i * 8, h + 2.0, 8.05, 1.0, .9, 1, 14, .2); } else g.parapet(f, h + .8, 1.0 + .4 * i); if (!L) g.box(-9 + i * 8, h + .8, -5, 1, 2.2, .7, 8, .05); } } },
  ell: { w: 34, d: 30, h: 34, styles: [2, 0, 4, 1], make(g, L, r) { const f = rpoly([[-17, -15], [17, -15], [17, 1], [1, 1], [1, 15], [-17, 15]], [1.6, 1.6, 3, 4, 3, 1.6], L ? 2 : 6); g.band(f, -1, f, 5, 3, 0, 5); if (!L) g.ledge(f, [[0, 5], [.5, 5.03], [.55, 5.2], [.5, 5.5], [0, 5.55]], 1); g.band(f, 5.5, f, 30, 0, 5.5, 30); g.parapet(f, 30, 1); const p = rpoly([[-14, -12], [12, -12], [12, -3], [-4, -3], [-4, 11], [-14, 11]], 1.4, L ? 2 : 4); g.band(p, 30, p, 34.4, 0); g.ledge(p, [[0, 34.4], [.9, 34.42], [.95, 34.6], [.9, 34.8], [0, 34.85]], 1); g.cap(off(p, .1), 34.8, 2); roofPlant(g, r, 12, 8, 34.8, L); } },
  drum: { w: 26, d: 26, h: 58, styles: [2, 0], make(g, L) { const a = ell(26, 26, L ? 16 : 32); g.band(a, -1, a, 6, 3, 0, 6); g.ledge(a, [[0, 6], [1.4, 6.03], [1.5, 6.25], [1.4, 6.6], [0, 6.65]], 1); const n = L ? 1 : 12; for (let i = 0; i < n; i++) { const y0 = 6.6 + i * 46 / n, y1 = 6.6 + (i + 1) * 46 / n; g.band(xf(a, .95), y0, xf(a, .95), y1, 0, y0, y1); if (!L) g.ledge(xf(a, .95), [[0, y1 - .25], [.82, y1 - .16], [.82, y1 + .1], [0, y1 + .15]], 1); } const t = xf(a, .8); g.cap(xf(a, .96), 52.75, 2); g.band(t, 52.6, t, 56.6, 0); g.ledge(t, [[0, 56.6], [2.6, 57.6], [2.7, 57.9], [2.4, 58.2], [0, 57.8]], 1); g.cap(t, 57.8, 2); } },
  civic: { w: 40, d: 26, h: 34, styles: [5], make(g, L, r) { const f = rect(40, 24, .5, 3), b = off(f, 1); g.ledge(b, [[1.8, -.5], [1.8, .5], [1.2, .5], [1.2, 1], [.6, 1], [.6, 1.5], [0, 1.5]], 1); g.cap(b, 1.5, 1); g.band(f, 1.5, f, 15, 0, 1.5, 15); g.cornice(f, 16.8, 1.8, 1); g.parapet(f, 16.8, 1.2); if (!L) { for (let i = 0; i < 6; i++) { const x = -8.5 + i * 3.4; g.cyl(x, 1.5, 15.2, .95, .5, 1, 14); g.cyl(x, 2, 15.2, .78, 11, 1, 14, .64); g.cyl(x, 13, 15.2, .66, .5, 1, 14, .95); g.box(x, 13.5, 15.2, 2, .4, 2, 1, .06); } } g.box(0, 13.9, 13.8, 22, 2.2, 5.2, 1, .12); g.gable(5.2, 22, 16, 3.4, .3, 5, 0, 0, 13.8, 1); const t = xf(ell(2, 2, L ? 14 : 28), 7.2, 0, 0, -1); g.band(t, 16.8, t, 23, 0, 16.8, 23); g.cornice(t, 23.8, .9, .7); g.dome(0, 23.8, -1, 7, 7.4, 5, L ? 14 : 28, L ? 4 : 8); g.cyl(0, 31, -1, 1.2, 2, 1, 12); g.dome(0, 33, -1, 1.3, 1.6, 5, 12, 3); } },
  // coast
  villaM: { w: 17, d: 13, h: 8, styles: [4], make(g, L, r) { const s = L ? 2 : 6, a = rpoly([[-8, -6], [8, -6], [8, 3], [3, 5], [-8, 5]], 1.1, s), b = rpoly([[-7.5, -5.5], [3, -5.5], [3, 2.2], [-7.5, 2.2]], [.5, .5, 2.6, .5], s); g.band(off(a, 1.4), -4, off(a, 1.4), 0, 8); g.cap(off(a, 1.4), .02, 1); g.band(a, 0, a, 3.2, 0, 0, 3.2); g.ledge(a, [[0, 3.2], [1.1, 3.2], [1.18, 3.28], [1.18, 3.42], [1.1, 3.5], [0, 3.5]], 1); g.cap(off(a, .5), 3.5, 1); g.band(b, 3.5, b, 6.7, 0, 3.5, 6.7); g.ledge(b, [[0, 6.7], [.9, 6.7], [.98, 6.78], [.98, 6.9], [.9, 7], [0, 7]], 1); g.cap(off(b, .3), 7, 2); if (!L) { const q = a.filter((_, i) => i > 2 && i < 9); g.ledge(q, [[.9, 3.5], [.9, 4.45], [.86, 4.45], [.86, 3.5]], 9); for (const x of [4.6, 7.2]) g.cyl(x, 0, 4.4, .13, 3.2, 1, 8); g.box(-5, 7, -3, .8, 1, .8, 8, .05); } } },
  villaT: { w: 16, d: 12, h: 9, styles: [4], make(g, L) { const a = rect(12, 9, .2, 2), b = xf(rect(5, 6.4, .2, 2), 1, 0, 6.6, 1.6); g.band(off(a, .6), -4, off(a, .6), .2, 5 * 0 + 8); g.cap(off(a, .6), .2, 1); g.band(a, .2, a, 6.4, 0, .2, 6.4); g.gable(9, 12, 6.4, 1.9, .7, 6, 1); const p = g.p; for (let i = 0; i < 0; i++); g.band(b, -4, b, 3.6, 0, .2, 3.6); g.gable(5, 6.4, 3.6, 1.2, .5, 6, 1, 6.6, 1.6); if (!L) { for (let i = 0; i < 4; i++) g.cyl(-5.2 + i * 2.7, .2, 6.6, .18, 2.7, 1, 10, .15); g.box(-1.15, 2.9, 5.6, 9, .3, 2.6, 7, .04); g.box(-3, 7, -1, .8, 2.4, .8, 8, .05); g.cyl(4.4, 0, 6, 0.01, .01, 1, 3); } } },
  // alpine
  chalet: { w: 13, d: 12, h: 9, styles: [6], make(g, L) { const a = rect(11, 10, .12, 1), b = rect(11.5, 10.5, .15, 1); g.band(b, -3, b, 0, 8); g.band(b, 0, b, 2.6, 0, .02, 2.6); g.cap(b, 2.6, 7); g.band(a, 2.6, a, 5.4, 0, 2.6, 5.4); g.gable(11, 10, 5.4, 3.5, 1.35, 6, 0, 0, 0, 7); if (!L) { g.box(0, 2.6, 6.1, 11, .16, 1.9, 7, .03); for (let i = 0; i < 12; i++) g.box(-5.3 + i * .963, 2.76, 6.98, .1, .82, .05, 7, .01); g.box(0, 3.58, 6.98, 10.9, .1, .12, 7, .02); for (const x of [-5.2, 0, 5.2]) g.box(x, -1, 6.8, .22, 3.7, .22, 7, .02); g.box(2.8, 6.6, -1.5, .9, 3.2, .9, 8, .05); g.box(2.8, 9.8, -1.5, 1.15, .18, 1.15, 1, .03); } } },
  barn: { w: 12, d: 18, h: 8, styles: [6], make(g, L) { const a = rect(10, 16, .1, 1); g.band(off(a, .15), -3, off(a, .15), .9, 8); g.band(a, .9, a, 4.6, 7, 0, 4.6); g.gable(10, 16, 4.6, 3.3, .7, 5, 0, 0, 0, 7); if (!L) { g.box(0, 0, 8.06, 3.8, 3.6, .12, 7, .02); g.box(0, 3.6, 8.1, 4.6, .16, .2, 5, .02); } } },
  // desert
  motel: { w: 34, d: 9, h: 5, styles: [4], make(g, L) { const a = rect(34, 8, .5, 3); g.band(a, -1, a, 3.3, 0, 0, 3.3); g.ledge(a, [[0, 3.3], [1.9, 3.3], [2, 3.4], [2, 3.75], [1.9, 3.85], [-.2, 3.85], [-.2, 3.6]], 1); g.cap(off(a, 0), 3.62, 2); if (!L) for (let i = 0; i < 9; i++) g.cyl(-16.4 + i * 4.1, 0, 5.7, .07, 3.35, 5, 8); } },
  diner: { w: 19, d: 9, h: 5, styles: [4], make(g, L) { const a = rect(18, 8, 2.4, L ? 3 : 9); g.band(a, -1, a, 3.6, 3, 0, 3.6); g.ledge(a, [[0, 3.6], [.35, 3.62], [.45, 3.75], [.45, 4.15], [.35, 4.28], [-.4, 4.5], [-1.6, 4.9]], 5); g.cap(off(a, -1.6), 4.9, 5); if (!L) { g.ledge(a, [[.02, .9], [.1, .93], [.1, 1.05], [.02, 1.08]], 5); g.box(0, 4.7, 1, 7, 1.5, .4, 4, .18); } } },
  canopy: { w: 16, d: 10, h: 6, styles: [4], make(g, L) { const a = rect(16, 9, .8, L ? 2 : 5); g.ledge(a, [[0, 4.9], [.06, 4.96], [.06, 5.7], [0, 5.76], [-.4, 5.76]], 1); g.cap(a, 4.9, 4, -1); g.cap(off(a, -.3), 5.7, 2); for (const x of [-5, 5]) { g.cyl(x, 0, 0, .22, 4.9, 5, 12); g.box(x, 0, 0, 1.3, .22, 5.2, 1, .1); for (const z of [-1.4, 1.4]) { g.box(x, .22, z, .62, 1.55, .95, 5, .12); g.box(x, 1.77, z, .5, .42, .8, 4, .08); } } } },
};
export function protoGeometry(name, lod) { const g = new Geo(lod); PROTOS[name].make(g, lod, rng(name)); return g.geometry(); }

// ---------- facade shader ----------
export function facadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const out = worldMat(m, 'facade', {
    inst: true, uniforms: { tBrick: W.tBrick, tAsph: W.tAsph, tSigns: W.tSigns, tRock: W.tRock },
    vPars: 'attribute vec4 aF; attribute float aK; varying vec4 vF; varying float vK,vV,vBase;',
    vMain: `float sh=length(instanceMatrix[0].xyz),sv=length(instanceMatrix[1].xyz);vF=vec4(aF.x*sh,aF.y*sh,aF.z*sv,aF.w*sv);if(aK>1.5&&aK<2.5||aK>5.5&&aK<6.5)vF=vec4(aF.x*sh,aF.y,aF.z*sh,0.);vK=aK;vV=position.y*sv;vBase=position.y*sv;`,
    pars: /* glsl */`
    varying vec4 vF; varying float vK,vV,vBase; uniform sampler2D tBrick,tAsph,tSigns,tRock;
    ${WEATHER}
    float bx(vec2 p,vec2 b){vec2 q=abs(p)-b;return max(q.x,q.y);}
    vec3 pal(float h){return h<.2?vec3(.62,.60,.56):h<.4?vec3(.50,.44,.36):h<.55?vec3(.36,.42,.44):h<.7?vec3(.56,.50,.40):h<.85?vec3(.30,.33,.38):vec3(.54,.36,.27);}
    // A furnished room behind the pane. p: where the ray enters (metres from the room's corner), d: ray (z < 0 goes in), R: room size.
    vec3 room(vec2 p,vec3 d,vec3 R,vec2 id,float lit,float shop,out float glow){
      vec3 t=vec3(d.x>0.?(R.x-p.x)/max(d.x,1e-4):p.x/max(-d.x,1e-4),d.y>0.?(R.y-p.y)/max(d.y,1e-4):p.y/max(-d.y,1e-4),R.z/max(-d.z,1e-4));
      float k=min(t.x,min(t.y,t.z));vec3 h=vec3(p,0.)+d*k;float a=h21(id+.7),b=h21(id+5.3),z=-h.z/R.z;vec3 wall=pal(a)*.85,c;
      bool hy=t.y<=t.x&&t.y<=t.z,hz=!hy&&t.z<=t.x;if(hy){if(d.y>0.){c=vec3(.62);vec2 q=vec2(fract(h.x/1.5)-.5,fract(h.z/1.8)-.5);float pn=step(abs(q.x),.36)*step(abs(q.y),shop>.5?.10:.16);c+=pn*lit*(shop>.5?5.:4.5);}else c=mix(vec3(.20,.13,.08),vec3(.20,.20,.21),step(.5,b))*(.8+.3*h21(floor(h.xz*3.)));}
      else if(hz){c=wall;vec2 q=vec2(h.x/R.x,h.y/R.y);
        if(shop>.5){vec2 sg=vec2(h.x*3.1,h.y*2.3),si=floor(sg),sf=fract(sg);float n=h21(si+id),tall=.35+.5*h21(si+id+2.),it=step(sf.y,tall)*step(.08,sf.x)*step(sf.x,.92);vec3 stock=mix(wall,pal(n),.75)*(.35+.5*n);c=mix(vec3(.10,.085,.07),stock,it);c=mix(c,vec3(.17,.14,.11),step(.93,sf.y));c=mix(c,wall*.34*(.7+.6*step(.5,fract(h.y*1.7+a))),step(2.75,h.y));float pil=step(abs(fract(h.x/2.2)-.5),.03);c=mix(c,vec3(.08),pil);}
        else{float pc=step(bx(q-vec2(.3+.4*b,.62),vec2(.10,.12)),0.);c=mix(c,pal(b)*.5,pc);float cab=step(q.y,.22+.2*a)*step(abs(q.x-.35-.3*b),.26);c=mix(c,vec3(.12,.075,.045)*(1.+a),cab);float per=step(length((h.xy-vec2(R.x*(.2+.6*h21(id+9.)),1.55))*vec2(1.,.8)),.13)+step(bx(h.xy-vec2(R.x*(.2+.6*h21(id+9.)),.95),vec2(.2,.5)),0.);c=mix(c,vec3(.05),min(per,1.)*step(.82,h21(id+13.)));}}
      else c=wall*.82;
      // desks, tables and plants standing part-way in
      float fz=shop>.5?1.0:.45*R.z,ft=fz/max(-d.z,1e-4);if(ft<k){vec2 f=p+d.xy*ft;float fh=.55+.5*b,fx=step(abs(f.x-R.x*(.3+.4*a)),R.x*.27);if(shop>.5){float mx=R.x*(.18+.64*a),hd=length((f-vec2(mx,1.58))*vec2(1.25,1.)),bd=length((f-vec2(mx,1.15))*vec2(1.,.52)),lg=abs(f.x-mx);if(d.z<0.&&a>.4&&(hd<.11||bd<.21||lg<.13&&f.y<1.)&&f.y>.25){c=mix(pal(b),vec3(.55,.50,.45),step(1.45,f.y))*.6;z=.12;}else if(f.y<.75&&abs(f.x-R.x*(1.-a*.5))<.8){c=vec3(.16,.11,.07)*(.7+.5*step(.68,f.y));z=.2;}}else if(f.y<fh&&fx>.5&&f.y>0.){c=mix(vec3(.09,.06,.04),vec3(.30,.30,.31),step(.6,a))*(.7+.3*step(fh-.06,f.y));z=.45;}}
      vec3 tone=mix(vec3(1.,.66,.36),vec3(.82,.92,1.),step(.62,h21(id*1.3+2.)));if(shop>.5)tone=mix(vec3(1.,.86,.68),vec3(.9,.95,1.),b);
      glow=lit;float occ=(1.-.45*z)*(.55+.45*smoothstep(0.,.5,h.y));return c*occ*(tone*lit+ (uAmbient*.5+uSunColor*.05)*exp(-z*2.4)*.55);}
    `,
    surf: /* glsl */`
    float K=floor(vK+.5),unit=floor((vK-K)*33.4+.5),seed=vI.x,style=vI.z,fw=max(fwidth(vV),1e-4),fu=max(fwidth(vF.x),1e-4);vec3 Ng=N,c=vec3(.4);float r=.85,m=0.;vec3 em=vec3(0);
    float h1=h21(vec2(seed,1.3)),h2=h21(vec2(seed,4.1)),h3=h21(vec2(seed,8.7));vec2 uv=vec2(vF.x+seed*13.,vV);
    vec4 dirt=texture2D(tNoise,vec2(vWp.x+vWp.z,vWp.y*.55)/17.),dirt2=texture2D(tNoise,vec2(vWp.x-vWp.z,vWp.y)/4.1);float farK=smoothstep(30.,130.,dist);
    // wall and trim colours by style
    vec3 wc,tc;float wr=.85;
    if(style<.5){wc=mix(vec3(.10,.11,.12),vec3(.34,.35,.36),step(.5,h1));tc=mix(vec3(.38,.39,.40),vec3(.10,.10,.11),step(.6,h2));wr=.45;}
    else if(style<1.5){wc=h1<.35?vec3(.30,.105,.062):h1<.6?vec3(.38,.19,.115):h1<.8?vec3(.40,.30,.20):vec3(.17,.10,.08);tc=mix(vec3(.46,.42,.35),vec3(.30,.27,.23),h2);}
    else if(style<2.5){wc=mix(vec3(.36,.35,.33),vec3(.48,.46,.42),h1);tc=wc*mix(.8,1.15,h2);}
    else if(style<3.5){wc=h1<.5?vec3(.50,.43,.32):h1<.8?vec3(.40,.36,.31):vec3(.46,.32,.23);tc=wc*mix(1.15,.55,step(.6,h2));}
    else if(style<4.5){wc=h1<.45?vec3(.70,.68,.63):h1<.6?vec3(.66,.52,.36):h1<.72?vec3(.60,.36,.26):h1<.86?vec3(.66,.60,.46):vec3(.42,.52,.54);tc=mix(vec3(.72,.70,.66),vec3(.20,.19,.18),step(.75,h2));}
    else if(style<5.5){wc=mix(vec3(.46,.36,.23),vec3(.50,.45,.37),h1);tc=wc*1.12;}
    else{wc=mix(vec3(.20,.095,.045),vec3(.11,.06,.035),h1);tc=wc*.7;}
    vec3 T=normalize(cross(vec3(0,1,0),Ng)+1e-5);
    float wallK=K<.5||K>7.5&&K<8.5||K>2.5&&K<3.5?1.:0.;
    if(K>.5&&K<1.5){c=tc*(.72+.4*dirt.r)*(.9+.15*dirt2.g);r=.8;N=normalize(N+(dirt2.rga-.5)*.10*(1.-farK));c*=1.-.3*smoothstep(.55,.8,dirt2.g)*step(Ng.y,.5);}
    else if(K>1.5&&K<2.5){vec4 a=texture2D(tAsph,vWp.xz/2.7);c=mix(vec3(.13,.13,.135),vec3(.27,.26,.24),h2)*(.6+.5*a.b)*(.75+.4*dirt.r);r=.92;}
    else if(K>3.5&&K<4.5){c=vec3(.5);r=.4;em=mix(vec3(1.,.62,.28),vec3(.55,.8,1.),step(.7,h3))*(.03+uNight*2.2)*(.75+.25*step(.12,abs(fract(vF.x/1.3)-.5)*2.));if(Ng.y<-.5)em=vec3(1.,.95,.85)*(.25+uNight*4.);}
    else if(K>4.5&&K<5.5){c=mix(vec3(.42,.44,.45),vec3(.26,.33,.30),step(.7,h2))*(.7+.4*dirt2.r);m=.55;r=.48;c*=.8+.2*step(.25,fract(vV*3.));}
    else if(K>5.5&&K<6.5){ // tiles or shingles, laid in courses
      vec2 q=vec2(vF.x/.26,vF.z/.34);float ro=floor(q.y);q.x+=mod(ro,2.)*.5;vec2 f=fract(q),id=vec2(floor(q.x),ro);float rn=sin(f.x*3.1416),fd=1.-smoothstep(.25,.6,max(fu/.26,fw/.34)*1.);
      vec3 tl=style>5.5?mix(vec3(.075,.07,.068),vec3(.14,.12,.105),h21(id)):mix(vec3(.40,.145,.065),vec3(.52,.24,.12),h21(id));c=tl*(.65+.45*dirt.r)*mix(.8,(.45+.55*rn)*(1.-.5*smoothstep(.82,1.,f.y)),fd);N=normalize(N+T*(cos(f.x*3.1416))*.5*fd);r=.82;}
    else if(K>6.5&&K<7.5){float pl=vV/.19+0.;vec2 q=vec2(vF.x*.3,vV/.19);float b=fract(q.y);vec4 a=texture2D(tNoise,vec2(vF.x*.07+floor(q.y)*.37,vV*1.7));c=mix(vec3(.21,.105,.05),vec3(.12,.065,.036),h1)*(.6+.7*a.g)*(.8+.35*h21(vec2(floor(q.y),seed)));c*=mix(.86,smoothstep(0.,.12,b)*.6+.4,1.-smoothstep(.2,.6,fw/.19));r=.8;}
    else if(K>8.5){c=vec3(.10,.14,.14);r=.06;m=.35;N=normalize(N+(dirt.rga-.5)*.01);em=vec3(0);}
    if(wallK>.5){
      // plain wall first
      if(abs(style-1.)<.5){vec2 q=uv/vec2(1.92,1.376);vec4 b=texture2D(tBrick,q);c=mix(vec3(.34,.31,.27)*.8,wc*(.70+.6*b.a),b.b);vec2 bn=(b.xy*2.-1.)*(1.-farK);N=normalize(N+T*bn.x*.8+vec3(0,bn.y*.8,0));r=.9;}
      else if(abs(style-5.)<.5){vec2 q=uv/vec2(.95,.42);q.x+=mod(floor(q.y),2.)*.5;vec2 f=fract(q),e=min(f,1.-f)*vec2(.95,.42);float j=smoothstep(.004,.02+fw,min(e.x,e.y));vec4 a=texture2D(tRock,uv/5.);c=wc*(.75+.35*h21(floor(q)))*(.75+.35*a.b)*mix(.6,1.,mix(j,.95,farK));N=normalize(N+(T*(a.x-.5)+vec3(0,a.y-.5,0))*.35*(1.-farK));}
      else if(style>5.5){float b=fract(vV/.2);vec4 a=texture2D(tNoise,vec2(vF.x*.06+floor(vV/.2)*.37,vV*1.6));c=wc*(.6+.7*a.g)*mix(.85,.4+.6*smoothstep(0.,.14,b),1.-smoothstep(.2,.6,fw/.2));if(K>7.5||vF.z<.03*2.&&vF.w<4.){vec4 k=texture2D(tRock,uv/2.6);c=h2<.5?vec3(.62,.58,.50)*(.75+.35*dirt.r):mix(vec3(.24,.22,.20),vec3(.40,.37,.33),k.a)*(.45+.8*k.b);N=normalize(N+(T*(k.x-.5)+vec3(0,k.y-.5,0))*(h2<.5?.2:.9)*(1.-farK));}}
      else{vec4 a=texture2D(tAsph,uv/3.3);c=wc*(.84+.18*a.b)*(.80+.32*dirt.r);if(abs(style-2.)<.5){vec2 q=uv/vec2(1.5,3.0),f=abs(fract(q)-.5)*vec2(1.5,3.);float jn=smoothstep(.012+fw,.0,min(.75-f.x,1.5-f.y));c*=1.-.35*jn*(1.-farK);}N=normalize(N+(T*(a.x-.5)+vec3(0,a.y-.5,0))*.12*(1.-farK));}
      c*=1.-.30*smoothstep(.45,.85,texture2D(tNoise,vec2(uv.x/2.3,vV/31.)).g)*smoothstep(.2,.8,dirt.r+.2);r=wr>.6?max(r,.8):wr;
      vec3 vd=-V,vt=vec3(dot(vd,T),vd.y,dot(vd,Ng));vt.z=min(vt.z,-.06);
      if(K<.5&&vF.y>1.15){
        // bay and storey grid
        float bw=style<.5?1.6:style<1.5?2.9:style<2.5?3.1:style<3.5?2.5:style<4.5?3.3:style<5.5?3.2:2.7,fh=style<.5?3.8:style<1.5?3.7:style<2.5?3.75:style<4.5?3.4:style<5.5?4.1:2.8;bw*=.9+.3*h3;
        float H=vF.w-vF.z,nb=max(1.,floor(vF.y/bw+.5)),nf=max(1.,floor(H/fh+.5));float B=vF.y/nb,F=H/nf;vec2 cell=vec2(floor(vF.x/B),floor((vV-vF.z)/F)),q=vec2(vF.x-cell.x*B,vV-vF.z-cell.y*F);vec2 id=cell+vec2(floor(vF.y*7.+.5)+floor(atan(Ng.x,Ng.z)*3.+.317)*5.+unit*3.,seed*17.);
        vec2 wh,wo;float rd;bool gl=style<.5;
        if(gl){wh=vec2(B*.5-.035,F*.5-.05);wo=vec2(B*.5,F*.5);rd=.05;}else if(style<1.5){wh=vec2(min(B*.30,.8),F*.29);wo=vec2(B*.5,F*.51);rd=.28;}else if(style<2.5){wh=h2<.5?vec2(B*.5-.12,F*.33):vec2(B*.36,F*.33);wo=vec2(B*.5,F*.52);rd=.42;}
        else if(style<3.5){wh=vec2(B*.30,F*.36);wo=vec2(B*.5,F*.52);rd=.30;}else if(style<4.5){wh=vec2(min(B*.36,1.3),F*.37);wo=vec2(B*.5,F*.43);rd=.24;}else if(style<5.5){wh=vec2(min(B*.24,.72),F*.33);wo=vec2(B*.5,F*.5);rd=.36;}else{wh=vec2(.55,F*.24);wo=vec2(B*.5,F*.54);rd=.12;}
        vec2 p=q-wo;bool arch=style>4.5&&style<5.5;float sd=arch?(p.y>wh.y-wh.x?max(length(vec2(p.x,p.y-wh.y+wh.x))-wh.x,-1.):bx(p,wh)):bx(p,wh);
        float aaw=max(fu,fw),win=clamp(.5-sd/aaw,0.,1.);float blur=smoothstep(.22,.6,max(fu/B,fw/F));
        float lit=step(h21(id+31.),gl||style>1.5&&style<2.5?mix(.12,.62,step(.45,h21(vec2(id.y+cell.y,seed+2.)))):.42);float dusk=smoothstep(.12,.85,uNight+.25*(h21(id+17.)-.5));lit*=dusk*(.35+.9*h21(id+23.));
        // sills, lintels and spandrels
        if(!gl){float sill=clamp(.5-bx(q-vec2(wo.x,wo.y-wh.y-.09),vec2(wh.x+.12,.075))/aaw,0.,1.),lin=clamp(.5-bx(q-vec2(wo.x,wo.y+wh.y+.13),vec2(wh.x+.10,.12))/aaw,0.,1.);if(style<1.5||arch)c=mix(c,tc*(.8+.25*dirt.r),max(sill,arch?0.:lin));c*=1.-.45*smoothstep(.26,.0,wo.y-wh.y-.17-q.y)*step(q.y,wo.y-wh.y-.16)*step(abs(p.x),wh.x+.1);
          if(style>2.5&&style<3.5){float sp=step(abs(p.x),wh.x)*step(wh.y,abs(p.y));float zg=abs(fract((abs(p.x)+q.y+(q.y>F*.5?-F:0.))*2.2)-.5)*2.;c=mix(c,tc*.55*(.6+.6*smoothstep(.3,.6,zg)),sp*(1.-blur)*.85);}
          if(style>5.5||style>3.5&&style<4.5&&h3>.55){vec2 sp=vec2(abs(p.x)-wh.x-.26,p.y);float sh2=clamp(.5-bx(sp,vec2(.24,wh.y))/aaw,0.,1.);vec3 sc=h2<.5?vec3(.05,.14,.10):vec3(.08,.13,.20);c=mix(c,sc*(.6+.5*step(.3,fract(p.y*9.))),sh2);}}
        if(win>.001){
          vec2 o=vt.xy/(-vt.z)*rd,g=p+o;float sg=arch?(g.y>wh.y-wh.x?length(vec2(g.x,g.y-wh.y+wh.x))-wh.x:bx(g,wh)):bx(g,wh);vec3 wcG;float gr=.05,gm=.0;vec3 ge=vec3(0);vec3 Nw=Ng;float gao=1.;
          if(sg>0.&&blur<.9&&!gl){ // the side of the opening
            wcG=c*.78;if(abs(g.y)>wh.y&&g.y>0.)gao=.42;else if(abs(g.x)>wh.x){Nw=normalize(Ng*.35-T*sign(g.x));gao=.7;}else{Nw=vec3(0,1,0);wcG=tc*.85;}gr=.85;}
          else{
            vec2 pane=gl?vec2(step(.24*F,q.y),0.):vec2(1.);float mu=gl?1.:min(abs(abs(g.x)-0.),min(wh.x-abs(g.x),wh.y-abs(g.y))),fr=gl?0.:clamp(.5-(mu-.035)/aaw,0.,1.);if(!gl&&style<3.5||style>4.5)fr=max(fr,clamp(.5-(abs(g.y-wh.y*.25)-.025)/aaw,0.,1.));
            vec3 R=vec3(B,F-.35,3.6+3.*h21(id+2.));vec2 rid=id;float rp=0.;if(gl){R.x=B*3.;rid.x=floor(id.x/3.);rp=mod(cell.x,3.)*B;}float gw;vec3 in_=vec3(0);
            if(blur<.98)in_=room(clamp(vec2(q.x+o.x+rp,q.y+o.y-.1),vec2(.01),R.xy-.01),vt,R,rid,lit*1.05,0.,gw);
            float bl=h21(id+41.);if(bl>(gl?.80:.45)){float drop=wh.y*(1.-2.*fract(bl*7.3)*.9);float bk=step(drop,g.y);vec3 bc=mix(vec3(.62,.58,.50),vec3(.40,.42,.44),step(.7,bl))*(.8+.2*step(.35,fract(g.y*13.)));in_=mix(in_,bc*(uAmbient*.42+uSunColor*.05+vec3(1.,.70,.42)*lit*.45),bk*.94);}
            vec3 avg=mix(vec3(1.,.70,.42),vec3(.85,.92,1.),step(.62,h21(id*1.3+2.)))*lit*.30+uAmbient*.05;in_=mix(in_,avg,blur);
            vec3 tint=h2<.3?vec3(.27,.345,.40):h2<.6?vec3(.37,.395,.41):h2<.8?vec3(.235,.325,.31):vec3(.42,.355,.28);
            float nv=max(dot(Ng,V),0.),fz=gl?.45:.10;wcG=gl?tint*.85:vec3(.10,.115,.12);gm=gl?.92:.75;if(gl){fz=1.;float vis=(1.-pow(1.-nv,3.))*.62;ge=in_*vis;wcG*=.93+.14*h21(id+71.);if(pane.x<.5){wcG=tint*.34;ge=vec3(0);gr=.14;}}
            else{wcG=vec3(.16,.18,.19)*(.7+.6*pow(1.-nv,3.));ge=in_*.80;}
            vec2 wob=vec2(h21(id+51.)-.5,h21(id+57.)-.5)*(gl?.0045:.02);Nw=normalize(Ng+T*(wob.x+(dirt2.r-.5)*.006)+vec3(0,wob.y,0));
            wcG=mix(wcG,style<1.5||arch?vec3(.55,.53,.48):tc*.6,fr);gm*=1.-fr;gr=mix(gr,.6,fr);ge*=1.-fr;if(gl)gr=.04+.05*h2;}
          c=mix(c,wcG,win);r=mix(r,gr,win);m=mix(m,gm,win);em+=ge*win;N=normalize(mix(N,Nw,win));ao*=mix(1.,gao,win);
        }else if(gl){c=tc*.8;m=.7;r=.35;}
        if(gl){float ml=clamp(.5-(min(q.x,B-q.x)-.03)/fu,0.,1.);c=mix(c,tc,ml*(1.-blur));em*=1.-ml;}
        ao*=.86+.14*smoothstep(0.,.9,min(vF.w-vV,2.)/2.+.3);
      }
      if(K>2.5&&K<3.5&&vF.y>2.4){ // street level: shopfronts with fascia signs, or office lobbies
        float nb=max(1.,floor(vF.y/5.6+.5)),B=vF.y/nb,F=vF.w-vF.z,ce=floor(vF.x/B);vec2 q=vec2(vF.x-ce*B,vV-vF.z),id=vec2(ce+unit*7.+floor(vF.y*3.+.5)+floor(atan(Ng.x,Ng.z)*2.+.317)*11.,seed*23.);float top=min(F-1.15,3.3),aaw=max(fu,fw);float hs=h21(id+3.);
        vec2 wh=vec2(B*.5-.34,(top-.42)*.5),wo=vec2(B*.5,.42+(top-.42)*.5);vec2 p=q-wo;float sd=bx(p,wh),win=clamp(.5-sd/aaw,0.,1.),blur=smoothstep(.25,.7,max(fu/B,fw/1.5));
        vec3 pc=hs<.2?vec3(.035,.06,.05):hs<.4?vec3(.06,.06,.065):hs<.55?vec3(.20,.035,.03):hs<.7?vec3(.04,.075,.14):hs<.85?vec3(.42,.39,.34):vec3(.15,.09,.05);{float fp=step(q.y,F-.35)*step(.2,min(q.x,B-q.x)),nr=1.-smoothstep(.2,.7,fw/.3);vec4 pa=texture2D(tAsph,uv/1.7);vec3 pv=pc*(.74+.34*dirt.r)*(.86+.24*pa.b);float gy=q.y/.42,jn=smoothstep(.02+fw,.0,abs(fract(gy)-.5)*.42)*step(.42,hs);pv*=1.-.55*jn*nr;pv=mix(pv,vec3(.20,.18,.15)*(.6+.5*dirt2.g),.28*smoothstep(.55,.85,texture2D(tNoise,vec2(uv.x/1.1,vV/19.)).g));c=mix(c,pv,fp);N=normalize(N+(T*(pa.x-.5)+vec3(0,pa.y-.5,0))*.10*nr*fp);float ed=min(abs(q.x-.2),abs(B-q.x-.2));c*=1.-.45*smoothstep(.05,.0,ed)*nr;c*=1.-.5*smoothstep(.22,.0,abs(q.y-F+.35))*step(q.y,F-.35);}r=min(r,.55);c*=1.-.6*smoothstep(.03,.0,abs(q.y-top-.05))*(1.-blur);
        vec2 sg=vec2((q.x-.3)/(B-.6),(q.y-top-.12)/.86);if(sg.x>0.&&sg.x<1.&&sg.y>0.&&sg.y<1.){float n=floor(h21(id+9.)*28.);vec2 st=vec2((mod(n,4.)+sg.x)/4.,1.-(floor(n/4.)+1.-sg.y)/8.);vec4 t=texture2D(tSigns,st);c=t.rgb*.9;r=.5;em+=t.rgb*(uNight*1.5+.02)*step(.15,h21(id+12.));retro=.08;}
        {float u0=top+1.30,u1=F-.66;if(u1-u0>.55&&q.y>u0-.2&&q.y<u1+.2){ // the rooms over the shop
          float cw=(B-.9)/3.,ux=q.x-.45,cx=floor(clamp(ux/cw,0.,2.99));vec2 wq=vec2(ux-(cx+.5)*cw,q.y-(u0+u1)*.5),hh=vec2(cw*.5-.13,(u1-u0)*.5);float d=bx(wq,hh),wk=clamp(.5-d/aaw,0.,1.),mb=clamp(.5-(min(min(abs(wq.x),hh.x-abs(wq.x)),hh.y-abs(wq.y))-.032)/aaw,0.,1.)*(1.-blur),li=step(.55,h21(id+cx+40.))*smoothstep(.3,.8,uNight),bl=step(hh.y*(1.-1.5*h21(id+cx+44.)),wq.y)*step(.5,h21(id+cx+47.));
          c*=1.-.45*smoothstep(.10,.0,d)*step(0.,d);c=mix(c,mix(mix(vec3(.11,.13,.14),vec3(.30,.28,.24),bl*.7),min(pc*1.3+.10,vec3(.55)),mb),wk);m=mix(m,.72*(1.-mb)*(1.-bl*.6),wk);r=mix(r,mix(.05,.5,mb),wk);em+=wk*(1.-mb)*(vec3(1.,.70,.40)*li*(.45+.3*bl)+uAmbient*.018);if(wk>.5&&mb<.5)N=normalize(Ng+T*(h21(id+cx+60.)-.5)*.035+vec3(0.,(h21(id+cx+63.)-.5)*.03,0.));}}
        if(win>.001){vec2 o=vt.xy/(-vt.z)*.32,g=p+o;if(bx(g,wh)>0.&&blur<.9){c=pc*.6;N=abs(g.x)>wh.x?normalize(Ng*.35-T*sign(g.x)):vec3(0,1,0);ao*=g.y>wh.y?.3:.6;}
          else{float open=step(.12,h21(id+15.)),lit=(open*(.16+.30*uNight)+(1.-open)*.04)*(.75+.5*h21(id+18.));float gw;vec3 in_=room(clamp(q+o,vec2(.01),vec2(B,F-.6)-.01),vt,vec3(B,F-.5,6.5),id,lit*1.15,1.,gw);
            float mu=min(min(wh.x-abs(g.x),wh.y-abs(g.y)),abs(abs(g.x)-.55)),fr=clamp(.5-(mu-.04)/aaw,0.,1.)*(1.-blur);if(open<.5){in_=vec3(.10,.10,.105)*(.6+.5*step(.3,fract(vV*9.)))*(uAmbient+uSunColor*.1);}
            float nv=max(dot(Ng,V),0.);in_=mix(in_,vec3(1.,.85,.65)*lit*.35,blur);c=mix(vec3(.15,.165,.17)*(.7+.6*pow(1.-nv,3.)),pc*.8,fr);m=.75*(1.-fr);r=mix(.04,.5,fr);em+=in_*.85*(1.-fr);N=normalize(Ng+T*(dirt2.r-.5)*.012);}}
        ao*=mix(.6,1.,smoothstep(0.,1.2,q.y));
      }
      else if(K>2.5&&K<3.5)c=tc*(.8+.3*dirt.r);
      ao*=mix(.42,1.,smoothstep(-1.,26.,vBase));
    }
    if(K>.5&&K<1.5||K>4.5)ao*=mix(.55,1.,smoothstep(-1.,22.,vBase));
    c*=mix(.72,1.,smoothstep(0.,1.6,vBase+dirt.g*.9)*step(-.5,vBase)+step(vBase,-.5));
    diffuseColor.rgb=c;roughnessFactor=r;metalnessFactor=m;totalEmissiveRadiance+=em;
    weather(diffuseColor.rgb,roughnessFactor,metalnessFactor,N,vWp,.5);
    `,
  });
  // glass shows the streets and towers opposite, not just sky
  patch(m, 'facadeCity', s => { probeU(s); s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform samplerCube uCubeA,uCubeB; uniform vec3 uCubePA; uniform vec4 uCubeK;\nvoid main() {').replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#ifdef USE_ENVMAP
if(uCubeK.x>.01&&roughnessFactor<.25&&metalnessFactor>.3){ vec3 kR=reflect(-V,N),kO=vWp-uCubePA; kO*=min(1.,45./max(length(kO),1.)); vec3 kD=kR*110.+kO; kD.y=abs(kD.y)*.96+2.; float kl=roughnessFactor*9.; vec3 k=min(mix(textureLod(uCubeB,kD,kl).rgb,textureLod(uCubeA,kD,kl).rgb,uCubeK.y),vec3(7.)); radiance=mix(radiance,k,.8); }
#endif`); });
  return out;
}
