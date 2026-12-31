// Everything drawn for the fingers: height fields shaded per pixel, made once and then only turned. The steering wheel and pedals in ui.js use these helpers too.
import { clamp, smooth } from './shared.js';
const { PI, abs, hypot, max, min, sqrt, pow, sin, cos, atan2, floor } = Math;
export const rgb = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
export const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export const hash = (x, y) => { let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
export const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = smooth(0, 1, x - i), g = smooth(0, 1, y - j); return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g; };
export const rbox = (x, y, w, h, r) => { const a = Math.abs(x) - w + r, b = Math.abs(y) - h + r; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - r; };
export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
// fn(x, y, o) fills o: cover 0..1, h height, r g b albedo 0..1, gloss 0..1, metal 0..1, ao 0..1
export function relief(w, h, sx, sy, fn) {
  const n = w * h, H = new Float32Array(n), M = new Float32Array(n * 7), o = {};
  for (let j = 0, i = 0; j < h; j++) for (let k = 0; k < w; k++, i++) { o.cover = o.h = o.metal = 0; o.ao = 1; o.gloss = .3; o.r = o.g = o.b = .05; fn((k + .5) / w * 2 * sx - sx, (j + .5) / h * 2 * sy - sy, o); H[i] = o.h; const m = i * 7; M[m] = o.cover; M[m + 1] = o.r; M[m + 2] = o.g; M[m + 3] = o.b; M[m + 4] = o.gloss; M[m + 5] = o.metal; M[m + 6] = o.ao; }
  const px = w / (2 * sx) / 2, N = (i, j, k, out) => { const l = k ? i - 1 : i, r = k < w - 1 ? i + 1 : i, u = j ? i - w : i, d = j < h - 1 ? i + w : i, c = q => M[q * 7] > .02 ? H[q] : H[i]; let x = (c(l) - c(r)) * px, y = (c(u) - c(d)) * px; const q = 1 / Math.sqrt(x * x + y * y + 1); out[0] = x * q; out[1] = y * q; out[2] = q; };
  return { M, N };
}
export const put = (w, h, f) => { const c = canvasOf(w, h), g = c.getContext('2d'), im = g.createImageData(w, h), nrm = [0, 0, 1], out = [0, 0, 0, 0]; for (let j = 0, i = 0; j < h; j++) for (let k = 0; k < w; k++, i++) { f(i, j, k, nrm, out); const p = i * 4; im.data[p] = out[0]; im.data[p + 1] = out[1]; im.data[p + 2] = out[2]; im.data[p + 3] = out[3]; } g.putImageData(im, 0, 0); return c; };
export const enc = v => 255 * Math.pow(clamp(v, 0, 1), 1 / 2.2);
export const lin = x => rgb(x).map(v => Math.pow(v / 255, 2.2));

export function drawWheel(cv, art, ang) {
  const g = cv.getContext('2d'), z = cv.width, c = Math.cos(ang), s = Math.sin(ang), lx = c * -.45 + s * -.8, ly = -s * -.45 + c * -.8;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, z, z); g.imageSmoothingQuality = 'high'; g.setTransform(c, s, -s, c, z / 2, z / 2); const D = i => g.drawImage(i, -z / 2, -z / 2, z, z);
  D(art.base); g.globalCompositeOperation = 'source-atop'; g.globalAlpha = Math.min(1, Math.abs(lx)); D(lx > 0 ? art.xp : art.xn); g.globalAlpha = Math.min(1, Math.abs(ly)); D(ly > 0 ? art.yp : art.yn);
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.drawImage(art.spec, 0, 0, z, z);
}

