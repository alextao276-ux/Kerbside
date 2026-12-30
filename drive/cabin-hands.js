// The driver's hands and arms. One smooth skinned mesh per hand (palm, thumb, four fingers, webbing, wrist) cut from a signed
// distance field, wrapped round the real rim by a grasp solver, plus one skinned jacket sleeve per arm on two-bone IK.
// Everything is solved for a RIGHT hand in the wheel's frame (x = driver's right, y = up the wheel, z = to the driver);
// the left hand is the mirror image of the same problem.
// Hand rest space: wrist at the origin, +y along the fingers, +z out of the back of the hand, -x to the thumb.
import * as THREE from 'three';
import { U, patch, clamp, lerp, damp, smooth } from './shared.js';
import { surfaceNet } from './cabin-geo.js';
import { pbr, cabMat } from './cabin-tex.js';
const { sin, cos, PI, abs, max, min, hypot, atan2, sqrt, exp, sign, acos } = Math, D = PI / 180;
const smin = (a, b, k) => { const h = clamp(.5 + .5 * (b - a) / k, 0, 1); return lerp(b, a, h) - k * h * (1 - h); };
const V = (x, y, z) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion(), ease = t => t * t * t * (t * (t * 6 - 15) + 10);

// ---------- anatomy ----------
const FING = [ // knuckle, splay at rest (deg, + = to the thumb), three bone lengths, four radii
  { j: [-.0290, .0905, .0015], s: 8, l: [.0450, .0262, .0215], r: [.0112, .0102, .0094, .0080] },
  { j: [-.0075, .0950, .0040], s: 1.5, l: [.0495, .0300, .0225], r: [.0114, .0104, .0096, .0082] },
  { j: [.0135, .0905, .0025], s: -5, l: [.0455, .0282, .0220], r: [.0109, .0099, .0091, .0078] },
  { j: [.0325, .0815, -.0020], s: -12.5, l: [.0365, .0212, .0195], r: [.0099, .0088, .0081, .0070] },
];
for (const f of FING) { f.d = V(-sin(f.s * D), cos(f.s * D), 0); f.x = V(cos(f.s * D), sin(f.s * D), 0); f.J = [V(...f.j)]; for (const l of f.l) f.J.push(f.J[f.J.length - 1].clone().addScaledVector(f.d, l)); }
const THUMB = { J: [V(-.0170, .0190, -.0100), V(-.0470, .0520, -.0200), V(-.0655, .0800, -.0245), V(-.0775, .1045, -.0265)], r: [.0165, .0128, .0112, .0088] };
{ const t = THUMB; t.d = t.J[3].clone().sub(t.J[1]).normalize(); t.n = V(-.72, -.36, .52); t.n.addScaledVector(t.d, -t.n.dot(t.d)).normalize(); t.x = t.n.clone().cross(t.d).normalize(); } // n = nail side, x = flex axis (+ curls towards the pad)
const CHAINS = [...FING, THUMB], NB = 35, B0 = (c, j) => 3 + c * 6 + j * 2; // bones: 0 palm, 1 half wrist, 2 forearm, then half + full per joint, 33 half elbow, 34 upper arm
const UPPER = .300, FORE = .262;

const cone = (x, y, z, a, b, ra, rb, sz = 1) => { const X = b.x - a.x, Y = b.y - a.y, Z = b.z - a.z, u = x - a.x, v = y - a.y, w = z - a.z, h = clamp((u * X + v * Y + w * Z) / (X * X + Y * Y + Z * Z), 0, 1); return hypot(u - X * h, v - Y * h, (w - Z * h) / sz) * (sz < 1 ? .5 + .5 * sz : 1) - lerp(ra, rb, h); };
const META = FING.map((f, i) => [V((i - 1.4) * .0098, .006, -.001), V(f.j[0], f.j[1] - .001, f.j[2] - .002), .0140, [.0128, .0132, .0126, .0112][i]]);
const ex = (x, y, z, c, r) => (hypot((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]) - 1) * min(...r);
const HOLES = FING.map((f, i) => [f.j[0] + f.d.x * .001, f.j[1] - .0015, f.j[2] + .0135, [.0056, .0060, .0056, .0048][i]]);
const TH0 = V(-.0215, .0200, -.0110), TH1 = V(-.0445, .0500, -.0195), HY0 = V(.0185, .0130, -.0080), HY1 = V(.0315, .0560, -.0075), WR0 = V(0, -.078, -.001), WR1 = V(0, .012, -.0005), WB0 = V(-.0410, .0560, -.0150), WB1 = V(-.0270, .0790, -.0060);
function field(x, y, z) {
  let s = 9; for (const m of META) s = smin(s, cone(x, y, z, m[0], m[1], m[2], m[3]), .0085);
  s = smin(s, cone(x, y, z, WR0, WR1, .0305, .0285, .74), .016);
  s = smin(s, cone(x, y, z, HY0, HY1, .0150, .0118), .010);                       // heel, little finger side
  // fingers: soft pads between slightly thicker joints, flattened tips
  let g = 9; for (let i = 0; i < 4; i++) { const f = FING[i], J = f.J, r = f.r, bx = x - J[0].x, by = y - J[0].y, sl = bx * f.d.x + by * f.d.y, L = f.l, wob = .0006 * (exp(-(((sl - L[0]) / .0060) ** 2)) + .7 * exp(-(((sl - L[0] - L[1]) / .0050) ** 2))) - .00035 * exp(-(((sl - L[0] * .52) / .010) ** 2)), pad = z < J[0].z ? .0007 * (exp(-(((sl - L[0] * .5) / .011) ** 2)) + exp(-(((sl - L[0] - L[1] * .5) / .007) ** 2)) + exp(-(((sl - L[0] - L[1] - L[2] * .55) / .008) ** 2))) : 0; if (sl < -.03) { continue; }
    const d = min(cone(x, y, z, J[0], J[1], r[0], r[1]), cone(x, y, z, J[1], J[2], r[1], r[2]), cone(x, y, z, J[2], J[3], r[2], r[3], .94)) - wob - pad; g = smin(g, d, .0016); }
  let web = 9; for (let i = 0; i < 3; i++) { const a = FING[i], b = FING[i + 1]; web = min(web, cone(x, y, z, a.J[0].clone().addScaledVector(a.d, .011), b.J[0].clone().addScaledVector(b.d, .011), .0062, .0062)); }
  s = smin(s, web, .006); s = smin(s, g, .0050);
  for (let i = 0; i < 4; i++) { const h = HOLES[i]; s = smin(s, ex(x, y, z, [h[0], h[1] - .001, h[2] - .0112], [.0088, .0115, .0112]), .006); } // knuckles
  const T1 = THUMB.J[1], td = THUMB.d, sl = (x - T1.x) * td.x + (y - T1.y) * td.y + (z - T1.z) * td.z, tl = .0341, nn = (x - T1.x) * THUMB.n.x + (y - T1.y) * THUMB.n.y + (z - T1.z) * THUMB.n.z, tw = .0014 * exp(-(((sl - tl) / .0062) ** 2)) - .0015 * exp(-(((sl - tl * .52) / .0085) ** 2)) + (nn < 0 ? .0020 : .0004) * exp(-(((sl - tl - .0165) / .0085) ** 2));
  let t = smin(cone(x, y, z, TH0, TH1, .0170, .0142), smin(cone(x, y, z, THUMB.J[1], THUMB.J[2], .0130, .0106), cone(x, y, z, THUMB.J[2], THUMB.J[3], .0108, .0092), .002) - tw, .008);
  t = smin(t, cone(x, y, z, WB0, WB1, .0085, .0080), .012);
  s = smin(s, t, .010);
  s -= .0016 * smooth(-.0385, -.0365, y) * (1 - smooth(-.0135, -.0115, y));      // the wrist strap stands proud
  return s;
}

