// Geometry kit for the cabin: lofts, pucks, lathes, tubes and stitches gathered into one mesh per material,
// plus a baked sky-visibility volume that gives every vertex its interior occlusion.
import * as THREE from 'three';
import { clamp, lerp } from './shared.js';
const { sin, cos, PI, hypot, abs, min, max, sqrt } = Math;
export const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
export const mixc = (a, b, t) => [0, 1, 2].map(i => lerp(a[i], b[i], t));
// Dark cabin plastics still reflect 3 to 5 percent; near-black hex colours would read as holes.
export const lift = (h, lo = .02) => lin(h).map(v => v * .9 + lo);
export const rows = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n, i));

// Polyline with a radius at each corner -> evenly structured points (same count for the same corner count).
export function fillet(P, k = 5) {
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    if (i === 0 || i === P.length - 1) { out.push([p[0], p[1]]); continue; }
    const a = P[i - 1], b = P[i + 1], la = hypot(a[0] - p[0], a[1] - p[1]) || 1e-6, lb = hypot(b[0] - p[0], b[1] - p[1]) || 1e-6, r = min(p[2] || .002, la * .49, lb * .49),
      s = [p[0] + (a[0] - p[0]) / la * r, p[1] + (a[1] - p[1]) / la * r], e = [p[0] + (b[0] - p[0]) / lb * r, p[1] + (b[1] - p[1]) / lb * r];
    for (let j = 0; j <= k; j++) { const t = j / k, u = 1 - t; out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]); }
  }
  return out;
}
// Smooth curve through points (centripetal-ish Catmull-Rom), any dimension.
export function curve(P, n) {
  const out = [], m = P.length - 1;
  for (let i = 0; i <= n; i++) {
    const t = i / n * m, k = min(m - 1, t | 0), f = t - k, a = P[max(0, k - 1)], b = P[k], c = P[k + 1], d = P[min(m, k + 2)];
    out.push(b.map((_, j) => .5 * (2 * b[j] + (c[j] - a[j]) * f + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * f * f + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * f * f * f)));
  }
  return out;
}
// Rounded rectangle outline, counter-clockwise, 4*(c+1) points. Corner radii may differ top/bottom; taper narrows the bottom.
export function rrect(w, h, r, c = 5, inset = 0, taper = 0) {
  const W = max(1e-4, w / 2 - inset), H = max(1e-4, h / 2 - inset), R = clamp(r - inset, 1e-4, min(W, H)), o = [];
  for (let q = 0; q < 4; q++) { const sx = q === 0 || q === 3 ? 1 : -1, sy = q < 2 ? 1 : -1; for (let i = 0; i <= c; i++) { const a = (q + i / c) * PI / 2, y = sy * (H - R) + sin(a) * R; o.push([(sx * (W - R) + cos(a) * R) * (1 - taper * (.5 - y / h)), y]); } }
  return o;
}
// Frame for things that face the driver: local x = driver's right (-X), y = up, z = towards the driver.
// yaw > 0 turns the face towards the car's left; pitch > 0 leans the top away, so the face looks up.
export function frame(p, yaw = 0, pitch = 0, roll = 0) {
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
  const r = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-pitch, -yaw, roll, 'YXZ'));
  return m.multiply(r).setPosition(p[0], p[1], p[2]);
}
export const xf = (m, p) => { const e = m.elements, [x, y, z] = p; return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]; };
export const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
export const mul = (...m) => m.reduce((a, b) => a.clone().multiply(b));

