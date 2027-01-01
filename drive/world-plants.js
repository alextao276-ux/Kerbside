// Vegetation: leaf atlas drawn once, trees grown from branches and leaf cards, far trees as impostors baked from the near ones.
// Leaves use bent normals, wind sway and light passing through them against the sun.
import * as THREE from 'three';
import { clamp, lerp, rng, NOISE } from './shared.js';
import { worldMat, W, WEATHER } from './world-mat.js';

// ---------- alpha-tested textures need mip levels that keep their coverage, and colour bled under the holes ----------
export function cutoutTexture(px, w, h, srgb = true, keepCoverage = true) {
  const mips = []; let d = new Uint8Array(px), cw = w, ch = h;
  // bleed colour outward by borrowing from coarser levels
  const lv = [{ d: Float32Array.from(px), w, h }]; { const f = lv[0].d; for (let i = 0; i < f.length; i += 4) { const a = f[i + 3] / 255; f[i] *= a; f[i + 1] *= a; f[i + 2] *= a; f[i + 3] = a; } }
  while (lv.at(-1).w > 4) { const p = lv.at(-1), nw = p.w >> 1, nh = p.h >> 1, o = new Float32Array(nw * nh * 4); for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let k = 0; k < 4; k++) o[(y * nw + x) * 4 + k] = (p.d[((2 * y) * p.w + 2 * x) * 4 + k] + p.d[((2 * y) * p.w + 2 * x + 1) * 4 + k] + p.d[((2 * y + 1) * p.w + 2 * x) * 4 + k] + p.d[((2 * y + 1) * p.w + 2 * x + 1) * 4 + k]) / 4; lv.push({ d: o, w: nw, h: nh }); }
  for (let i = 0; i < w * h; i++) { if (d[i * 4 + 3] > 250) continue; let x = i % w, y = i / w | 0; for (let l = 0; l < lv.length; l++) { const q = lv[l], j = ((y >> l) * q.w + (x >> l)) * 4; if (q.d[j + 3] > .04) { for (let k = 0; k < 3; k++) d[i * 4 + k] = q.d[j + k] / q.d[j + 3]; break; } } }
  const cover = (a, s) => { let c = 0; for (let i = 3; i < a.length; i += 4) if (a[i] * s > 127) c++; return c / (a.length / 4); }, target = cover(d, 1);
  mips.push({ data: d, width: w, height: h });
  while (cw > 1 || ch > 1) { const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1), o = new Uint8Array(nw * nh * 4); for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let k = 0; k < 4; k++) { const x0 = Math.min(cw - 1, 2 * x), x1 = Math.min(cw - 1, 2 * x + 1), y0 = Math.min(ch - 1, 2 * y), y1 = Math.min(ch - 1, 2 * y + 1); o[(y * nw + x) * 4 + k] = (d[(y0 * cw + x0) * 4 + k] + d[(y0 * cw + x1) * 4 + k] + d[(y1 * cw + x0) * 4 + k] + d[(y1 * cw + x1) * 4 + k]) / 4; } d = o; cw = nw; ch = nh; let out = o; if (keepCoverage && cw >= 4) { let lo = 1, hi = 6; for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; cover(o, m) < target ? lo = m : hi = m; } out = new Uint8Array(o); for (let i = 3; i < out.length; i += 4) out[i] = Math.min(255, out[i] * lo); } mips.push({ data: out, width: cw, height: ch }); }
  const t = new THREE.DataTexture(mips[0].data, w, h, THREE.RGBAFormat); t.mipmaps = mips; t.generateMipmaps = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}

