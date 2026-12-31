// Steering wheel, column, paddles and the driver's gloved hands. Built in the wheel's own frame:
// x = driver's right, y = up the wheel, z = towards the driver; +angle turns left.
import * as THREE from 'three';
import { markCar } from './shared.js';
import { clamp, lerp, smooth } from './shared.js';
import { rrect, T, mul, xf, surfaceNet, rows } from './cabin-geo.js';
import { cell } from './cabin-tex.js';
const { sin, cos, PI, abs, max, min, hypot, atan2, sqrt } = Math;
const smin = (a, b, k) => { const h = clamp(.5 + .5 * (b - a) / k, 0, 1); return lerp(b, a, h) - k * h * (1 - h); };
export const PART = { wheel: 1, throttle: 2, brake: 3, clutch: 4, lever: 5, handbrake: 6, needle: 7, wiper: 11, hand: 13, arm: 15, padL: 17, padR: 18, upper: 19, body: 21 };

export function buildWheel(B, spec, st) {
  const kind = spec.cabin.wheel, retro = kind === 'retro', flat = kind === 'flat', style = spec.cabin.style, sport = style === 'sport', lux = style === 'luxury', util = style === 'utility', ev = spec.engine.type === 'ev';
  const R = retro ? .186 : flat ? .170 : .173, tube = retro ? .0112 : util ? .0158 : sport ? .0162 : .015, M = B.part = PART.wheel; let badgeZ = -.0125;
  const rim = a => { const x = R * sin(a); let y = R * cos(a); if (flat) y = -smin(-y, .139, .03); return [x, y]; };
  const rad = (a, g) => { // grip shaping: fatter at the hands, thumb rests on the near inner face, finger scallops behind
    const b = abs(atan2(sin(a), cos(a))), grip = retro ? 0 : smooth(.7, .95, b) * (1 - smooth(1.85, 2.15, b)), th = retro ? 0 : Math.exp(-(((b - 1.02) / .13) ** 2)), near = max(0, sin(g)) * max(0, -cos(g)) * 2;
    return tube + grip * .0016 + th * near * .005 + (retro ? max(0, -sin(g)) * .0011 * cos(a * 44) : 0);
  };
  const rimP = (a, g, e = 0) => { const p = rim(a), q = rim(a + .01), l = hypot(q[0] - p[0], q[1] - p[1]) || 1, ox = (q[1] - p[1]) / -l, oy = (q[0] - p[0]) / l, r = rad(a, g) + e, c = cos(g) * r, s = sin(g) * r * 1.12; return [p[0] + ox * c, p[1] + oy * c, s]; };
  const seg = (slot, a0, a1, n, o) => B.grid(slot, n, 14, (u, v) => rimP(lerp(a0, a1, u), v * 2 * PI), { closed: false, uv: (u, v) => [lerp(a0, a1, u) * R, v * tube * 6.6], ...o });
  // the last section column shares its place with the first; a hidden seam on the far side keeps shading clean
  if (retro) seg('deco', 0, 2 * PI, 112, { col: 'decoTint' });
  else if (lux) { for (const s of [1, -1]) seg('skin', s * .62, s * 2.18, 44, { col: 'rim' }); seg('deco', -.62, .62, 34, { col: 'decoTint' }); seg('deco', PI - .96, PI + .96, 48, { col: 'decoTint' }); }
  else seg('skin', 0, 2 * PI, 88, { col: sport || B.colors.grips ? (u, v) => { const q = abs(atan2(sin(u * 2 * PI), cos(u * 2 * PI))); return q < .062 && sport ? B.colors.accent : B.colors.grips && q > .72 && q < 2.05 ? B.colors.grips : B.colors.rim; } : 'rim' });
  const ringAt = (a, w, e, slot, o) => B.grid(slot, 18, 2, (u, v) => rimP(a + (v - .5) * w / R, u * 2 * PI, v === .5 ? e : -.0004), o);
  if (retro) { for (let i = 0; i < 24; i++) { const a = i / 24 * 2 * PI + .06, p = rimP(a, PI / 2); B.lathe('metal', [[0, .0008], [.0016, .0005], [.0022, -.0005]], 8, { m: T(p[0], p[1], p[2]), col: 'chrome' }); } }
  else {
    const joints = lux ? [.62, -.62, 2.18, -2.18] : sport ? [.68, -.68, 2.1, -2.1] : [1.16, -1.16, 1.98, -1.98];
    for (const a of joints) ringAt(a, lux ? .003 : .0022, lux ? .0006 : .0003, lux ? 'metal' : 'matte', { col: lux ? 'chrome' : 'black', ao: lux ? 1 : .35 });
    const path = (g, a0, a1, n) => rows(n, t => rimP(lerp(a0, a1, t), g, .0001)), nrm = g => (t, p) => { const l = hypot(p[0], p[1]) || 1; return [cos(g) * p[0] / l, cos(g) * p[1] / l, sin(g)]; }, g = 2.52, arcs = lux ? [[.66, 2.14], [-2.14, -.66]] : [[0, 2 * PI]];
    for (const [a, b] of arcs) { const n = Math.round((b - a) * 24); B.stitch(path(g, a, b, n), { n: nrm(g), len: .0056, gap: .0032, w: .00075, slant: .55 }); if (sport || lux) B.stitch(path(g, a, b, n), { n: nrm(g), len: .0056, gap: .0032, w: .00075, slant: -.55 }); }
    if (sport) for (const a of [-.066, .066]) ringAt(a, .0012, .0002, 'matte', { col: 'black', ao: .4 });
  }
  // spokes: lofted blades that flare into both the rim and the boss
  const spoke = (a, w0, w1, r0, o = {}) => {
    const e = rim(a), L = hypot(e[0], e[1]) - tube * .55, d = [sin(a), cos(a)], t = [cos(a), -sin(a)], z0 = o.z0 ?? -.036, z1 = o.z1 ?? -.003, n = 11, th = o.th || .0075;
    const zc = u => lerp(z0, z1, smooth(-.05, 1.02, u)), w = u => lerp(w0, w1, u) + (o.flare ?? .02) * (u ** 7 + (1 - u) ** 6), S = rows(n, u => { const r = lerp(r0, L, u), W = w(u) / 2, row = []; for (let k = 0; k <= 16; k++) { const g = k / 16 * 2 * PI, c = cos(g), s = sin(g), q = Math.sign(c) * abs(c) ** .55 * W + (o.off || 0) * (1 - u), z = zc(u) + Math.sign(s) * abs(s) ** .7 * th * (s > 0 ? 1 : 1.3) + (o.crown || 0) * (1 - (q / W) ** 2); row.push([d[0] * r + t[0] * q, d[1] * r + t[1] * q, z]); } return row; });
    B.loft(o.slot || 'matte', S, { closed: true, col: o.col || 'black', ao: (u, v) => .55 + .45 * smooth(0, .3, v) }); return { zc, w, d, t, r0, L };
  };
  const btn = (x, y, z, ic, w = .013, h = .011, o = {}) => { const m = mul(o.m || T(0, 0, 0), T(x, y, z)); B.slab(o.slot || 'plastic', w, h, .004, o.r ?? .003, .0009, { c: 3, m, col: o.col || 'button', ao: .95 }); if (ic) B.icon(cell(ic), min(w, h) * (o.s || .86), min(w, h) * (o.s || .86), { m, col: o.ic || 'print' }); };
  const tilt = (s, x, y, z, k = .30) => mul(T(x, y, z), new THREE.Matrix4().makeRotationY(-s * k));

  if (retro) {
    for (const a of [PI / 2, -PI / 2, PI]) { spoke(a, .026, .020, .035, { slot: 'metal', col: 'brush', th: .0016, z0: -.030, z1: 0, flare: .03 }); const d = [sin(a), cos(a)]; [[.074, .0062], [.099, .0052], [.121, .0042]].forEach(([r, q]) => { const u = (r - .035) / (R - .035), z = lerp(-.030, 0, smooth(-.05, 1.02, u)) + .0032, m = mul(T(d[0] * r, d[1] * r, z), new THREE.Matrix4().makeRotationZ(-a), new THREE.Matrix4().makeRotationX(.2)); B.lathe('matte', [[0, 0], [q * .86, 0]], 14, { m, col: 'black', ao: .12 }); B.lathe('metal', [[q * .84, -.0004], [q * .95, .0007], [q * 1.12, -.0002]], 14, { m, col: 'chrome' }); }); }
    B.lathe('metal', [[.048, -.042], [.049, -.030], [.046, -.026], [.040, -.024], [.036, -.0245]], 40, { col: 'chrome' }).lathe('gloss', [[.036, -.026], [.034, -.021], [.028, -.0165], [.018, -.0142], [0, -.0135]], 32, { col: 'black' }).lathe('metal', [[.017, -.0142], [.0185, -.0128], [.020, -.0144]], 32, { col: 'chrome' });
    B.lathe('matte', [[.046, -.040], [.038, -.056], [.034, -.075]], 28, { col: 'black', ao: .5 });
  } else {
    // the airbag pad follows the real car: round, shield, oval, wide or square
    const hub = spec.cabin.hub, [bw, bh, br, tp] = { round: [.112, .112, .055, 0], shield: [.122, .118, .036, .42], oval: [.150, .100, .049, .04], wide: [.158, .106, .030, .14], square: [.128, .122, .028, .08] }[hub] || [.122, .112, .044, .2], z = -.030;
    const out = i => rrect(bw, bh, br, 8, i, tp), dome = (x, y) => .012 * max(0, 1 - (x / bw * 1.9) ** 2 - (y / bh * 1.9) ** 2);
    B.puck('matte', i => rrect(bw, bh, br, 8, i - .005, tp), [[0, -.018], [0, -.004], [.0015, -.0022], [.0044, -.0022], [.0046, -.010]], { m: T(0, 0, z), open: true, col: 'black', ao: .55 });
    B.puck('skin', out, [[0, -.008], [0, 0], [.0008, .0016], [.0026, .0034], [.0065, .0048], [.014, .0056], [.022, .006]], { m: T(0, 0, z), dome, col: 'pad' });
    // blank centre roundel: a plain ring, no maker's badge
    const e = mul(T(0, 0, z + .0062 + .0118)); B.lathe('metal', [[.0190, 0], [.0202, .0014], [.0216, .0014], [.0228, 0]], 40, { m: e, col: 'chrome' }).lathe('gloss', [[.0192, .0002], [.012, .0006], [0, .0008]], 32, { m: e, col: 'black' }); badgeZ = z + .0062 + .0118 + .0012;
    if (lux || sport) { const pth = rows(46, t => { const a = lerp(.35, 2 * PI - .35, t), o = rrect(bw - .02, bh - .02, br - .008, 10, 0, tp), i = Math.round((a / (2 * PI) * 44 + 11)) % 44, p = o[i]; return [p[0], p[1], z + .0056 + dome(p[0], p[1])]; }); B.stitch(pth, { n: [0, 0, 1], len: .004, gap: .003, w: .0006 }); }
    B.lathe('matte', [[.058, -.038], [.052, -.052], [.046, -.075], [.044, -.095]], 32, { col: 'black', ao: .4 });
    const sideA = sport ? 1.66 : ev ? 1.6 : 1.55, sw = sport ? .034 : util ? .05 : ev ? .036 : .046;
    for (const s of [1, -1]) {
      const p = spoke(s * sideA, sw + .012, sw - .006, .05, { flare: .026, th: .008 });
      // a satin blade runs under the pod, catching light along its edge
      spoke(s * (sideA + (sport ? .2 : .16)), .010, .009, .052, { slot: lux || !util ? 'metal' : 'matte', col: util ? 'button' : 'satin', th: .005, z0: -.0335, z1: .0015, flare: .012 });
      if (sport && !flat) spoke(s * (sideA + .27), .005, .005, .054, { slot: 'metal', col: 'accent', th: .004, z0: -.036, z1: -.002, flare: .006 });
      const px = s * .0985, py = px * s * cos(sideA) / sin(sideA) + (sport ? .003 : .001), pz = p.zc(.42) + .0098, m = tilt(s, px, py, pz);
      B.slab('gloss', .056, ev ? .030 : sw - .002, .006, .011, .0016, { m, col: 'black', c: 5 });
      if (ev) { const w = mul(m, T(0, 0, -.001), new THREE.Matrix4().makeRotationY(PI / 2)); B.lathe('metal', [[.0001, -.0062], [.0078, -.0062], [.0092, -.0048], [.0095, 0], [.0092, .0048], [.0078, .0062], [.0001, .0062]], 40, { m: w, col: 'satin', knurl: a => cos(a * 26) * .022 }); B.icon(cell(s > 0 ? 'cruise' : 'vol'), .009, .009, { m: mul(m, T(s * .018, 0, 0)) }); B.icon(cell(s > 0 ? 'gap' : 'phone'), .009, .009, { m: mul(m, T(-s * .018, 0, 0)) }); }
      else {
        const S = s > 0 ? [['up', 0, .0085], ['down', 0, -.0085], ['menu', .0175, .0072], ['phone', .0175, -.0072], ['prev', -.0175, .0072], ['next', -.0175, -.0072]] : [['plus', 0, .0085], ['minus', 0, -.0085], ['cruise', -.0175, .0072], ['gap', -.0175, -.0072], ['ok', .0175, .0072], ['vol', .0175, -.0072]];
        for (const [ic, x, y] of S) btn(x, y, .0014, ic, x ? .0148 : .0165, x ? .0118 : .0145, { m, r: .0035 });
      }
      if (sport) { const q = tilt(s, s * .070, -.047, -.0225, .22); B.lathe('metal', [[.0125, -.004], [.0125, .001], [.0112, .0028], [.0100, .003]], 28, { m: q, col: s > 0 ? 'accent' : 'satin' }).lathe('gloss', [[.0101, .0028], [.0085, .0042], [0, .0046]], 24, { m: q, col: s > 0 ? 'accent' : 'black' }); B.icon(cell(s > 0 ? 'start' : 'mode'), .0145, .0145, { m: mul(q, T(0, 0, .0042)), col: 'white' }); }
    }
    const legs = spec.cabin.spokes || 3;
    if (legs === 2) { /* two spokes only */ }
    else if (legs === 4) for (const s of [1, -1]) { spoke(PI + s * .66, .026, .020, .05, { th: .007, flare: .018 }); spoke(PI + s * .66, .009, .008, .052, { slot: 'metal', col: 'satin', th: .005, z0: -.0335, z1: .001, flare: .010 }); }
    else if (sport) for (const s of [1, -1]) spoke(PI + s * .20, .013, .012, .046, { slot: 'metal', col: 'satin', th: .005, off: s * .004, z0: -.036, flare: .016 });
    else if (util) for (const s of [1, -1]) spoke(PI + s * .72, .030, .024, .05, { th: .007, flare: .018 });
    else { spoke(PI, .040, .034, .05, { slot: lux || !ev ? 'metal' : 'gloss', col: ev && !lux ? 'black' : 'satin', th: .006, flare: .026 }); spoke(PI, .024, .022, .052, { slot: 'matte', th: .0062, z0: -.0345, z1: -.0015, flare: .016 }); }
    if (spec.cabin.shifter === 'paddles' || spec.drive.gearbox === 'dct') for (const s of [1, -1]) {
      const m = mul(T(s * .121, .030, -.036), new THREE.Matrix4().makeRotationZ(-s * .16), new THREE.Matrix4().makeRotationY(-s * .16)); B.part = s > 0 ? PART.padR : PART.padL;
      B.slab(sport ? 'deco' : 'metal', .042, sport ? .148 : .098, .0036, .016, .0012, { m, col: sport ? 'decoTint' : 'satin', c: 6 }); B.icon(cell(s > 0 ? 'plus' : 'minus'), .013, .013, { m: mul(m, T(s * .004, .045, 0)), col: s > 0 ? 'white' : 'red' });
      B.slab('matte', .05, .026, .010, .008, .002, { m: mul(T(s * .085, .01, -.046), new THREE.Matrix4().makeRotationY(-s * .2)), col: 'black', ao: .5 }); B.part = M;
    }
  }
  B.part = 0; return { R, tube, rim, rimP, badge: { z: badgeZ, r: retro ? .0165 : .0188 } };
}

