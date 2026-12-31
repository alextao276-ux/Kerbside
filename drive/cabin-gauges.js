// Live instruments: analog dials with real needles, digital clusters and the centre screen, drawn to canvas at a modest rate.
import * as THREE from 'three';
import { clamp, lerp } from './shared.js';
const { sin, cos, PI, max, min, floor, ceil, round, abs } = Math, FONT = '"Helvetica Neue",Arial,sans-serif', A0 = -2.32, A1 = 2.32;
const tex = (cv, aniso) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t; };
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
export const ICONS = { // small warning lights, drawn in a 24-unit box
  high(g) { g.beginPath(); g.arc(13, 12, 7, -PI / 2, PI / 2); g.closePath(); g.stroke(); for (const y of [6, 10, 14, 18]) { g.moveTo(9, y); g.lineTo(1, y); } g.stroke(); }, park(g) { g.beginPath(); g.arc(12, 12, 8, 0, 7); g.stroke(); g.font = `700 11px ${FONT}`; g.textAlign = 'center'; g.fillText('P', 12, 16); }, batt(g) { g.strokeRect(3, 7, 18, 12); g.fillRect(5, 4, 4, 3); g.fillRect(15, 4, 4, 3); }, oil(g) { g.beginPath(); g.moveTo(2, 10); g.lineTo(8, 10); g.lineTo(9, 7); g.lineTo(14, 7); g.lineTo(15, 10); g.lineTo(22, 8); g.lineTo(17, 17); g.lineTo(6, 17); g.closePath(); g.stroke(); }, engine(g) { g.beginPath(); g.moveTo(4, 9); g.lineTo(8, 9); g.lineTo(10, 6); g.lineTo(16, 6); g.lineTo(18, 10); g.lineTo(21, 10); g.lineTo(21, 17); g.lineTo(9, 18); g.lineTo(4, 15); g.closePath(); g.stroke(); }, trac(g) { g.beginPath(); g.moveTo(5, 20); g.bezierCurveTo(11, 15, 3, 13, 8, 9); g.moveTo(17, 20); g.bezierCurveTo(23, 15, 15, 13, 20, 9); g.stroke(); g.fillRect(7, 4, 11, 5); }, belt(g) { g.beginPath(); g.arc(12, 6, 3.4, 0, 7); g.fill(); g.beginPath(); g.moveTo(5, 21); g.lineTo(6, 12); g.lineTo(18, 12); g.lineTo(19, 21); g.moveTo(6, 12); g.lineTo(18, 21); g.stroke(); },
  left(g) { g.beginPath(); g.moveTo(1, 12); g.lineTo(11, 4); g.lineTo(11, 9); g.lineTo(22, 9); g.lineTo(22, 15); g.lineTo(11, 15); g.lineTo(11, 20); g.closePath(); g.fill(); }, right(g) { g.save(); g.translate(24, 0); g.scale(-1, 1); ICONS.left(g); g.restore(); } };
export const ico = (g, n, x, y, s, c, on = 1) => { g.save(); g.translate(x - s / 2, y - s / 2); g.scale(s / 24, s / 24); g.lineWidth = 2; g.lineJoin = g.lineCap = 'round'; g.strokeStyle = g.fillStyle = c; g.globalAlpha = on ? 1 : .10; ICONS[n](g); g.restore(); };

export const scales = (spec, units) => {
  const mph = units === 'mph', top = spec.perf.top * (mph ? .621 : 1) * 1.08, st = top > 200 ? 20 : top > 90 ? 20 : 10, e = spec.engine, ev = e.type === 'ev', smax = max(ceil(top / st) * st, st * 6), rst = 1000, rmax = ceil(e.redline * 1.1 / rst) * rst;
  return { mph, st: smax / st > 10 ? st * 2 : st, minor: smax / st > 10 ? st : st / 2, smax: smax / st > 10 ? ceil(smax / (st * 2)) * st * 2 : smax, rmax, ev, red: e.redline };
};
export const angle = t => lerp(A0, A1, clamp(t, 0, 1.02));