export class Builder {
  constructor(colors) { this.slots = {}; this.colors = colors; this.part = 0; this.tris = 0; this.lin = []; }
  slot(n) { return this.slots[n] ??= { p: [], n: [], u: [], c: [], a: [], k: [], i: [], tags: [] }; }
  // P: flat list of [x,y,z]; I: triangle indices; UV: list of [u,v]
  mesh(name, P, I, UV, o = {}) { if (this.mute || this.hush) return this;
    const S = this.slot(name), base = S.p.length / 3, nv = P.length, N = new Float32Array(nv * 3), Q = o.m ? P.map(p => xf(o.m, p)) : P;
    for (let t = 0; t < I.length; t += 3) {
      const a = Q[I[t]], b = Q[I[t + 1]], c = Q[I[t + 2]], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (let k = 0; k < 3; k++) { const j = I[t + k] * 3; N[j] += x; N[j + 1] += y; N[j + 2] += z; }
    }
    if (o.weld) for (const [a, b] of o.weld) for (let k = 0; k < 3; k++) N[a * 3 + k] = N[b * 3 + k] = N[a * 3 + k] + N[b * 3 + k];
    const part = o.part ?? this.part, tag = o.col ?? 'dark', col = typeof tag === 'string' ? this.colors[tag] : Array.isArray(tag) ? tag : null;
    if (typeof tag === 'string' && !col) throw Error('cabin colour ' + tag);
    if (typeof tag === 'string') S.tags.push([base, nv, tag, o.shade || 1]);
    for (let i = 0; i < nv; i++) {
      const q = Q[i], l = hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1, n = [N[i * 3] / l, N[i * 3 + 1] / l, N[i * 3 + 2] / l], c = col || tag(UV?.[i], q, P[i], n), a = typeof o.ao === 'function' ? o.ao(UV?.[i], q, P[i], n) : o.ao ?? 1, s = o.shade || 1;
      S.p.push(q[0], q[1], q[2]); S.n.push(n[0], n[1], n[2]); S.u.push(UV ? UV[i][0] : q[0], UV ? UV[i][1] : q[1]); S.c.push(c[0] * s, c[1] * s, c[2] * s); S.a.push(a); S.k.push(part);
    }
    for (const i of I) S.i.push(base + i);
    this.tris += I.length / 3; return this;
  }
  // f(u, v, i, j) -> [x, y, z]. UVs are arc length in metres unless o.uv(u, v, p) is given; o.closed wraps u.
  // o.ao / o.col as functions get (u01, v01, p).
  grid(name, nu, nv, f, o = {}) {
    const P = [], I = [], UV = [], w = nu + 1, UN = [], weld = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { P.push(f(i / nu, j / nv, i, j)); UN.push([i / nu, j / nv]); }
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const k = j * w + i, p = P[k];
      if (o.uv) UV.push(o.uv(i / nu, j / nv, p));
      else { const a = i ? P[k - 1] : p, b = j ? P[k - w] : p; UV.push([(i ? UV[k - 1][0] : 0) + hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]), (j ? UV[k - w][1] : 0) + hypot(p[0] - b[0], p[1] - b[1], p[2] - b[2])]); }
      if (i < nu && j < nv) I.push(k, k + 1, k + w, k + 1, k + w + 1, k + w);
      if (o.closed && i === nu) weld.push([k - nu, k]);
    }
    if (o.pole0) for (let i = 1; i <= nu; i++) weld.push([0, i]);
    let n = 0, m = 0; const q = { ...o, weld };
    if (typeof o.ao === 'function') q.ao = (_, p) => { const a = UN[n++]; return o.ao(a[0], a[1], p); };
    if (typeof o.col === 'function') q.col = (_, p) => { const a = UN[m++]; return o.col(a[0], a[1], p); };
    return this.mesh(name, P, I, UV, q);
  }
  // Loft through a list of 3D sections (all the same length).
  loft(name, S, o = {}) { return this.grid(name, S[0].length - 1, S.length - 1, (u, v, i, j) => S[j][i], o); }
  // Stack of inset outlines: L = [[inset, z], ...]; closes with a cap unless o.open. outline(inset) -> [[x, y], ...]
  puck(name, outline, L, o = {}) {
    const R = L.map(([d, z, dome]) => outline(d).map(p => [p[0], p[1], z + (o.dome ? o.dome(p[0], p[1]) : 0)])), n = R[0].length, P = [], I = [], UV = [];
    for (const r of R) for (const p of r) { P.push(p); UV.push([p[0] + (o.u0 || 0), p[1] - p[2]]); }
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n; I.push(a, b, a + n, b, b + n, a + n); }
    if (!o.open) {
      let last = R.length - 1; const z = L[last][1], inner = R[last];
      for (const s of o.dome ? [.66, .33] : []) { for (const p of inner) { const x = p[0] * s, y = p[1] * s; P.push([x, y, z + o.dome(x, y)]); UV.push([x, y - z]); } last++; for (let i = 0; i < n; i++) { const a = (last - 1) * n + i, b = (last - 1) * n + (i + 1) % n; I.push(a, b, a + n, b, b + n, a + n); } }
      const c = P.length, cx = inner.reduce((s, p) => s + p[0], 0) / n, cy = inner.reduce((s, p) => s + p[1], 0) / n; P.push([cx, cy, z + (o.dome ? o.dome(cx, cy) : 0)]); UV.push([cx, cy - z]);
      for (let i = 0; i < n; i++) I.push(last * n + i, last * n + (i + 1) % n, c);
    }
    return this.mesh(name, P, I, UV, o);
  }
  // Rounded slab facing local +z. Bevelled edge, optional dome.
  slab(name, w, h, d, r, bev, o = {}) { const b = min(bev, d * .9), c = min(o.c ?? 4, r < .0032 ? 1 : r < .0045 ? 2 : r < .013 ? 4 : 7); return this.puck(name, i => rrect(w, h, r, c, i, o.taper), b < .0017 ? [[0, -d], [0, -b], [b, 0]] : [[0, -d], [0, -b], [b * .3, -b * .3], [b, 0], [b * 1.6, 0]], o); }
  // Surface of revolution about local z: profile [[r, z], ...]
  lathe(name, prof, seg, o = {}) { if (!o.knurl) seg = min(seg, clamp(Math.round(max(...prof.map(p => p[0])) * 2 * PI / .0042), 10, seg)); return this.grid(name, seg, prof.length - 1, (u, v, i, j) => { const a = -u * 2 * PI, r = prof[j][0] * (o.knurl ? 1 + o.knurl(a, j) : 1); return [cos(a) * r, sin(a) * r, prof[j][1]]; }, { closed: true, ...o }); }
  // Tube along points; rad(t, angle) -> radius or [rx, ry]; up fixes the section's y axis.
  tube(name, path, rad, seg, o = {}) {
    const n = path.length - 1, up = new THREE.Vector3(...(o.up || [0, 1, 0])), S = [], t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      const p = path[i], q = path[min(n, i + 1)], r = path[max(0, i - 1)]; t.set(q[0] - r[0], q[1] - r[1], q[2] - r[2]).normalize(); a.crossVectors(up, t).normalize(); b.crossVectors(t, a);
      const row = [];
      for (let k = 0; k <= seg; k++) { const g = k / seg * 2 * PI, R = rad(i / n, g), rx = R[0] ?? R, ry = R[1] ?? R, c = cos(g) * rx, s = sin(g) * ry; row.push([p[0] + a.x * c + b.x * s, p[1] + a.y * c + b.y * s, p[2] + a.z * c + b.z * s]); }
      S.push(row);
    }
    if (o.caps !== false) { const c0 = path[0], c1 = path[n]; S.unshift(S[0].map(() => [...c0])); S.push(S[0].map(() => [...c1])); }
    return this.loft(name, S, { closed: true, ...o });
  }
  // A row of thread stitches along a 3D path. o.n(i) gives the surface normal, len/gap in metres, slant for saddle stitch.
  stitch(path, o = {}) {
    if (this.plain && !(o.part ?? this.part)) return this; // low quality keeps thread only on the wheel
    const len = o.len || .0045, gap = o.gap || .0035, w = o.w || .0009, name = o.slot || 'matte'; let acc = gap / 2;
    const P = [], I = [], UV = [];
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1], b = path[k], L = hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); if (L < 1e-6) continue;
      const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L], nm = typeof o.n === 'function' ? o.n(k / path.length, a) : o.n || [0, 1, 0];
      let s = [d[1] * nm[2] - d[2] * nm[1], d[2] * nm[0] - d[0] * nm[2], d[0] * nm[1] - d[1] * nm[0]]; const sl = hypot(...s) || 1; s = s.map(v => v / sl); const sk = o.slant || 0, D = d.map((v, i) => v * cos(sk) + s[i] * sin(sk)), E = s.map((v, i) => v * cos(sk) - d[i] * sin(sk));
      for (; acc < L; acc += len + gap) {
        const c = a.map((v, i) => v + d[i] * acc), base = P.length, add = (x, y, z) => { P.push(c.map((v, i) => v + D[i] * x + E[i] * y + nm[i] * z)); UV.push([0, 0]); };
        add(-len / 2, 0, 0); add(-len * .2, w * 1.1, -w * .2); add(-len * .2, -w * 1.1, -w * .2); add(len * .2, w * 1.1, -w * .2); add(len * .2, -w * 1.1, -w * .2); add(len / 2, 0, 0); add(0, 0, w * 1.2);
        for (const t of [[0, 1, 6], [0, 6, 2], [1, 3, 6], [2, 6, 4], [5, 6, 3], [5, 4, 6]]) I.push(...t.map(v => base + v));
      }
      acc -= L;
    }
    return P.length ? this.mesh(name, P, I, UV, { col: 'stitch', ...o, n: 0 }) : this;
  }
  // Flat decal from the icon atlas on a local frame.
  icon(cell, w, h, o = {}) { if (this.mute || this.hush) return this;
    const [u0, v0, u1, v1] = cell, n = o.n || 1, P = [], I = [], UV = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = (i / n - .5) * w, y = (j / n - .5) * h; P.push([x, y, (o.z || .0006) + (o.dome ? o.dome(x, y) : 0)]); UV.push([lerp(u0, u1, i / n), lerp(v0, v1, j / n)]); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; I.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
    return this.mesh('icons', P, I, UV, { col: 'print', ...o, n: 0 });
  }
  build(name, bake) {
    const S = this.slots[name], g = new THREE.BufferGeometry(), f = (k, key, n) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(S[key]), n));
    if (bake) for (let i = 0; i < S.a.length; i++) if (S.a[i] < 1.5) S.a[i] *= bake(S.p[i * 3], S.p[i * 3 + 1], S.p[i * 3 + 2], S.n[i * 3], S.n[i * 3 + 1], S.n[i * 3 + 2], S.k[i]);
    f('position', 'p', 3); f('normal', 'n', 3); f('uv', 'u', 2); f('color', 'c', 3); f('ao', 'a', 1); f('part', 'k', 1);
    g.setIndex(new THREE.BufferAttribute(S.p.length / 3 > 65535 ? new Uint32Array(S.i) : new Uint16Array(S.i), 1)); g.userData.tags = S.tags; return g;
  }
}
export function recolor(g, colors) {
  const c = g.attributes.color;
  for (const [a, n, tag, s] of g.userData.tags) { const k = colors[tag]; for (let i = a; i < a + n; i++) c.setXYZ(i, k[0] * s, k[1] * s, k[2] * s); }
  c.needsUpdate = true;
}