// Centre badge: the car's name in our own plain lettering, or a picture the player adds.
export function badgeArt(spec, custom, px = 256) {
  const c = document.createElement('canvas'); c.width = c.height = px; const g = c.getContext('2d'), h = px / 2, done = [];
  const base = () => { const q = g.createRadialGradient(h * .7, h * .55, h * .1, h, h, h); q.addColorStop(0, '#34363b'); q.addColorStop(1, '#0b0c0e'); g.fillStyle = q; g.beginPath(); g.arc(h, h, h, 0, 7); g.fill(); };
  base(); const t = (spec.make || spec.name || '').split(' ')[0].toUpperCase().slice(0, 12); let z = px * .42; g.textAlign = 'center'; g.textBaseline = 'middle'; do g.font = `italic 800 ${z}px "Barlow Condensed","Arial Narrow",sans-serif`; while (g.measureText(t).width > px * .84 && --z > 8);
  g.fillStyle = '#eef0f2'; g.fillText(t, h, h * 1.03); g.fillStyle = spec.cabin.accent || '#e0233b'; g.fillRect(h * .62, h + z * .48, h * .76, px * .022);
  if (custom?.badge) { const i = new Image; i.onload = () => { g.save(); g.beginPath(); g.arc(h, h, h, 0, 7); g.clip(); g.drawImage(i, 0, 0, px, px); g.restore(); done.forEach(f => f()); }; i.src = custom.badge; }
  return { canvas: c, onChange: f => done.push(f) };
}
export function wheelBadge(spec, custom, at) {
  const a = badgeArt(spec, custom), t = new THREE.CanvasTexture(a.canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; a.onChange(() => { t.needsUpdate = true; });
  const m = new THREE.Mesh(new THREE.CircleGeometry(at.r, 40).translate(0, 0, at.z), markCar(new THREE.MeshStandardMaterial({ map: t, roughness: .28, metalness: .35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))); m.frustumCulled = false; m.name = 'badge'; return m;
}
// Column shroud and stalks: static, in the wheel frame W.
export function buildColumn(B, W, spec) {
  const cl = spec.cabin.style === 'classic', oval = (w, h, y, z) => rows(28, t => { const a = t * 2 * PI, c = cos(a), s = sin(a); return xf(W, [Math.sign(c) * abs(c) ** .7 * w / 2, y + Math.sign(s) * abs(s) ** .75 * h / 2, z]); });
  const k = cl ? .62 : 1; B.loft('plastic', [oval(.001, .001, -.004, -.060), oval(.088 * k, .080 * k, -.004, -.060), oval(.098 * k, .09 * k, -.005, -.064), oval(.106 * k, .098 * k, -.007, -.09), oval(.112 * k, .104 * k, -.012, -.15), oval(.13 * k, .11 * k, -.02, -.24)], { closed: true, col: 'black', ao: (u, v) => .75 - .4 * v });
  for (const s of [1, -1]) {
    const P = [[s * .04, .004, -.088], [s * .085, .008, -.090], [s * .13, .014, -.092], [s * (cl ? .175 : .168), .021, -.094]].map(p => xf(W, p));
    B.tube(cl ? 'metal' : 'plastic', P, t => cl ? .0032 : [.0062 + .0028 * t, .0088 + .0030 * t], 12, { col: cl ? 'chrome' : 'black', ao: .8 });
    if (cl) { const m = mul(W, T(s * .178, .0215, -.094)); B.lathe('gloss', [[0, .008], [.0055, .0064], [.008, 0], [.0055, -.0064], [0, -.008]], 14, { m, col: 'black' }); }
    else { const m = mul(W, T(s * .150, .0185, -.0815), new THREE.Matrix4().makeRotationZ(s * .14)); B.icon(cell(s > 0 ? 'light' : 'wiper'), .0125, .0125, { m }); }
  }
}

// One gloved right hand around a straight piece of rim at the origin. Frame: x = outward from the wheel centre, y = along the rim
// (towards 12 o'clock), z = towards the driver. Fingers go over the outside and close behind; the thumb lies along the near face.
export function buildHand(B, rimTube, part, mirror) {
  const r = rimTube, F = [], pol = (a, q) => [sin(a) * q, cos(a) * q], add = (P, R, o) => { for (let i = 0; i < P.length - 1; i++) F.push([P[i], P[i + 1], R[i], R[i + 1], o]); };
  const wrist = [.066, -.056, .078]; // x, y, z
  const K = [[.0365, 1.08], [.0135, 1.16], [-.0095, 1.16], [-.0315, 1.06]], fr = [.0098, .0102, .0098, .0086];
  const fingers = K.map(([y, a], i) => { const f = fr[i], q = r + f + .0002, P = [], sp = (i - 1.5) * -.0012; const bend = [[a, q + .0065], [a + .62, q + .0028], [a + 1.30, q + .0008], [a + 2.1, q], [a + 2.85, q], [a + 3.4, q - .0004]]; bend.forEach(([g, d], j) => { const [x, z] = pol(g, d); P.push([x, y + sp * j, z]); }); return [P, [f * 1.10, f * 1.0, f * 1.06, f * .96, f * .95, f * .84]]; });
  fingers.forEach(([P, R], i) => add(P, R, i));
  K.forEach(([y, a], i) => { const [x, z] = pol(a, r + .0165), w = [wrist[0] + (i - 1.5) * .002, wrist[1] + (1.5 - i) * .0125, wrist[2] - (i - 1.5) * .003]; add([[x, y, z], [lerp(x, w[0], .5) + .0045, lerp(y, w[1], .5), lerp(z, w[2], .5) + .002], w], [.0125, .0150, .0165], 9); });
  add([wrist, [wrist[0] + .010, wrist[1] - .022, wrist[2] + .030]], [.0262, .0245], 9);
  const thumb = [[.044, -.028, .052], [.022, .000, .0365], [.004, .026, .0285], [-.0025, .047, .0262]]; add(thumb, [.0175, .0145, .0118, .0098], 5);
  const cap = (p, [a, b, ra, rb]) => { const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], u = p[0] - a[0], v = p[1] - a[1], w = p[2] - a[2], h = clamp((u * x + v * y + w * z) / (x * x + y * y + z * z), 0, 1); return hypot(u - x * h, v - y * h, w - z * h) - lerp(ra, rb, h); };
  const f = (x, y, z) => { const p = [x, y, z]; let pal = 9, th = 9; const d = [9, 9, 9, 9]; for (const c of F) { const v = cap(p, c); if (c[4] === 9) pal = smin(pal, v, .009); else if (c[4] === 5) th = smin(th, v, .004); else d[c[4]] = smin(d[c[4]], v, .002); } let s = smin(smin(d[0], d[1], .0018), smin(d[2], d[3], .0018), .0018); s = smin(s, pal, .008); s = smin(s, th, .009); return max(s, r * .97 - hypot(x, z / 1.1)); };
  const H = .0070, G = surfaceNet(f, [-.032, -.10, -.036], [.088, .062, .125], H), nm = p => { const e = .0025, a = [f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e)], l = hypot(...a) || 1; return a.map(v => v / l); };
  const near = (p, P) => { let m = 9; for (const q of P) m = min(m, hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); return m; }, knuck = fingers.map(([P]) => P[0]).map(p => [p[0] + .010, p[1], p[2] + .004]), pip = fingers.map(([P]) => P[2]);
  const N = G.P.map(nm), ao = G.P.map((p, i) => clamp(.30 + min(.7, max(0, f(p[0] + N[i][0] * .008, p[1] + N[i][1] * .008, p[2] + N[i][2] * .008)) / .008 * .72), .2, 1)), P = mirror ? G.P.map(p => [-p[0], p[1], p[2]]) : G.P;
  const col = (_, __, q) => { const p = mirror ? [-q[0], q[1], q[2]] : q , k = near(p, knuck), m = d => clamp(.5 + d * 30, 0, 1); return [m(max(p[2] - .094, min(p[0] - .036 - max(0, .02 - p[2]) * .6, p[1] + .050 - (p[2] - .03) * .35, p[2] - .002, .085 - p[2], .034 - p[1] - p[2] * .22))), m(max(.0115 - k, .005 - abs(p[2] - .112))), 0]; }; // signed distances to the panel edges; the shader cuts them crisply
  const at = B.slot('glove').n.length / 3; B.mesh('glove', P, G.I, P.map(p => [p[0] + p[2] * .6, p[1] + p[2] * .3]), { part, col, ao: (() => { let i = 0; return () => ao[i++]; })() });
  const S = B.slot('glove'); N.forEach((n, i) => { S.n[(at + i) * 3] = mirror ? -n[0] : n[0]; S.n[(at + i) * 3 + 1] = n[1]; S.n[(at + i) * 3 + 2] = n[2]; }); if (mirror) { const e = S.i.length; for (let i = e - G.I.length; i < e; i += 3) { const t = S.i[i]; S.i[i] = S.i[i + 1]; S.i[i + 1] = t; } }
  // seams: along the back of the hand and round the cuff
  const s = mirror ? -1 : 1, W = [wrist[0] * s, wrist[1], wrist[2]], seam = K.slice(0, 3).map(([y, a], i) => { const [x, z] = pol(1.5, r + .031); return rows(10, t => { let p = [lerp(x, wrist[0] + .026, t), lerp(y - .0105, wrist[1] + .012 - i * .010, t), lerp(z, wrist[2] - .004, t)]; for (let k = 0; k < 4; k++) { const d = f(...p) - .0002, n = nm(p); p = p.map((v, j) => v - n[j] * d); } return [p[0] * s, p[1], p[2]]; }); });
  for (const q of seam) B.stitch(q, { part, n: [s * .9, 0, -.3], len: .0032, gap: .0026, w: .0005, col: 'gloveStitch' });
  return { wrist: W, dir: [.010 * s, -.022, .030] };
}
// Forearm sleeve along local z from the wrist (0) to the elbow (1 = .27 m), with soft cloth folds.
export function buildSleeve(B, part, seed) {
  B.grid('cloth', 18, 20, (u, v) => { const a = u * 2 * PI, z = v * .27, f = sin(v * 46 + sin(a + seed) * 2.2) * .0016 * (1 - v * .5) + sin(v * 21 + a * 2 + seed) * .0014, cuff = v < .05 ? -.0015 + .003 * smooth(0, .03, v) : 0, r = lerp(.0365, .050, smooth(0, 1, v)) + f + cuff; return [cos(a) * r * 1.08, sin(a) * r * .92, z - .006]; }, { closed: true, part, col: 'sleeve', ao: (u, v) => v < .02 ? .4 : .85 });
  B.lathe('cloth', [[.029, -.004], [.0350, -.0068], [.0375, -.004]], 22, { part, col: 'sleeve', ao: .5 });
  // upper arm, elbow (0) to shoulder (1 = .30 m), closed over the elbow
  B.grid('cloth', 16, 12, (u, v) => { const a = u * 2 * PI, z = v * .33 - .045, r = lerp(.050, .062, v) * Math.sqrt(max(0, 1 - max(0, 1 - v / .14) ** 2 - max(0, (v - .86) / .14) ** 2)) + (v > .1 ? sin(v * 34 + a + seed) * .0014 : 0); return [cos(a) * r * 1.05, sin(a) * r, z]; }, { closed: true, part: part - PART.arm + PART.upper, col: 'sleeve', ao: .8 });
}