// Dials as laid out in metres on the cluster plane: x right, y up.
export function analogPlan(spec) {
  if (spec.cabin.style === 'classic') return { w: .372, h: .134, dials: [{ k: 'fuel', x: -.150, y: -.012, r: .030 }, { k: 'rev', x: -.062, y: 0, r: .0565 }, { k: 'speed', x: .062, y: 0, r: .0565 }, { k: 'temp', x: .150, y: -.012, r: .030 }], lcd: null, individual: true };
  if (spec.cabin.cluster === 'triple') return { w: .352, h: .140, dials: [{ k: 'rev', x: -.122, y: -.010, r: .0480 }, { k: 'speed', x: 0, y: .004, r: .0640 }, { k: 'fuel', x: .104, y: .020, r: .0290 }, { k: 'temp', x: .140, y: -.030, r: .0290 }], lcd: { x: 0, y: -.026, w: .046, h: .034 } };
  return { w: .316, h: .134, dials: [{ k: 'rev', x: -.091, y: -.005, r: .0555 }, { k: 'speed', x: .091, y: -.005, r: .0555 }], lcd: { x: 0, y: -.002, w: .058, h: .088 } };
}
export function analogCluster(spec, plan, aniso, accent) {
  const W = 1024, H = round(W * plan.h / plan.w), k = W / plan.w, [cv, g] = canvas(W, H), t = tex(cv, aniso), cl = spec.cabin.style === 'classic', sport = spec.cabin.style === 'sport', X = x => (x + plan.w / 2) * k, Y = y => (plan.h / 2 - y) * k; let units = '', bg = null, last = '';
  const dial = (d, S) => {
    const cx = X(d.x), cy = Y(d.y), R = d.r * k, small = d.k === 'fuel' || d.k === 'temp', ink = cl ? '#e9e4d2' : '#f4f6f8', gr = g.createRadialGradient(cx, cy, R * .2, cx, cy, R); gr.addColorStop(0, cl ? '#16171a' : '#15171b'); gr.addColorStop(.62, cl ? '#101113' : '#0c0d10'); gr.addColorStop(1, '#050506'); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
    if (!small && !cl) { g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1; for (let q = R * .1; q < R * .56; q += 3) { g.beginPath(); g.arc(cx, cy, q, 0, 7); g.stroke(); } g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, R * .57, 0, 7); g.stroke(); }
    const tick = (f, l, w, c, r = .95) => { const a = angle(f); g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(cx + sin(a) * R * r, cy - cos(a) * R * r); g.lineTo(cx + sin(a) * R * (r - l), cy - cos(a) * R * (r - l)); g.stroke(); }, num = (f, s, r, z, c = ink) => { const a = angle(f); g.fillStyle = c; g.font = `${sport ? 'italic ' : ''}600 ${z}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, cx + sin(a) * R * r, cy - cos(a) * R * r); };
    const arc = (a, b, r, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(cx, cy, R * r, angle(a) - PI / 2, angle(b) - PI / 2); g.stroke(); };
    if (d.k === 'speed') { const n = round(S.smax / S.minor); for (let i = 0; i <= n * 2; i++) { const maj = i % (2 * S.st / S.minor) === 0, f = i / (n * 2); tick(f, maj ? .15 : i % 2 ? .05 : .09, maj ? 7 : 3, ink); } const m = S.smax / S.st, z = R * (m > 11 ? .165 : .19); for (let i = 0; i <= m; i++) num(i / m, String(i * S.st), .665, z); g.fillStyle = ink; g.globalAlpha = .75; g.font = `500 ${R * .13}px ${FONT}`; g.fillText(S.mph ? 'mph' : 'km/h', cx, cy - R * .30); g.globalAlpha = 1; }
    else if (d.k === 'rev' && S.ev) { for (let i = 0; i <= 10; i++) tick(i / 10, .13, 6, i < 2 ? '#48d08a' : ink); num(.2, '0', .66, R * .19); num(.6, '50', .66, R * .19); num(1, '100', .66, R * .19); num(0, 'CHG', .60, R * .14, '#48d08a'); g.fillStyle = ink; g.font = `500 ${R * .13}px ${FONT}`; g.fillText('% power', cx, cy - R * .3); }
    else if (d.k === 'rev') { const n = S.rmax / 1000, sub = n > 9 ? 2 : 4; arc(S.red / S.rmax, 1, .925, R * .06, '#e0261c'); for (let i = 0; i <= n * sub; i++) { const maj = i % sub === 0, f = i / (n * sub), hot = f >= S.red / S.rmax - 1e-6; tick(f, maj ? .16 : .08, maj ? 7 : 3, hot ? '#ff4a3a' : ink); } for (let i = 0; i <= n; i++) if (n < 13 || i % 2 === 0) num(i / n, String(i), .655, R * (n > 9 ? .19 : .225), i * 1000 >= S.red ? '#ff5a48' : ink); g.fillStyle = ink; g.globalAlpha = .75; g.font = `500 ${R * .115}px ${FONT}`; g.fillText('x1000 r/min', cx, cy - R * .30); g.globalAlpha = 1; }
    else { const f = d.k === 'fuel'; for (let i = 0; i <= 4; i++) tick(.12 + i * .19, i % 2 ? .14 : .24, i % 2 ? 4 : 7, (f ? i === 0 : i === 4) ? '#ff4a3a' : ink); num(.12, f ? 'E' : 'C', .52, R * .30); num(.88, f ? 'F' : 'H', .52, R * .30); g.fillStyle = ink; g.font = `600 ${R * .22}px ${FONT}`; g.fillText(f ? 'FUEL' : 'TEMP', cx, cy + R * .60); }
  };
  const base = S => { g.fillStyle = '#060607'; g.fillRect(0, 0, W, H); for (const d of plan.dials) dial(d, S); bg ??= canvas(W, H); bg[1].drawImage(cv, 0, 0); };
  return { texture: t, plan, aspect: plan.w / plan.h, scale: () => scales(spec, units),
    draw(s, force) {
      if (units !== s.units) { units = s.units; base(scales(spec, units)); last = ''; force = true; }
      const sp = abs(s.speed) * (units === 'mph' ? 2.23694 : 3.6), blink = s.indicator && s.time * 1.5 % 1 < .5, key = [round(sp), s.gear, round((s.nitro || 0) * 20), floor(s.odo / 100), blink, s.indicator, floor(s.time / 20), s.head > .4, s.warn].join(); if (key === last && !force) return false; last = key;
      g.drawImage(bg[0], 0, 0); const amber = cl ? '#ffb95a' : sport ? '#ffffff' : '#dff1ff';
      if (plan.lcd) {
        const L = plan.lcd, x = X(L.x - L.w / 2), y = Y(L.y + L.h / 2), w = L.w * k, h = L.h * k, c = x + w / 2; g.fillStyle = '#0a1016'; g.beginPath(); g.roundRect(x, y, w, h, 14); g.fill(); g.strokeStyle = 'rgba(160,190,220,.16)'; g.lineWidth = 2; g.stroke(); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = amber; g.font = `700 ${h * .37}px ${FONT}`; g.fillText(String(round(sp)), c, y + h * .25);
        g.font = `700 ${h * .23}px ${FONT}`; g.fillStyle = accent; g.fillText(String(s.gear), c, y + h * .56); g.fillStyle = 'rgba(210,228,245,.8)'; g.font = `500 ${h * .095}px ${FONT}`; g.fillText((s.odo / (units === 'mph' ? 1609 : 1000)).toFixed(1) + (units === 'mph' ? ' mi' : ' km'), c, y + h * .76);
        g.fillStyle = '#16222e'; g.fillRect(x + w * .1, y + h * .87, w * .8, h * .05); g.fillStyle = '#37b6ff'; g.fillRect(x + w * .1, y + h * .87, w * .8 * clamp(s.nitro || 0, 0, 1), h * .05);
      } else { const d = plan.dials[2], cx = X(d.x), cy = Y(d.y), R = d.r * k; g.fillStyle = '#020202'; g.fillRect(cx - R * .34, cy + R * .34, R * .68, R * .17); g.fillStyle = '#e9e4d2'; g.font = `600 ${R * .135}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; const n = String(floor(s.odo / 1000) + 48213).padStart(6, '0'); for (let i = 0; i < 6; i++) g.fillText(n[i], cx + (i - 2.5) * R * .11, cy + R * .435); }
      const yy = plan.lcd ? Y(plan.h / 2 - .0095) : Y(-.054), q = k * .0105, x0 = X(0); for (const [n, dx, c, on] of plan.lcd ? [['left', -.024, '#35e07a', blink && s.indicator < 0], ['high', -.008, '#4aa3ff', s.head > .85], ['trac', .008, '#ffb52e', s.slip], ['right', .024, '#35e07a', blink && s.indicator > 0]] : [['left', -.008, '#35e07a', blink && s.indicator < 0], ['right', .008, '#35e07a', blink && s.indicator > 0]]) ico(g, n, x0 + dx * k, plan.lcd ? yy : Y(.052), q, c, on);
      if (plan.lcd) for (const [n, dx, c, on] of [['park', -.018, '#ff4436', s.gear === 'P' || s.hand], ['engine', 0, '#ffb52e', 0], ['belt', .018, '#ff4436', 0]]) ico(g, n, x0 + dx * k, Y(-plan.h / 2 + .0105), q, c, on);
      t.needsUpdate = true; return true;
    }, dispose() { t.dispose(); } };
}

