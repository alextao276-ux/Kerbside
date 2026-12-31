// Wheels: tyre carcass, six rim families with real depth, drilled disc, caliper and the spoke-blur ring. Built for the car's left side, outside = +X.
import * as THREE from 'three';
import { clamp, lerp, smooth } from './shared.js';
import { Stream, V, M } from './body-build.js';
import { CH, PAT } from './body-mats.js';
const mk = (b, o) => ({ ...M[b], ...o }), PI2 = Math.PI * 2;

export function tyreGeometry(R, w, rr, seg = 56) { // section: bead, sidewall bulge, rounded shoulder, slightly crowned tread
  const h = w / 2, side = R - rr, pr = [[h * .80, rr - .004, 0], [h * .905, rr + .004, .02], [h * .965, rr + side * .22, .08], [h * .995, rr + side * .48, .145], [h * .985, rr + side * .70, .20], [h * .93, rr + side * .88, .245], [h * .85, R - side * .045, .275], [h * .74, R - .0022, .305], [h * .38, R - .0004, .40], [0, R, .5]], P = [...pr, ...pr.slice(0, -1).reverse().map(([x, r, v]) => [-x, r, 1 - v])], n = P.length, pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i < n; i++) { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dr = b[1] - a[1], l = Math.hypot(dx, dr); for (let j = 0; j <= seg; j++) { const t = j / seg * PI2; pos.push(P[i][0], Math.cos(t) * P[i][1], Math.sin(t) * P[i][1]); nor.push(dr / l, -dx / l * Math.cos(t), -dx / l * Math.sin(t)); uv.push(j / seg * 3, P[i][2]); } }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, b + 1, a, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}