let GEO = {}; // built once per resolution, shared by both hands
function handGeometry(h) {
  if (GEO[h]) return GEO[h];
  const lo = [-.098, -.072, -.050], hi = [.062, .206, .034], blk = new Map(), W = h * 4;
  const f = (x, y, z) => { const i = Math.floor((x - lo[0]) / W + .01), j = Math.floor((y - lo[1]) / W + .01), k = Math.floor((z - lo[2]) / W + .01), id = i + j * 256 + k * 65536; let c = blk.get(id); if (c === undefined) { c = field(lo[0] + (i + .5) * W, lo[1] + (j + .5) * W, lo[2] + (k + .5) * W); blk.set(id, c); } return abs(c) > W * 1.7 ? c : field(x, y, z); };
  const G = surfaceNet(f, lo, hi, h), n = G.P.length, P = new Float32Array(n * 3), N = new Float32Array(n * 3), A = new Float32Array(n * 4), B = new Float32Array(n * 4), bi = new Uint8Array(n * 4), bw = new Float32Array(n * 4), e = .0012;
  const w = new Float32Array(NB), q = V(), c = V(), u = V();
  for (let i = 0; i < n; i++) {
    let [x, y, z] = G.P[i], a, b, d, l;
    for (let k = 0; k < 3; k++) { a = field(x + e, y, z) - field(x - e, y, z); b = field(x, y + e, z) - field(x, y - e, z); d = field(x, y, z + e) - field(x, y, z - e); l = hypot(a, b, d) || 1; a /= l; b /= l; d /= l; if (k < 2) { const v = clamp(field(x, y, z), -h, h) * .9; x -= a * v; y -= b * v; z -= d * v; } }
    P.set([x, y, z], i * 3); N.set([a, b, d], i * 3);
    // which finger, and where along it
    w.fill(0); const dist = FING.map((F, k) => min(cone(x, y, z, F.J[0], F.J[1], F.r[0], F.r[1]), cone(x, y, z, F.J[1], F.J[2], F.r[1], F.r[2]), cone(x, y, z, F.J[2], F.J[3], F.r[2], F.r[3]))), dt = min(cone(x, y, z, THUMB.J[1], THUMB.J[2], .0128, .0112), cone(x, y, z, THUMB.J[2], THUMB.J[3], .0112, .0088)), dt0 = cone(x, y, z, TH0, TH1, .0165, .0135), dp = min(...META.map(m => cone(x, y, z, m[0], m[1], m[2], m[3])), cone(x, y, z, HY0, HY1, .015, .0118));
    let best = 0; dist.forEach((v, k) => { if (v < dist[best]) best = k; });
    const onThumb = smooth(-.004, .006, min(dist[best], dp) - min(dt, dt0)), T1 = THUMB.J[1];
    const chain = (ch, k, m, ws) => { // spread weight m over a chain: parent, half-turned helper, child at every joint
      let prev = 0, left = m; for (let j = 0; j < 3; j++) { const J = ch.J[j], ax = j === 0 && k === 4 ? q.copy(T1).sub(J).normalize() : ch.d, sl = (x - J.x) * ax.x + (y - J.y) * ax.y + (z - J.z) * ax.z, t = clamp(.5 + sl / (2 * ws[j]), 0, 1), tt = t * t * (3 - 2 * t); w[prev] += left * max(0, 1 - tt * 2); w[B0(k, j)] += left * (1 - abs(tt * 2 - 1)); left *= max(0, tt * 2 - 1); prev = B0(k, j) + 1; if (tt < 1) { left = 0; break; } } w[prev] += left; };
    let tot = 0; const mem = dist.map(v => { const m = exp(-max(0, v - dist[best]) / .0011); tot += m; return m; });
    mem.forEach((m, k) => { if (m / tot > .02) chain(FING[k], k, m / tot * (1 - onThumb), [.0115, .0078, .0064]); }); if (onThumb > 0) chain(THUMB, 4, onThumb, [.018, .0110, .0085]);
    if (y < .03) { const t = clamp(.5 + (y - .001) / .048, 0, 1), tt = t * t * (3 - 2 * t), k = 1 - tt; const keep = 1 - min(1, k * 2 > 1 ? 1 : k * 2); const m0 = w[0]; w[0] = m0 * keep; w[1] += m0 * (1 - abs(k * 2 - 1)) ; w[2] += m0 * max(0, k * 2 - 1); }
    const top = [...w.keys()].sort((p, r) => w[r] - w[p]).slice(0, 4), sm = top.reduce((s, k) => s + w[k], 0) || 1; top.forEach((k, j) => { bi[i * 4 + j] = k; bw[i * 4 + j] = w[k] / sm; });
    // panel edges, knuckle openings, nails, creases: signed distances in metres, cut crisply in the shader
    const F = FING[best], sl = (x - F.J[0].x) * F.d.x + (y - F.J[0].y) * F.d.y, side = (x - F.J[0].x) * F.x.x + (y - F.J[0].y) * F.x.y, ang = abs(atan2(side, z - F.J[0].z)), rr = hypot(side, z - F.J[0].z), dF = (64 * D - ang) * min(rr, .011), dP = z + .0010 + .10 * max(0, x - .02), k = smooth(-.010, .008, sl);
    let pan = lerp(dP, dF, k), cr = 9, dors; for (const [j, off] of [[1, F.l[0]], [2, F.l[0] + F.l[1]]]) if (abs(sl - off) < abs(cr)) cr = sl - off; if (sl < F.l[0] * .5) cr = sl; dors = z > F.J[0].z ? cos(ang) : -cos(PI - ang); let nail = 9, thumbLine = 9; if (onThumb > .02) pan = min(pan, (.42 - onThumb) * .012);
    { const c0 = F.l[0] + F.l[1] + F.l[2] * .74, u1 = side / .0060, v1 = (sl - c0) / .0078; nail = z > F.J[0].z ? ((abs(u1) ** 2.6 + abs(v1) ** 2.6) ** (1 / 2.6) - 1) * .006 : 9; }
    if (onThumb > .5) { c.set(x, y, z).sub(T1); const s2 = c.dot(THUMB.d), sd = c.dot(THUMB.x), nn = c.dot(THUMB.n), an = abs(atan2(sd, nn)), l1 = T1.distanceTo(THUMB.J[2]), l2 = THUMB.J[2].distanceTo(THUMB.J[3]); thumbLine = hypot(abs(an - 88 * D) * .011, max(0, -.004 - s2)); cr = abs(s2) < abs(s2 - l1) ? s2 : s2 - l1; dors = cos(an); nail = nn > 0 ? ((abs(sd / .0074) ** 2.6 + abs((s2 - l1 - l2 * .78) / .0098) ** 2.6) ** (1 / 2.6) - 1) * .0074 : 9; }
    let hole = 9; if (z > 0) for (const H of HOLES) hole = min(hole, (hypot((x - H[0]) / H[3], (y - H[1]) / (H[3] * 1.20)) - 1) * H[3]);
    let line = thumbLine; if (z > 0 && onThumb < .5) for (let j = 0; j < 3; j++) { const a0 = FING[j].j, b0 = FING[j + 1].j, xe = (a0[0] + b0[0]) / 2, ye = min(a0[1], b0[1]) - .008, t = clamp((y - .020) / (ye - .020), 0, 1), xl = lerp((j - 1) * .0105 - .001, xe, t); line = min(line, hypot(x - xl, y < .020 ? y - .020 : y > ye ? y - ye : 0)); }
    cr = min(.03, abs(cr) + .06 * max(0, 1 - abs(onThumb * 2 - 1) * 1.15));
    A.set([clamp(pan, -.03, .03), 1, min(hole, .03), min(line, .03)], i * 4); B.set([clamp(cr, -.03, .03), dors, min(nail, .03), best], i * 4);
  }
  return GEO[h] = { n, P, N, A, B, bi, bw, I: G.I };
}