export function digitalCluster(spec, w, h, aniso, accent) {
  const W = 768, H = round(W * h / w), [cv, g] = canvas(W, H), t = tex(cv, aniso), sport = spec.cabin.style === 'sport', ev = spec.engine.type === 'ev'; let last = '', pow = 0;
  const TX = (s, x, y, z, c, a = 'center', wt = 700) => { g.font = `${wt} ${z}px ${FONT}`; g.textAlign = a; g.textBaseline = 'alphabetic'; g.fillStyle = c; g.fillText(s, x, y); };
  return { texture: t,
    draw(s, force) {
      const mph = s.units === 'mph', S = scales(spec, s.units), sp = abs(s.speed) * (mph ? 2.23694 : 3.6), red = s.redline || S.red, blink = s.indicator && s.time * 1.5 % 1 < .5, rf = ev ? clamp(s.throttle, 0, 1) : clamp(s.rpm / S.rmax, 0, 1); pow = lerp(pow, ev ? s.throttle - s.brake * .5 : 0, .3);
      const key = [round(sp), s.gear, round(rf * 160), round((s.nitro || 0) * 40), floor(s.odo / 50), blink, floor(s.time / 20), s.head > .4, round(pow * 60), s.units].join(); if (key === last && !force) return false; last = key;
      const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0b0f15'); bg.addColorStop(1, '#040507'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
      const hot = !ev && s.rpm > red * .94, cx = W / 2, gi = g.createRadialGradient(cx, H * .62, 20, cx, H * .62, W * .42); gi.addColorStop(0, hot ? 'rgba(255,60,40,.30)' : sport ? 'rgba(120,140,170,.20)' : 'rgba(60,130,190,.22)'); gi.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gi; g.fillRect(0, 0, W, H);
      if (!ev) { // sweeping rev band: rises to the right, own redline, bright leading edge
        const N = S.rmax / 1000, x0 = W * .06, x1 = W * .94, yT = u => H * (.235 - .115 * Math.pow(u, .8)), th = u => H * (.05 + .085 * u), seg = 72;
        for (let i = 0; i < seg; i++) { const a = i / seg, b = (i + .72) / seg, on = a < rf, rd = a >= red / S.rmax - .004; g.fillStyle = on ? rd || hot ? '#ff3a28' : a > rf - .035 ? '#ffffff' : sport ? `rgb(${lerp(150, 255, a) | 0},${lerp(170, 190, a) | 0},${lerp(190, 90, a) | 0})` : '#5cc4ff' : rd ? 'rgba(255,58,40,.32)' : 'rgba(170,190,215,.13)'; const X0 = lerp(x0, x1, a), X1 = lerp(x0, x1, b); g.beginPath(); g.moveTo(X0, yT(a)); g.lineTo(X1, yT(b)); g.lineTo(X1, yT(b) + th(b)); g.lineTo(X0, yT(a) + th(a)); g.fill(); }
        for (let i = 0; i <= N; i++) if (N < 13 || i % 2 === 0) { const u = i / N; TX(String(i), lerp(x0, x1, u), yT(u) + th(u) + H * .098, H * .088, i * 1000 >= red ? '#ff5a48' : '#c9d4e0', 'center', 600); }
      } else { const y = H * .12, x0 = W * .10, w = W * .80, z = x0 + w * .22; g.fillStyle = 'rgba(170,190,215,.14)'; g.beginPath(); g.roundRect(x0, y, w, H * .055, H * .027); g.fill(); g.fillStyle = pow < 0 ? '#3fdc8c' : '#eaf3ff'; const e = pow < 0 ? z + pow * w * .44 : z + pow * w * .78; g.beginPath(); g.roundRect(min(z, e), y, max(4, abs(e - z)), H * .055, H * .027); g.fill(); g.fillStyle = '#9fb0c2'; g.fillRect(z - 1.5, y - 6, 3, H * .055 + 12); TX('REGEN', x0, y + H * .145, H * .062, '#6fdca5', 'left', 600); TX('POWER', x0 + w, y + H * .145, H * .062, '#9fb0c2', 'right', 600); }
      TX(String(round(sp)), cx, H * .765, H * .40, '#ffffff'); TX(mph ? 'mph' : 'km/h', cx, H * .868, H * .078, '#93a2b3', 'center', 500);
      // gear in its own block, left of the speed
      const gx = W * .205, gy = H * .60; g.fillStyle = hot ? '#ff3a28' : 'rgba(255,255,255,.07)'; g.beginPath(); g.roundRect(gx - H * .15, gy - H * .165, H * .30, H * .33, H * .05); g.fill(); g.strokeStyle = accent; g.lineWidth = 4; g.beginPath(); g.moveTo(gx - H * .11, gy + H * .165); g.lineTo(gx + H * .11, gy + H * .165); g.stroke(); TX(String(s.gear), gx, gy + H * .105, H * .29, '#fff'); TX(ev ? 'DRIVE' : 'GEAR', gx, H * .868, H * .062, '#93a2b3', 'center', 600);
      // nitro and trip on the right
      const nx = W * .725, nw = W * .185, n = clamp(s.nitro || 0, 0, 1); TX('NITRO', nx, H * .50, H * .07, '#8fd4ff', 'left', 700); TX(round(n * 100) + '%', nx + nw, H * .50, H * .07, '#dff2ff', 'right', 600); g.fillStyle = 'rgba(120,190,255,.16)'; g.beginPath(); g.roundRect(nx, H * .535, nw, H * .062, H * .031); g.fill(); g.fillStyle = '#35b3ff'; g.beginPath(); g.roundRect(nx, H * .535, max(H * .062, nw * n), H * .062, H * .031); g.fill();
      TX((s.odo / (mph ? 1609.34 : 1000)).toFixed(1) + (mph ? ' mi' : ' km'), nx, H * .745, H * .088, '#d7e0ea', 'left', 600); TX('TRIP', nx, H * .66, H * .055, '#7d8c9d', 'left', 600);
      const y = H * .945, z = H * .085; ico(g, 'left', W * .345, H * .43, H * .105, '#35e07a', blink && s.indicator < 0); ico(g, 'right', W * .655, H * .43, H * .105, '#35e07a', blink && s.indicator > 0); ico(g, 'high', W * .36, y, z, s.head > .85 ? '#4aa3ff' : '#3fdc7c', s.head > .3); ico(g, 'trac', W * .42, y, z, '#ffb52e', s.slip); ico(g, 'park', W * .58, y, z, '#ff4436', s.gear === 'P' || s.hand); ico(g, 'belt', W * .64, y, z, '#ff4436', 0); ico(g, 'engine', W * .5, y, z, '#ffb52e', 0);
      t.needsUpdate = true; return true;
    }, dispose() { t.dispose(); } };
}