// one spoke as a lofted, crowned solid. c(t) = centre angle, w(t) = half width (m), x(t) = face height, dp(t) = thickness
function spoke(s, r0, r1, c, w, x, dp, { nu = 7, tw = () => 0 } = {}) {
  const sec = [[-1, -1], [-1.02, -.55], [-.96, -.16], [-.80, -.02], [0, .05], [.80, -.02], [.96, -.16], [1.02, -.55], [1, -1]], nv = sec.length - 1;
  s.grid((u, v) => { const t = u, r = lerp(r0, r1, t), k = Math.min(nv - 1e-6, v * nv), i = k | 0, f = k - i, a = sec[i], b = sec[Math.min(nv, i + 1)], sx = lerp(a[0], b[0], f), sy = lerp(a[1], b[1], f), ang = c(t), W = w(t), off = sx * W; return [x(t) + sy * dp(t) + sx * tw(t), Math.cos(ang) * r - Math.sin(ang) * off, Math.sin(ang) * r + Math.cos(ang) * off]; }, nu, nv, {});
}
export function rimGeometry(kind, R, w, rr, { classic = false, bolts = 5, lod = 1, own = null } = {}) {
  if (kind === 'own' && !own) kind = 'multi'; if (own?.lock) bolts = 0;
  const s = new Stream('trim'), h = w / 2, sg = lod ? 48 : 20, o = [0, 0, 0], X = [1, 0, 0], face = mk('steel', { c: '#ffffff', ch: CH.rim, m: .85, r: .30 }), inner = mk('steel', { c: '#8a8a8a', ch: CH.rim, m: .8, r: .45, ao: .45 });
  const deep = own ? .008 + .06 * own.lip : kind === 'dish' ? .055 : classic ? .045 : .012, lip = h * .80;
  // barrel and outer lip
  s.style(face); s.lathe(o, X, [[lip - .004, rr - .002], [lip + .006, rr + .004], [lip + .010, rr - .001], [lip + .008, rr - .008], [lip + .001, rr - .0125], [lip - .012, rr - .0165]].reverse(), sg);
  s.style(inner); s.lathe(o, X, [[lip - .012, rr - .0165], [lip - .05, rr - .030], [h * .2, rr - .040], [-h * .55, rr - .036], [-h * .80, rr - .010]].reverse(), sg);
  const rh = clamp(rr * .235, .055, .075), xo = lip - deep, conc = kind === 'steel' ? .02 : classic ? .0 : .030, xF = t => xo - conc * Math.pow(1 - t, 1.6), rI = rh * .92, rO = rr - .012, N2 = PI2;
  s.style(face);
  const dp = t => lerp(.030, .022, t);
  if (own) { const n = own.n, hw = rr * lerp(.012, .105, own.w), wid = k => t => hw * k * (1 + own.taper * (t - .5)) * (1 + .5 * smooth(.88, 1, t)), rF = lerp(rI, rO, own.fork);
    for (let i = 0; i < n; i++) { const a = i / n * N2, sp = N2 / n / 4;
      if (own.kind === 'y') { spoke(s, rI, rF + hw * .6, () => a, t => hw * lerp(1.9, 1.35, t), t => xF(own.fork * t), dp, { nu: 5 }); for (const q of [-1, 1]) spoke(s, rF - hw * .4, rO, t => a + q * lerp(hw * .5 / rF, sp, smooth(0, .75, t) * .55 + t * .45), wid(.92), t => xF(lerp(own.fork, 1, t)) - .001, dp, { nu: 9 }); }
      else if (own.kind === 'v') for (const q of [-1, 1]) spoke(s, rI, rO, t => a + q * lerp(.02, sp, t), wid(.95), t => xF(t) + (q > 0 ? .001 : 0), dp, { nu: 7 });
      else if (own.kind === 'twin') for (const q of [-1, 1]) spoke(s, rI, rO, t => { const r = lerp(rI, rO, t); return a + q * hw * 1.7 / r; }, wid(.85), xF, dp, { nu: 7 });
      else if (own.kind === 'twist') spoke(s, rI, rO, t => a + .45 * Math.pow(t, 1.2), wid(1.2), xF, dp, { nu: 9 });
      else spoke(s, rI, rO, () => a, wid(1.2), xF, dp, { nu: 7 }); }
    if (own.line) { s.style(mk('gloss', { c: own.line, r: .35 })); s.lathe(o, X, [[lip + .0125, rr - .001], [lip + .0135, rr + .0035], [lip + .0125, rr + .008]].reverse(), sg); s.style(face); } }
  else if (kind === 'five' && !classic) for (let i = 0; i < 5; i++) { const a = i / 5 * N2; for (const q of [-1, 1]) spoke(s, rI, rO, t => a + q * lerp(.17, .225, Math.pow(t, .8)), t => lerp(rr * .058, rr * .040, t) * (1 + .5 * smooth(.8, 1, t)), xF, dp, {}); spoke(s, rI, rr * .46, () => a, t => rr * .10 * (1 - .82 * t), t => xF(t * .4) - .006 - .006 * t, dp, { nu: 5 }); }
  else if (kind === 'five') for (let i = 0; i < 5; i++) { const a = i / 5 * N2; spoke(s, rI, rO, () => a, t => lerp(rr * .19, rr * .135, Math.sin(t * Math.PI * .5)) + rr * .06 * smooth(.72, 1, t), t => xo - .012 + .016 * Math.sin(t * Math.PI), t => .034, { nu: 10 }); }
  else if (kind === 'multi') { const n = 10; for (let i = 0; i < n; i++) { const a = i / n * N2; for (const q of [-1, 1]) spoke(s, rI, rO, t => a + q * lerp(.045, .165, smooth(.0, 1, t)), t => lerp(rr * .040, rr * .026, t) * (1 + .6 * smooth(.85, 1, t)), xF, dp, { nu: 5 }); } }
  else if (kind === 'mesh') { const n = 10; for (let i = 0; i < n; i++) for (const q of [-1, 1]) spoke(s, rI, rO, t => (i + (q > 0 ? 0 : 0)) / n * N2 + q * lerp(-.02, .62, Math.pow(t, .9)), t => rr * lerp(.030, .024, t) * (1 + .7 * smooth(.88, 1, t)), t => xF(t) + (q > 0 ? .0012 : 0), dp, { nu: 5 }); s.style(mk('chrome', { r: .2 })); for (let i = 0; i < 30; i++) { const a = i / 30 * N2; s.pebble([xo + .002, Math.cos(a) * (rr - .021), Math.sin(a) * (rr - .021)], [.004, .0045, .0045], 1, { nu: 6, nv: 4 }); } s.style(face); }
  else if (kind === 'turbine') { const n = 10; for (let i = 0; i < n; i++) { const a = i / n * N2; spoke(s, rI, rO, t => a + .42 * Math.pow(t, 1.25), t => rr * lerp(.075, .115, t), t => xF(t) - .002, dp, { nu: 9, tw: t => .011 * Math.sin(Math.PI * Math.min(1, t * .8 + .1)) }); } }
  else if (kind === 'steel') { // pressed steel: domed centre, slotted outer dish
    s.lathe(o, X, [[xo - .012, rO], [xo - .020, rr * .86], [xo - .018, rr * .80], [xo + .000, rr * .66], [xo + .004, rr * .56], [xo - .010, rr * .42], [xo - .012, .001]].reverse(), sg); const n = 10; s.style(mk('void', { ao: .5 })); for (let i = 0; i < n; i++) { const a = i / n * N2; s.grid((u, v) => { const q = u * N2, k = v, r = rr * .775 + Math.cos(q) * rr * .072 * k, e = a + Math.sin(q) * .155 * k, xx = xo - .0145 + .0035 * (1 - Math.cos(q)) * .5 + .004; return [xx, Math.cos(e) * r, Math.sin(e) * r]; }, 14, 1, { wrapU: true, nrm: () => [1, 0, 0] }); } s.style(face);
    if (classic) { s.style(mk('chrome', { r: .1 })); s.lathe(o, X, [[xo - .006, rr * .52], [xo + .012, rr * .47], [xo + .026, rr * .3], [xo + .032, .001]].reverse(), sg); }
  }
  else { // dish: smooth aero disc with slim radial slots, stepped lip
    s.lathe(o, X, [[xo - .006, rO], [xo + .004, rr * .93], [xo + .016, rr * .80], [xo + .022, rr * .55], [xo + .018, rr * .3], [xo + .016, .001]].reverse(), sg); s.style(mk('void', { ao: .5 })); for (let i = 0; i < 12; i++) { const a = i / 12 * N2; s.grid((u, v) => { const t = u, r = lerp(rr * .56, rr * .86, t), wd = rr * .020 * Math.sin(Math.PI * clamp(t, .04, .96)) + .001, e = a + .16 * t, off = (v - .5) * 2 * wd, xx = lerp(xo + .0235, xo + .0125, smooth(.0, 1, t)) + .0008; return [xx, Math.cos(e) * r - Math.sin(e) * off, Math.sin(e) * r + Math.cos(e) * off]; }, 6, 1, { nrm: () => [1, 0, 0] }); }
  }
  // hub, bolts, cap
  const hx = kind === 'steel' ? xo - .012 : kind === 'dish' ? xo + .012 : xF(0);
  if (!(kind === 'steel' && classic) && kind !== 'dish') {
    s.style(face); s.lathe(o, X, [[hx - .035, rh * 1.02], [hx - .006, rh * 1.05], [hx + .001, rh * .98], [hx + .002, rh * .56], [hx - .002, rh * .52]].reverse(), 30);
    if (lod) { for (let i = 0; i < bolts; i++) { const a = (i + .5) / bolts * N2, y = Math.cos(a) * rh * .77, z = Math.sin(a) * rh * .77; s.style(mk('void', { ao: .6 })); s.lathe([hx + .0024, y, z], X, [[0, .0095], [-.0002, .001]].reverse(), 12); s.style(mk('chrome', { r: .25, c: '#b8bcc0' })); s.lathe([hx - .002, y, z], X, [[0, .0075], [.011, .0072], [.013, .005], [.013, .001]].reverse(), 6); } }
    s.style(mk('gloss', { r: .18 })); s.lathe(o, X, [[hx - .001, rh * .54], [hx + .006, rh * .50], [hx + .009, rh * .3], [hx + .010, .001]].reverse(), 24); s.style(mk('satin', { r: .25 })); s.lathe(o, X, [[hx + .0062, rh * .505], [hx + .0082, rh * .47], [hx + .0078, rh * .43]].reverse(), 24);
  }
  if (own?.lock) { s.style(mk('satin', { r: .3, c: '#2a2b2e' })); s.lathe(o, X, [[hx, rh * .66], [hx + .022, rh * .60], [hx + .026, rh * .52], [hx + .026, rh * .40], [hx + .014, rh * .36], [hx + .013, .001]].reverse(), 8); }
  if (lod && kind !== 'dish') { // drilled, slightly dished disc and its bell
    const rd = rr * .80, dx = hx - .075, r2 = rd * .52; s.style(mk('steel', { c: '#a9abae', r: .30, pat: PAT.disc, ao: rd })); s.lathe(o, X, [[dx, rd], [dx, r2]].reverse(), 40); s.style(mk('steel', { c: '#5b5d60', r: .5 })); s.lathe(o, X, [[dx - .026, rd], [dx - .022, rd], [dx - .022, rd], [dx - .004, rd], [dx - .004, rd], [dx, rd]], 32); s.style(mk('black', { r: .5, ao: .6 })); s.lathe(o, X, [[dx, r2], [dx + .028, r2 * .94], [dx + .030, r2 * .5]].reverse(), 26); s.style(mk('liner', { ao: .25 })); s.lathe(o, X, [[-h * .7, rr * .9], [-h * .7, .01]].reverse(), 24);
  } else if (!lod) { s.style(mk('liner', { ao: .3 })); s.lathe(o, X, [[hx - .06, rr * .97], [hx - .06, .01]].reverse(), 16); }
  s.disc = { x: hx - .075, r: rr * .80 }; s.orient(); return s;
}
export function caliperGeometry(disc, front) { // six- or four-pot body wrapped over the disc edge, sits behind (front) or ahead of the axle
  const s = new Stream('trim'), a0 = front ? 1.12 : -1.12, sp = front ? .60 : .46, r0 = disc.r * .60, r1 = disc.r * 1.075, x0 = disc.x + .030, x1 = disc.x - .055; s.style({ c: '#ffffff', r: .28, m: .15, ch: CH.caliper });
  const sq = (c, p) => Math.sign(c) * Math.pow(Math.abs(c), p);
  s.grid((u, v) => { const a = u * PI2, b = (v - .5) * Math.PI, cb = sq(Math.cos(b), .35), ang = a0 + sp * sq(Math.sin(b), .5), rm = (r0 + r1) / 2, dr = (r1 - r0) / 2, r = rm + dr * cb * sq(Math.sin(a), .4) * (1 - .10 * Math.abs(Math.sin(b))), x = (x0 + x1) / 2 + (x0 - x1) / 2 * cb * sq(Math.cos(a), .4); return [x, Math.cos(ang) * r, Math.sin(ang) * r]; }, 24, 16, { wrapU: true });
  s.style({ c: '#e8e8e8', r: .5, m: .1, ch: CH.caliper }); for (const k of front ? [-.62, 0, .62] : [-.4, .4]) { const a = a0 + sp * k * .8, r = (r0 + r1) / 2 - .004; s.lathe([x0 + .001, Math.cos(a) * r, Math.sin(a) * r], [1, 0, 0], [[-.002, .021], [.004, .019], [.0045, .001]].reverse(), 16); }
  s.orient(); return s;
}
// ring colours for the blur disc: how much metal each radius holds
export function blurGeometry(rim, rr) {
  const bins = 22, cov = new Float32Array(bins), st = rim; let xm = -1; const X = new Float32Array(bins).fill(-9);
  for (let i = 0; i < st.t.length; i += 3) { const q = [0, 1, 2].map(k => { const j = st.t[i + k] * 3; return [st.p[j], st.p[j + 1], st.p[j + 2]]; }); if (st.a.aMat[st.t[i] * 4 + 2] !== CH.rim || q[0][0] < st.disc.x + .02) continue; const nx = (st.n[st.t[i] * 3] + st.n[st.t[i + 1] * 3] + st.n[st.t[i + 2] * 3]) / 3; const area = Math.abs((q[1][1] - q[0][1]) * (q[2][2] - q[0][2]) - (q[1][2] - q[0][2]) * (q[2][1] - q[0][1])) / 2, r = (Math.hypot(q[0][1], q[0][2]) + Math.hypot(q[1][1], q[1][2]) + Math.hypot(q[2][1], q[2][2])) / 3, b = clamp(r / rr * bins | 0, 0, bins - 1); if (nx > .3) cov[b] += area; X[b] = Math.max(X[b], q[0][0]); xm = Math.max(xm, q[0][0]); }
  const s = [], c = [], t = [], col = [], n = [], seg = 40; for (let i = 0; i <= bins; i++) { const b = Math.min(bins - 1, i), r = rr * .965 * i / bins, ring = Math.PI * ((rr * (b + 1) / bins) ** 2 - (rr * b / bins) ** 2), k = clamp(cov[b] / ring, 0, 1); let x = X[b] > -5 ? X[b] : xm - .02; for (let j = 0; j <= seg; j++) { const a = j / seg * PI2; s.push(x + .003, Math.cos(a) * r, Math.sin(a) * r); n.push(1, 0, 0); c.push(k * .92 + .08); const v = lerp(.25, 1, k); col.push(v, v, v); } }
  for (let i = 0; i < bins; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; t.push(a, b, b + 1, a, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(s, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('aCov', new THREE.Float32BufferAttribute(c, 1)); g.setIndex(t); return g;
}