// Bake a height field into turnable layers: one evenly lit, four lit from each side, mixed by drawWheel as the part turns.
const NOSPEC = canvasOf(1, 1);
export function layered(Z, { M, N }, shine = 1) {
  const base = put(Z, Z, (i, j, k, n, out) => { const m = i * 7; N(i, j, k, n); const mt = M[m + 5], ao = M[m + 6], l = ao * (mt ? .2 + .62 * pow(n[2], 3) : .3 + 1.1 * n[2]), s = (.3 + mt) * M[m + 4] * .05 * pow(n[2], 14) * ao * shine; for (let q = 0; q < 3; q++) out[q] = enc(M[m + 1 + q] * l + s); out[3] = 255 * M[m]; });
  const side = (ax, sg) => put(Z, Z, (i, j, k, n, out) => { const m = i * 7; N(i, j, k, n); const v = n[ax] * sg, g = .3 + .6 * M[m + 4]; out[0] = out[1] = out[2] = v > 0 ? 255 : 0; out[3] = 255 * clamp((v > 0 ? pow(v, 1.5) * .5 * g * shine : -v * .64) * (1 + M[m + 5] * .9), 0, .88) * M[m]; });
  return { base, xp: side(0, 1), xn: side(0, -1), yp: side(1, 1), yn: side(1, -1), spec: NOSPEC };
}
// Light a part that never turns, straight from the upper left, with a soft sky reflected in the metal.
export function lit(Z, { M, N }, shine = 1) {
  const Lx = -.42, Ly = -.6, Lz = .68, hx = -.23, hy = -.327, hz = .917;
  return put(Z, Z, (i, j, k, n, out) => { const m = i * 7; N(i, j, k, n); const mt = M[m + 5], ao = M[m + 6], g = M[m + 4], nl = max(0, n[0] * Lx + n[1] * Ly + n[2] * Lz), nh = max(0, n[0] * hx + n[1] * hy + n[2] * hz), up = -n[1] * .8 - n[0] * .35, env = .16 + .85 * smooth(-.35, .65, up) + .5 * Math.exp(-pow((up - .1) * 6, 2)) + .16 * smooth(-.3, -.8, up), l = mt ? env * (.6 + .6 * nl) : .3 + 1.2 * nl, s = pow(nh, 12 + 90 * g) * g * (mt ? .5 : .3) * shine; for (let q = 0; q < 3; q++) out[q] = enc((M[m + 1 + q] * l + s) * ao); out[3] = 255 * M[m]; });
}
const aa = (d, Z) => clamp(.5 - d * Z / 2, 0, 1), dome = t => sqrt(max(0, 1 - (1 - t) * (1 - t)));