// 4 x 4 cells of 256: 0 broad 1 broad small 2 pine 3 pine open 4 palm 5 olive 6 grass 7 dry grass 8 flowers 9 scrub 10 agave 11 blossom 12 reeds 13 fern 14 pine needles tuft 15 hedge
export function leafAtlas() {
  const n = 1024, C = 256, cv = document.createElement('canvas'); cv.width = cv.height = n; const x = cv.getContext('2d', { willReadFrequently: true }), r = rng('leaf');
  const hsl = (h, s, l) => `hsl(${h},${s}%,${l}%)`;
  const cell = (i, f) => { x.save(); x.beginPath(); x.rect((i % 4) * C, (i / 4 | 0) * C, C, C); x.clip(); x.translate((i % 4) * C, (i / 4 | 0) * C); f(); x.restore(); };
  const leaf = (px, py, a, l, w, h, s, li, lobes = 0) => { x.save(); x.translate(px, py); x.rotate(a); const g = x.createLinearGradient(0, -w, 0, w); g.addColorStop(0, hsl(h + 6, s, li * 1.18)); g.addColorStop(.49, hsl(h, s, li)); g.addColorStop(.51, hsl(h - 3, s, li * .8)); g.addColorStop(1, hsl(h - 4, s, li * .95)); x.fillStyle = g; x.beginPath(); x.moveTo(0, 0); if (lobes) { for (let i = 0; i <= 10; i++) { const t = i / 10, q = Math.sin(t * Math.PI) * w * (i % 2 ? 1.14 : .84); x.lineTo(l * t, -q); } for (let i = 10; i >= 0; i--) { const t = i / 10, q = Math.sin(t * Math.PI) * w * (i % 2 ? 1.14 : .84); x.lineTo(l * t, q); } } else { x.quadraticCurveTo(l * .4, -w * 1.5, l, 0); x.quadraticCurveTo(l * .4, w * 1.5, 0, 0); } x.fill(); x.strokeStyle = hsl(h + 8, s * .7, li * 1.35); x.lineWidth = .8; x.beginPath(); x.moveTo(0, 0); x.lineTo(l * .92, 0); x.stroke(); x.restore(); };
  const twig = (a, b, c, d, w, col) => { x.strokeStyle = col; x.lineWidth = w; x.lineCap = 'round'; x.beginPath(); x.moveTo(a, b); x.quadraticCurveTo((a + c) / 2 + (r() - .5) * 20, (b + d) / 2 + (r() - .5) * 20, c, d); x.stroke(); };
  const cluster = (cnt, l, w, h, s, li, lobes, rad = 100) => { for (let i = 0; i < 9; i++) { const a = r() * 6.28; twig(128, 128, 128 + Math.cos(a) * rad * .85, 128 + Math.sin(a) * rad * .85, 2.2, '#4a3a26'); } for (let i = 0; i < cnt; i++) { const q = i / cnt, a = r() * 6.28, d = Math.sqrt(r()) * rad * (.86 + .24 * Math.sin(a * 3 + 1)); const dl = l * (.7 + r() * .6); leaf(clamp(128 + Math.cos(a) * d, l * .8, C - l * .8), clamp(128 + Math.sin(a) * d, l * .8, C - l * .8), r() * 6.28, dl, w * (.7 + r() * .6), h + (r() - .5) * 18, s + (r() - .5) * 10, li * (.55 + .65 * q) * (.9 + r() * .2), lobes); } };
  cell(0, () => cluster(190, 27, 9, 88, 46, 31, 1)); cell(1, () => cluster(300, 18, 6, 82, 44, 30, 0)); cell(5, () => cluster(330, 17, 3, 78, 20, 39, 0)); cell(15, () => cluster(520, 13, 5.5, 95, 44, 25, 0, 118));
  cell(11, () => { cluster(150, 18, 7, 92, 42, 26, 0, 108); for (let i = 0; i < 210; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * 104; leaf(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, r() * 6.28, 15, 7, 318 + r() * 16, 66, 34 + r() * 22); } });
  // conifer sprays: a stem from the left edge, side shoots, needles
  const spray = (n, len, gap) => {
    const needle = (px, py, a, l, li, w) => { x.strokeStyle = hsl(100 + r() * 30, 26 + r() * 14, li); x.lineWidth = w; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }, shoots = [[0, 128, 0, 244, 1]];
    for (let i = 0; i < n; i++) { const t = .03 + i / (n + .6), L = (1 - Math.pow(t, 1.4) * .86) * 116 * (.72 + r() * .36); for (const s of [-1, 1]) { const an = s * (.95 - t * .35) + (r() - .5) * .2, bx = t * 238 + (s > 0 ? 6 : 0); shoots.push([bx, 128, an, L, .8]); for (let k = 1; k < 4; k++) { const q = k / 4, l2 = L * (1 - q) * .42; if (l2 > 9) shoots.push([bx + Math.cos(an) * L * q, 128 + Math.sin(an) * L * q, an - s * .75 * (k % 2 ? 1 : -.9), l2, .6]); } } }
    for (let pass = 0; pass < 2; pass++) for (const [a, b, an, L, w] of shoots) { x.strokeStyle = '#46341f'; x.lineWidth = 2.6 * w; x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(an) * L, b + Math.sin(an) * L); x.stroke(); const m = L * gap | 0; for (let i = 0; i < m; i++) { const t = r(), lit = (pass ? 17 : 9) + r() * 13 + t * 5; needle(a + Math.cos(an) * L * t, b + Math.sin(an) * L * t, an + (r() < .5 ? -1 : 1) * (.4 + r() * .55), len * (.7 + r() * .5), lit, pass ? 1.15 : 1.5); } } };
  cell(2, () => spray(11, 8.5, 1.25)); cell(3, () => spray(8, 11, .8));
  cell(14, () => { for (let i = 0; i < 900; i++) { const a = r() * 6.28, d = r() * 40, l = 50 + r() * 34; x.strokeStyle = hsl(96 + r() * 20, 30, 16 + r() * 20); x.lineWidth = 1.6; x.beginPath(); x.moveTo(128 + Math.cos(a) * d, 128 + Math.sin(a) * d); x.lineTo(128 + Math.cos(a) * (d + l), 128 + Math.sin(a) * (d + l)); x.stroke(); } });
  // palm frond half: leaflets rising from the rachis at the bottom edge, u along the frond
  cell(4, () => { for (let i = 0; i < 74; i++) { const t = i / 74, px = 2 + t * 250, L = 236 * Math.sin(Math.PI * clamp(t * .86 + .12, 0, 1)) ** .55; x.fillStyle = hsl(78 + r() * 16, 38 + r() * 10, 22 + r() * 14); x.beginPath(); x.moveTo(px - 3.4, 256); x.quadraticCurveTo(px + 8, 256 - L * .5, px + 34 + r() * 14, 256 - L * (.9 + r() * .1)); x.quadraticCurveTo(px + 13, 256 - L * .45, px + 3.4, 256); x.fill(); } x.fillStyle = '#8b8447'; x.fillRect(0, 250, 256, 6); });
  const blades = (cnt, h0, h1, hue, sat, li, bend, wd, after) => { for (let i = 0; i < cnt; i++) { const q = i / cnt, bx = 128 + (r() - .5) * 150 * (.4 + .6 * r()), h = lerp(h0, h1, r()) * (1 - Math.abs(bx - 128) / 260), k = (bx - 128) / 90 * bend + (r() - .5) * bend; x.fillStyle = hsl(hue + (r() - .5) * 20, sat + (r() - .5) * 12, li * (.5 + .7 * q)); x.beginPath(); x.moveTo(bx - wd, 256); x.quadraticCurveTo(bx - wd * .6 + k * 12, 256 - h * .6, bx + k * 60, 256 - h); x.quadraticCurveTo(bx + wd * .8 + k * 14, 256 - h * .55, bx + wd, 256); x.fill(); after?.(bx + k * 60, 256 - h); } };
  cell(6, () => blades(120, 90, 235, 86, 44, 33, .75, 3.6)); cell(7, () => blades(120, 110, 245, 46, 40, 48, .7, 2.2, (a, b) => { if (r() < .4) { x.fillStyle = '#b79b62'; x.beginPath(); x.ellipse(a, b + 6, 2.6, 10, 0, 0, 7); x.fill(); } })); cell(12, () => blades(70, 170, 252, 70, 32, 34, .35, 3.4));
  cell(8, () => blades(90, 80, 220, 90, 42, 32, .7, 2.6, (a, b) => { if (r() < .42) { x.fillStyle = ['#e9e4d8', '#e6c23a', '#7d6bc4', '#d85a7a'][r() * 4 | 0]; for (let i = 0; i < 6; i++) { x.beginPath(); x.ellipse(a + Math.cos(i * 1.05) * 5, b + 6 + Math.sin(i * 1.05) * 5, 4, 3, i, 0, 7); x.fill(); } x.fillStyle = '#6d4d14'; x.beginPath(); x.arc(a, b + 6, 2.4, 0, 7); x.fill(); } }));
  cell(9, () => { const grow = (px, py, a, l, w) => { const ex = px + Math.cos(a) * l, ey = py + Math.sin(a) * l; twig(px, py, ex, ey, w, '#6b5a42'); if (l < 16) { for (let i = 0; i < 9; i++) leaf(ex + (r() - .5) * 18, ey + (r() - .5) * 18, r() * 6.3, 9, 2.6, 62 + r() * 18, 26, 34 + r() * 14); return; } for (let i = 0; i < 3; i++) grow(ex, ey, a + (r() - .5) * 1.3, l * (.62 + r() * .16), w * .66); }; for (let i = 0; i < 6; i++) grow(128 + (i - 2.5) * 5, 254, -Math.PI / 2 + (i - 2.5) * .32, 56, 4); });
  cell(10, () => { for (let i = 0; i < 26; i++) { const a = -Math.PI * (.04 + .92 * ((i * 7 % 26) / 25)), l = 130 + r() * 95; leaf(128, 246, a, l, 9, 92, 20, 34 * (.7 + .5 * i / 26)); } });
  cell(13, () => { for (let i = 0; i < 11; i++) { const a = -Math.PI * (.08 + .84 * i / 10), l = 190; for (let j = 0; j < 22; j++) { const t = j / 22, px = 128 + Math.cos(a) * l * t, py = 250 + Math.sin(a) * l * t * (1.1 - .3 * t); for (const s of [-1, 1]) leaf(px, py, a + s * 1.1, 30 * (1 - t * .8), 4.5, 96, 40, 24 + r() * 14); } } });
  return cutoutTexture(x.getImageData(0, 0, n, n).data, n, n, true);
}
// The canvas is read top-down and uploaded unflipped, so v = 0 is the top of the drawing. cellUV maps card space (v up) to the atlas.
const cellUV = (c, u, v) => [((c % 4) + clamp(u, .012, .988)) / 4, ((c / 4 | 0) + 1 - clamp(v, .012, .988)) / 4];