// Jacket and thighs, so that looking down does not show an empty seat.
export function buildDriver(B, x, ey, ez, hipY, zKnee, floor) {
  const part = PART.body, el = (cx, cy, cz, w, d, n = 18) => rows(n, t => { const a = t * 2 * PI, c = cos(a), s = sin(a); return [cx + Math.sign(c) * abs(c) ** .8 * w, cy, cz + s * d]; });
  B.loft('cloth', [[ey - .185, ez - .115, .055, .05], [ey - .20, ez - .115, .085, .065], [ey - .225, ez - .11, .185, .085], [ey - .27, ez - .10, .245, .105], [ey - .36, ez - .07, .215, .125], [ey - .48, ez - .035, .175, .120], [hipY - .02, ez + .01, .170, .125]].map(([y, z, w, d]) => el(x, y, z, w, d)), { closed: true, part, col: 'sleeve', ao: .8 });
  for (const s of [1, -1]) B.tube('cloth', [[x + s * .085, hipY - .01, ez + .04], [x + s * .115, hipY + .015, ez + .22], [x + s * .13, hipY + .03, ez + .42], [x + s * .125, hipY - .02, ez + .52], [x + s * .12, lerp(hipY, floor, .5), min(ez + .62, zKnee + .1)], [x + s * .115, floor + .09, zKnee]], t => t < .55 ? .082 : lerp(.078, .048, (t - .55) / .45), 14, { part, col: 'jeans', ao: .7 });
}