const hs = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
// Centre screen: a heading-up map (the real track when the caller passes nav, else a made-up street grid that scrolls with the car) beside a media card.
export function centreScreen(spec, w, h, aniso, accent) {
  const W = 640, H = round(W * h / w), [cv, g] = canvas(W, H), t = tex(cv, aniso); let px = 40, pz = 25, yaw = .4, last = -1, up = 0; const name = String(spec.name || 'Kerbside');
  const TX = (s, x, y, z, c, a = 'left', wt = 600) => { g.font = `${wt} ${z}px ${FONT}`; g.textAlign = a; g.textBaseline = 'alphabetic'; g.fillStyle = c; g.fillText(s, x, y); }, card = (x, y, w, h, c, r = 16) => { g.fillStyle = c; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  const bar = H * .115, foot = H * .15, mw = W * (w / h > 1.25 ? .60 : 1), day = '#e8edf2';
  const map = (s, night) => {
    const x0 = 0, y0 = bar, mh = H - bar - foot, cx = x0 + mw * .5, cy = y0 + mh * .70, k = 1.15; g.save(); g.beginPath(); g.rect(x0, y0, mw, mh); g.clip(); g.fillStyle = night ? '#0d141d' : '#17212c'; g.fillRect(x0, y0, mw, mh); g.translate(cx, cy); g.rotate(yaw + PI); // heading up: car forward (sin, cos) maps to screen up
    const P = (x, z) => [-(x - px) * -k, (z - pz) * k], c = 110, i0 = floor(px / c), j0 = floor(pz / c), node = (i, j) => P(i * c + (hs(i, j) - .5) * 50, j * c + (hs(i + 9, j - 7) - .5) * 50);
    if (s.nav?.pts) { const p = s.nav.pts; for (const [w, col] of [[16, '#2b3b4c'], [9, '#52b2ff']]) { g.strokeStyle = col; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); for (let i = 0; i < p.length; i += 2) { const q = P(p[i], p[i + 1]); i ? g.lineTo(...q) : g.moveTo(...q); } g.closePath(); g.stroke(); } }
    else {
      g.fillStyle = '#16302a'; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) if (hs(i0 + i + 50, j0 + j) > .80) { g.beginPath(); [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([a, b], n) => { const q = node(i0 + i + a, j0 + j + b); n ? g.lineTo(...q) : g.moveTo(...q); }); g.fill(); }
      for (const pass of [0, 1]) for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) for (const [a, b] of [[1, 0], [0, 1]]) { const I = i0 + i, J = j0 + j, main = a ? J % 3 === 0 : I % 3 === 0; if ((pass === 1) !== main || !main && hs(I * 3 + a, J * 5 + b) < .16) continue; g.strokeStyle = main ? '#4a6178' : '#2c3b4a'; g.lineWidth = main ? 12 : 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(...node(I, J)); g.lineTo(...node(I + a, J + b)); g.stroke(); }
      g.strokeStyle = '#38a5ff'; g.lineWidth = 9; g.lineJoin = 'round'; g.beginPath(); g.moveTo(0, 0); let I = i0, J = j0 + 1; g.lineTo(...node(I, J)); for (let n = 0; n < 6; n++) { hs(I + n, J) > .5 ? I++ : J++; g.lineTo(...node(I, J)); } g.stroke();
    }
    g.restore(); g.save(); g.translate(cx, cy); g.fillStyle = 'rgba(56,165,255,.22)'; g.beginPath(); g.arc(0, 0, 30, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -19); g.lineTo(14, 15); g.lineTo(0, 7); g.lineTo(-14, 15); g.closePath(); g.fill(); g.restore();
    card(12, bar + 12, 178, 62, 'rgba(18,96,170,.95)', 12); g.strokeStyle = '#fff'; g.lineWidth = 7; g.lineJoin = g.lineCap = 'round'; g.beginPath(); g.moveTo(34, bar + 60); g.lineTo(34, bar + 42); g.quadraticCurveTo(34, bar + 32, 46, bar + 32); g.lineTo(58, bar + 32); g.moveTo(50, bar + 23); g.lineTo(60, bar + 32); g.lineTo(50, bar + 41); g.stroke(); const dist = 640 - (s.odo % 600); TX(s.units === 'mph' ? (dist * 3.28 / 50 | 0) * 50 + ' ft' : (dist / 10 | 0) * 10 + ' m', 76, bar + 53, 29, '#fff');
  };
  return { texture: t,
    draw(s, dt) {
      if (s.nav) { px = s.nav.x; pz = s.nav.z; yaw = s.nav.yaw; } else { yaw += clamp((s.wheelAngle || 0) * .06, -.4, .4) * min(abs(s.speed) / 12, 1) * dt; px += sin(yaw) * s.speed * dt; pz += cos(yaw) * s.speed * dt; }
      g.fillStyle = '#080b0f'; g.fillRect(0, 0, W, H); map(s, s.night > .5); const hh = floor(s.clock ?? 17), mm = floor(((s.clock ?? 17) % 1) * 60), f = H * .062;
      TX(`${hh}:${String(mm).padStart(2, '0')}`, 18, bar * .70, f, day); TX(`${round(22 - (s.night || 0) * 8 - (s.rain || 0) * 5)}°`, W * .5, bar * .70, f, '#a9b6c4', 'center', 500); for (let i = 0; i < 4; i++) { g.fillStyle = i < 3 ? day : '#4a5664'; g.fillRect(W - 60 + i * 11, bar * .70 - 6 - i * 5, 7, 6 + i * 5); }
      if (mw < W) { // media card
        const x = mw + 10, y = bar, w = W - mw - 20, m = H - bar - foot - 8, art = min(w * .62, m * .46), b = s.time * 2.05; card(x, y, w, m, '#131a22'); const gr = g.createLinearGradient(x, y, x + art, y + art); gr.addColorStop(0, accent); gr.addColorStop(1, '#2b1b52'); g.fillStyle = gr; g.beginPath(); g.roundRect(x + (w - art) / 2, y + 14, art, art, 12); g.fill(); g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 3; g.beginPath(); for (let i = 0; i <= 40; i++) { const u = i / 40, a = sin(u * PI) * art * .22; g.lineTo(x + (w - art) / 2 + art * (.12 + .76 * u), y + 14 + art / 2 + sin(u * 17 + s.time * 2) * a * (.6 + .4 * sin(u * 7 - s.time))); } g.stroke();
        TX('Night Drive', x + w / 2, y + art + H * .115, H * .062, '#fff', 'center'); TX('Radio', x + w / 2, y + art + H * .175, H * .048, '#8b99a8', 'center', 500); const by = y + m - H * .075; for (let i = 0; i < 18; i++) { const v = .25 + .75 * abs(sin(b * (1 + i % 5 * .31) + i * 1.7)) * (.5 + .5 * abs(sin(b * .5 + i))); g.fillStyle = i / 18 < s.time % 200 / 200 ? accent : '#3b4958'; g.fillRect(x + 16 + i * (w - 32) / 18, by - v * H * .075, (w - 32) / 18 * .6, v * H * .075 + 3); }
      }
      card(0, H - foot + 4, W, foot, '#0c1116', 0); ['21.5°', 'A/C', 'AUTO', '21.0°'].forEach((q, i) => TX(q, W * (.12 + i * .253), H - foot * .30, H * .062, i % 3 ? '#9aa8b7' : day, 'center', i % 3 ? 500 : 600));
      // the car's own name: a chip on the map, and full width while the system wakes
      const fit = (s, z, w, wt = 600) => { g.font = `${wt} ${z}px ${FONT}`; const m = g.measureText(s).width; return m > w ? z * w / m : z; };
      { const z = fit(name, H * .058, mw - 60), y = H - foot - H * .075; g.font = `600 ${z}px ${FONT}`; const tw = g.measureText(name).width; card(14, y - 4, tw + 28, H * .072, 'rgba(8,12,17,.78)', 10); g.fillStyle = accent; g.fillRect(14, y + 4, 4, H * .072 - 16); TX(name, 28, y + H * .032 + z * .35 - 4, z, day); }
      up += dt || 0; if (up < 2.8) { const a = 1 - clamp((up - 2.2) / .6, 0, 1), k = clamp(up / 1.9, 0, 1); g.globalAlpha = a; g.fillStyle = '#05070a'; g.fillRect(0, 0, W, H); const z = fit(name, H * .12, W * .86, 700); g.globalAlpha = a * clamp(up / .5, 0, 1); TX(name, W / 2, H * .52, z, '#f2f5f8', 'center', 700); TX(`${round(spec.engine.hp)} hp    ${spec.drive.wheels}`, W / 2, H * .64, H * .052, '#8fa0b2', 'center', 500); g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(W * .3, H * .74, W * .4, 4); g.fillStyle = accent; g.fillRect(W * .3, H * .74, W * .4 * k, 4); g.globalAlpha = 1; }
      t.needsUpdate = true;
    }, dispose() { t.dispose(); } };
}