// ---------- plant builder ----------
class Plant {
  constructor() { this.p = []; this.n = []; this.t = []; this.l = []; this.i = []; this.C = []; }
  v(p, n, uv, ao, hue, wind, bark) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.t.push(uv[0], uv[1]); this.l.push(ao, hue, wind, bark); return this.p.length / 3 - 1; }
  tube(pts, rad, seg, wind = 0, cap = false) { // pts: Vector3[], rad: number[]
    let prev = null; const T = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), q = new THREE.Vector3(); let len = 0;
    pts.forEach((p, i) => { T.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(0, i - 1)]).normalize(); if (!i) { A.set(1, 0, 0); if (Math.abs(T.x) > .9) A.set(0, 0, 1); } else len += p.distanceTo(pts[i - 1]); A.addScaledVector(T, -A.dot(T)).normalize(); B.crossVectors(T, A); const row = []; for (let j = 0; j <= seg; j++) { const a = j / seg * 6.2832, c = Math.cos(a), s = Math.sin(a); const n = new THREE.Vector3().addScaledVector(A, c).addScaledVector(B, s); q.copy(p).addScaledVector(n, rad[i]); row.push(this.v(q, n, [j / seg, len], .8, .5, wind * (i / (pts.length - 1)), 1)); } if (prev) for (let j = 0; j < seg; j++) this.i.push(prev[j], prev[j + 1], row[j], row[j], prev[j + 1], row[j + 1]); prev = row; });
  }
  // a leaf card: centre, half-axes, normal (bent), atlas cell; bowed slightly so it never reads as a flat sheet
  card(c, X, Y, n, cell, ao, hue, wind, u0 = 0, u1 = 1, v0 = 0, v1 = 1, bow = .18) {
    const N = new THREE.Vector3().crossVectors(X, Y).normalize(), b = X.length() * bow, q = new THREE.Vector3(), id = [];
    for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) { q.copy(c).addScaledVector(X, i - 1).addScaledVector(Y, j * 2 - 1).addScaledVector(N, i === 1 ? b : -b); const m = n.clone().addScaledVector(X, (i - 1) * .35 / X.length()).normalize(); id.push(this.v(q, m, cellUV(cell, lerp(u0, u1, i / 2), lerp(v0, v1, j)), ao, hue, wind, 0)); }
    this.i.push(id[0], id[1], id[3], id[1], id[4], id[3], id[1], id[2], id[4], id[2], id[5], id[4]);
  }
  quad(c, X, Y, n, cell, ao, hue, wind) { const q = new THREE.Vector3(), id = []; for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { q.copy(c).addScaledVector(X, i).addScaledVector(Y, j); id.push(this.v(q, n, cellUV(cell, (i + 1) / 2, (j + 1) / 2), ao, hue, Array.isArray(wind) ? wind[(j + 1) / 2] : wind, 0)); } this.i.push(id[0], id[1], id[2], id[2], id[1], id[3]); }
  geometry() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2)); g.setAttribute('aL', new THREE.Float32BufferAttribute(this.l, 4)); g.setIndex(this.i); g.computeBoundingBox(); return g; }
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const bend = (a, dir, len, up, n, r, wob = .12) => { const o = [a.clone()], d = dir.clone().normalize(); for (let i = 1; i <= n; i++) { d.y += up / n; d.x += (r() - .5) * wob; d.z += (r() - .5) * wob; d.normalize(); o.push(o[i - 1].clone().addScaledVector(d, len / n)); } return o; };