// ---------- the ignition ----------
// Turned metal bezel round a dark dish. key: a chrome collar in the middle; button: a channel for the light ring.
export function plateArt(key) {
  const Z = 640; return spun(lit(Z, relief(Z, Z, 1, 1, (x, y, o) => {
    const r = hypot(x, y), a = atan2(y, x); if (r > .985) return; o.cover = aa(r - .975, Z);
    const turned = noise(r * 210, a * 5) * .65 + noise(r * 420, a * 9 + 7) * .35;
    if (r > .80) { const u = (r - .8875) / .0875, k = abs(u) > .55 ? (1 - abs(u)) / .45 : 1; o.metal = 1; o.gloss = .72; o.r = .30 + turned * .16; o.g = .305 + turned * .16; o.b = .32 + turned * .165; o.h = .075 * dome(clamp(k, 0, 1)) + (turned - .5) * .0008; if (abs(u + .30) < .035) { o.h -= .010; o.ao = .55; } if (u < 0 && abs(((a / (2 * PI) * 48) % 1 + 1) % 1 - .5) < .07 && u < -.38) o.h -= .012; return; }
    const g = noise(x * 95, y * 95) * .6 + noise(x * 210, y * 210) * .4; o.r = o.g = o.b = .020 + g * .012; o.gloss = .28; o.h = -.05 + .035 * r * r + g * .003 + .0009 * sin(r * 260); o.ao = .5 + .5 * smooth(.80, .68, r);
    if (key) {
      const t = abs(r - .425) - .055; if (t < 0) { const u = (r - .425) / .055; o.metal = 1; o.gloss = .9; o.r = .50; o.g = .505; o.b = .52; o.h = .055 * sqrt(1 - u * u * .98); o.ao = 1; } else if (t < .07) o.ao *= .45 + .55 * t / .07;
      const q = (a + PI / 2) * 180 / PI, w = q > 180 ? q - 360 : q; if (w > -62 && w < 47 && abs(r - .555) < .011) { o.h -= .016; o.ao *= .6; } // the track the pointer runs in
      for (const p of [-60, -25, 10, 45]) { const d = abs(wrapDeg(w - p)) * PI / 180 * r; if (d < .009 && r > .545 && r < .60) { o.r = o.g = o.b = .62; o.h += .006; } }
    } else { const c = abs(r - .70) - .034; if (c < 0) { o.h -= .03; o.r = o.g = o.b = .05; o.gloss = .7; } if (r < .665) { o.ao *= .4; } }
  })), key ? [[.80, .975], [.37, .48]] : [[.80, .975]]);
}
// Turned metal throws light in bands that fan out from its centre.
function spun(c, rings, k = 1) {
  const g = c.getContext('2d'), z = c.width / 2; if (!g.createConicGradient) return c; const q = g.createConicGradient(-2.2, z, z); for (const [t, v] of [[0, .62], [.07, .05], [.16, -.42], [.27, .12], [.36, -.25], [.47, .40], [.55, .05], [.66, -.50], [.78, .16], [.88, -.20], [1, .62]]) q.addColorStop(t, v > 0 ? `rgba(255,255,255,${v * k})` : `rgba(0,0,0,${-v * k})`);
  g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = q; for (const [a, b] of rings) { g.beginPath(); g.arc(z, z, b * z, 0, 2 * PI); g.arc(z, z, a * z, 0, 2 * PI, true); g.fill(); } g.restore(); return c;
}
const wrapDeg = d => ((d + 180) % 360 + 360) % 360 - 180;
// The lock's turning barrel with the key pushed home. old: a stamped steel key; otherwise a moulded head with a chrome edge.
export function keyArt(old, tint) {
  const Z = 560, T = tint ? lin(tint) : [.55, .02, .04]; return layered(Z, relief(Z, Z, 1, 1, (x, y, o) => {
    const r = hypot(x, y); if (r < .372) { const br = noise(x * 6, y * 230) * .6 + noise(x * 14, y * 400) * .4; o.cover = aa(r - .368, Z); o.metal = 1; o.gloss = .6; o.r = .17 + br * .09; o.g = .172 + br * .09; o.b = .18 + br * .095; const e = clamp((.368 - r) / .05, 0, 1); o.h = .03 * dome(e) + (br - .5) * .002; const s = rbox(x, y, .066, .235, .02); if (s < .03) { o.h -= .02 * smooth(.03, 0, s); o.ao = .5; if (s < 0) { o.r = o.g = o.b = .01; o.metal = 0; } } const p = rbox(x, y + .31, .012, .035, .008); if (p < 0) { o.metal = 0; o.r = .75; o.g = .75; o.b = .75; } }
    let d; if (old) { const e = hypot(x / .245, (y + .02) / .50); d = (e - 1) * .235; const hole = hypot(x, y - .30) - .072; d = max(d, -hole); } // oval bow, with a real hole for the ring
    else { const w = .185 + .028 * smooth(.1, .5, abs(y)) - .012 * smooth(.30, .5, y); d = max(rbox(x, y, w, .50, .13), -(hypot(x, y - .385) - .058)); }
    const sh = d - .001; if (sh > 0 && sh < .05 && r < .372) o.ao *= .35 + .65 * sh / .05;
    if (d > .004) return; const c = aa(d, Z); o.cover = max(o.cover, c); if (c < .05) return; const e = clamp(-d / .06, 0, 1); o.ao = 1;
    if (old) { const b = noise(x * 60, y * 8); o.metal = 1; o.gloss = .8; o.r = .50 + b * .06; o.g = .47 + b * .06; o.b = .40 + b * .05; o.h = .15 + .045 * dome(clamp(-d / .035, 0, 1)); const q = abs(d + .055); if (q < .010) { o.h -= .010; o.ao = .6; } const m = hypot(x, y + .06) - .135; if (abs(m) < .009) { o.h -= .008; o.ao = .65; } return; }
    const chrome = d > -.026; o.h = .14 + .085 * dome(e); if (chrome) { o.metal = 1; o.gloss = 1; o.r = o.g = .95; o.b = 1; return; }
    const g = noise(x * 150, y * 150); o.r = o.g = o.b = .017 + g * .010; o.gloss = .38; o.h += g * .0016; if (d > -.036) { o.h -= .012; o.ao = .5; }
    const rib = abs(y) > .19 && abs(y) < .30 && abs(x) < .115 ? abs(((abs(y) - .19) / .0275) % 1 - .5) : 1; if (rib < .26) { o.h += .012 * (1 - rib / .26); o.r = o.g = o.b = .03; }
    const m = hypot(x, y + .02) - .118; if (abs(m) < .013) { o.metal = 1; o.gloss = .9; o.r = o.g = o.b = .5; o.h += .010; } else if (m < 0) { o.r = T[0] * .5; o.g = T[1] * .5; o.b = T[2] * .5; o.gloss = .8; o.h -= .006; }
  }));
}
// The start button's cap: chamfered metal trim round a dished, lacquered face.
export function capArt(col) {
  const Z = 480, C = lin(col); return spun(lit(Z, relief(Z, Z, .66, .66, (x, y, o) => {
    const r = hypot(x, y), a = atan2(y, x); if (r > .652) return; o.cover = aa((r - .645) / .66, Z); const br = noise(r * 260, a * 6);
    if (r > .535) { const u = (r - .59) / .055; o.metal = 1; o.gloss = .85; o.r = .42 + br * .1; o.g = .425 + br * .1; o.b = .44 + br * .1; o.h = .10 + .038 * dome(clamp((1 - abs(u)) / .6, 0, 1)); return; }
    const g = noise(x * 120, y * 120); o.r = C[0] * (.92 + g * .12); o.g = C[1] * (.92 + g * .12); o.b = C[2] * (.92 + g * .12); o.gloss = .82; o.h = .085 + .13 * r * r; const s = .535 - r; if (s < .02) { o.h -= .02 * (1 - s / .02); o.ao = .45 + .55 * s / .02; }
  }), 1.2), [[.81, .98]], .8);
}