// ---------- posing ----------
// joint angles: per finger [splay, knuckle, middle, tip] (deg flex), then thumb [rx, ry, rz of the base, flex, flex]
const OPEN = [2, 20, 26, 14, 0, 16, 24, 13, -1, 18, 26, 14, -3, 22, 28, 15, -2, 2, 14, 6, 8], KNOB = [3, 38, 42, 24, 1, 34, 44, 26, -1, 38, 44, 26, -4, 44, 42, 24, 14, -10, -16, 18, 14];
function solvePose(p, out, base) { // p = 21 angles, out = NB matrices in hand space
  const t = solvePose, q = t.q ??= Q(), q2 = t.q2 ??= Q(), z = t.z ??= V(0, 0, 1), m = t.m ??= new THREE.Matrix4(), v = t.v ??= V(), one = t.one ??= V(1, 1, 1);
  const about = (o, par, J, r) => { v.copy(J).applyQuaternion(r).negate().add(J); m.compose(v, r, one); par ? o.multiplyMatrices(par, m) : o.copy(m); };
  for (let c = 0; c < 5; c++) { const C = CHAINS[c]; let par = null; for (let j = 0; j < 3; j++) { const J = C.J[j], h = out[B0(c, j)], f = out[B0(c, j) + 1];
    for (let k = 0; k < 2; k++) { const s = k ? 1 : .5;
      if (c < 4) { q.setFromAxisAngle(C.x, -p[c * 4 + 1 + j] * D * s); if (!j) q.premultiply(q2.setFromAxisAngle(z, p[c * 4] * D * s)); }
      else if (!j) { v.set(p[16], p[17], p[18]); const l = v.length(); l > 1e-6 ? q.setFromAxisAngle(v.divideScalar(l), l * D * s) : q.identity(); } else q.setFromAxisAngle(C.x, p[18 + j] * D * s);
      about(k ? f : h, par, J, q); }
    par = f; } }
}
const HM = () => Array.from({ length: NB }, () => new THREE.Matrix4());
// Close every finger on a rim of this thickness, for several angles of the rim across the palm.
const CONTACT = [-.002, .0735, -.0128], PSI = [-.6, -.4, -.2, 0, .2, .4, .6];
function graspTable(tube, R) {
  const M = HM(), a = V(), b = V(), rel = V(), S = .955; // S = how far the leather gives
  let prev = null; const solved = {};
  for (const n of [4, 5, 6, 3, 2, 1, 0]) { const psi = PSI[n]; if (n === 3) prev = solved[4]; prev = solved[n] = (() => {
    const u = V(cos(psi), -sin(psi), 0), C = V(CONTACT[0], CONTACT[1], CONTACT[2] - tube), inw = V(0, -.34, -.94), d = p => { rel.copy(p).sub(C); const x = rel.dot(u); rel.addScaledVector(u, -x).addScaledVector(inw, -x * x / (2 * R)); return rel.length(); };
    const p = [-6.5, 10, 8, 5, -1.5, 10, 8, 5, 4.2, 10, 8, 5, 10.0, 10, 8, 5, 0, 0, 0, 5, 5];
    for (let c = 0; c < 4; c++) { const F = FING[c]; for (let j = 0; j < 3; j++) { const lim = [86, 104, 66][j], hit = v => { p[c * 4 + 1 + j] = v; solvePose(p, M); let m = 9; for (let k = j ? 2 : 3; k <= 8; k++) { a.copy(F.J[j]).applyMatrix4(M[B0(c, j) + 1]); b.copy(F.J[j + 1]).applyMatrix4(M[B0(c, j) + 1]); a.lerp(b, k / 8); m = min(m, d(a) - tube - lerp(F.r[j], F.r[j + 1], k / 8) * S); } return m < 0; };
      let v = j ? 4 : 12; while (v < lim && !hit(v)) v += 2; let l = v - 2, h = v; if (v < lim) for (let k = 0; k < 6; k++) { const g = (l + h) / 2; hit(g) ? h = g : l = g; } p[c * 4 + 1 + j] = min(l, lim); } }
    // thumb: laid along the near face of the rim, pad on the leather
    const E = V(0, -1, 0), I = V(0, 0, -1), at = (x, g, r) => C.clone().addScaledVector(u, x).addScaledVector(inw, x * x / (2 * R)).addScaledVector(E, cos(g) * r * cos(psi)).addScaledVector(I, sin(g) * r), t2 = at(-.0600, .20, tube + .0114), t3 = at(-.0870, .52, tube + .0092), nn = V(), J = THUMB.J;
    const cost = () => { solvePose(p, M); const m = M[B0(4, 1) + 1], k = M[B0(4, 2) + 1]; a.copy(J[2]).applyMatrix4(m); let s = a.distanceToSquared(t2) * 1e4; for (let i = 1; i < 5; i++) { b.copy(J[1]).lerp(J[2], i / 4).applyMatrix4(m); s += max(0, tube + .0116 - d(b)) ** 2 * 6e4; } b.copy(J[3]).applyMatrix4(k); s += b.distanceToSquared(t3) * 1e4; nn.copy(THUMB.n).transformDirection(k); rel.copy(b).sub(C); rel.addScaledVector(u, -rel.dot(u)).normalize(); s += (1 - nn.dot(rel)) * .30; return s + (p[16] ** 2 + p[17] ** 2 + p[18] ** 2) * 3e-5 + (p[19] - 14) ** 2 * 1e-4 + (p[20] - 8) ** 2 * 1e-4 + (prev ? [16, 17, 18, 19, 20].reduce((s, i) => s + (p[i] - prev[i]) ** 2, 0) * 2e-4 : 0) + max(0, -p[19], p[19] - 48) * .2 + max(0, -4 - p[20], p[20] - 50) * .2 + max(0, abs(p[16]) - 42, abs(p[17]) - 40, abs(p[18]) - 45) * .2; }; if (prev) for (let i = 16; i < 21; i++) p[i] = prev[i];
    let best = cost(); for (let st = 24; st > .3; st *= .72) for (let r = 0; r < 2; r++) for (let i = 16; i < 21; i++) for (const s of [st, -st]) { const o = p[i]; p[i] = o + s; const c = cost(); if (c < best) best = c; else p[i] = o; }
    return p;
  })(); }
  return PSI.map((_, i) => solved[i]);
}