// Broad-leaved tree: trunk, limbs, forks, clusters of cards round several crown lobes.
function broad(seed, { h = 9, spread = 3.4, trunk = 2.9, r0 = .17, cell = [0, 1], card = .92, lod = 0, lobes = 7, flat = .8, limbs = 6, tilt = 0 }) {
  const g = new Plant(), r = rng(seed), top = [], base = bend(V(0, -.3, 0), V(tilt, 1, 0), trunk + .3, 0, 4, r, .1), hub = base.at(-1);
  g.tube(base, [r0 * 1.5, r0 * 1.08, r0, r0 * .93, r0 * .86], lod ? 5 : 9);
  for (let i = 0; i < limbs; i++) { const a = i / limbs * 6.283 + r() * .6, up = .75 + r() * .7, d = V(Math.cos(a), up, Math.sin(a)), L = (h - trunk) * (.45 + r() * .2), P = bend(hub, d, L, .25, 3, r, .3); if (!lod || i % 2 === 0) g.tube(P, [r0 * .6, r0 * .42, r0 * .28, r0 * .17], lod ? 3 : 6, .25); top.push(P[2], P[3]); if (!lod) for (let k = 0; k < 2; k++) { const Q = bend(P[1 + k], V(Math.cos(a + (k ? 1.1 : -1.1)), up * .8, Math.sin(a + (k ? 1.1 : -1.1))), L * .6, .2, 2, r, .3); g.tube(Q, [r0 * .3, r0 * .2, r0 * .1], 4, .4); top.push(Q[2]); } }
  const cy = trunk + (h - trunk) * .52, L = []; for (let i = 0; i < lobes; i++) { const a = i * 2.399, q = Math.sqrt((i + .4) / lobes); L.push([V(Math.cos(a) * spread * q * .72, cy + (h - trunk) * .36 * flat * (1 - 1.6 * q * q + (r() - .5) * .6), Math.sin(a) * spread * q * .72), spread * (.40 + r() * .16)]); } L.push([V(0, cy + (h - trunk) * .28 * flat, 0), spread * .5]);
  const cen = V(0, cy - .4, 0), per = lod ? 9 : 27;
  for (const [c, R] of L) for (let i = 0; i < per; i++) { // spread evenly on each lobe, thinner below
    const y = 1 - 1.72 * (i + .5) / per, q = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.399 + r(), n = V(Math.cos(a) * q, y, Math.sin(a) * q), p = c.clone().addScaledVector(n, R * (.80 + .3 * r())); p.y = c.y + (p.y - c.y) * flat; let inside = false; for (const [k, S] of L) if (k !== c && p.distanceTo(k) < S * .62) inside = true; if (inside && r() < .85) continue;
    const m = p.clone().sub(cen).normalize().multiplyScalar(.75).addScaledVector(n, .5).normalize(), s = card * (lod ? 1.75 : 1) * (.8 + r() * .45), X = V(r() - .5, r() - .5, r() - .5).cross(n).normalize(), Y = X.clone().cross(n).normalize().addScaledVector(n, (r() - .5) * 1.1).normalize(); g[lod ? 'quad' : 'card'](p, X.multiplyScalar(s), Y.multiplyScalar(s), m, cell[r() * cell.length | 0], clamp(.42 + .5 * (p.y - cy + spread * .5) / spread + .16 * n.y, .32, 1), r(), .55 + .45 * r()); }
  return g.geometry();
}
// Spruce or fir: whorls of drooping sprays, longer below, over a straight stem.
function conifer(seed, { h = 15, spread = 2.9, skirt = .07, lod = 0, cell = [2, 2, 3], layers = 23, droop = .6 }) {
  const g = new Plant(), r = rng(seed); g.tube([V(0, -.4, 0), V(0, h * .3, 0), V(.04, h * .7, .02), V(0, h * .985, 0)], [.24 * h / 15, .17 * h / 15, .08 * h / 15, .015], lod ? 4 : 7, .3);
  const M = lod ? 11 : layers; for (let i = 0; i < M; i++) {
    const t = (i + .3) / M, y = lerp(h * skirt, h * .95, Math.pow(t, .92)), L = (Math.pow(1 - t, .82) * spread + .30) * (.9 + r() * .2), n = lod ? 5 : Math.round(lerp(9, 5, t)), step = h * .9 / M;
    for (let k = 0; k < n; k++) { const a = (k + r() * .5 + i * .37) / n * 6.283, l = L * (.78 + r() * .4), dr = droop * (1 - t * .7) * (.7 + r() * .6), D = V(Math.cos(a), 0, Math.sin(a)), S = V(-D.z, 0, D.x), roll = ((k + i) % 2 ? 1 : -1) * (.45 + r() * .6), wd = Math.max(l * (lod ? .58 : .46), step * .55), S2 = S.clone().multiplyScalar(Math.cos(roll)).add(V(0, Math.sin(roll), 0));
      const A = V(0, y, 0), mid = A.clone().addScaledVector(D, l * .55); mid.y += l * (.10 - dr * .28); const end = A.clone().addScaledVector(D, l); end.y -= l * (dr * .62 - .04); const id = [], nn = D.clone().multiplyScalar(.75).add(V(0, .66, 0)).normalize(), ao = .34 + .45 * t, hue = r(), pts = lod ? [A, end] : [A, mid, end];
      pts.forEach((p, j) => { const u = j / (pts.length - 1); for (const s of [-1, 1]) id.push(g.v(p.clone().addScaledVector(S2, s * wd), nn.clone().addScaledVector(S, s * .3).normalize(), cellUV(cell[(k + i) % cell.length], u, s * .5 + .5), clamp(ao + u * .36, 0, 1), hue, .25 + .6 * u, 0)); }); for (let j = 0; j < pts.length - 1; j++) { const b = id[j * 2]; g.i.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); } }
    if (t < .9) for (let k = 0; k < (lod ? 2 : 4); k++) { const a = k / (lod ? 2 : 4) * 6.283 * (lod ? .5 : 1) + i * .9, D = V(Math.cos(a), 0, Math.sin(a)), S = V(-D.z, 0, D.x), w = L * (lod ? .62 : .5); g.quad(D.clone().multiplyScalar(lod ? 0 : L * .26).add(V(0, y - step * .2, 0)), S.multiplyScalar(w), V(-D.x * .1, step * .95, -D.z * .1), D.clone().add(V(0, .3, 0)).normalize(), 2, .22 + .25 * t, r(), .2); }
  }
  for (let k = 0; k < 2; k++) g.quad(V(0, h * .965, 0), V(k ? .0 : .42, 0, k ? .42 : 0), V(0, .62, 0), V(0, .8, .6).normalize(), 14, .95, .5, .6);
  return g.geometry();
}
// Mediterranean cypress / umbrella pine come from the same parts.
function cypress(seed, { h = 9, lod = 0 }) { const g = new Plant(), r = rng(seed); g.tube([V(0, -.3, 0), V(0, h * .5, 0)], [.16, .06], 5); const n = lod ? 34 : 120; for (let i = 0; i < n; i++) { const t = (i + .5) / n, y = .35 + t * (h - .6), R = .74 * Math.pow(Math.sin(Math.PI * Math.min(1, .12 + t * .88)), .7), a = i * 2.399, N = V(Math.cos(a), .25, Math.sin(a)).normalize(), S = V(-N.z, 0, N.x); g.quad(V(Math.cos(a) * R * .82, y, Math.sin(a) * R * .82), S.multiplyScalar(lod ? .62 : .40).add(V(0, (r() - .5) * .2, 0)), V(N.x * -.1, lod ? .75 : .5, N.z * -.1), N, 15, .55 + .4 * r(), r(), .2 + .7 * t); } return g.geometry(); }
function palm(seed, { h = 9.5, lod = 0, fronds = 30, lean = .5, L = 3.1 }) {
  const g = new Plant(), r = rng(seed), P = [], R = [], n = lod ? 5 : 12; for (let i = 0; i <= n; i++) { const t = i / n; P.push(V(lean * h * .14 * t * t, -.4 + t * (h + .4), 0)); R.push(.135 + .11 * Math.pow(1 - t, 5) + (t > .93 ? .05 : 0) + (lod ? 0 : .012 * (i % 2))); } g.tube(P, R, lod ? 5 : 10, .35); const top = P.at(-1), F = lod ? 16 : fronds;
  for (let k = 0; k < F; k++) { const t = k / F, a = k * 2.399, el = lerp(1.25, -.85, Math.pow(t, .85)), l = L * (.85 + r() * .25), D = V(Math.cos(a), 0, Math.sin(a)), S = V(-D.z, 0, D.x), m = lod ? 3 : 7, rows = []; let e = el, p = top.clone(); const st = l / m, w = .62;
    for (let j = 0; j <= m; j++) { const u = j / m, up = V(-D.x * Math.sin(e), Math.cos(e), -D.z * Math.sin(e)), dr = .42 + .25 * u, row = []; for (const s of [-1, 0, 1]) { const q = p.clone().addScaledVector(S, s * w * Math.cos(dr)).addScaledVector(up, Math.abs(s) * -w * Math.sin(dr)); row.push(g.v(q, up.clone().addScaledVector(S, s * .45).normalize(), cellUV(4, u, Math.abs(s)), .55 + .45 * u, r() * .3 + t * .7, .5 + .5 * u, 0)); } rows.push(row); p = p.clone().addScaledVector(D, Math.cos(e) * st).add(V(0, Math.sin(e) * st, 0)); e -= (1.5 / m) * (.75 + .5 * u); }
    for (let j = 0; j < m; j++) for (const s of [0, 1]) { const [a0, b0, c0, d0] = [rows[j][s], rows[j][s + 1], rows[j + 1][s], rows[j + 1][s + 1]]; g.i.push(a0, b0, c0, c0, b0, d0); } }
  if (!lod) for (let k = 0; k < 9; k++) { const a = k * .7; g.quad(top.clone().add(V(Math.cos(a) * .3, -.55, Math.sin(a) * .3)), V(-Math.sin(a) * .28, 0, Math.cos(a) * .28), V(0, .6, 0), V(Math.cos(a), .2, Math.sin(a)), 7, .5, .9, .2); }
  return g.geometry();
}
function shrub(seed, { cell = [15], w = 1, h = .9, n = 16, lod = 0, s = .42 }) { const g = new Plant(), r = rng(seed); const N = lod ? Math.ceil(n * .45) : n; for (let i = 0; i < N; i++) { const y = 1 - .95 * (i + .5) / N, q = Math.sqrt(1 - y * y), a = i * 2.399, d = V(Math.cos(a) * q, y, Math.sin(a) * q), p = V(d.x * w * .62, .1 + d.y * h * .68, d.z * w * .62), X = V(-d.z, (r() - .5) * .5, d.x).normalize(), Y = X.clone().cross(d).normalize(), z = s * (lod ? 1.5 : 1) * (.8 + r() * .5); g.quad(p, X.multiplyScalar(z), Y.multiplyScalar(z), d.clone().add(V(0, .4, 0)).normalize(), cell[i % cell.length], .5 + .5 * y, r(), .3 + .5 * y); } return g.geometry(); }
// upright crossed cards: scrub, agave, tufts. A patch scatters several over a few square metres.
function tufts(seed, { cells = [6], n = 14, area = 3.2, h = .38, w = .42, cross = 2, lod = 0 }) { const g = new Plant(), r = rng(seed), N = lod ? Math.ceil(n * .5) : n; for (let i = 0; i < N; i++) { const a = i * 2.399, q = Math.sqrt((i + .5) / N) * area * .5, x = Math.cos(a) * q + (r() - .5) * .5, z = Math.sin(a) * q + (r() - .5) * .5, k = (.65 + r() * .7) * (lod ? 1.35 : 1), c = cells[r() * cells.length | 0], ro = r() * 3.14; if (n === 1) { for (let j = 0; j < cross; j++) { const t = ro + j * Math.PI / cross; g.quad(V(0, h * .97, 0), V(Math.cos(t) * w, 0, Math.sin(t) * w), V(0, h, 0), V(0, 1, 0), c, .9, r(), [0, 1]); } continue; } for (let j = 0; j < cross; j++) { const t = ro + j * Math.PI / cross + (r() - .5) * .4; g.quad(V(x, h * k * .5 - .02, z), V(Math.cos(t) * w * k, 0, Math.sin(t) * w * k), V((r() - .5) * .1, h * k * .5, (r() - .5) * .1), V(0, 1, 0), c, .9, r(), [0, 1]); } } return g.geometry(); }