// Keeps the hands on the rim: each holds its grip until about 105 degrees of turn, then lets go, swings back and takes a new one.
export function handDriver() {
  const H = [{ base: -1.36, off: 0, t: 1, from: 0 }, { base: 1.36, off: 0, t: 1, from: 0 }], LIM = 1.83; // base = angle from 12 o'clock, + = driver's right; off = where the grip sits relative to it
  let last = 0;
  return (wheel, dt) => {
    const d = wheel - last; last = wheel; const jump = abs(d) > 1.2 || dt <= 0;
    H.forEach((h, i) => {
      const o = H[1 - i];
      if (h.t >= 1) h.off += jump ? 0 : -d; // + wheel (left) carries a grip anticlockwise
      if (jump) { h.off = clamp(-wheel, -LIM * .8, LIM * .8); if (abs(wheel) > LIM * .8) h.off = (i ? 1 : -1) * wheel > 0 ? clamp(-wheel, -1.2, 1.2) : 0; h.t = 1; }
      else if (h.t >= 1 && abs(h.off) > LIM && o.t >= 1) { h.t = 0; h.from = h.off; h.to = Math.sign(-h.off) * .55; }
      if (h.t < 1) { h.t = min(1, h.t + dt / .26); h.off = lerp(h.from, h.to, smooth(0, 1, h.t)); }
      h.a = h.base + h.off; h.lift = h.t < 1 ? sin(h.t * PI) : 0;
    });
    return H;
  };
}