// ---------- which hand holds where ----------
// th = angle round the rim from 12 o'clock (+ = driver's right). Small angles: both hands ride the rim. Past about 95 degrees the hand
// at the bottom opens, lifts, goes back over the rim, closes and takes over while the other keeps turning; then they swap.
const HOME = 1.34, LOW = 2.98, OVER = .78, REACH = 1.04, SEP = .80;
export function createGrips() {
  const H = [0, 1].map(i => ({ sg: i ? 1 : -1, th: (i ? 1 : -1) * HOME, u: 1, from: 0, to: 0, lift: 0, open: 0, slip: 0, dur: .3, h: .05 })); let last = null, rate = 0;
  const want = (h, o) => { // null, or where this hand should go next. Mirrored so that + is always the hand's own side
    const t = h.th * h.sg, b = o.th * h.sg; if (t > LOW) return clamp(REACH, b + SEP, 1.6); if (t < -OVER || t < b + SEP * .92 && t < .5) return max(.92, b + SEP * 1.3); return null; };
  const go = (h, t) => { h.from = h.th; h.to = t * h.sg; h.u = 0; const L = abs(h.to - h.from); h.dur = clamp(.20 + L * .075, .24, .44); h.h = clamp(.030 + L * .022, .034, .085); };
  const seek = a => { let x = 0; for (const h of H) { h.th = h.sg * HOME; h.u = 1; } const n = Math.ceil(abs(a) / .05); for (let i = 1; i <= n; i++) { const d = a * i / n - x; x += d; for (const h of H) h.th -= d; for (const h of H) { const w = want(h, H[h.sg > 0 ? 0 : 1]); if (w !== null) h.th = w * h.sg; } } };
  return { H, get rate() { return rate; }, busy: 0,
    update(a, dt, held) {
      a = Number.isFinite(a) ? clamp(a, -30, 30) : 0; if (last === null) { last = a; seek(a); }
      const d = a - last; last = a; rate = dt > 0 ? damp(rate, clamp(d / dt, -40, 40), 14, dt) : 0;
      if (abs(d) > .9 || dt <= 0) { if (abs(d) > 1e-6) { const was = H.map(h => h.th); seek(a); if (dt > 0) H.forEach((h, i) => { const to = h.th * h.sg; if (abs(was[i] - h.th) > .05) { h.th = was[i]; go(h, to); } }); } }
      else for (const h of H) { if (h.u >= 1) h.th -= d; else { const e = ease(h.u); h.from -= d * (1 - e); h.to -= d * e; } }
      const fast = clamp(abs(rate) / 7, 0, 1);
      H.forEach((h, i) => { const o = H[1 - i]; h.slip = 0;
        if (h.u >= 1 && o.u >= 1 && held !== 1 - i) { let w = want(h, o); if (w === null && abs(a) < 1.25 && abs(rate) < 3.2) { const n = h.sg * HOME - a, nn = n * h.sg; if (abs(h.th - n) > .30) w = nn; } if (w !== null) go(h, w); }
        if (h.u < 1) { h.u = min(1, h.u + dt / (h.dur * lerp(1, .62, fast))); const e = ease(h.u); h.th = lerp(h.from, h.to, e); }
        else { const t = clamp(h.th * h.sg, -1.05, LOW + .20), b = o.th * h.sg + SEP * .62, tt = o.u >= 1 && i === 1 ? max(t, b) : t; if (tt !== h.th * h.sg) { h.slip = 1; h.th = tt * h.sg; } }
        const s = h.u < 1 ? sin(PI * smooth(.02, .98, h.u)) : 0; h.lift = s * h.h; h.open = h.u < 1 ? smooth(0, .16, h.u) * (1 - smooth(.80, 1, h.u)) : 0; });
    } };
}