export const PLANTS = {
  plane: { make: l => broad('plane2', { h: 9.5, spread: 3.3, trunk: 3.1, cell: [0, 0, 1], lod: l }), bark: 1, tint: [.95, 1, .8], thru: .8 },
  linden: { make: l => broad('linden', { h: 8.6, spread: 2.5, trunk: 3.3, cell: [1], lobes: 6, flat: 1.15, card: .8, lod: l }), bark: 0, tint: [.85, 1, .7], thru: .8 },
  olive: { make: l => broad('olive', { h: 5, spread: 2.3, trunk: 1.4, r0: .2, cell: [5], lobes: 6, card: .72, tilt: .12, lod: l }), bark: 0, tint: [1, 1, .9], thru: .45 },
  umbrella: { make: l => broad('umb', { h: 11, spread: 4.3, trunk: 7.2, r0: .22, cell: [14, 15], lobes: 15, flat: .40, card: .95, limbs: 8, tilt: .08, lod: l }), bark: 2, tint: [1, 1, .85], thru: .35 },
  palm: { make: l => palm('palm', { lod: l }), bark: 3, tint: [1, 1, .85], thru: .7 },
  palmB: { make: l => palm('palmB', { h: 6.8, lean: -1, fronds: 32, L: 3.3, lod: l }), bark: 3, tint: [1.05, 1, .8], thru: .7 },
  cypress: { make: l => cypress('cyp', { lod: l }), bark: 0, tint: [.62, .78, .55], thru: .15 },
  spruce: { make: l => conifer('spr', { lod: l }), bark: 2, tint: [.8, .95, .85], thru: .3 },
  fir: { make: l => conifer('fir', { h: 19, spread: 3.1, layers: 27, droop: .85, lod: l }), bark: 2, tint: [.72, .9, .85], thru: .3 },
  larch: { make: l => conifer('lar', { h: 12, spread: 2.6, layers: 17, cell: [3, 2], droop: .3, skirt: .13, lod: l }), bark: 2, tint: [1.25, 1.2, .7], thru: .55 },
  bush: { make: l => shrub('bush', { w: 1.1, h: 1, n: 20, lod: l }), bark: 0, tint: [.9, 1, .8], thru: .5 },
  oleander: { make: l => shrub('ole', { cell: [11, 15, 11], w: 1.3, h: 1.6, n: 24, s: .5, lod: l }), bark: 0, tint: [1, 1, 1], thru: .7 },
  scrub: { make: l => tufts('scr', { cells: [9], n: 1, cross: 3, h: .52, w: .62 }), bark: 0, tint: [1, 1, .95], thru: .35 },
  sage: { make: l => shrub('sage', { cell: [5, 9], w: .8, h: .62, n: 14, s: .32, lod: l }), bark: 0, tint: [1.15, 1.1, 1.05], thru: .3 },
  agave: { make: l => tufts('aga', { cells: [10], n: 1, cross: 4, h: .42, w: .7 }), bark: 0, tint: [.95, 1.05, 1], thru: .3 },
  grass: { make: l => tufts('gr', { cells: [6, 6, 7], n: 34, h: .30, lod: l }), bark: 0, tint: [.66, .70, .46], thru: .8 },
  meadow: { make: l => tufts('me', { cells: [6, 6, 6, 8], n: 34, h: .36, lod: l }), bark: 0, tint: [.68, .72, .46], thru: .8 },
  drygrass: { make: l => tufts('dg', { cells: [7, 6, 7], n: 24, h: .38, lod: l }), bark: 0, tint: [.70, .68, .50], thru: .7 },
  bunch: { make: l => tufts('bu', { cells: [7], n: 9, area: 3.8, h: .34, w: .30, lod: l }), bark: 0, tint: [.95, .84, .64], thru: .6 },
};