// Sky visibility through the windows, as an ambient cube on a coarse grid. boxes: [x0,y0,z0,x1,y1,z1].
export function bakeVolume(lo, hi, boxes) {
  const N = [13, 11, 17], cell = N.map((n, i) => (hi[i] - lo[i]) / (n - 1)), data = new Float32Array(N[0] * N[1] * N[2] * 6), ok = new Uint8Array(N[0] * N[1] * N[2]), D = [], K = 84;
  for (let i = 0; i < K; i++) { const y = 1 - (i + .5) / K * 2, r = sqrt(1 - y * y), a = i * 2.39996; D.push([cos(a) * r, y, sin(a) * r, y > 0 ? 1 : .42]); } // the lit ground gives back about 40%
  let q = 0;
  for (let k = 0; k < N[2]; k++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < N[0]; i++, q++) {
    const p = [lo[0] + i * cell[0], lo[1] + j * cell[1], lo[2] + k * cell[2]];
    ok[q] = boxes.some(b => p[0] > b[0] && p[0] < b[3] && p[1] > b[1] && p[1] < b[4] && p[2] > b[2] && p[2] < b[5]) ? 0 : 1; if (!ok[q]) continue;
    const s = [0, 0, 0, 0, 0, 0], w = [0, 0, 0, 0, 0, 0];
    for (const d of D) {
      let hit = false;
      for (const b of boxes) { let t0 = 1e-4, t1 = 9; for (let a = 0; a < 3 && t0 < t1; a++) { const iv = 1 / (d[a] || 1e-9), u = (b[a] - p[a]) * iv, v = (b[a + 3] - p[a]) * iv; t0 = max(t0, min(u, v)); t1 = min(t1, max(u, v)); } if (t0 < t1) { hit = true; break; } }
      const L = hit ? .055 : d[3]; // walls give back a little light
      for (let a = 0; a < 3; a++) { const c = d[a], f = c > 0 ? a * 2 : a * 2 + 1; s[f] += abs(c) * L; w[f] += abs(c); }
    }
    for (let f = 0; f < 6; f++) data[q * 6 + f] = s[f] / w[f];
  }
  const ix = [0, 0, 0], fr = [0, 0, 0];
  return (x, y, z, nx, ny, nz) => {
    const p = [x + nx * .05, y + ny * .05, z + nz * .05]; for (let a = 0; a < 3; a++) { const g = clamp((p[a] - lo[a]) / cell[a], 0, N[a] - 1.001); ix[a] = g | 0; fr[a] = g - ix[a]; }
    let s = 0, W = 0;
    for (let c = 0; c < 8; c++) {
      const i = ix[0] + (c & 1), j = ix[1] + (c >> 1 & 1), k = ix[2] + (c >> 2), o = (k * N[1] + j) * N[0] + i; if (!ok[o]) continue;
      const w = (c & 1 ? fr[0] : 1 - fr[0]) * (c >> 1 & 1 ? fr[1] : 1 - fr[1]) * (c >> 2 ? fr[2] : 1 - fr[2]) + 1e-4;
      s += w * (nx * nx * data[o * 6 + (nx > 0 ? 0 : 1)] + ny * ny * data[o * 6 + (ny > 0 ? 2 : 3)] + nz * nz * data[o * 6 + (nz > 0 ? 4 : 5)]); W += w;
    }
    return W ? s / W : .06;
  };
}