// ---------- a single-seater's wheel, seen flat: two grips, a carbon plate and the whole dashboard on it ----------
export function f1WheelArt(accentHex) {
  const Z = 560, acc = lin(accentHex || '#c4161f'), B = []; const P = { r: [.62, .015, .02], g: [.02, .42, .07], b: [.02, .14, .62], y: [.80, .52, .02], w: [.72, .72, .72], o: [.80, .22, .02], c: [.02, .42, .55], p: [.30, .04, .48] };
  for (const [x, y, c] of [[-.555, -.33, 'r'], [-.555, -.185, 'w'], [-.555, -.04, 'y'], [.555, -.33, 'g'], [.555, -.185, 'b'], [.555, -.04, 'o'], [-.41, .40, 'c'], [.41, .40, 'p']]) B.push([x, y, P[c]]);
  const D = [[0, .285, .098, P.r, .5], [-.255, .235, .078, P.y, -.7], [.255, .235, .078, P.b, .25]];
  const grip = (x, y) => { const ax = abs(x), t = clamp((y + .56) / 1.10, 0, 1), cx = .800 + .055 * sin(t * PI) - .03 * t, w = .098 + .016 * sin(t * PI), q = hypot(ax - cx, max(0, abs(y + .01) - .50)); return [q - w, (ax - cx) / w]; };
  const f = relief(Z, Z, 1, 1, (x, y, o) => {
    const ax = abs(x), hw = .655 - .055 * smooth(.12, .50, abs(y)), pl = rbox(x, y, hw, .50, .15), [gd, gu] = grip(x, y), arm = min(abs(y + .385) - .062, abs(y - .375) - .062), ar = ax > .5 && ax < .83 ? max(arm, 0 * ax) : 9;
    if (ar < .004) { o.cover = aa(ar, Z); const e = clamp(-ar / .05, 0, 1); o.h = .03 * dome(e); o.r = o.g = o.b = .05; o.metal = .5; o.gloss = .7; }
    if (pl < .004) { const c = aa(pl, Z); o.cover = max(o.cover, c); const e = clamp(-pl / .05, 0, 1), u = floor((x + y) * 34), v = floor((x - y) * 34), tw = ((u + v) & 1) ? .034 : .012; o.metal = 0; o.gloss = .75; o.r = o.g = o.b = tw + .006 * noise(x * 90, y * 90); o.h = .05 + .055 * dome(e) + (tw > .02 ? .0012 : 0); o.ao = 1;
      if (abs(pl + .055) < .006) { o.r = acc[0]; o.g = acc[1]; o.b = acc[2]; o.gloss = .5; }
      const sc = rbox(x, y + .165, .345, .185, .035); if (sc < .03) { if (sc < 0) { o.r = .004; o.g = .010; o.b = .016; o.gloss = .95; o.h = .075; } else { o.metal = .8; o.r = o.g = o.b = .09; o.h += .014 * dome(1 - sc / .03); o.ao = .7; } }
      for (let i = 0; i < 15; i++) { const lx = -.33 + i * .0472, d = hypot(x - lx, y + .425) - .0165; if (d < .008) { if (d < 0) { const q = i < 5 ? P.g : i < 10 ? P.r : P.b; o.r = q[0] * 1.25; o.g = q[1] * 1.25; o.b = q[2] * 1.25; o.h += .012 * dome(-d / .0165); o.gloss = .9; } else o.ao *= .4; } }
      for (const [bx, by, q] of B) { const d = hypot(x - bx, y - by), k = .048; if (d < k + .030) { if (d < k) { o.metal = 0; o.r = q[0]; o.g = q[1]; o.b = q[2]; o.gloss = .7; o.h = .135 + .030 * dome(1 - d / k); } else if (d < k + .016) { o.metal = 1; o.gloss = .85; o.r = o.g = o.b = .42; o.h = .125 + .02 * dome(1 - abs(d - k - .008) / .008); } else o.ao *= .4 + .6 * (d - k - .016) / .014; } }
      for (const [bx, by, k, q, t] of D) { const dx = x - bx, dy = y - by, d = hypot(dx, dy), an = atan2(dy, dx); if (d < k + .045) { if (d < k) { const e2 = clamp((k - d) / .022, 0, 1), kn = d > k * .72 ? .010 * cos(an * 22) : 0; o.metal = 0; o.r = q[0]; o.g = q[1]; o.b = q[2]; o.gloss = .6; o.h = .115 + .075 * dome(e2) + kn; const px = dx * cos(t) + dy * sin(t), py = -dx * sin(t) + dy * cos(t); if (abs(px) < .010 && py < -.012 && py > -k * .82) { o.r = o.g = o.b = .85; o.h += .006; } } else { o.ao *= .45 + .55 * (d - k) / .045; const s = ((an / (2 * PI) * 16) % 1 + 1) % 1; if (abs(s - .5) < .12 && d > k + .016 && d < k + .036) o.r = o.g = o.b = .6; } } } }
    if (gd < .004) { const c = aa(gd, Z), z = sqrt(max(0, 1 - gu * gu * .98)); o.cover = max(o.cover, c); if (c > .02) { const g = noise(x * 150, y * 150); o.metal = 0; o.ao = 1; o.r = o.g = o.b = .024 + g * .016; o.gloss = .32; o.h = .06 + .11 * z + g * .0026; const s = abs(((y + .5) / .052) % 1 - .5); if (abs(gu) < .62 && abs(y) < .42 && s < .16) o.h -= .006 * (1 - s / .16); if (abs(gu + (x < 0 ? -.62 : .62) * 1) < .05) { o.r = acc[0]; o.g = acc[1]; o.b = acc[2]; } } }
  });
  const art = layered(Z, f), F = '"Barlow Condensed","Arial Narrow",sans-serif';
  // its screen is live: gear, speed and what is left of the boost
  art.live = (g, z, ang, s, units) => {
    const T = (t, x, y, px, c) => { g.font = `700 ${px * z / Z}px ${F}`; g.fillStyle = c; g.fillText(t, x * z / 2, y * z / 2); }; g.save(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.setTransform(cos(ang), sin(ang), -sin(ang), cos(ang), z / 2, z / 2); g.textAlign = 'center'; g.textBaseline = 'middle';
    T(s.gear === 'R' || s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear), 0, -.16, 96, '#fff'); T(String(Math.round(abs(s.speed) * (units === 'mph' ? 2.23694 : 3.6))), -.235, -.19, 40, '#ffd23d'); T(units === 'mph' ? 'MPH' : 'KM/H', -.225, -.06, 20, '#9fb4c8'); T(Math.round(clamp(s.nitro ?? 1, 0, 1) * 100) + '%', .235, -.19, 29, '#4be08a'); T('BOOST', .225, -.06, 20, '#9fb4c8'); g.restore();
  };
  return art;
}