// ---------- materials ----------
const VERT = `attribute vec4 bI; attribute vec4 bW; uniform vec4 uB[${NB * 3}]; varying vec3 vR; varying vec3 vRN;
mat4 bM(float i) { int k = int(i + .5) * 3; vec4 a = uB[k], b = uB[k + 1], c = uB[k + 2]; return mat4(a.x, b.x, c.x, 0., a.y, b.y, c.y, 0., a.z, b.z, c.z, 0., a.w, b.w, c.w, 1.); }`;
const BUMP = `vec3 bumpN(vec3 n, float hx, float hy) { vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1); return normalize(abs(det) * n - sign(det) * (hx * r1 + hy * r2)); }`;
function skinned(mat, key, uB, extra, fn) {
  return patch(mat, key, s => {
    s.uniforms.uB = uB; Object.assign(s.uniforms, extra); s.fragmentShader = '#define HAND\n' + s.fragmentShader;
    s.vertexShader = s.vertexShader.replace(/attribute float part; uniform mat4 uParts\[\d+\];/, VERT).replace('mat4 cabP = uParts[int(part + .5)];', 'mat4 cabP = bM(bI.x) * bW.x + bM(bI.y) * bW.y + bM(bI.z) * bW.z + bM(bI.w) * bW.w; vR = position; vRN = normal;'); fn(s);
  });
}
function gloveMaterial(uni, uB, C, tile) {
  const m = cabMat(uni, { vertexColors: false, side: THREE.FrontSide, roughness: .6, metalness: 0 });
  return skinned(m, 'glove2', uB, { ...C, uTile: { value: tile } }, s => {
    s.vertexShader = s.vertexShader.replace('varying vec3 vRN;', 'varying vec3 vRN; attribute vec4 gA, gB; attribute float ao2; uniform float uGrip, uSkin; varying vec4 vA, vB;').replace('vAo = ao;', 'vAo = mix(ao2, ao, uGrip); vA = gA; vB = gB;').replace('mat4 cabP =', 'vec3 thin = normal * uSkin * -.0011;\nmat4 cabP =').replace('vec4(position, 1.)', 'vec4(position + thin, 1.)');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform vec3 uG[4]; uniform vec3 uTone; uniform sampler2D uTile; uniform float uSkin, uGrip; varying vec3 vR, vRN; varying vec4 vA, vB; ${BUMP}
float gRough, gHole, gNail, gCav; vec2 gH;
float bell(float x, float w) { x /= w; return exp(-x * x); }
float dbell(float x, float w) { return -2. * x / (w * w) * bell(x, w); }`)
      .replace('#include <color_fragment>', `{
  vec3 w = pow(abs(normalize(vRN)), vec3(4.)); w /= w.x + w.y + w.z; vec3 px = dFdx(vR), py = dFdy(vR); float fw = max(length(px), length(py)), near = 1. - smoothstep(.0009, .0026, fw);
  vec3 g = vec3(0.); float sc = mix(38., 44., uSkin), rg = 0.;
  { vec4 a = texture2D(uTile, vR.yz * sc), b = texture2D(uTile, vR.xz * sc), c = texture2D(uTile, vR.xy * sc); a.xy = a.xy * 2. - 1.; b.xy = b.xy * 2. - 1.; c.xy = c.xy * 2. - 1.; g -= (w.x * vec3(0., a.x, a.y) + w.y * vec3(b.x, 0., b.y) + w.z * vec3(c.xy, 0.)) * mix(.36, .24, uSkin); rg = w.x * a.z + w.y * b.z + w.z * c.z; }
  { vec4 a = texture2D(uTile, vR.yz * vec2(5.1, 7.3) + .37), c = texture2D(uTile, vR.xy * vec2(7.3, 4.7) + .11); g -= (w.x * vec3(0., a.xy * 2. - 1.) + (w.z + w.y) * vec3(c.xy * 2. - 1., 0.)) * mix(.17, .07, uSkin); } // soft dents and pull lines
  gH = vec2(dot(g, px), dot(g, py)); gCav = 1.; gNail = 0.; gHole = 0.;
  float d = vA.x, e = 1. - uSkin, dr = vB.y;
  // folds across the joints: tight on the inside of the bend, soft on the outside
  float cr = vB.x + .0009 * sin(vR.x * 420.), en = exp(-cr * cr / .000052) * mix(1., .55, smoothstep(-.1, .6, dr)), k = mix(1500., 2100., uSkin), sl = (cos(cr * k) * mix(.30, .15, uSkin)) * en * smoothstep(0., .0012, vB.x); gH += sl * vec2(dFdx(vB.x), dFdy(vB.x)); gCav *= 1. - .22 * en * (.5 - .5 * sin(cr * k));
  float wy = vR.y + .0040 + .002 * sin(vR.x * 160.), we = exp(-wy * wy / .00006); gH += cos(wy * 900.) * mix(.30, .15, uSkin) * we * vec2(px.y, py.y); gCav *= 1. - .2 * we * (.5 - .5 * sin(wy * 900.)); // wrist
  vec3 col;
  if (uSkin < .5) {
    float aw = fwidth(d) * .75 + .00035, pan = smoothstep(-aw, aw, d) * step(.5, vA.y);
    col = mix(uG[0], uG[1], pan);
    // turned seams: a groove between two soft rolls, with a row of stitches each side
    float ad = abs(d), sg = (dbell(d, .0013) * -.0011 + (dbell(ad - .0026, .0016) * sign(d)) * .00050); vec2 dd = vec2(dFdx(d), dFdy(d)); gH += sg * dd; gCav *= 1. - .62 * bell(d, max(.0009, fw * .6)) * min(1., .0018 / max(fw, .0009));
    float ln = vA.w; gH += (dbell(ln, .0016) * .0011) * vec2(dFdx(ln), dFdy(ln)); gCav *= 1. - .35 * bell(ln - .0021, .0009);
    float ph = fract((vR.y + vR.x * .55) / .0034), st = smoothstep(.12, .26, ph) * smoothstep(.86, .72, ph), row = max(bell(ad - .0030, .00062) * step(-.028, d), bell(ln - .0001, .0005)); float sv = st * row * near * step(-.010, vR.y); col = mix(col, uG[3], clamp(sv * 1.1, 0., .8)); gH *= 1. - .5 * sv;
    // breathing holes over the back of the hand and fingers
    vec2 q = vR.xy / vec2(.0040, .00346); q.x += .5 * mod(floor(q.y), 2.); vec2 c2 = (fract(q) - .5) * vec2(.0040, .00346); float pr = length(c2), reg = pan * smoothstep(.0050, .0066, d) * smoothstep(.0032, .0046, ln) * smoothstep(.0052, .0066, vA.z) * smoothstep(.35, .55, normalize(vRN).z) * smoothstep(.020, .024, vR.y) * smoothstep(.0072, .0090, abs(vB.x)) * smoothstep(.132, .129, vR.y);
    float hole = (1. - smoothstep(.00062, .00062 + fw * .8 + .0002, pr)) * reg * near; col *= 1. - .86 * hole; gCav *= 1. - .8 * hole; gCav *= 1. - .10 * reg * (1. - near);
    // knuckle openings: bound edge, skin inside
    float h = vA.z, hw = fwidth(h) * .75 + .0001; gHole = 1. - smoothstep(-hw, hw, h); float bind = (1. - smoothstep(-hw, hw, h - .0021)) * (1. - gHole); col = mix(col, uG[1] * .62, bind); gH += (dbell(h - .00105, .0011) * .0013) * vec2(dFdx(h), dFdy(h)); { float rb = fract(vR.y / .0026), rv = smoothstep(.0, .25, rb) * smoothstep(.62, .40, rb) * near; col = mix(col, mix(uG[1] * .16, uG[1] * .62, rv), gHole); gH += gHole * (smoothstep(.0, .25, rb) * smoothstep(.62, .40, rb) - .4) * .5 * vec2(px.y, py.y) * near; } gCav *= mix(1., mix(.42, 1., smoothstep(0., -.0030, h)), gHole); gCav *= 1. - .4 * bell(h - .0024, .0008);
    // wrist strap with a press stud
    float ys = vR.y + .0250, st1 = 1. - smoothstep(.0118 - fw * .7, .0118 + fw * .7, abs(ys)); col = mix(col, uG[2], st1); gCav *= 1. - .55 * bell(abs(ys) - .0124, .0010); gH += sign(ys) * -dbell(abs(ys) - .0100, .0014) * -.0006 * vec2(px.y, py.y); float ss = bell(abs(ys) - .0092, .0006) * st * near; ss = bell(abs(ys) - .0092, .0006) * near * smoothstep(.1, .22, fract(vR.x / .0044)) * smoothstep(.9, .78, fract(vR.x / .0044)); col = mix(col, uG[3], ss * .85);
    float sr = length(vR.xy - vec2(-.0060, -.0250)); if (vRN.z > 0.) { float sw = 1. - smoothstep(.0050 - fw * .5, .0050 + fw * .5, sr); col = mix(col, vec3(.55), sw); gNail = sw; gH += dbell(sr - .0036, .0010) * .0012 * vec2(dFdx(sr), dFdy(sr)); gCav *= 1. - .5 * bell(sr - .0055, .0006); }
    gRough = mix(.40 + .34 * rg + .14 * pan, .30, gNail); gRough = mix(gRough, .62, max(gHole, hole));
  } else {
    float lum = .5 + .5 * sin(vR.x * 190. + sin(vR.y * 130.) * 1.4) * sin(vR.y * 170. + sin(vR.x * 210.)); col = uTone * mix(.90, 1.06, lum);
    float flush1 = exp(-vB.x * vB.x / .00006) * smoothstep(0., .7, dr), tip = smoothstep(.150, .175, vR.y + abs(vR.x) * .35); col = mix(col, uTone * vec3(1.12, .74, .66), .55 * max(flush1, tip * .8)); col = mix(col, uTone * vec3(1.10, .86, .78), smoothstep(.1, -.6, vRN.z) * .5);
    float vn = abs(vR.x + .010 + .006 * sin(vR.y * 74.)) , v2 = abs(vR.x - .012 - .005 * sin(vR.y * 60. + 1.)); float ve = max(bell(vn, .0020), bell(v2, .0018)) * smoothstep(.2, .7, vRN.z) * smoothstep(.0, .02, vR.y) * smoothstep(.082, .066, vR.y); col *= mix(vec3(1.), vec3(.84, .95, 1.02), ve * .6); 
    float n = vB.z, nw = fwidth(n) + .0002; gNail = 1. - smoothstep(-nw, nw, n); vec3 nc = mix(uTone * vec3(1.10, .92, .88) + .06, vec3(.80, .74, .68), smoothstep(-.0012, -.0004, n) * .35); col = mix(col, nc, gNail); gCav *= 1. - .45 * bell(n - .0005, .0006); gH = mix(gH, vec2(0.), gNail); gH += dbell(n, .0011) * .0007 * vec2(dFdx(n), dFdy(n));
    gRough = mix(.46 + .22 * rg, .22, gNail);
  }
  diffuseColor.rgb = col * mix(.55, 1., gCav); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRough, .12, 1.);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = uSkin < .5 ? gNail * .9 : 0.;')
      .replace('#include <normal_fragment_maps>', 'normal = bumpN(normal, gH.x, gH.y);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{ // light softened through skin (strong) and thin leather (faint): warm at the shadow edge
  vec3 t = mix(vec3(.10, .055, .035), vec3(.42, .13, .07), uSkin); vec3 b = max(diffuseColor.rgb, vec3(.004)); float mx = max(uSunColor.r, max(uSunColor.g, uSunColor.b)) + .001; vec3 l = clamp(reflectedLight.directDiffuse * 3.1416 / (b * mx), 0., 1.); reflectedLight.directDiffuse += b * mx * .318 * t * (sqrt(l + 1e-5) - l) * step(.0005, l.g);
  float nv = saturate(dot(normal, normalize(vViewPosition))); reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmbient * t * (1. - nv) * .9; }`)
      .replace('float a = min(vAo, 1.)', 'float a = min(vAo, 1.) * gCav');
  });
}
function sleeveMaterial(uni, uB, C, aniso) {
  const m = cabMat(uni, { vertexColors: false, side: THREE.DoubleSide, roughness: 1, metalness: 0, ...pbr('fabric', aniso), normalScale: new THREE.Vector2(.9, .9) });
  return skinned(m, 'sleeve2', uB, C, s => {
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uCl[3]; varying vec3 vR, vRN; ${BUMP}\nfloat gCav;`)
      .replace('#include <color_fragment>', `float gy = -vR.y, fw = fwidth(gy) + .0001, cuff = 1. - smoothstep(.0610 - fw, .0610 + fw, gy); gCav = 1.; vec3 cl = mix(uCl[0], uCl[1], cuff);
  float side = abs(vR.z + .010) + step(vR.x, 0.) * .05; gCav *= 1. - .5 * exp(-side * side / 1.6e-6) * (1. - cuff);
  { float e = gy - .0610; gCav *= 1. - .6 * exp(-e * e / 1.4e-6); float r = min(abs(gy - .0580), abs(gy - .0325)), near = 1. - smoothstep(.0009, .0026, fw), ang = atan(vR.z, vR.x) * .036, st = smoothstep(.1, .25, fract(ang / .0046)) * smoothstep(.9, .75, fract(ang / .0046)); cl = mix(cl, uCl[2], exp(-r * r / 3.6e-7) * st * near * .8); }
  diffuseColor.rgb *= cl * mix(.5, 1., gCav);`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{ float e = gy - .0610; float h = -2. * e / 2.2e-6 * exp(-e * e / 2.2e-6) * -.0010; normal = bumpN(normal, h * dFdx(gy), h * dFdy(gy)); }')
      .replace('float a = min(vAo, 1.)', 'float a = min(vAo, 1.) * gCav');
  });
}
// Jacket sleeve from a buttoned cuff to the shoulder, hanging in the same rest space as the hand (arm runs along -y).
function sleeveGeometry(nu, nv, seed) {
  const L = FORE + UPPER + .02, h3 = (a, b) => { const s = sin(a * 127.1 + b * 311.7 + seed) * 43758.5453; return s - Math.floor(s); }, vn = (x, y, p) => { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const m = k => ((k % p) + p) % p; return lerp(lerp(h3(m(i), j), h3(m(i + 1), j), u), lerp(h3(m(i), j + 1), h3(m(i + 1), j + 1), u), v); };
  const FOLDS = []; for (let i = 0; i < 17; i++) { const q = k => h3(i * 3.7 + k, 5.1), t = i / 17, near = i % 3 === 0; FOLDS.push([near ? .094 + q(1) * .035 : i % 3 === 1 ? FORE - .055 + q(1) * .10 : .10 + t * .42, i % 3 === 1 ? PI * .5 + (q(2) - .5) * 2 : q(2) * 2 * PI, (.012 + q(3) * .036) * (q(4) > .35 ? 1 : -1), .0105 + q(5) * .0100, (.0032 + q(6) * .0032), .8 + q(7) * 1.2]); }
  const surf = (u, v) => { // u round (0..1), v along in metres from the cuff edge
    const a = u * 2 * PI, s = .0265 + v, cf = smooth(.034, .060, v) , low = exp(-(((v - .062) / .034) ** 2));
    let rx = lerp(.0378, .0468, smooth(.03, .22, v)), rz = lerp(.0338, .0428, smooth(.03, .22, v)); if (s > FORE) { const t = smooth(FORE, FORE + .2, s); rx = lerp(rx, .060, t); rz = lerp(rz, .058, t); }
    // folds: each one a soft ridge that runs part of the way round on a slant, stacked above the cuff and bunched at the elbow
    const crook = .5 + .5 * cos(a - PI * .5); let fold = 0; for (const [k, a0, tl, wd, am, sp] of FOLDS) { const c = cos(a - a0), d = (s - k - tl * sin(a - a0)) / wd, en = (.5 + .5 * c) ** sp; if (abs(d) < 5) fold += am * en * (exp(-d * d) - .55 * exp(-((d - 1.5) ** 2) * .7)); }
    fold = (fold + .0012 * (vn(u * 4, s * 16, 4) - .5)) * cf; const roll = v < .003 ? -.0022 * (1 - v / .003) : 0, blouse = .0038 * low * cf;
    const r = fold + roll + blouse; return [cos(a) * (rx + r), -s, sin(a) * (rz + r) - .0030 * cf * (1 - crook)]; };
  const P = [], N = [], uv = [], ao = [], bi = [], bw = [], I = [], vAt = j => { const t = j / nv; return (L - .0265) * (t < .62 ? t * .84 : lerp(.5208, 1, (t - .62) / .38)); };
  const push = (p, n, q, o) => { P.push(...p); N.push(...n); uv.push(...q); ao.push(o); const s = -p[1]; let w; if (s < .055) { const t = smooth(.0, .050, s + .004); w = [[1, 1 - t], [2, t]]; } else { const t = clamp(.5 + (s - FORE) / .11, 0, 1), b = t * t * (3 - 2 * t); w = [[2, max(0, 1 - b * 2)], [33, 1 - abs(b * 2 - 1)], [34, max(0, b * 2 - 1)]]; } for (let k = 0; k < 4; k++) { bi.push(w[k]?.[0] || 0); bw.push(w[k]?.[1] || 0); } };
  for (let i = 0; i <= nu; i++) { const p = surf(i / nu, 0); push([p[0] * .86, p[1] - .010, p[2] * .84], [-p[0] * 20, 0, -p[2] * 20], [i / nu * .24, -.01], .12); } // turned-in hem
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = vAt(j), p = surf(u, v), e = .004, a = surf(u + e, v), b = surf(u - e, v), c = surf(u, v + e * .4), d = surf(u, max(0, v - e * .4)), x = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], y = [c[0] - d[0], c[1] - d[1], c[2] - d[2]], n = [y[1] * x[2] - y[2] * x[1], y[2] * x[0] - y[0] * x[2], y[0] * x[1] - y[1] * x[0]], l = -(hypot(...n) || 1) * sign(n[0] * p[0] + n[2] * p[2] > 0 ? -1 : 1), q = surf(u + .03, v), g = surf(u - .03, v), k = surf(u, v + .010), m = surf(u, max(0, v - .010)), rad = r => hypot(r[0], r[2]), cv = (rad(q) + rad(g) + rad(k) + rad(m)) / 4 - rad(p); push(p, n.map(v => v / l), [u * .28, v], clamp(.84 - cv * 120, .45, 1) * (v < .004 ? .7 : 1)); }
  const R = nu + 1; for (let j = 0; j <= nv; j++) for (let i = 0; i < nu; i++) { const a = j * R + i, b = a + R; I.push(a, b, a + 1, a + 1, b, b + 1); }
  return { P, N, uv, ao, bi, bw, I };
}
const flip = I => { const o = I.slice(); for (let i = 0; i < o.length; i += 3) { const t = o[i]; o[i] = o[i + 1]; o[i + 1] = t; } return o; };