// Smooth surface from a signed distance function (naive surface nets). Used for the gloved hands.
export function surfaceNet(sdf, lo, hi, h) {
  const n = [0, 1, 2].map(a => Math.ceil((hi[a] - lo[a]) / h) + 1), F = new Float32Array(n[0] * n[1] * n[2]), V = new Int32Array(F.length).fill(-1), P = [], I = [], at = (i, j, k) => (k * n[1] + j) * n[0] + i;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) F[at(i, j, k)] = sdf(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let c = 0, s = [0, 0, 0], m = 0; const v = [];
    for (let q = 0; q < 8; q++) { v[q] = F[at(i + (q & 1), j + (q >> 1 & 1), k + (q >> 2))]; if (v[q] < 0) m++; }
    if (!m || m === 8) continue;
    for (let a = 0; a < 8; a++) for (let b = 1; b < 8; b <<= 1) if (!(a & b)) { const x = v[a], y = v[a | b]; if (x < 0 !== y < 0) { const t = x / (x - y); s[0] += (a & 1) + (b === 1 ? t : 0); s[1] += (a >> 1 & 1) + (b === 2 ? t : 0); s[2] += (a >> 2) + (b === 4 ? t : 0); c++; } }
    V[at(i, j, k)] = P.length; P.push([lo[0] + (i + s[0] / c) * h, lo[1] + (j + s[1] / c) * h, lo[2] + (k + s[2] / c) * h]);
  }
  const quad = (a, b, c, d, f) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; f ? I.push(a, b, c, a, c, d) : I.push(a, c, b, a, d, c); };
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const a = F[at(i, j, k)] < 0;
    if (a !== F[at(i + 1, j, k)] < 0) quad(V[at(i, j - 1, k - 1)], V[at(i, j, k - 1)], V[at(i, j, k)], V[at(i, j - 1, k)], a);
    if (a !== F[at(i, j + 1, k)] < 0) quad(V[at(i - 1, j, k - 1)], V[at(i - 1, j, k)], V[at(i, j, k)], V[at(i, j, k - 1)], a);
    if (a !== F[at(i, j, k + 1)] < 0) quad(V[at(i - 1, j - 1, k)], V[at(i, j - 1, k)], V[at(i, j, k)], V[at(i - 1, j, k)], a);
  }
  return { P, I };
}