const WIND = /* glsl */`{float ph=dot(wP.xz,vec2(.21,.17)),gu=.55+.45*sin(uT*.43+wP.x*.021+wP.z*.013);float w=aL.z*gu;float hh=min(position.y*.02+.012,.16);
  wP.xz+=uWind*w*hh*(.8+.6*sin(uT*1.5+ph)); wP.xyz+=vec3(sin(uT*5.1+position.x*3.+ph),sin(uT*4.3+position.z*3.7)*.6,sin(uT*5.9+position.y*2.9))*.016*aL.z*(1.-aL.w)*length(uWind);}`;
export function plantMaterial(sp, atlas, fade) { // fade: distance at which ground cover shrinks away, 0 for never
  const m = new THREE.MeshStandardMaterial({ roughness: .75, side: THREE.DoubleSide }), t = sp.tint;
  worldMat(m, 'plant', { // one program for every species: the differences are uniforms
    inst: true, leaf: true, uniforms: { tLeaf: { value: atlas }, tRock: W.tRock, uTint: { value: new THREE.Vector3(...t) }, uThru: { value: sp.thru }, uBark: { value: sp.bark }, uFade: { value: fade || 0 } }, vPars: 'uniform float uFade; attribute vec4 aL; varying vec4 vL; varying vec2 vU;',
    vMain: 'vL=aL;vU=uv;if(uFade>0.){float dd=distance(instanceMatrix[3].xz,cameraPosition.xz);transformed.y*=1.-smoothstep(uFade*.6,uFade,dd);}', vWorld: WIND,
    pars: `varying vec4 vL; varying vec2 vU; uniform sampler2D tLeaf,tRock; uniform vec3 uTint; uniform float uThru,uBark; ${WEATHER}`,
    surf: /* glsl */`vec3 c;float r=.62,m=0.;if(vL.w>.5){vec4 a=texture2D(tRock,vec2(vU.x*.35,vU.y*.10));c=uBark<.5?vec3(.15,.12,.09)*(.4+1.*a.b):uBark<1.5?mix(vec3(.30,.27,.20),vec3(.13,.12,.09),smoothstep(.45,.6,texture2D(tNoise,vec2(vU.x*.7,vU.y*.4)).r)):uBark<2.5?vec3(.16,.10,.065)*(.4+1.*a.b):vec3(.25,.20,.15)*(.6+.5*step(.18,fract(vU.y*7.)));r=.92;N=normalize(N+vec3(a.x-.5,0.,a.y-.5)*.7);}
    else{vec4 t=texture2D(tLeaf,vU);if(t.a<.5)discard;c=t.rgb*uTint;c*=mix(vec3(.78,.86,.8),vec3(1.22,1.10,.92),vL.y)*(.82+.36*fract(vI.x*7.31));{vec2 e=vec2(1./1024.,0.);float g0=t.g,gx=texture2D(tLeaf,vU+e.xy).g,gy=texture2D(tLeaf,vU+e.yx).g;N=normalize(N+vec3(g0-gx,(g0-gy)*.5,g0-gy)*2.2*(1.-smoothstep(12.,45.,dist)));}c=mix(vec3(dot(c,vec3(.3,.6,.1))),c,.84)*vec3(1.03,.95,.90);leaf=c*vec3(1.22,1.24,.60)*uThru*.8;r=.55;}
    ao=vL.x;c*=.55+.45*vL.x;diffuseColor.rgb=c;roughnessFactor=r;vec3 N0=N;if(uSnow>.01||uWet>.01){weather(diffuseColor.rgb,roughnessFactor,metalnessFactor,N,vWp,.3);if(vL.w<.5&&uSnow>.01){float k=smoothstep(.25,.75,N0.y*.7+vL.x*.35+h21(floor(vU*60.))*.3-.45+uSnow*.35)*uSnow;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.80,.85,.92),k*.85);leaf*=1.-k*.8;}}` });
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  d.onBeforeCompile = s => { s.uniforms.uT = W.uT; s.uniforms.uWind = WINDU; s.uniforms.tLeaf = { value: atlas }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aL; varying vec4 vL; varying vec2 vU; uniform float uT; uniform vec2 uWind;').replace('#include <project_vertex>', `vL=aL;vU=uv;vec4 wP=modelMatrix*instanceMatrix*vec4(transformed,1.);${WIND}\nvec4 mvPosition=viewMatrix*wP;gl_Position=projectionMatrix*mvPosition;`); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vL; varying vec2 vU; uniform sampler2D tLeaf;').replace('#include <map_fragment>', 'if(vL.w<.5&&texture2D(tLeaf,vU).a<.45)discard;'); };
  d.customProgramCacheKey = () => 'plantDepth'; return { mat: m, depth: d };
}
let WINDU = { value: new THREE.Vector2() }; export const setWindUniform = u => { WINDU = u; };

// Far trees: photograph the near model from the side (colour, then normals), and stand the picture up facing the camera.
export function bakeImpostor(renderer, geo, sp, atlas) {
  const b = geo.boundingBox, R = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z) * 1.02, H = b.max.y * 1.01, w = 256, h = 512, rt = new THREE.WebGLRenderTarget(w, h), cam = new THREE.OrthographicCamera(-R, R, H, 0, .1, 100), scene = new THREE.Scene(), out = []; cam.position.set(0, 0, 50); cam.updateMatrixWorld();
  const mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { t: { value: atlas }, k: { value: 0 } }, vertexShader: 'attribute vec4 aL;varying vec4 vL;varying vec2 vU;varying vec3 vN;void main(){vL=aL;vU=uv;vN=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `varying vec4 vL;varying vec2 vU;varying vec3 vN;uniform sampler2D t;uniform float k;void main(){vec3 c=vec3(.15,.12,.09);if(vL.w<.5){vec4 q=texture2D(t,vU);if(q.a<.5)discard;c=q.rgb*vec3(${sp.tint.map(v => v.toFixed(3))})*mix(vec3(.78,.86,.8),vec3(1.22,1.10,.92),vL.y);}c*=.35+.65*vL.x;gl_FragColor=k<.5?vec4(sqrt(c),1.):vec4(normalize(vN+vec3(0,0,.25))*.5+.5,1.);}` });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; scene.add(m); const keep = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha(); renderer.setClearColor(0, 0);
  for (let k = 0; k < 2; k++) { mat.uniforms.k.value = k; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); const px = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(rt, 0, 0, w, h, px); out.push(cutoutTexture(px, w, h, false)); }
  renderer.setRenderTarget(keep); renderer.setClearColor(cc, ca); rt.dispose(); mat.dispose();
  const g = new THREE.PlaneGeometry(1, 1).translate(0, .5, 0), M = new THREE.MeshStandardMaterial({ roughness: .8 });
  worldMat(M, 'impostor', { inst: true, leaf: true, uniforms: { uThru: { value: sp.thru }, tC: { value: out[0] }, tB: { value: out[1] }, uSz: { value: new THREE.Vector2(R * 2, H) } }, vPars: 'uniform vec2 uSz; varying vec2 vU; varying vec3 vR;',
    vMain: 'vU=uv;if(fract(aI.x*5.7)>.5)vU.x=1.-vU.x;', vWorld: `vec3 ce=instanceMatrix[3].xyz;vec2 to=cameraPosition.xz-ce.xz;to/=max(length(to),.001);vR=vec3(to.y,0.,-to.x);float sx=length(instanceMatrix[0].xyz),sy=length(instanceMatrix[1].xyz);wP=vec4(ce+vR*position.x*uSz.x*sx+vec3(0,position.y*uSz.y*sy,0),1.);wN=vec3(to.x,0.,to.y);if(fract(aI.x*5.7)>.5)vR=-vR;`,
    pars: `varying vec2 vU; varying vec3 vR; uniform sampler2D tC,tB; uniform float uThru; ${WEATHER}`, surf: `vec4 t=texture2D(tC,vU);if(t.a<.5)discard;vec3 n=texture2D(tB,vU).xyz*2.-1.;vec3 F=N;N=normalize(normalize(vR)*n.x+vec3(0,n.y,0)+F*n.z);vec3 c=t.rgb*t.rgb*(.82+.36*fract(vI.x*7.31));c=mix(vec3(dot(c,vec3(.3,.6,.1))),c,.84)*vec3(1.03,.95,.90);leaf=c*vec3(1.22,1.24,.60)*uThru*.8;diffuseColor.rgb=c;roughnessFactor=.8;ao=.5+.5*smoothstep(0.,.8,vU.y);vec3 N0=N;if(uWet>.01)diffuseColor.rgb*=1.-.3*uWet;if(uSnow>.01){float k=smoothstep(.15,.7,N0.y+(h21(floor(vU*vec2(90.,180.)))-.5)*.6-.2+uSnow*.3)*uSnow;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.80,.85,.92),k*.9);leaf*=1.-k*.8;}` });
  M.userData.own = out; return { geo: g, mat: M };
}