// ---------- the driver ----------
// opt: { root, uni, Wm (wheel frame in cabin space), wh (from buildWheel), eye, quality, aniso, colors, lever: { side 0|1, knob(out) } | null, maxOut }
export function createHands(opt) {
  const { root, uni, Wm, wh, eye, quality } = opt, low = quality === 'low', h = low ? .0044 : quality === 'medium' ? .0036 : .0031, G = handGeometry(h), tube = wh.tube + .0010, table = graspTable(tube, wh.R), meshes = [], C = { uG: { value: [0, 0, 0, 0].map(() => V()) }, uTone: { value: V(.50, .285, .185) }, uSkin: { value: 0 } }, CS = { uCl: { value: [0, 0, 0].map(() => V()) } };
  const src = pbr('leather', opt.aniso), a0 = src.normalMap.image.data, a1 = src.roughnessMap.image.data, td = new Uint8Array(a0.length); for (let i = 0; i < td.length; i += 4) { td[i] = a0[i]; td[i + 1] = a0[i + 1]; td[i + 2] = a1[i + 1]; td[i + 3] = 255; }
  const tile = new THREE.DataTexture(td, src.normalMap.image.width, src.normalMap.image.height); tile.wrapS = tile.wrapT = THREE.RepeatWrapping; tile.magFilter = THREE.LinearFilter; tile.minFilter = THREE.LinearMipmapLinearFilter; tile.generateMipmaps = true; tile.anisotropy = opt.aniso; tile.needsUpdate = true; for (const k in src) src[k]?.dispose();

  // occlusion baked twice: closed on the rim, and open
  const M = HM(), bake = (pose, onRim) => { solvePose(pose, M); M[0].identity(); M[1].identity(); M[2].identity(); const caps = []; for (let c = 0; c < 5; c++) for (let j = 0; j < 3; j++) { const m = M[B0(c, j) + 1], X = CHAINS[c]; caps.push([X.J[j].clone().applyMatrix4(m), X.J[j + 1].clone().applyMatrix4(m), X.r[j], X.r[j + 1]]); } for (const m of META) caps.push(m); caps.push([HY0, HY1, .015, .0118]);
    const psi = PSI[4], u = V(cos(psi), -sin(psi), 0), Cc = V(CONTACT[0], CONTACT[1], CONTACT[2] - tube), out = new Float32Array(G.n), p = V(), n = V(), q = V(), t = V(), sd = (x, y, z) => { let s = 9; for (const c of caps) s = min(s, cone(x, y, z, c[0], c[1], c[2], c[3])); if (onRim) { q.set(x, y, z).sub(Cc); q.addScaledVector(u, -q.dot(u)); s = min(s, q.length() - tube); } return s; };
    for (let i = 0; i < G.n; i++) { p.set(0, 0, 0); n.set(0, 0, 0); for (let k = 0; k < 4; k++) { const w = G.bw[i * 4 + k]; if (!w) continue; const m = M[G.bi[i * 4 + k]]; p.addScaledVector(t.fromArray(G.P, i * 3).applyMatrix4(m), w); n.addScaledVector(t.fromArray(G.N, i * 3).transformDirection(m), w); } n.normalize(); let o = 0; for (const [d, w] of [[.004, .8], [.009, .65], [.018, .5], [.034, .32]]) o += max(0, d - sd(p.x + n.x * d, p.y + n.y * d, p.z + n.z * d)) / d * w; out[i] = clamp(1.02 - o * .80, .10, 1); } return out; };
  const attr = (a, n, norm) => new THREE.BufferAttribute(a, n, norm), aoG = attr(bake(table[4], true), 1), aoO = attr(bake(OPEN, false), 1), base = { position: attr(G.P, 3), normal: attr(G.N, 3), gA: attr(G.A, 4), gB: attr(G.B, 4), bI: attr(G.bi, 4), bW: attr(G.bw, 4), ao: aoG, ao2: aoO }, sphere = new THREE.Sphere(eye.clone().setY(eye.y - .3), 1.6);
  const SG = sleeveGeometry(low ? 24 : 36, low ? 52 : 92, .7), sb = { position: attr(new Float32Array(SG.P), 3), normal: attr(new Float32Array(SG.N), 3), uv: attr(new Float32Array(SG.uv), 2), ao: attr(new Float32Array(SG.ao), 1), bI: attr(new Uint8Array(SG.bi), 4), bW: attr(new Float32Array(SG.bw), 4) };
  let tris = 0; const arms = [0, 1].map(i => {
    const uB = { value: new Float32Array(NB * 12) }, uGrip = { value: 1 }, add = (at, I, mat, name) => { const g = new THREE.BufferGeometry(); for (const k in at) g.setAttribute(k, at[k]); g.setIndex(i ? I : flip(I)); g.boundingSphere = sphere; const o = new THREE.Mesh(g, mat); o.name = 'cabin-' + name; o.receiveShadow = !low; o.onBeforeRender = () => uni.uCabInv.value.copy(root.matrixWorld).invert(); root.add(o); meshes.push(o); tris += I.length / 3; return o; };
    return { sg: i ? 1 : -1, uB, uGrip, pose: table[4].slice(), M: HM(), q: Q(), p: V(), glove: add(base, G.I, gloveMaterial(uni, uB, { ...C, uGrip }, tile), 'hand'), sleeve: add(sb, SG.I, sleeveMaterial(uni, uB, CS, opt.aniso), 'sleeve'), S: V(), flick: 0, elbow: V() }; });

  const grips = createGrips(), Wi = Wm.clone().invert(), X = V(), Y = V(), Z = V(), T = V(), O = V(), v = V(), v2 = V(), v3 = V(), P = V(), E = V(), q = Q(), q2 = Q(), qF = Q(), qU = Q(), mt = new THREE.Matrix4(), one = V(1, 1, 1), Zw = V(0, 0, 1), tmp = new Float32Array(21), pole = V(0, -1, 0).transformDirection(Wi), back = V(0, 0, -1).transformDirection(Wi);
  // shoulders, in the wheel frame of each arm's own (mirrored) side
  const SH = V(eye.x, eye.y - .245, eye.z - .035).applyMatrix4(Wi); SH.x = min(.185, opt.maxOut ?? 9);
  const dirP = V(), aim = x => dirP.set(x, 0, 0).add(pole).addScaledVector(back, -.05).normalize();  // elbows hang down and a little out
  function ik(S, W, el) { // elbow for a wrist position; the shoulder leans in when the reach is long
    const L = v.subVectors(W, S).length(), m = (UPPER + FORE) * .985; if (L > m) S.addScaledVector(v, (L - m) / L); v.subVectors(W, S); const d = max(v.length(), .12); v.divideScalar(d); const x = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d), y = sqrt(max(0, UPPER * UPPER - x * x)); v2.copy(dirP).addScaledVector(v, -dirP.dot(v)).normalize(); return el.copy(S).addScaledVector(v, x).addScaledVector(v2, y); }
  let t = 0, squeeze = 0, last = { gear: null, up: 0, dn: 0 }, lev = { k: 0, on: 0, hold: 0, at: 0 }, first = true, shown = true;
  const reach = opt.lever, kp = V(), kq = Q(), km = new THREE.Matrix4();

  function update(dt, a, s) {
    t += dt; if (!shown) return; const sq = clamp(s.brake * 1.1 + (s.slip ? .3 : 0) + min(abs(grips.rate) * .05, .3), 0, 1); squeeze = damp(squeeze, sq, sq > squeeze ? 14 : 5, dt);
    // gear lever trip: only one hand off the rim at a time
    if (reach) { const busy = grips.H.some(h => h.u < 1); if (lev.want && !lev.on && !busy && abs(a) < 1.15) { lev.on = 1; lev.hold = 0; } if (lev.on) { lev.want = 0; if (lev.k >= 1) { lev.hold += dt; if (lev.hold > .24) lev.on = 0; } if (abs(a) > 1.5) lev.on = 0; } lev.k = clamp(lev.k + (lev.on ? dt / .24 : -dt / .30), 0, 1); }
    grips.update(a, dt, reach && lev.k > 0 ? reach.side : -1);
    for (let i = 0; i < 2; i++) {
      const H = grips.H[i], A = arms[i], g = A.sg, th = H.th * g, am = a * g, lf = H.lift; // everything below in this arm's own mirrored frame
      const w = th + am, c = cos(am), n = sin(am), r0 = wh.rim(w), rx = r0[0], ry = r0[1], r1 = wh.rim(w - .02), r2 = wh.rim(w + .02), tx = r1[0] - r2[0], ty = r1[1] - r2[1], tl = hypot(tx, ty) || 1;
      T.set((tx * c - ty * n) / tl, (tx * n + ty * c) / tl, 0); O.set(T.y, -T.x, 0); P.set(rx * c - ry * n, rx * n + ry * c, 0);
      // lean the hand towards its elbow, within what a wrist can do
      aim(.62); A.S.copy(SH); v3.copy(P).addScaledVector(Zw, .075); ik(A.S, v3, E); E.sub(P); const dO = E.dot(O), dT = E.dot(T), dZ = max(.05, E.z), phi = clamp(atan2(-dO, dZ) * .85 + .36, .10, 1.12), psi = clamp(atan2(-dT, hypot(dO, dZ)) * .92, -.56, .56), idle = .010 * sin(t * .9 + i * 2.1) + .006 * sin(t * 2.3 + i);
      Z.copy(O).multiplyScalar(cos(phi)).addScaledVector(Zw, sin(phi)); Y.copy(O).multiplyScalar(sin(phi)).addScaledVector(Zw, -cos(phi)); X.copy(T).negate(); v.copy(X); X.multiplyScalar(cos(psi)).addScaledVector(Y, sin(psi)); Y.multiplyScalar(cos(psi)).addScaledVector(v, -sin(psi)); A.q.setFromRotationMatrix(mt.makeBasis(X, Y, Z)); q.setFromAxisAngle(v3.set(0, 0, 1), idle * (1 - H.open)); // the smallest settling of the grip
      const press = squeeze * .0009; v3.set(CONTACT[0], CONTACT[1], CONTACT[2] - tube + press); v2.copy(v3).applyQuaternion(A.q); A.p.copy(P).sub(v2).addScaledVector(Zw, lf).addScaledVector(Z, lf * .45).addScaledVector(O, -lf * .25);
      if (H.open > 0) { q2.setFromAxisAngle(X, .22 * H.open); A.q.premultiply(q2); }
      // fingers
      const f = (psi - PSI[0]) / .2, k = clamp(Math.floor(f), 0, 5), G0 = table[k], G1 = table[k + 1], fr = clamp(f - k, 0, 1); let op = H.open; if (H.slip) op = max(op, .12);
      for (let j = 0; j < 21; j++) { let x = lerp(G0[j], G1[j], fr); if (j < 16 && j % 4) x += squeeze * [0, 1.6, 2.6, 3.4][j % 4] + (1 - op) * .55 * sin(t * (.7 + (j >> 2) * .13) + j); x = lerp(x, OPEN[j], op); tmp[j] = x; }
      A.flick = max(0, A.flick - dt / .26); if (A.flick > 0) { const e = sin(PI * min(1, A.flick * 1.15)) , pull = smooth(.55, .15, A.flick); for (const [b0, m] of [[0, 1], [4, .55]]) { tmp[b0] += 3 * e * m; tmp[b0 + 1] += (-26 + 20 * pull) * e * m; tmp[b0 + 2] += (-52 + 26 * pull) * e * m; tmp[b0 + 3] += -34 * e * m; } }
      let grip = 1 - op;
      if (reach && reach.side === i && lev.k > 0) { // hand over the lever knob, palm down, fingers draped
        const e = ease(lev.k); aim(.62 - .50 * e); reach.knob(kp); kp.applyMatrix4(Wi); kp.x *= g; Z.copy(pole).negate(); Z.x += .28; Z.normalize(); A.S.copy(SH); v.copy(kp).sub(ik(A.S, kp, E)); Y.copy(v).addScaledVector(Z, -v.dot(Z)).normalize(); X.crossVectors(Y, Z); kq.setFromRotationMatrix(km.makeBasis(X, Y, Z)); v2.set(-.004, .066, -.017).applyQuaternion(kq); v2.subVectors(kp, v2);
        A.p.lerp(v2, e).addScaledVector(Zw, sin(PI * e) * .045).addScaledVector(pole, -sin(PI * e) * .02); A.q.slerp(kq, e); const oe = smooth(0, .35, lev.k), ce = smooth(.62, 1, lev.k); for (let j = 0; j < 21; j++) tmp[j] = lerp(tmp[j], lerp(OPEN[j], KNOB[j], ce), oe); grip *= 1 - oe; }
      const kk = first ? 1 : 1 - exp(-38 * dt); for (let j = 0; j < 21; j++) A.pose[j] = lerp(A.pose[j], tmp[j], kk); A.uGrip.value = first ? grip : damp(A.uGrip.value, grip, 20, dt);
      // arm
      A.S.copy(SH); v3.set(0, -.004, 0).applyQuaternion(A.q).add(A.p); const El = ik(A.S, v3, A.elbow); if (opt.maxOut && El.x > opt.maxOut) El.x = opt.maxOut;
      Y.subVectors(v3, El).normalize(); Z.set(0, 0, 1).applyQuaternion(A.q); Z.addScaledVector(Y, -Z.dot(Y)).normalize(); X.crossVectors(Y, Z); qF.setFromRotationMatrix(mt.makeBasis(X, Y, Z)); v2.subVectors(El, A.S).normalize(); qU.setFromUnitVectors(Y, v2).multiply(qF);
      solvePose(A.pose, A.M); mt.compose(A.p, A.q, one); for (let b = 3; b < 33; b++) A.M[b].premultiply(mt); A.M[0].copy(mt);
      const at = (m, qq, rest, pos) => { v.copy(rest).applyQuaternion(qq).negate().add(pos); m.compose(v, qq, one); }; const J0 = at.a ??= V(); J0.set(0, -.004, 0); q.copy(A.q).slerp(qF, .5); at(A.M[1], q, J0, v3); at(A.M[2], qF, J0, v3); J0.set(0, -FORE - .004, 0); q.copy(qF).slerp(qU, .5); at(A.M[33], q, J0, El); at(A.M[34], qU, J0, El);
      const u = A.uB.value; for (let b = 0; b < NB; b++) { const m = A.M[b]; if (!i) { const e = m.elements; e[0] = -e[0]; e[4] = -e[4]; e[8] = -e[8]; e[12] = -e[12]; } m.premultiply(Wm); const e = m.elements, o = b * 12; u[o] = e[0]; u[o + 1] = e[4]; u[o + 2] = e[8]; u[o + 3] = e[12]; u[o + 4] = e[1]; u[o + 5] = e[5]; u[o + 6] = e[9]; u[o + 7] = e[13]; u[o + 8] = e[2]; u[o + 9] = e[6]; u[o + 10] = e[10]; u[o + 11] = e[14]; }
    }
    // soft contact shade that the hands leave on the wheel and dash
    const oc = uni.uHandO?.value; if (oc) for (let i = 0; i < 2; i++) { const e = arms[i].M; v.set(0, .062, -.002).applyMatrix4(e[0]); oc[i * 3].set(v.x, v.y, v.z, .034); v.set(-.004, .118, 0).applyMatrix4(e[B0(1, 0) + 1]); oc[i * 3 + 1].set(v.x, v.y, v.z, .026); v.copy(THUMB.J[2]).applyMatrix4(e[B0(4, 1) + 1]); oc[i * 3 + 2].set(v.x, v.y, v.z, .015); }
    first = false;
  }
  return { update, meshes, tris, grips, arms, table, geo: G,
    shift(up) { arms[up ? 1 : 0].flick = 1; }, leverTrip() { if (reach) lev.want = 1; }, get leverHeld() { return lev.k > .85; }, get leverBusy() { return !!(lev.on || lev.want); }, cancelLever() { lev.want = 0; },
    tint(c) { ['glove', 'gloveB', 'gloveC', 'gloveStitch'].forEach((k, i) => C.uG.value[i].set(...c[k])); CS.uCl.value[0].set(...c.sleeve); CS.uCl.value[1].set(...c.sleeve.map(x => x * .72)); CS.uCl.value[2].set(...c.sleeve.map(x => x * 2.2 + .05)); },
    mode(m) { shown = !!m; for (const o of meshes) o.visible = shown; C.uSkin.value = m === 'skin' ? 1 : 0; if (!shown && uni.uHandO) for (const o of uni.uHandO.value) o.set(0, 0, 0, 0); },
    dispose() { tile.dispose(); } };
}
