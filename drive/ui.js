// Everything between the driver and the car: touch wheel and pedals, phone turning, keyboard, gamepad, HUD, settings, garage, loading.
// createUI builds one "stage" inside the host. On a phone held upright the stage is turned 90 degrees, so ui.width and ui.height
// are always the landscape size and toLocal() maps a pointer position on the glass to stage coordinates.
import { badgeArt } from './cabin-wheel.js';
import { clamp, damp, smooth } from './shared.js';
import { WEATHERS, MAPS, CAMERAS, defaultSettings } from './settings.js';
import { defaultCustom } from './specs.js';
import { MAPS_DEF } from './world-track.js';
import { rgb, canvasOf, noise, rbox, smin, relief, put, enc, lin, drawWheel, f1WheelArt } from './touch-art.js';
import { createIgnition } from './ignition.js';

const FONT = '"Barlow Condensed","Arial Narrow",sans-serif', PI = Math.PI, css = new URL('ui.css', import.meta.url).href;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; for (const k of kids.flat()) if (k != null) n.append(k); return n; };   // strings become text nodes, never markup
const svg = (box, inner, cls) => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="${box}" ${cls ? `class="${cls}"` : ''} aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`; return t.content.firstChild; }; // only ever called with the constants below
const btn = (cls, label, fn, ...kids) => { const b = el('button', cls, ...(kids.length ? kids : [label])); b.type = 'button'; b.setAttribute('aria-label', label); if (fn) b.addEventListener('click', fn); return b; };

// ---------- drawn icons ----------
const L = 'stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter"';
const S = 'stroke="currentColor" stroke-width="2.2"', CLOUD = (x, y, k, f) => `<path transform="translate(${x} ${y}) scale(${k})" d="M7 20a6 6 0 0 1-.6-12A8.5 8.5 0 0 1 22.700 7.200 6.500 6.500 0 0 1 24 20Z" fill="${f}"/>`;
const drop = (x, y) => `<path d="M${x} ${y}l-2.200 6" stroke="#58b4ff" stroke-width="2.800"/>`, flake = (x, y) => `<path d="M${x - 2.600} ${y}h5.200M${x - 1.300} ${y - 2.300}l2.600 4.600M${x + 1.300} ${y - 2.300}l-2.600 4.600" stroke="#e8f5ff" stroke-width="1.500"/>`;
const sun = (x, y, r, l) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#ffc62e"/>` + Array.from({ length: 8 }, (_, i) => { const a = i * PI / 4, c = Math.cos(a), s = Math.sin(a); return `<path d="M${(x + c * (r + 2.600)).toFixed(1)} ${(y + s * (r + 2.600)).toFixed(1)}L${(x + c * (r + 2.600 + l)).toFixed(1)} ${(y + s * (r + 2.600 + l)).toFixed(1)}" stroke="#ffc62e" stroke-width="2.400"/>`; }).join('');
const ICON = {
  clear: sun(18, 18, 7, 3.6), cloudy: sun(13, 13, 5.5, 2.6) + CLOUD(6, 10, .95, '#f4f6f9'), overcast: CLOUD(9, 3, .85, '#8d97a5') + CLOUD(2, 10, 1, '#dbe0e7'),
  rain: CLOUD(3, 1, 1, '#c3ccd8') + drop(12, 25) + drop(19, 25) + drop(26, 25), storm: CLOUD(3, 0, 1, '#8e98a8') + '<path d="M19.500 17l-6.500 9h5l-2.500 8 9-11h-5.500l3-6Z" fill="#ffd23d"/>',
  fog: CLOUD(4, 0, .92, '#d3dae2') + '<path d="M5 24h20M10 29h21M6 34h16" stroke="#d3dae2" stroke-width="2.600"/>', snow: CLOUD(3, 1, 1, '#dfe6ee') + flake(10, 27) + flake(19, 31) + flake(27, 26),
  moon: '<path d="M24 23.500A10.500 10.500 0 0 1 13.500 9a10.500 10.500 0 1 0 10.500 14.500Z" fill="#dfe6ff"/>',
  camera: `<path ${L} d="M3 7.5h4l2-2.5h6l2 2.5h4v11.5H3z"/><circle ${L} cx="12" cy="13" r="3.6"/>`,
  xray: `<path ${L} d="M3 15.5l1.6-4.2 3.2-3.6h7l3.8 3.8 2.4 1v3M3 15.5h2.2M10 15.5h4.4M19.2 15.5H21"/><circle ${L} cx="7.6" cy="15.9" r="2.1"/><circle ${L} cx="16.8" cy="15.9" r="2.1"/><path ${L} d="M7.6 13.4V9.8m9.2 3.6V9.8M6.4 10.9l2.4-1m6.8 1l2.4-1"/>`,
  reset: `<path ${L} d="M5.2 9.5A7.3 7.3 0 1 1 4.7 13M5 4.5v5.2h5.2"/>`, pause: `<path d="M8.4 5h3l-1.8 14h-3zM15.4 5h3l-1.8 14h-3z" fill="currentColor"/>`,
  back: `<path ${S} d="M14.500 5.500 8 12l6.500 6.500"/>`, close: `<path ${S} d="M6.500 6.500l11 11M17.500 6.500l-11 11"/>`, centre: `<circle ${S} cx="12" cy="12" r="7.500"/><path ${S} d="M12 2v5M12 17v5M2 12h5M17 12h5"/>`,
  hand: `<circle ${L} cx="12" cy="12" r="6.6"/><path ${L} d="M4.6 5.4a10 10 0 0 0 0 13.2M19.4 5.4a10 10 0 0 1 0 13.2M10.2 15.4V8.8h2.4a2 2 0 0 1 0 4h-2.4"/>`,
  nos: `<path ${L} d="M6 11.5 12 5.5l6 6M6 18l6-6 6 6"/>`,
};
const wx = w => svg('0 0 36 36', ICON[w]), ic = n => svg('0 0 24 24', ICON[n]);
const MAPART = {
  city: '<path fill="#f2a56b" d="M0 0h96v54H0z"/><circle cx="70" cy="26" r="9" fill="#ffe9b8"/><path fill="#8b4a5c" d="M0 24h9v-9h11v14h6V9h10v18h7v-8h12v22H0zM62 41V21h9v-6h9v12h6v-8h10v22z"/><path fill="#45232f" d="M0 34h16v-6h12v8h12v-9h10v12h14v-7h13v5h19v17H0z"/><path fill="#2b2226" d="M0 46h96v8H0z"/><path d="M4 50h14M34 50h14M64 50h14" stroke="#fff" stroke-width="1.600"/>',
  coast: '<path fill="#8fd0f2" d="M0 0h96v54H0z"/><path fill="#2f8fbe" d="M0 24h96v30H0z"/><path fill="#5bb2d6" d="M0 24h96v4H0z"/><path fill="#5f8a55" d="M96 8C78 10 70 20 58 27c-10 6-26 10-30 27h68z"/><path fill="#e8cf9c" d="M58 27c-14 7-34 10-40 27h10c5-15 18-20 32-25z"/><path d="M96 24C78 27 52 36 50 54" stroke="#3a3436" stroke-width="8"/><path d="M96 24C78 27 52 36 50 54" stroke="#fff" stroke-width="1" stroke-dasharray="5 5"/>',
  alpine: '<path fill="#bfe0f5" d="M0 0h96v54H0z"/><path fill="#7d93ab" d="M0 40 20 16l12 13L54 5l26 28 16-13v34H0z"/><path fill="#fff" d="m54 5 11 12-6 3-5-4-5 5-6-4zM20 16l6 6.500-5 1-3 3-6-1z"/><path fill="#2f5a43" d="m0 42 5-9 5 8 5-10 6 12 5-7 6 8h32l5-9 5 8 6-11 6 10 5-7 5 7v12H0z"/><path d="M40 54c2-6 16-5 14-11" stroke="#3a3436" stroke-width="6"/>',
  desert: '<path fill="#ffcf8a" d="M0 0h96v54H0z"/><circle cx="24" cy="15" r="7" fill="#fff3cf"/><path fill="#b5532f" d="M46 32V15c0-2 3-3 6-3h16c3 0 5 1 6 4l3 16zM0 32l4-9c1-2 3-2 5-2h9l5 11z"/><path fill="#d98a4e" d="M0 31c20-3 40 3 60 0 14-2 26-1 36 0v23H0z"/><path fill="#3a3436" d="M44 31h4l20 23H24z"/><path d="m46 34 0 20" stroke="#ffd76a" stroke-width="1.600" stroke-dasharray="4 4"/>',
};
const spokes = (n, f) => Array.from({ length: n }, (_, i) => `<g transform="rotate(${i * 360 / n} 20 20)">${f}</g>`).join('');
const RIMS = {
  five: spokes(5, '<path d="M17.500 17 16.200 5h7.600L22.500 17Z" fill="currentColor"/>'), multi: spokes(10, '<path d="M19 17l-.6-12.500h3.200L21 17Z" fill="currentColor"/>'),
  mesh: spokes(12, '<path d="M20 17l-4-12M20 17l4-12" stroke="currentColor" stroke-width="1.300"/>'), turbine: spokes(9, '<path d="M18.800 17c-3-4-4-8-3.300-12l4 0c-.6 4 .3 8 2 12Z" fill="currentColor"/>'),
  own: spokes(5, '<path d="M20 17v-4l-4.500-8M20 13l4.500-8" stroke="currentColor" stroke-width="1.700"/>'), steel: '<circle cx="20" cy="20" r="14.500" fill="currentColor"/>' + spokes(8, '<circle cx="20" cy="9.500" r="2" fill="#240b10"/>') + '<circle cx="20" cy="20" r="6.500" fill="#240b10" fill-opacity=".35"/>', dish: '<circle cx="20" cy="20" r="14.500" fill="currentColor" fill-opacity=".45"/>' + spokes(4, '<path d="M17 18.500 15.500 8h9L23 18.500Z" fill="currentColor"/>'),
};
const rim = r => svg('0 0 40 40', `<circle cx="20" cy="20" r="18.500" fill="#0c0809"/><circle cx="20" cy="20" r="15.500" stroke="currentColor" stroke-width="2.200"/>${RIMS[r]}<circle cx="20" cy="20" r="3.400" fill="currentColor"/><circle cx="20" cy="20" r="1.500" fill="#0c0809"/>`);
const TOP = '<path d="M12.500 8C13 4.500 16 3.500 20 3.500S27 4.500 27.500 8c.8 6 .8 18 0 25-.4 2.700-3 3.500-7.500 3.500S13 35.700 12.500 33c-.8-7-.8-19 0-25Z" fill="#a79a9c"/>', GLASS = '<path d="M14.500 14.500c3-1.600 8-1.600 11 0l-1 4.500h-9ZM15 30.500l.8-3.500h8.400l.8 3.500c-3 1-7 1-10 0Z" fill="#2a1a1d"/>';
const STRIPES = { none: '', twin: '<path d="M18.200 3.700v32.600M21.800 3.700v32.600" stroke="currentColor" stroke-width="2.200" stroke-linecap="butt"/>', single: '<path d="M20 3.700v32.600" stroke="currentColor" stroke-width="4" stroke-linecap="butt"/>', side: '<path d="M13.200 9v23M26.800 9v23" stroke="currentColor" stroke-width="2" stroke-linecap="butt"/>' };
const stripe = s => svg('0 0 40 40', TOP + STRIPES[s] + GLASS);

// ---------- colour ----------
const hsv2hex = (h, s, v) => { const f = n => { const k = (n + h * 6) % 6; return Math.round(255 * (v - v * s * clamp(Math.min(k, 4 - k), 0, 1))).toString(16).padStart(2, '0'); }; return '#' + f(5) + f(3) + f(1); };
const hex2hsv = x => { const [r, g, b] = rgb(x).map(v => v / 255), v = Math.max(r, g, b), c = v - Math.min(r, g, b), h = !c ? 0 : v === r ? ((g - b) / c + 6) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4; return [h / 6, v ? c / v : 0, v]; };
const PAINTS = [['Racing red', '#b8111f'], ['Burnt orange', '#d4561a'], ['Signal yellow', '#f0b90b'], ['Lime', '#8fbf1f'], ['Racing green', '#123f2b'], ['Teal', '#0c7c80'], ['Sky blue', '#5fa8d8'], ['Racing blue', '#1553a8'], ['Midnight blue', '#141f45'], ['Purple', '#4d2470'], ['Pearl white', '#eceef0'], ['Silver', '#b4b9be'], ['Gunmetal', '#4b5157'], ['Black', '#0d0e10'], ['Sand', '#b9a582'], ['Bronze', '#6d4c33']];
const METALS = [['Silver', '#b9bdc2'], ['Gunmetal', '#4a4e54'], ['Black', '#131416'], ['White', '#eceef0'], ['Bronze', '#8a6238'], ['Gold', '#c79a3b'], ['Red', '#b8111f']], HIDES = [['Black', '#1c1c1e'], ['Charcoal', '#3a3c40'], ['Light grey', '#a9abae'], ['Cream', '#e2dccd'], ['Tan', '#a4642f'], ['Dark brown', '#4a2d1e'], ['Red', '#8c1a20'], ['Navy', '#1b2a4a']];
const ACCENTS = [['Red', '#c4161f'], ['Yellow', '#f0b90b'], ['Blue', '#1c6fd0'], ['Green', '#1e9a4a'], ['Orange', '#e2661a'], ['Silver', '#b9bdc2'], ['Black', '#17181a']], LIGHTS = [['Blue', '#3aa0ff'], ['Cyan', '#19e0ff'], ['Violet', '#9a4dff'], ['Pink', '#ff3fa4'], ['Red', '#ff2a2a'], ['Orange', '#ff8a1f'], ['Green', '#35ff6e'], ['White', '#f2f6ff']];

// ---------- the wheel and pedals ----------
function wheelArt(cab, accentHex) {
  const Z = 560, flat = cab.wheel === 'flat', retro = cab.wheel === 'retro', sport = cab.style === 'sport' || flat, acc = lin(sport ? accentHex : '#8f9398'), RC = retro ? .93 : .922, T = retro ? .045 : .062;
  const dist = (x, y) => { const c = Math.hypot(x, y) - RC; if (!flat) return c; const b = y - RC * .80; const k = .22, h = Math.max(k - Math.abs(c - b), 0) / k; return Math.max(c, b) + h * h * k * .25; };
  const { M, N } = relief(Z, Z, 1, 1, (x, y, o) => {
    const r = Math.hypot(x, y), D = dist(x, y), ad = Math.abs(D), a = Math.atan2(y, x), ax = Math.abs(x), hub = (retro ? r - .2 : Math.pow(Math.pow(ax / .345, 2.7) + Math.pow(Math.abs((y - .02) / .30), 2.7), 1 / 2.7) * .32 - .32);
    let cover = 0;
    // spokes
    let sp = 9, plate = 9;
    if (retro) { for (const q of [0, PI, PI / 2]) { const c = Math.cos(q), s = Math.sin(q), u = x * c + y * s, v = -x * s + y * c; if (u > 0) sp = Math.min(sp, Math.abs(v) - (.062 + .018 * smooth(.7, .9, u) + .03 * smooth(.42, .2, u))); } }
    else { const w = .072 + .045 * smooth(.62, .28, ax) + .016 * smooth(.68, .86, ax), side = Math.abs(y - .035) - w, bw = .082 + .06 * smooth(.6, .25, y) + .025 * smooth(.6, .84, y), bot = y > 0 ? Math.abs(x) - bw : 9; sp = smin(side, bot, .16); if (sport && y > .36) sp = Math.max(sp, -(rbox(x, y - .59, .05, .15, .045))); plate = Math.min(Math.abs(y - .125 - (ax - .5) * .02) - .022 + (ax < .37 || ax > .79 ? 9 : 0), 9); }
    if (D < 0 && sp < .012) { cover = clamp(.5 - sp * Z / 2, 0, 1); const e = clamp(-sp / .035, 0, 1); o.h = .02 + .045 * Math.sqrt(1 - (1 - e) * (1 - e)); o.ao = .45 + .55 * smooth(.0, .1, Math.min(hub, -D - T * .6) + .01);
      if (retro) { o.r = o.g = o.b = .62; o.metal = 1; o.gloss = .85; for (const q of [0, PI, PI / 2]) { const u = x * Math.cos(q) + y * Math.sin(q), v = -x * Math.sin(q) + y * Math.cos(q); for (const [m, z] of [[.36, .036], [.51, .031], [.65, .026]]) { const d = Math.hypot(u - m, v) - z; if (d < .008) { cover = Math.min(cover, clamp(.5 + d * Z / 2, 0, 1)); o.h -= .02 * smooth(.008, 0, d); } } } }
      else { const g = noise(x * 130, y * 130) * .012; o.r = o.g = o.b = .032 + g; o.gloss = .35;
        if (plate < .004) { const m = smooth(.004, -.004, plate); o.r = o.g = o.b = .032 + m * (.42 + .1 * noise(x * 14, y * 260)); o.metal = m * .9; o.gloss = .6; o.h += .012 * m; }
        if (y > .36 && ax < .2) { const d = Math.min(Math.abs(ax - bw2(y)) - .014, 9); if (d < 0) { o.r = o.g = o.b = .46; o.metal = .9; o.gloss = .6; o.h += .01; } }
        for (const [bx, by, bwd, bh] of [[.47, -.022, .036, .034], [.57, -.022, .036, .034], [.47, .055, .036, .026], [.57, .055, .036, .026]]) { const d = rbox(ax - bx, y - by, bwd, bh, .013); if (d < .012) { if (d < 0) { o.h += .014 * smooth(0, -.012, d); o.r = o.g = o.b = .06; const gx = ax - bx, gy = y - by; if ((by < 0 ? (Math.abs(gx) < .014 && Math.abs(gy) < .003) || (bx < .5 && Math.abs(gy) < .014 && Math.abs(gx) < .003) : Math.abs(Math.hypot(gx, gy) - .010) < .0032)) o.r = o.g = o.b = .75; } else o.ao *= .4; } } } }
    // hub
    if (hub < .01) { const c = clamp(.5 - hub * Z / 2, 0, 1), e = clamp(-hub / .05, 0, 1); if (c > .02) { cover = Math.max(cover, c); o.metal = 0; o.ao = 1; o.h = .06 + .055 * Math.sqrt(1 - (1 - e) * (1 - e)) + .03 * (1 - r * r / .12); const g = noise(x * 90, y * 90); o.r = o.g = o.b = .036 + g * .014; o.gloss = .3; if (!retro) { const seam = Math.abs(hub + .065); if (seam < .008) { o.h -= .012 * (1 - seam / .008); o.ao = .5; } } }
      const b = r - (retro ? .125 : .082); if (b < 0) { o.h += .012 * smooth(0, -.02, b); o.gloss = .7; if (b > -.014) { o.r = o.g = o.b = .6; o.metal = 1; } else { const k = Math.floor((x * .94 + y * .34) / .034 + 100) % 2; o.metal = 0; if (k) { o.r = .55; o.g = .012; o.b = .03; } else o.r = o.g = o.b = .8; } } }
    // rim, on top of the spokes
    if (ad < T + .012) { const c = clamp(.5 - (ad - T) * Z / 2, 0, 1); if (c > .02) { const u = clamp(D / T, -1, 1), z = Math.sqrt(1 - u * u * .995); cover = Math.max(cover, c); o.metal = 0; o.ao = 1; o.h = .055 + T * z;
        const deg = Math.abs(wrap(a)) * 180 / PI, fromSide = Math.min(deg, 180 - deg), top = Math.abs(wrap(a + PI / 2)) * 180 / PI;
        if (retro) { const g = noise(a * 9 + u * 2, u * 9 + Math.sin(a * 3) * 2) * .5 + noise(a * 60, u * 22) * .5; o.r = .16 + g * .2; o.g = .062 + g * .085; o.b = .02 + g * .03; o.gloss = .85; if (Math.abs(u + .1) < .035) { o.h -= .006; o.r *= .5; o.g *= .5; o.b *= .5; } }
        else { const grain = noise(x * 150, y * 150), perf = sport && fromSide > 6 && fromSide < 34 && u > -.35; o.r = o.g = o.b = .03 + grain * .018; o.gloss = .42; o.h += grain * .0028;
          if (perf) { const k = RC * a / .03, q = u * T / .03, row = Math.round(q), dx = k - Math.round(k + row * .5) + row * .5, dy = q - row; if (dx * dx + dy * dy < .055) { o.r = o.g = o.b = .006; o.h -= .006; } }
          const seam = Math.min(Math.abs(fromSide - 4), Math.abs(fromSide - 37)); if (seam < .8 && u > -.62) { o.h -= .012 * (1 - seam / .8); o.ao = .55; }
          const s1 = Math.abs(u + .56); if (s1 < .1) { o.h -= .008 * (1 - s1 / .1); const t = (a * 180 / PI + 360) % 3.4; if (t < 2.1 && s1 < .05) { o.r = acc[0]; o.g = acc[1]; o.b = acc[2]; o.h += .010; } }
          if (top < 5.2 && !retro) { const m = smooth(5.2, 4.8, top); o.r += (.52 - o.r) * m; o.g += (.014 - o.g) * m; o.b += (.035 - o.b) * m; } } } }
    o.cover = cover;
  });
  function bw2(y) { return .115 + .07 * smooth(.6, .25, y) + .035 * smooth(.6, .84, y) - .035; }
  const base = put(Z, Z, (i, j, k, n, out) => { const m = i * 7; N(i, j, k, n); const mt = M[m + 5], ao = M[m + 6], l = ao * (mt ? .16 + .62 * Math.pow(n[2], 3) : .3 + 1.15 * n[2]), s = (1 - mt) * M[m + 4] * .035 * Math.pow(n[2], 12) * ao; out[0] = enc(M[m + 1] * l + s); out[1] = enc(M[m + 2] * l + s); out[2] = enc(M[m + 3] * l + s); out[3] = 255 * M[m]; });
  const side = (ax, sg) => put(Z, Z, (i, j, k, n, out) => { const m = i * 7; N(i, j, k, n); const v = n[ax] * sg, w = v > 0 ? 255 : 0, g = .3 + .55 * M[m + 4]; out[0] = out[1] = out[2] = w; out[3] = 255 * clamp((v > 0 ? Math.pow(v, 1.5) * .42 * g : -v * .62) * (1 + M[m + 5] * .9), 0, .85) * M[m]; });
  const Q = 280, spec = put(Q, Q, (i, j, k, n, out) => { const x = (k + .5) / Q * 2 - 1, y = (j + .5) / Q * 2 - 1, r = Math.hypot(x, y), u = clamp((r - RC) / T, -1, 1), z = Math.sqrt(1 - u * u), nx = x / r * u, ny = y / r * u, h = Math.max(0, nx * -.30 + ny * -.50 + z * .81), e = Math.max(0, nx * .42 + ny * .3 + z * .86); out[0] = 255; out[1] = 250; out[2] = 244; out[3] = Math.abs(r - RC) < T ? 255 * clamp(Math.pow(h, retro ? 90 : 34) * (retro ? .8 : .4) * (.35 + .65 * smooth(.35, -.6, y + x * .4)) + (flat ? 0 : Math.pow(e, 40) * .07), 0, 1) : 0; });
  return { base, xp: side(0, 1), xn: side(0, -1), yp: side(1, 1), yn: side(1, -1), spec };
}
// Brushed alloy plate with moulded rubber bars. gas: tall, hinged at the floor. brake: wide, hanging from an arm.
function pedalArt(gas) {
  const w = gas ? 200 : 264, h = gas ? 480 : 372, sx = 1, sy = h / w, top = gas ? -sy + .05 : -sy + .42, bot = sy - (gas ? .16 : .05), cy = (top + bot) / 2, hh = (bot - top) / 2, n = gas ? 8 : 4;
  const { M, N } = relief(w, h, sx, sy, (x, y, o) => {
    const t = (y - top) / (bot - top), hw = gas ? .80 + .09 * t : .955 - .05 * t, d = rbox(x, y - cy, hw, hh, gas ? .2 : .24);
    if (!gas) { const arm = Math.abs(x) - .15; if (y < cy && arm < .01) { o.cover = clamp(.5 - arm * w / 2, 0, 1); o.h = .12 * Math.sqrt(Math.max(0, 1 - (x / .16) ** 2)); o.r = o.g = o.b = .05; o.gloss = .5; o.ao = smooth(top + .0, top - .34, y) * .7 + .3; } }
    else { const hinge = rbox(x, y - (sy - .1), .52, .085, .07); if (hinge < .01) { o.cover = clamp(.5 - hinge * w / 2, 0, 1); o.h = .08 * smooth(0, -.08, hinge); o.r = o.g = o.b = .045; o.gloss = .5; o.ao = .6; } }
    if (d > .01) return;
    const c = clamp(.5 - d * w / 2, 0, 1); if (c < .02) return; o.cover = Math.max(o.cover, c); const e = clamp(-d / .06, 0, 1);
    o.h = .2 + .055 * Math.sqrt(1 - (1 - e) * (1 - e)); o.metal = 1; o.gloss = .6; const br = noise(x * 5, y * 210) * .6 + noise(x * 16, y * 420) * .4; const lip = e < .55 ? .3 : 0; o.r = .1 + br * .075 + lip; o.g = .105 + br * .075 + lip; o.b = .118 + br * .08 + lip; o.h += (br - .5) * .0035; o.ao = 1;
    const m = .2, span = (bot - top - 2 * m) / n, q = (y - top - m) / span, i = Math.floor(q); if (q < 0 || q > n) return;
    const by = (q - i - .5) * span, bw = hw - .19, bh = span * (gas ? .30 : .27);
    const b = rbox(x, by, bw, bh, Math.min(bh, .07)); if (b < .035) { if (b < 0) { const k = clamp(-b / .045, 0, 1); o.metal = 0; o.gloss = .22; const g = noise(x * 70, y * 70); o.r = o.g = o.b = .022 + g * .013; o.h += .07 * Math.sqrt(1 - (1 - k) * (1 - k)); if (k >= 1 && Math.abs(by) < .012) { o.h -= .012; o.ao = .6; } } else o.ao = .42 + .58 * b / .035; }
    if (!gas || i % 2) { const hy = (q - Math.round(q)) * span; for (const hx of gas ? [] : [-.42, 0, .42]) { const z = Math.hypot(x - hx, hy) - .05; if (q > .4 && q < n - .4 && z < .02) { if (z < 0) { o.metal = 0; o.r = o.g = o.b = .008; o.gloss = .1; o.h -= .05; } else { o.h -= .02 * (1 - z / .02); } } } }
  });
  const Lx = -.36, Ly = -.62, Lz = .70, hx = -.195, hy = -.336, hz = .921;
  return put(w, h, (i, j, k, nr, out) => { const m = i * 7; N(i, j, k, nr); const mt = M[m + 5], ao = M[m + 6], g = M[m + 4], nl = Math.max(0, nr[0] * Lx + nr[1] * Ly + nr[2] * Lz), nh = Math.max(0, nr[0] * hx + nr[1] * hy + nr[2] * hz), v = j / h, env = .2 + .78 * smooth(.4, -.75, nr[1] + (v - .42) * .9) + .5 * Math.exp(-Math.pow((v - .30 - k / w * .22) * 6, 2)) + .2 * Math.exp(-Math.pow((v - .78 - k / w * .22) * 9, 2)), l = mt ? env * (.55 + .6 * nl) : .32 + 1.25 * nl, s = Math.pow(nh, 10 + 70 * g) * g * (mt ? .32 : .16); for (let q = 0; q < 3; q++) out[q] = enc((M[m + 1 + q] * l + s) * ao); out[3] = 255 * M[m]; });
}

// ---------- words ----------
const MAKES2 = /^(alfa romeo|aston martin|land rover|range rover|great wall|de tomaso)\b/i;
const splitName = sp => { if (sp.make && sp.model) return [String(sp.make), String(sp.model)]; const n = String(sp.name || 'Car').trim(), year = n.match(/^(?:19|20)\d\d\s+/)?.[0] || '', r = n.slice(year.length), m = r.match(MAKES2)?.[0] || r.split(/\s+/)[0], model = r.slice(m.length).trim(); return model ? [year + m, model] : ['', n]; };
// circuit outlines for the start screen, drawn from the same corner lists the world is built from
const outline = id => { const p = MAPS_DEF[id].pts, xs = p.map(q => q[0]), zs = p.map(q => q[1]), x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0, k = Math.min(88 / w, 46 / h), at = i => { const q = p[i % p.length]; return [(q[0] - x0) * k + (96 - w * k) / 2, (q[1] - z0) * k + (54 - h * k) / 2]; }; let d = ''; for (let i = 0; i <= p.length; i++) { const a = at(i), b = at(i + 1), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; d += i ? `Q${a[0].toFixed(1)} ${a[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}` : `M${m[0].toFixed(1)} ${m[1].toFixed(1)}`; } return svg('0 0 96 54', `<path d="${d}" stroke="currentColor" stroke-width="2.4"/>`); };
const ROAMART = '<path fill="#1f4a63" d="M0 0h96v54H0z"/><path fill="#31523a" d="M0 0h96v22C76 34 66 30 52 40S22 50 0 44z"/><path fill="#46674a" d="m8 30 16-20 12 16 9-12 17 22z"/><path stroke="#e9e4d6" stroke-width="1.6" d="M4 46C24 36 30 44 46 34s18-4 24-16 14-10 22-14M46 34c6 6 20 4 30 10M24 40c-2-12 6-18 16-22"/><path fill="#cf1f35" d="m68 10 4 7h-8z"/>';
const W_NAME = { clear: 'Clear', cloudy: 'Cloudy', overcast: 'Overcast', rain: 'Rain', storm: 'Storm', fog: 'Fog', snow: 'Snow' }, M_NAME = { roam: 'Free roam', city: 'City', coast: 'Coast', alpine: 'Alpine', desert: 'Desert' }, C_NAME = { chase: 'Chase', far: 'Far chase', hood: 'Bonnet', cockpit: 'Cockpit' };
const clock = h => { let m = Math.floor(h * 60 + .01) % 1440; const H = Math.floor(m / 60); m %= 60; return `${H % 12 || 12}:${String(m).padStart(2, '0')} ${H < 12 ? 'am' : 'pm'}`; }, pct = v => v <= .001 ? 'Off' : Math.round(v * 100) + '%';
const lapT = (t, d = 1) => t > 0 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(d).padStart(d ? 3 + d : 2, '0')}` : '0:00.0';
const NO_TILT = 'Phone turning needs Safari or Chrome. Using the wheel for now.';

export function createUI(host, { spec, settings, custom, track, canvas, starter = '', onSettings, onCustom, onAction, onLook } = {}) {
  settings ??= {}; for (const k in defaultSettings) settings[k] ??= defaultSettings[k];       // same object main.js holds, so both always agree
  const factory = defaultCustom(spec); custom ??= {}; for (const k in factory) custom[k] ??= factory[k];
  const dead = new AbortController(), on = (o, e, f, opt) => o.addEventListener(e, f, { signal: dead.signal, ...opt }), act = n => onAction?.(n);
  if (!document.querySelector(`link[href="${css}"]`)) { const l = el('link'); l.rel = 'stylesheet'; l.href = css; document.head.append(l); }
  const input = { steer: 0, throttle: 0, brake: 0, hand: 0, nitro: 0, gearUp: false, gearDown: false, auto: settings.gears !== 'manual' };
  const stage = el('div', 'kd'), hud = el('div', 'kd-lay'), ctl = el('div', 'kd-lay'); stage.tabIndex = -1; stage.setAttribute('role', 'application'); stage.setAttribute('aria-label', 'Driving');
  for (const c of [...host.childNodes]) if (c.tagName === 'CANVAS') { c.classList.add('kd-cv'); stage.append(c); }
  if (canvas) { canvas.classList.add('kd-cv'); stage.append(canvas); }
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  stage.append(hud, ctl); host.append(stage);
  const ui = { input, stage, width: 0, height: 0, rotated: 0, u: 1, sheet: { side: -1, width: 0 } };
  let mode = 'load', gated = true, coarse = matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 0, flip = false, rect = { left: 0, top: 0, width: 1, height: 1 }, resizeFns = [], state = null;

  // ---------- stage size and turning ----------
  const toLocal = (cx, cy) => { const x = cx - rect.left, y = cy - rect.top; return ui.rotated === 90 ? [y, rect.width - x] : ui.rotated === -90 ? [rect.height - y, x] : [x, y]; };
  const boxOf = n => { const r = n.getBoundingClientRect(), a = toLocal(r.left, r.top), b = toLocal(r.right, r.bottom), x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]); return { x, y, w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }; };
  let dprWas = 0;
  function layout(force) {
    rect = host.getBoundingClientRect(); const W = host.clientWidth || innerWidth, H = host.clientHeight || innerHeight; if (!W || !H) return;
    if (document.activeElement?.closest?.('.kd') === stage && document.activeElement.tagName === 'INPUT' && !force && ui.width) return;     // on-screen keyboard, not a real resize
    const turn = coarse && H > W, rot = turn ? flip ? -90 : 90 : 0, w = turn ? H : W, h = turn ? W : H, dpr = Math.min(devicePixelRatio || 1, 3);
    if (!force && w === ui.width && h === ui.height && rot === ui.rotated && dpr === dprWas) return;
    ui.width = w; ui.height = h; ui.rotated = rot; dprWas = dpr; ui.u = clamp(Math.min(h / 390, w / 800), .74, 1.3);
    const s = stage.style; s.width = w + 'px'; s.height = h + 'px'; s.transformOrigin = '0 0'; s.transform = rot === 90 ? `translate(${W}px,0) rotate(90deg)` : rot === -90 ? `translate(0,${H}px) rotate(-90deg)` : 'none';
    s.setProperty('--u', ui.u + 'px'); s.setProperty('--c', ui.u * clamp(+settings.controlSize || 1, .7, 1.3) + 'px'); s.setProperty('--pad', (h < 500 && w / h > 1.9 ? 26 : 14) + 'px'); const sw = Math.round(clamp(w * .5, 316, 430)); s.setProperty('--sw', sw + 'px'); ui.sheet.full = sw;
    stage.classList.toggle('rot', !!rot); stage.classList.toggle('slim', w < 700); stage.classList.toggle('r90', rot === 90); stage.classList.toggle('r270', rot === -90); stage.classList.toggle('swap', !!settings.swapSides); ui.sheet.side = settings.swapSides ? 1 : -1;
    const z = Math.round(150 * ui.u * (settings.controlSize || 1) * Math.min(dpr, 2)); if (wheelCv.width !== z) { wheelCv.width = wheelCv.height = z; wheelShown = 1e9; } ign?.size(Math.round(158 * ui.u * (settings.controlSize || 1) * dpr));
    clu.width = Math.round(270 * ui.u * Math.min(dpr, 2.5)); clu.height = Math.round(92 * ui.u * Math.min(dpr, 2.5)); if (roam) { mapA.width = mapA.height = Math.round(124 * ui.u * Math.min(dpr, 2)); mapB.width = mapB.height = 1; } else mapA.width = mapB.width = Math.round(112 * ui.u * dpr); if (!roam) mapA.height = mapB.height = Math.round(92 * ui.u * dpr); cluKey = ''; drawMap();
    for (const f of resizeFns) f(w, h);
  }

  // ---------- holds: several fingers, several buttons, all at once ----------
  // Fingers are followed with touch events: once a touch starts on a control it stays that control's until it lifts, wherever it goes, and every
  // event lists all fingers on the glass, so a finger the phone takes away and gives back is picked up again. Mouse and pen use pointer events.
  const holds = [], heals = [], byTouch = 'ontouchstart' in window, hold = (node, down, up, move, quiet) => {
    const ids = new Map(); node.classList.add('kd-hit');
    const lift = (id, e, x, y) => { if (ids.delete(id)) up(ids, { pointerId: id, type: e.type === 'touchcancel' ? 'pointercancel' : 'pointerup', clientX: x, clientY: y }); };
    const sweep = e => { if (!ids.size) return; const here = new Set(); for (const t of e.touches) here.add('t' + t.identifier); for (const id of [...ids.keys()]) if (typeof id === 'string' && !here.has(id)) { let x = 0, y = 0; for (const t of e.changedTouches) if ('t' + t.identifier === id) { x = t.clientX; y = t.clientY; } lift(id, e, x, y); } };
    const follow = e => { if (e.cancelable) e.preventDefault(); for (const t of e.targetTouches.length ? e.targetTouches : e.touches) { if (!node.contains(t.target)) continue; const id = 't' + t.identifier, p = toLocal(t.clientX, t.clientY), q = ids.get(id); if (!q) { rect = host.getBoundingClientRect(); ids.set(id, toLocal(t.clientX, t.clientY)); touched(); down(ids, { pointerId: id, type: 'pointerdown' }); } else if (q[0] !== p[0] || q[1] !== p[1]) { ids.set(id, p); move?.(ids, { pointerId: id, type: 'pointermove', from: q }); } } sweep(e); };
    for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) on(node, t, follow, { passive: false }); heals.push(sweep);
    on(node, 'pointerdown', e => { if (e.button > 0 || (byTouch && e.pointerType === 'touch')) return; e.preventDefault(); rect = host.getBoundingClientRect(); try { node.setPointerCapture(e.pointerId); } catch { /* already gone */ } ids.set(e.pointerId, toLocal(e.clientX, e.clientY)); if (!quiet) touched(); down(ids, e); });
    on(node, 'pointermove', e => { const q = ids.get(e.pointerId); if (!q) return; ids.set(e.pointerId, toLocal(e.clientX, e.clientY)); move?.(ids, { pointerId: e.pointerId, type: 'pointermove', from: q }); });
    const end = e => { if (ids.has(e.pointerId)) { ids.delete(e.pointerId); up(ids, e); } }; for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) on(node, t, end);
    holds.push(() => { if (ids.size) { ids.clear(); up(ids, null); } }); return node;
  };
  for (const t of ['touchstart', 'touchend', 'touchcancel']) on(window, t, e => { for (const f of heals) f(e); }, { passive: true, capture: true });
  const letGo = () => { for (const f of holds) f(); keys.clear(); };
  on(stage, 'contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }); on(stage, 'selectstart', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }); on(stage, 'dragstart', e => e.preventDefault()); on(document, 'gesturestart', e => e.preventDefault(), { passive: false });
  on(ctl, 'touchstart', e => e.preventDefault(), { passive: false }); on(stage, 'touchmove', e => { if (ui.rotated || !e.target.closest?.('.kd-body')) e.preventDefault(); }, { passive: false }); // no page scroll, no magnifier
  const touched = () => { if (keysMode) { keysMode = false; stage.classList.remove('keys'); } }; let keysMode = false;
  on(stage, 'pointerdown', e => { if (picker.isConnected && !picker.contains(e.target) && !wxBtn.contains(e.target)) togglePick(false); }, { capture: true });
  on(stage, 'pointerdown', e => { if (e.target === canvas || e.target === stage) touched(); try { window.focus(); } catch { /* not allowed here */ } });

  // ---------- mini wheel ----------
  const f1 = spec.style === 'openwheel'; let liveT = 0, liveK = '', art = null, artKey = null, hub = null, wheelShown = 1e9; const wheelCv = canvasOf(1, 1), wheelEl = el('div', 'kd-wheel kd-ctl' + (spec.cabin.wheel === 'flat' ? ' flat' : '') + (spec.style === 'openwheel' ? ' f1' : ''), wheelCv), whl = { id: null, ang: 0, last: 0, cx: 0, cy: 0, r: 1 };
  const arc = svg('0 0 100 100', '<circle cx="50" cy="50" r="48"/><circle class="a" cx="50" cy="50" r="48" pathLength="360" stroke-dasharray="0 360"/>', 'kd-arc'); wheelEl.append(arc); const arcA = arc.querySelector('.a'); let arcWas = 1e9;
  wheelEl.setAttribute('role', 'slider'); wheelEl.setAttribute('aria-label', 'Steering wheel'); let horn = false;
  const setHorn = v => { if (v !== horn) { horn = v; act(v ? 'horn-on' : 'horn-off'); } };
  hold(wheelEl, (ids, e) => { if (whl.id != null && ids.has(whl.id)) return; const b = boxOf(wheelEl), p = ids.get(e.pointerId); whl.id = e.pointerId; whl.cx = b.x + b.w / 2; whl.cy = b.y + b.h / 2; whl.r = b.w / 2; const x = p[0] - whl.cx, y = p[1] - whl.cy; if (Math.hypot(x, y) < whl.r * .28) setHorn(true); },
    ids => { if (!ids.has(whl.id)) { whl.id = null; setHorn(false); } },
    (ids, e) => { if (e.pointerId !== whl.id) return; const p = ids.get(whl.id), q = e.from, R = whl.r, x = p[0] - whl.cx, y = p[1] - whl.cy, dx = p[0] - q[0], dy = p[1] - q[1], far = Math.hypot(x, y), was = Math.hypot(x - dx, y - dy); if (far > R * .34) setHorn(false);
      let d; if (Math.min(far, was) > R * .45) d = wrap(Math.atan2(y, x) - Math.atan2(y - dy, x - dx)); else { const k = clamp(far / (R * .45), 0, 1); d = (x * dy - y * dx) / (Math.max(far, 1) * R * .45) * k + (1 - k) * dx / (R * .6); } // near the middle there is no angle to follow, so sideways movement turns it
      const lim = settings.wheelTurn * PI / 180; whl.ang = clamp(whl.ang + d, -lim, lim); });
  wheelEl.append(el('i', 'kd-grab'));

  // ---------- pedals ----------
  const pedal = (cls, gas) => { const c = pedalArt(gas), bar = el('i'), fill = el('div', 'kd-fill', bar); try { const u = `url(${c.toDataURL()})`; fill.style.maskImage = fill.style.webkitMaskImage = u; } catch { fill.hidden = true; } const d = el('div', 'kd-ped ' + cls, c, fill); return { el: d, fill: bar, want: 0, v: 0, shown: -1 }; };
  const gas = pedal('kd-gas', true), brk = pedal('kd-brk', false), amt = c => { const i = el('i'), d = el('div', 'kd-amt ' + c, i); d.bar = i; return d; }, amtG = amt('g'), amtB = amt('b'), peds = el('div', 'kd-peds kd-ctl', amtB, amtG, brk.el, gas.el);
  let pb = null, nosSlide = false; const pedRead = ids => { gas.want = brk.want = 0; nosSlide = false; if (!ids.size) return; pb ??= [boxOf(gas.el), boxOf(brk.el), boxOf(nos)]; const split = (pb[0].x + pb[1].x + pb[1].w) / 2; for (const [x, y] of ids.values()) { const n = pb[2]; if (!nos.hidden && Math.hypot(x - n.x - n.w / 2, y - n.y - n.h / 2) < n.w * .72) nosSlide = true; const g = x > split, b = pb[g ? 0 : 1], v = clamp(.12 + 1.25 * (1 - (y - b.y) / b.h), .12, 1), p = g ? gas : brk; p.want = Math.max(p.want, v); } }; // height of the finger on the pedal is how far it is pressed; full by the top third
  hold(peds, ids => { if (ids.size === 1 && gas.v + brk.v < .02) pb = null; pedRead(ids); }, pedRead, pedRead);

  // ---------- starting the car: the key or button stands in for the wheel until the engine runs ----------
  let camNow = settings.camera, engine = starter ? 'off' : 'on', askT = 0; const ign = starter ? createIgnition({ kind: starter, spec, hub: () => (hub ??= newHub()).canvas, hold, boxOf, fire: n => act('ign-' + n), say: t => toast(t) }) : null;
  function newHub() { const h = badgeArt(spec, custom, 128); h.onChange(() => { wheelShown = 1e9; }); return h; }

  // ---------- buttons ----------
  const hot = (cls, label, icon, down, up) => { const b = btn(cls + ' kd-ctl', label, null, icon); hold(b, () => { b.classList.add('on'); down(); }, ids => { if (!ids.size) { b.classList.remove('on'); up?.(); } }); return b; };
  let handHeld = false, nosHeld = false, upQ = false, dnQ = false;
  const hand = hot('kd-round kd-hand', 'Handbrake', ic('hand'), () => { handHeld = true; }, () => { handHeld = false; });
  const nos = hot('kd-round kd-nos', 'Nitro', svg('0 0 24 24', ICON.nos, 'ico'), () => { nosHeld = true; }, () => { nosHeld = false; });
  const ring = svg('0 0 64 64', '<circle cx="32" cy="32" r="29.500" stroke="#ffffff30" stroke-width="4"/><circle cx="32" cy="32" r="29.500" stroke-width="4.500" pathLength="100" stroke-dasharray="100 100" stroke-linecap="butt"/>', 'ring'); nos.prepend(ring); const ringArc = ring.lastChild;
  const PAD = (id, m) => svg('0 0 50 100', `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e9ebee"/><stop offset=".35" stop-color="#9ba0a6"/><stop offset=".55" stop-color="#d5d8dc"/><stop offset="1" stop-color="#6b7077"/></linearGradient></defs><g ${m ? 'transform="matrix(-1 0 0 1 50 0)"' : ''}><path d="M12 6C8 24 4 38 4 56s3 28 8 36c2 4 6 5 11 5h15c5 0 8-3 8-8V13c0-6-3-9-9-10L20 1c-4-.6-7 1-8 5Z" fill="#17181b"/><path d="M14.500 9C11 26 7 40 7 56s3 26 7.500 33.500C16 93 19 94 23 94h15c3.500 0 5-2 5-5V13c0-4-2-6-6-6.700L20.500 4c-3-.5-5.300 1.500-6 5Z" fill="url(#${id})"/><path d="M14.500 9C11 26 7 40 7 56s3 26 7.500 33.500" stroke="#fff" stroke-opacity=".7" stroke-width="1.200"/></g><path d="M17 50h16${m ? 'M25 42v16' : ''}" stroke="#1d1012" stroke-width="5" stroke-linecap="butt"/>`);
  const pDn = hot('kd-pad kd-dn', 'Gear down', PAD('kdp1', 0), () => { dnQ = true; }), pUp = hot('kd-pad kd-up', 'Gear up', PAD('kdp2', 1), () => { upQ = true; });
  const recentre = hot('kd-round kd-recentre', 'Recentre steering', ic('centre'), () => { tilt.zero(); toast('Steering centred.'); }); recentre.style.cssText = 'width:46px;height:46px'; recentre.querySelector('svg').style.cssText = 'width:26px;height:26px';
  const tap = (cls, label, icon, fn) => { const b = btn(cls, label, null, ...[].concat(icon)); let inside = null; hold(b, (ids, e) => { inside = e.pointerId; b.classList.add('on'); }, (ids, e) => { b.classList.remove('on'); if (e?.type === 'pointerup' && inside === e.pointerId) { const r = b.getBoundingClientRect(); if (e.clientX > r.left - 12 && e.clientX < r.right + 12 && e.clientY > r.top - 12 && e.clientY < r.bottom + 12) fn(); } if (e) inside = null; }); on(b, 'keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn(); } }); return b; };
  const wxTime = el('span', 'kd-num'), wxBtn = tap('kd-round kd-wx', 'Weather and time', [wx('clear'), wxTime], () => togglePick());
  const camera = () => { const was = settings.camera; act('camera'); if (settings.camera === was && !onAction) set({ camera: CAMERAS[(CAMERAS.indexOf(was) + 1) % CAMERAS.length] }); toast(C_NAME[settings.camera] + ' view'); };
  const topbar = el('div', 'kd-top', wxBtn, tap('kd-round', 'Change camera', ic('camera'), camera), tap('kd-round', 'X-ray view: springs, loads and grip', ic('xray'), () => act('xray')), tap('kd-round', 'Put the car back on the road', ic('reset'), () => act('reset')), tap('kd-round', 'Pause', ic('pause'), () => act('pause')));
  // drag anywhere that isn't a control to look around, pinch to move the camera in and out, double tap to face forward
  const look = ui.look = { yaw: 0, pitch: 0, zoom: 1, held: false, idle: 9, moved: 0, last: 0 }, lookEl = el('div', 'kd-look');
  const spin = (dx, dy) => { const k = (camNow === 'cockpit' || camNow === 'hood' ? 3.6 : 5.6) / Math.max(ui.width, 1); look.moved += Math.abs(dx) + Math.abs(dy); if (onLook?.(dx, dy)) return; look.yaw += dx * k; look.pitch += dy * k * .8; look.idle = 0; }, span = ids => { const [a, b] = [...ids.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; }; let gap = 0;
  hold(lookEl, ids => { look.held = true; look.moved = 0; look.idle = 0; if (ids.size === 2) gap = span(ids); }, ids => { if (ids.size === 1) gap = 0; if (ids.size) return; look.held = false; look.idle = 0; const t = performance.now(); if (look.moved < 8) { if (t - look.last < 340) look.home = true; look.last = t; } },
    (ids, e) => { const p = ids.get(e.pointerId); if (ids.size === 1) spin(p[0] - e.from[0], p[1] - e.from[1]); else if (ids.size === 2) { const g = span(ids); if (gap) look.zoom = clamp(look.zoom * gap / g, .55, 2.4); gap = g; look.moved += 9; look.idle = 0; } }, true);
  on(stage, 'wheel', e => { if (mode !== 'drive' || !gate.passed || e.target !== lookEl) return; e.preventDefault(); look.zoom = clamp(look.zoom * Math.exp(e.deltaY * .0012), .55, 2.4); look.idle = 0; }, { passive: false }); hud.prepend(lookEl);
  if (ign) { stage.classList.add('ign'); ign.size(Math.round(158 * 2.2)); }
  ctl.append(wheelEl, ...(ign ? [ign.el] : []), peds, hand, nos, pDn, pUp, recentre, topbar);

  // ---------- HUD ----------
  const mapA = canvasOf(1, 1), mapB = canvasOf(1, 1), clu = canvasOf(1, 1), pos = el('div', 'kd-pos kd-num'), lt = el('div', 'kd-lt kd-num'), lbest = el('span'), ldl = el('span', 'kd-dl'), lb = el('div', 'kd-lb kd-num', lbest, ldl);
  const lamp = (t, c) => { const s = el('span', 'kd-num ' + (c || ''), t); s.lit = false; return s; }, L = { abs: lamp('ABS'), tc: lamp('Traction'), esc: lamp('Stability'), hand: lamp('Handbrake', 'r'), off: lamp('Help off') }, lamps = el('div', 'kd-lamps', Object.values(L));
  hud.append(el('div', 'kd-shade'), el('div', 'kd-map', mapA, mapB), pos, el('div', 'kd-laps', lt, lb), el('div', 'kd-clu', clu), lamps);
  const text = (n, t) => { if (n.txt !== t) { n.txt = t; n.textContent = t; } }, light = (n, v) => { if (n.lit !== v) { n.lit = v; n.classList.toggle('on', v); } };
  let mini = null, mp = null, cluKey = '', cluT = 1, hudT = 0, mapT = 1, wxShown = '';
  function setTrack(t) { track = t; mini = null; const a = t?.mini; if (a?.length > 7) { const n = a.length / 2, k = Math.max(1, Math.floor(n / 260)); mini = []; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < n; i += k) { const x = a[i * 2], z = a[i * 2 + 1]; mini.push(x, z); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } mini.box = [x0, x1, z0, z1]; } trace.reset(); drawMap(); }
  function drawMap() {
    const g = mapA.getContext('2d'), w = mapA.width, h = mapA.height; g.clearRect(0, 0, w, h); mapB.getContext('2d').clearRect(0, 0, w, h); mp = null; if (!mini || w < 4) return;
    const [x0, x1, z0, z1] = mini.box, m = w * .075, k = Math.min((w - 2 * m) / (x1 - x0 || 1), (h - 2 * m) / (z1 - z0 || 1)), ox = w / 2 - (x0 + x1) / 2 * k, oy = h / 2 - (z0 + z1) / 2 * k; mp = { k, ox, oy }; // seen from above: +X to the right, +Z down
    const path = () => { g.beginPath(); for (let i = 0; i < mini.length; i += 2) g.lineTo(mini[i] * k + ox, mini[i + 1] * k + oy); g.closePath(); }; g.lineJoin = 'round'; g.save(); g.shadowColor = '#000a'; g.shadowBlur = w * .05; g.shadowOffsetY = w * .014; path(); g.strokeStyle = '#0c1119'; g.lineWidth = w * .078; g.stroke(); g.restore(); path(); g.strokeStyle = '#dfe7f1'; g.lineWidth = w * .05; g.stroke(); path(); g.strokeStyle = '#46546a'; g.lineWidth = w * .032; g.stroke();
    const dx = mini[2] - mini[0], dz = mini[3] - mini[1], q = Math.hypot(dx, dz) || 1, c = w * .02; g.save(); g.translate(mini[0] * k + ox, mini[1] * k + oy); g.rotate(Math.atan2(dz, dx)); for (let u = 0; u < 2; u++) for (let v = -2; v < 2; v++) { g.fillStyle = (u + v) & 1 ? '#fff' : '#0c1119'; g.fillRect((u - 1) * c, v * c, c, c); } g.restore();
  }
  function drawDots(s, near, traffic) {
    if (!mp) return; const g = mapB.getContext('2d'), w = mapB.width, { k, ox, oy } = mp; g.clearRect(0, 0, w, mapB.height);
    if (near) { const n = Math.floor(clamp(near.s / track.length, 0, 1) * (mini.length / 2 - 1)) + 1; g.beginPath(); for (let i = 0; i < n; i++) g.lineTo(mini[i * 2] * k + ox, mini[i * 2 + 1] * k + oy); g.lineTo(s.x * k + ox, s.z * k + oy); g.strokeStyle = '#ff2f4c'; g.lineWidth = w * .034; g.lineJoin = g.lineCap = 'round'; g.stroke(); }
    if (traffic) { g.fillStyle = '#ffd257'; for (let i = 0; i < traffic.length && i < 60; i++) { const t = traffic[i]; g.beginPath(); g.arc(t.x * k + ox, t.z * k + oy, w * .019, 0, 7); g.fill(); } }
    const r = w * .068, sx = Math.sin(s.yaw), sz = Math.cos(s.yaw), x = s.x * k + ox, y = s.z * k + oy; g.beginPath(); g.moveTo(x + sx * r, y + sz * r); g.lineTo(x - sx * r * .75 + sz * r * .7, y - sz * r * .75 - sx * r * .7); g.lineTo(x - sx * r * .35, y - sz * r * .35); g.lineTo(x - sx * r * .75 - sz * r * .7, y - sz * r * .75 + sx * r * .7); g.closePath(); g.fillStyle = '#fff'; g.strokeStyle = '#0c1119'; g.lineWidth = w * .03; g.lineJoin = 'round'; g.stroke(); g.fill();
  }
  // lap reference: the time at each 1/128 of the best lap
  const trace = { cur: new Float32Array(129), best: new Float32Array(129), has: false, i: -1, n: -1, d: null, reset() { this.has = false; this.i = this.n = -1; this.d = null; this.cur.fill(0); }, step(near, lap) { const n = lap.n ?? lap.count ?? 0; if (n !== this.n) { if (this.n >= 0 && n > this.n && lap.last && lap.last === lap.best) { this.best.set(this.cur); this.has = true; } this.n = n; this.cur.fill(0); this.i = -1; } if (!lap.time || lap.started === false) { this.d = null; return; } const i = Math.floor(clamp(near.s / track.length, 0, .9999) * 128); if (i !== this.i) { this.i = i; this.cur[i] = lap.time; this.d = this.has && this.best[i] ? lap.time - this.best[i] : null; } } };
  const ev = spec.engine.type === 'ev', blown = spec.engine.asp !== 'na', red = spec.engine.redline;
  function drawCluster(s, t) {
    const v = Math.round(Math.abs(s.speed) * (settings.units === 'mph' ? 2.23694 : 3.6)), rev = ev ? clamp(Math.abs(s.load ?? input.throttle), 0, 1) : clamp(s.rpm / red, 0, 1.05), N = 46, lit = Math.round(rev * N), hot = !ev && rev > .965 && (still || (t * 14 | 0) % 2 === 0), gear = s.gear === 'R' || s.gear < 0 ? 'R' : s.gear === 0 || s.gear === 'N' ? 'N' : ev && spec.drive.gears < 2 ? 'D' : String(s.gear), bo = blown ? Math.round(clamp(s.boost || 0, 0, 1) * 40) : 0, ni = Math.round(clamp(s.nitro ?? 1, 0, 1) * 40), shift = settings.gears === 'manual' && !ev && rev > .9;
    const key = v + '|' + lit + hot + gear + bo + '|' + ni + shift + settings.units + settings.nitro + custom.nitroColor; if (key === cluKey) return; cluKey = key;
    const g = clu.getContext('2d'), k = clu.width / 270; g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, 270, 92);
    g.beginPath(); g.moveTo(14, 90); g.quadraticCurveTo(6, 88, 7, 78); g.lineTo(13, 34); g.quadraticCurveTo(15, 25, 24, 22); g.quadraticCurveTo(135, -8, 246, 22); g.quadraticCurveTo(255, 25, 257, 34); g.lineTo(263, 78); g.quadraticCurveTo(264, 88, 256, 90); g.closePath(); g.fillStyle = '#1d10128c'; g.fill();
    const R = 380, cy = 392; for (let i = 0; i < N; i++) { const f = i / (N - 1), a = (f - .5) * .58, c = Math.sin(a), d = -Math.cos(a), h = 6 + 7 * f, over = f > .9 && !ev; g.beginPath(); g.moveTo(135 + c * R, cy + d * R); g.lineTo(135 + c * (R - h), cy + d * (R - h)); g.lineWidth = 3.200; g.strokeStyle = i < lit ? hot || over ? '#ff3049' : '#fff' : over ? '#ff304955' : '#ffffff38'; g.stroke(); }
    g.textAlign = 'center'; g.fillStyle = '#ffffffc0'; if (!ev) { g.font = `600 11px ${FONT}`; const K = red / 1000, st = K > 10 ? 2 : 1; for (let q = 0; q <= K; q += st) { const a = (q / K - .5) * .58; g.fillText(q, 135 + Math.sin(a) * (R - 24), cy - Math.cos(a) * (R - 24)); } }
    g.fillStyle = '#fff'; g.font = `700 44px ${FONT}`; g.fillText(v, 135, 74); g.font = `600 13px ${FONT}`; g.fillStyle = '#ffffffd8'; g.fillText(settings.units === 'mph' ? 'mph' : 'km/h', 135, 86);
    g.font = `800 31px ${FONT}`; g.fillStyle = shift || hot ? '#ff3049' : '#fff'; g.fillText(gear, 48, 71); g.font = `600 13px ${FONT}`; g.fillStyle = '#ffffffd8'; g.fillText(shift ? 'Shift' : settings.gears === 'manual' ? 'Manual' : 'Auto', 48, 86);
    const bar = (y, name, q, col) => { g.textAlign = 'left'; g.font = `600 12px ${FONT}`; g.fillStyle = '#ffffffc8'; g.fillText(name, 194, y); g.fillStyle = '#ffffff38'; g.fillRect(194, y + 3, 52, 5); g.fillStyle = col; g.fillRect(194, y + 3, 52 * q / 40, 5); };
    if (blown) bar(settings.nitro ? 59 : 70, 'Boost', bo, '#fff'); if (settings.nitro) bar(blown ? 78 : 70, 'Nitro', ni, custom.nitroColor);
  }
  // ---------- free roam: round map, road sign, destination, full map ----------
  let roam = false, worldRef = null, worldMap = null, dest = null, vmax = 0, odo = 0;
  const road = el('b'), limit = el('span', 'kd-limit kd-num'), roadBox = el('div', 'kd-road', limit, road), navArrow = el('i'), navText = el('b'), navSub = el('span'), navLeft = el('small'), navBox = el('div', 'kd-nav kd-num', navArrow, navText, navSub, navLeft), mapHit = btn('kd-mapbtn kd-hit kd-ctl2', 'Open the map', () => openMap(), el('span'));
  roadBox.hidden = navBox.hidden = mapHit.hidden = true; hud.append(roadBox, navBox, mapHit);
  const km = d => d < 950 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1) + ' km';
  function setWorld(w) {
    worldRef = w; roam = !!(w?.open && w?.map?.paint); worldMap = roam ? w.map : null; dest = way = null; mapK = vmax = odo = 0; stage.classList.toggle('roam', roam); roadBox.hidden = mapHit.hidden = !roam; navBox.hidden = true;
    made.pause?.remove(); delete made.pause; const st = made.start; if (st) { const was = st.classList.contains('on'); st.remove(); delete made.start; if (was) open('start'); }
    layout(true); if (!roam && w?.track) setTrack(w.track);
  }
  let way = null, wayT = 0, turnKey = ''; const NAV = { on: 'M12 21V5M5 11l7-7 7 7', right: 'M7 21V12a3 3 0 0 1 3-3h9M14 4l5 5-5 5', left: 'M17 21V12a3 3 0 0 0-3-3H5M10 4L5 9l5 5', back: 'M7 21V10a5 5 0 0 1 10 0v7M13 13l4 4 4-4', end: 'M7 21V4h11l-3 4 3 4H7' };
  const findWay = s => { way = dest ? worldMap.route(s.x, s.z, s.yaw, dest.x, dest.z) : null; wayT = 0; };
  let mapK = 0; // pixels a metre, eased so the map breathes with speed
  function drawRoam(s, traffic) {
    const g = mapA.getContext('2d'), z = mapA.width, R = z / 2, r = R * .885, cy = R + r * .3; if (z < 4) return; const m = worldMap, want = r * 1.3 / (165 + clamp(Math.abs(s.speed) * 5, 0, 260)); mapK = mapK ? mapK + (want - mapK) * .06 : want; const k = mapK, a = s.yaw - PI, c = Math.cos(a), sn = Math.sin(a);
    const to = (x, y) => { const dx = (x - s.x) * k, dy = (y - s.z) * k; return [R + dx * c - dy * sn, cy + dx * sn + dy * c]; }, reach = r * 1.35 / k;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, z, z); g.save(); g.beginPath(); g.arc(R, R, r, 0, 7); g.clip(); g.fillStyle = '#0d2a44'; g.fillRect(0, 0, z, z); m.paint(g, { x: s.x, z: s.z, k, rot: a, cx: R, cy, reach });
    if (way) m.drawRoute(g, way, to, Math.max(z * .03, 8 * k));
    const beam = g.createRadialGradient(R, cy, 0, R, cy, r * .62); beam.addColorStop(0, '#ffffff66'); beam.addColorStop(1, '#ffffff00'); g.fillStyle = beam; g.beginPath(); g.moveTo(R, cy); g.arc(R, cy, r * .62, -PI / 2 - .42, -PI / 2 + .42); g.fill();
    const cw = Math.max(z * .022, 2.6 * k), cl = Math.max(z * .04, 5.4 * k); g.fillStyle = '#ffd257'; g.strokeStyle = '#0d141f'; g.lineWidth = z * .007; for (const t of traffic || []) { const [x, y] = to(t.x, t.z); if (Math.hypot(x - R, y - R) > r + cl) continue; g.save(); g.translate(x, y); g.rotate(a + PI - (t.yaw || 0)); g.beginPath(); g.rect(-cw / 2, -cl / 2, cw, cl); g.fill(); g.stroke(); g.restore(); }
    g.font = `700 ${z * .078}px ${FONT}`; g.textAlign = 'center'; g.lineWidth = z * .022; g.lineJoin = 'round'; g.strokeStyle = '#0d141fe6'; for (const p of m.places || []) { const [x, y] = to(p.x, p.z), d = Math.hypot(x - R, y - R); if (d > r * .8 || Math.hypot(x - R, y - cy) < z * .12) continue; const q = z * .024; g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x, y - q); g.lineTo(x + q, y); g.lineTo(x, y + q); g.lineTo(x - q, y); g.closePath(); g.stroke(); g.fill(); g.strokeText(p.name, x, y - z * .04); g.fillText(p.name, x, y - z * .04); }
    const vg = g.createRadialGradient(R, R, r * .72, R, R, r); vg.addColorStop(0, '#060a1000'); vg.addColorStop(1, '#060a10b8'); g.fillStyle = vg; g.fillRect(0, 0, z, z); g.restore();
    // the car
    const q = z * .068; g.fillStyle = '#ff2f4c'; g.strokeStyle = '#fff'; g.lineWidth = z * .02; g.lineJoin = 'round'; g.beginPath(); g.moveTo(R, cy - q * 1.15); g.lineTo(R + q * .78, cy + q * .8); g.lineTo(R, cy + q * .38); g.lineTo(R - q * .78, cy + q * .8); g.closePath(); g.stroke(); g.fill();
    // the rim: a dark bezel with compass marks, the letter for north, and the destination when it is off the map
    const rm = (R + r) / 2; g.strokeStyle = '#0c1119f0'; g.lineWidth = R - r; g.beginPath(); g.arc(R, R, rm - .5, 0, 7); g.stroke(); g.strokeStyle = '#ffffff4d'; g.lineWidth = z * .006; g.beginPath(); g.arc(R, R, r, 0, 7); g.stroke();
    for (let i = 0; i < 24; i++) { if (!i) continue; const b = a + i * PI / 12, big = i % 6 === 0, x = Math.sin(b), y = -Math.cos(b), l = big ? .36 : .2; g.strokeStyle = big ? '#fff' : '#ffffff66'; g.lineWidth = z * (big ? .012 : .007); g.beginPath(); g.moveTo(R + x * (rm - (R - r) * l), R + y * (rm - (R - r) * l)); g.lineTo(R + x * (rm + (R - r) * l), R + y * (rm + (R - r) * l)); g.stroke(); }
    g.fillStyle = '#ff4a63'; g.font = `800 ${z * .072}px ${FONT}`; g.textBaseline = 'middle'; g.save(); g.translate(R + Math.sin(a) * rm, R - Math.cos(a) * rm); g.rotate(a); g.fillText('N', 0, z * .004); g.restore(); g.textBaseline = 'alphabetic';
    if (dest) { let [x, y] = to(dest.x, dest.z); const d = Math.hypot(x - R, y - R), out = d > r * .94; if (out) { x = R + (x - R) / d * rm; y = R + (y - R) / d * rm; } g.fillStyle = '#ff2f4c'; g.strokeStyle = '#fff'; g.lineWidth = z * .014; g.beginPath(); g.arc(x, y, z * (out ? .034 : .044), 0, 7); g.fill(); g.stroke(); if (!out) { g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, z * .014, 0, 7); g.fill(); } }
  }
  function roamTick(s, near, traffic) {
    const r = near?.road || worldMap.roadAt?.(s.x, s.z); text(road, r?.name || 'Off road'); limit.hidden = !r?.limit; if (r?.limit) { const mph = settings.units === 'mph'; text(limit, String(mph ? Math.round(r.limit * .6214 / 5) * 5 : r.limit)); limit.classList.toggle('over', Math.abs(s.speed) * 3.6 > r.limit + 4); }
    navBox.hidden = !dest; if (!dest) return; if (Math.hypot(dest.x - s.x, dest.z - s.z) < 25 || way && way.len - way.at < 12 && way.off < 20) { toast('You have arrived' + (dest.name ? ' at ' + dest.name : '') + '.', 3); dest = way = null; navBox.hidden = true; return; }
    wayT += .066; if (!way) { if (wayT > 1) findWay(s); } else { worldMap.follow(way, s.x, s.z, s.yaw); if (way.off > 38 && wayT > 2) findWay(s); }
    const ah = way ? Math.min(way.X.length - 1, way.i + 3) : 0, ax = way ? way.X[ah] - s.x : 0, az = way ? way.Z[ah] - s.z : 0, wrong = way && way.off < 25 && ax * Math.sin(s.yaw) + az * Math.cos(s.yaw) < -.6 * Math.hypot(ax, az), left = way ? way.len - way.at : Math.hypot(dest.x - s.x, dest.z - s.z), t = way?.turns.find(q => q.s > way.at + 4), gap = t ? t.s - way.at : left, kind = !way ? 'on' : wrong ? 'back' : t ? gap > 700 ? 'on' : Math.abs(t.a) > 2.6 ? 'back' : t.a > 0 ? 'right' : 'left' : left < 250 ? 'end' : 'on';
    if (kind !== turnKey) { turnKey = kind; navArrow.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="${NAV[kind]}"/></svg>`; } navBox.classList.toggle('soon', !!t && gap < 90);
    text(navText, wrong ? 'Turn around' : km(Math.max(0, gap))); text(navSub, wrong ? near?.road?.name || 'When it is clear' : t ? gap > 700 ? 'Carry on' : t.name || 'Turn' : dest.name || 'Destination'); text(navLeft, km(Math.max(0, left)) + ' left');
  }
  function openMap() { if (!roam) return; act('pause'); show('map'); }
  const atlas = (() => {
    const cv = canvasOf(1, 1), title = el('h3'), sub = el('p'), setB = btn('kd-btn', 'Set destination', () => { if (!sel) return; dest = sel; if (state?.s) findWay(state.s); toast(way ? 'Route set.' : 'Destination set.'); resume(); }), goB = btn('kd-btn pri', 'Travel here', () => { if (!sel) return; const p = { x: sel.x, z: sel.z }; dest = way = null; onAction?.('teleport', p); resume(); }), clr = btn('kd-btn', 'Clear destination', () => { dest = sel = way = null; info(); draw(); });
    const card = el('div', 'kd-acard', title, sub, el('div', 'row', setB, goB, clr)), root = el('div', 'kd-atlas kd-hit', cv, el('div', 'kd-ahead', btn('kd-back', 'Close the map', () => resume(), ic('back')), el('h2', '', 'Map')), card);
    let v = { x: 0, z: 0, k: 1 }, sel = null, selWay = null, fit = 1, moved = 0, pinch = 0; const pts = new Map(); root.hidden = true; stage.append(root);
    const scr = (x, z) => [(x - v.x) * v.k + ui.width / 2, (z - v.z) * v.k + ui.height / 2];
    function info() { const s = state?.s, t = sel || dest; card.classList.toggle('on', !!t); if (!t) return; text(title, t.name || 'Marked spot'); text(sub, s ? selWay || !sel && way ? km(sel ? selWay.len : way.len - way.at) + ' by road' : km(Math.hypot(t.x - s.x, t.z - s.z)) + ' from you' : ''); setB.hidden = goB.hidden = !sel; clr.hidden = !dest; }
    function draw() {
      if (root.hidden || !worldMap) return; const m = worldMap, d = Math.min(devicePixelRatio || 1, 2), w = ui.width, h = ui.height; if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
      const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#0d2a44'; g.fillRect(0, 0, w, h); const vis = m.paint(g, { x: v.x, z: v.z, k: v.k, cx: w / 2, cy: h / 2, reach: Math.max(w, h) / 2 / v.k + 20 });
      const s = state?.s, r = sel && s ? selWay : dest ? way : null; if (r) m.drawRoute(g, r, scr, 5); m.names(g, vis, scr, v.k, `600 12px ${FONT}`, w, h);
      g.textAlign = 'left'; g.lineJoin = 'round'; for (const p of m.places || []) { const [x, y] = scr(p.x, p.z), on2 = sel?.name === p.name; g.fillStyle = on2 ? '#fff' : '#cf1f35'; g.strokeStyle = '#14080a'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y - 9); g.lineTo(x + 7, y); g.lineTo(x, y + 9); g.lineTo(x - 7, y); g.closePath(); g.stroke(); g.fill(); g.font = `700 16px ${FONT}`; g.lineWidth = 4; g.strokeStyle = '#14080ad0'; g.strokeText(p.name, x + 11, y + 5); g.fillStyle = '#fff'; g.fillText(p.name, x + 11, y + 5); }
      const flag = sel || dest; if (flag) { const [x, y] = scr(flag.x, flag.z); g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 14, 0, 7); g.stroke(); }
      if (s) { const [x, y] = scr(s.x, s.z); g.save(); g.translate(x, y); g.rotate(PI - s.yaw); g.fillStyle = '#fff'; g.strokeStyle = '#cf1f35'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.stroke(); g.fill(); g.restore(); }
    }
    const zoom = (f, x, y) => { const k = clamp(v.k * f, fit, fit * 14), wx2 = v.x + (x - ui.width / 2) / v.k, wz = v.z + (y - ui.height / 2) / v.k; v.x = wx2 - (x - ui.width / 2) / k; v.z = wz - (y - ui.height / 2) / k; v.k = k; };
    const at = e => toLocal(e.clientX, e.clientY);
    on(cv, 'pointerdown', e => { e.preventDefault(); rect = host.getBoundingClientRect(); try { cv.setPointerCapture(e.pointerId); } catch { /* gone */ } if (!pts.size) moved = 0; else moved = 99; pts.set(e.pointerId, at(e)); pinch = 0; });
    on(cv, 'pointermove', e => { const was = pts.get(e.pointerId); if (!was) return; const p = at(e); pts.set(e.pointerId, p); if (pts.size === 1) { moved += Math.abs(p[0] - was[0]) + Math.abs(p[1] - was[1]); v.x -= (p[0] - was[0]) / v.k; v.z -= (p[1] - was[1]) / v.k; } else { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; } draw(); });
    on(cv, 'pointerup', e => { if (!pts.delete(e.pointerId) || pts.size || moved > 10) return; const [x, y] = at(e); let best = null, bd = 26; for (const p of worldMap?.places || []) { const q = scr(p.x, p.z), d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = p; } } sel = best ? { x: best.x, z: best.z, name: best.name } : { x: v.x + (x - ui.width / 2) / v.k, z: v.z + (y - ui.height / 2) / v.k }; const q = state?.s; selWay = q ? worldMap.route(q.x, q.z, q.yaw, sel.x, sel.z) : null; info(); draw(); });
    on(cv, 'pointercancel', e => pts.delete(e.pointerId)); on(cv, 'wheel', e => { e.preventDefault(); const p = at(e); zoom(Math.exp(-e.deltaY * .0015), p[0], p[1]); draw(); }, { passive: false });
    return { draw, zoom, get view() { return v; }, open(yes) { root.hidden = !yes || !roam; pts.clear(); if (root.hidden) return; sel = selWay = null; fit = Math.max(ui.width, ui.height) / worldMap.size; const s = state?.s; v = { x: s?.x ?? 0, z: s?.z ?? 0, k: fit * 3 }; info(); draw(); } };
  })();
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches;

  // ---------- keyboard and gamepad ----------
  const keys = new Set(), KEY = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'g', KeyW: 'g', ArrowDown: 'b', KeyS: 'b', Space: 'h', ShiftLeft: 'n', ShiftRight: 'n' }; let kSteer = 0, padUsed = 0, padWas = 0;
  const useKeys = () => { if (!keysMode) { keysMode = true; stage.classList.add('keys'); } };
  on(window, 'keydown', e => {
    if (e.target?.tagName === 'INPUT') { if (e.code === 'Enter' || e.code === 'Escape') e.target.blur(); return; } if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape' || e.code === 'KeyP') { if (!e.repeat) back(); e.preventDefault(); return; }
    if (mode !== 'drive' || !gate.passed) { if (mode === 'drive' && e.code === 'Enter' && !e.target?.closest?.('button')) begin(); return; }
    if (e.code === 'Enter' && ign && !ign.gone) { ign.go(); useKeys(); e.preventDefault(); return; }
    const k = KEY[e.code]; if (k) { keys.add(e.code); useKeys(); e.preventDefault(); return; } if (e.repeat) return;
    if (e.code === 'KeyQ') dnQ = true; else if (e.code === 'KeyE') upQ = true; else if (e.code === 'KeyC') camera(); else if (e.code === 'KeyM' && roam) openMap(); else if (e.code === 'KeyR') act('reset'); else if (e.code === 'KeyH') setHorn(true); else return; useKeys();
  });
  on(window, 'keyup', e => { keys.delete(e.code); if (e.code === 'KeyH') setHorn(false); }); on(window, 'blur', letGo); on(document, 'visibilitychange', () => { if (document.hidden) letGo(); });
  const held = k => { for (const c of keys) if (KEY[c] === k) return 1; return 0; };
  const resume = () => { if (settings.steer === 'tilt' && !tilt.on) startTilt(); act('resume'); };      // a saved choice still needs its tap
  const back = () => { if (picker.isConnected) togglePick(false); else if (mode === 'drive') act(gate.passed ? 'pause' : 'exit'); else if (mode === 'pause') resume(); else if (mode === 'map') resume(); else if (mode === 'garage') act('garage-close'); else if (mode === 'settings') act('panel-close'); };
  const pad = { steer: 0, g: 0, b: 0, h: 0, n: 0, lx: 0, ly: 0 };
  function readPad() {
    pad.steer = pad.g = pad.b = pad.h = pad.n = pad.lx = pad.ly = 0; let p = null; try { for (const q of navigator.getGamepads?.() || []) if (q?.connected) { p = q; break; } } catch { return; } if (!p) return;
    const b = i => p.buttons[i]?.value || 0, x = p.axes[0] || 0, dz = .09, m = Math.max(0, Math.abs(x) - dz) / (1 - dz), dp = b(15) - b(14); pad.steer = dp || Math.sign(x) * m * (.45 + .55 * m); pad.g = b(7); pad.b = b(6); pad.lx = Math.abs(p.axes[2] || 0) > .12 ? p.axes[2] : 0; pad.ly = Math.abs(p.axes[3] || 0) > .12 ? p.axes[3] : 0; pad.n = b(0); pad.h = b(1); let bits = 0; for (const [i, n] of [[5, 1], [4, 2], [3, 4], [9, 8], [8, 16]]) if (b(i) > .5) bits |= n; const hit = bits & ~padWas; padWas = bits;
    if (pad.steer || pad.g > .05 || pad.b > .05 || hit) { padUsed = 1; useKeys(); } if (hit & 8) back(); if (mode !== 'drive' || !gate.passed) return; if (ign && !ign.gone && (pad.n > .5 || hit)) { ign.go(); return; } if (hit & 1) upQ = true; if (hit & 2) dnQ = true; if (hit & 4) camera(); if (hit & 16) act('reset');
  }

  // ---------- phone turning ----------
  // accelerationIncludingGravity points up on Android and down on iOS, so only the angle from the neutral vector is used: that angle is the
  // same for both. Sensor axes are fixed to the phone, so it is the same for every screen orientation too: the axes never need swapping, only the neutral.
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
  let perms = null, permState = null; if (window.claude?.use) Promise.resolve().then(() => window.claude.use('permissions')).then(async p => { perms = p; try { permState = await p?.state?.('motion'); } catch { /* older viewer */ } }).catch(() => { });
  const tilt = {
    on: false, seen: 0, x: 0, y: 0, nx: 0, ny: 0, has: false, warm: 0, ang: 0, last: 0, flipT: 0, flat: false, onEvent: null,
    zero() { if (this.seen) { this.nx = this.x; this.ny = this.y; this.has = true; this.ang = 0; } else this.has = false; this.warm = 0; },
    event(e) {
      const a = e.accelerationIncludingGravity; if (!a || a.x == null || a.y == null) return; const now = performance.now(), dt = clamp((now - this.last) / 1000 || .016, .001, .1); this.last = now;
      if (!this.seen++) { this.x = a.x; this.y = a.y; this.onEvent?.(); }
      const m = Math.hypot(a.x, a.y), g = Math.hypot(m, a.z || 0) || 9.81; this.flat = m < g * .24; if (this.flat) return;     // nearly flat on a table or lap: no usable direction, so keep the last angle
      const tau = (.025 + .2 * settings.steerFilter) * (m < g * .4 ? 2 : 1), k = 1 - Math.exp(-dt / tau); this.x += (a.x - this.x) * k; this.y += (a.y - this.y) * k;
      if (!this.has) { this.warm += dt; if (this.warm < .2) return; this.nx = this.x; this.ny = this.y; this.has = true; this.ang = 0; return; }
      // turning the phone clockwise turns the world's "up" anticlockwise in the phone's own axes (x right, y to the top edge)
      const raw = Math.atan2(this.nx * this.y - this.ny * this.x, this.nx * this.x + this.ny * this.y); this.ang += wrap(raw - this.ang); this.ang = clamp(this.ang, -PI, PI);
      if (ui.rotated) { const up = this.x / g * (ios ? -1 : 1), wrong = up * Math.sign(ui.rotated) < -.6; this.flipT = wrong ? this.flipT + dt : 0; if (this.flipT > .7) { this.flipT = 0; flip = !flip; layout(true); this.has = false; this.warm = 0; } }
    },
    steer() { if (!this.has) return 0; const d = this.ang * 180 / PI, z = Math.max(0, Math.abs(d) - .8) * Math.sign(d); return clamp(z / settings.tiltRange, -1, 1); },
  };
  const motion = e => tilt.event(e), listen = () => { if (!tilt.on) { tilt.on = true; tilt.seen = 0; tilt.has = false; tilt.warm = 0; window.addEventListener('devicemotion', motion); } }, unlisten = () => { tilt.on = false; window.removeEventListener('devicemotion', motion); };
  const waitEvent = () => new Promise(r => { if (tilt.seen) return r(true); const t = setTimeout(() => { tilt.onEvent = null; r(false); }, 1000); tilt.onEvent = () => { clearTimeout(t); tilt.onEvent = null; r(true); }; });
  const noTilt = m => { unlisten(); if (settings.steer !== 'wheel') set({ steer: 'wheel' }); toast(m || NO_TILT, 4); refresh(); return false; };
  let asking = false;
  async function startTilt() {     // always from a tap
    if (tilt.on && tilt.seen) return true; if (asking) return false; asking = true;
    try {
      if (perms && permState !== 'granted') { if (permState === 'unavailable') return noTilt(); act('motion-pending'); let ok; try { ok = await perms.request(['motion']); } catch { ok = false; } act('motion-done'); try { permState = await perms.state?.('motion'); } catch { /* fine */ } if (ok === false || permState === 'denied') return noTilt('Phone turning is turned off for this page. Using the wheel for now.'); }
      const D = window.DeviceMotionEvent; if (!D) return noTilt();
      if (D.requestPermission) { let r; try { r = await D.requestPermission(); } catch (e) { r = /gesture|activation/i.test(e?.message || '') ? 'again' : 'no'; } if (r === 'again') { toast('Tap "Turn the phone" once more to allow it.', 4); return false; } if (r === 'denied') return noTilt('Phone turning was not allowed. Using the wheel for now.'); }      // any other refusal: listen anyway, and let the one-second check decide
      listen(); if (!await waitEvent()) return noTilt(); set({ steer: 'tilt' }); refresh(); return true;
    } finally { asking = false; }
  }
  const pickSteer = v => { if (v === 'wheel') { set({ steer: 'wheel' }); unlisten(); refresh(); } else startTilt(); };
  on(window, 'orientationchange', () => { tilt.has = false; tilt.warm = 0; setTimeout(() => layout(), 60); setTimeout(() => layout(), 400); }); on(window, 'resize', () => layout()); if (screen.orientation?.addEventListener) on(screen.orientation, 'change', () => { tilt.has = false; tilt.warm = 0; layout(); });

  // ---------- settings plumbing ----------
  const syncs = []; let queued = null;
  const refresh = () => { for (const f of syncs) f(); dress(); };
  function set(p) { const side = settings.swapSides, cs = settings.controlSize; onSettings?.(p); Object.assign(settings, p); if (settings.swapSides !== side || settings.controlSize !== cs) { pb = null; layout(true); } refresh(); }
  function wear(p) { Object.assign(custom, p); queued = Object.assign(queued || {}, p); refresh(); }          // sent on once per frame, so dragging a colour stays smooth
  const flush = () => { if (queued) { const p = queued; queued = null; onCustom?.(p); } };
  function dress() {
    const manual = settings.gears === 'manual', tl = settings.steer === 'tilt' && tilt.on; pDn.hidden = pUp.hidden = !manual; nos.hidden = !settings.nitro; recentre.hidden = !tl; stage.classList.toggle('tilt', tl); stage.classList.toggle('in', camNow === 'cockpit');
    ringArc.style.stroke = custom.nitroColor; nos.style.setProperty('--nos', custom.nitroColor); input.auto = !manual; const w = (settings.time < 5.7 || settings.time > 18.8) && settings.weather === 'clear' ? 'moon' : settings.weather; if (w !== wxShown) { wxShown = w; wxBtn.firstChild.replaceWith(wx(w)); } light(L.off, settings.assists === 'off');
  }

  // ---------- panel pieces ----------
  const gest = { mode: '', x: 0, y: 0 };
  const relPos = (e, n) => { const b = boxOf(n), p = toLocal(e.clientX, e.clientY); return [clamp((p[0] - b.x) / b.w, 0, 1), clamp((p[1] - b.y) / b.h, 0, 1)]; };
  const dragArea = (n, fn, free) => { let id = null, live = false, x = 0, y = 0; on(n, 'pointerdown', e => { if (id != null) return; rect = host.getBoundingClientRect(); id = e.pointerId; [x, y] = toLocal(e.clientX, e.clientY); live = !!free; if (!free) gest.mode = ''; else gest.mode = 'drag'; try { n.setPointerCapture(id); } catch { /* gone */ } if (free) fn(relPos(e, n)); }); on(n, 'pointermove', e => { if (e.pointerId !== id) return; if (!live) { const p = toLocal(e.clientX, e.clientY), dx = Math.abs(p[0] - x), dy = Math.abs(p[1] - y); if (gest.mode === 'scroll') return; if (dx > 4 && dx >= dy) { live = true; gest.mode = 'drag'; } else return; } fn(relPos(e, n)); }); const end = e => { if (e.pointerId !== id) return; id = null; if (!live && e.type === 'pointerup' && gest.mode !== 'scroll') fn(relPos(e, n)); }; on(n, 'pointerup', end); on(n, 'pointercancel', end); };
  const note = t => el('p', 'kd-note', t), field = (label, ...kids) => el('div', '', el('div', 'kd-lab', el('span', '', label)), ...kids);
  function slider(label, [min, max, step], get, put, fmt, cls) {
    const v = el('b'), f = el('div', 'f'), k = el('div', 'k'), s = el('div', 'kd-sl ' + (cls || ''), el('div', 't', f), k), n = x => clamp(Math.round(x / step) * step, min, max); s.tabIndex = 0; s.setAttribute('role', 'slider'); s.setAttribute('aria-label', label); s.setAttribute('aria-valuemin', min); s.setAttribute('aria-valuemax', max);
    const sync = () => { const x = get(), q = clamp((x - min) / (max - min), 0, 1); text(v, fmt(x)); f.style.transform = `scaleX(${q})`; k.style.left = q * 100 + '%'; s.setAttribute('aria-valuenow', +x.toFixed(3)); s.setAttribute('aria-valuetext', fmt(x)); };
    dragArea(s, p => put(+n(min + p[0] * (max - min)).toFixed(4))); on(s, 'keydown', e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); put(+n(get() + d * Math.max(step, (max - min) / 40)).toFixed(4)); } }); syncs.push(sync); sync(); return el('div', '', el('div', 'kd-lab', el('span', '', label), v), s);
  }
  const radio = (box, label, opts, get, put, make) => { box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', label); const bs = opts.map(([v, name]) => { const b = make(v, name, () => put(v)); b.setAttribute('role', 'radio'); box.append(b); return [v, b]; }); const sync = () => { const x = get(); for (const [v, b] of bs) { const s = String(v === x); if (b.ck !== s) { b.ck = s; b.setAttribute('aria-checked', s); } } }; syncs.push(sync); sync(); return box; };
  const seg = (label, opts, get, put) => field(label, radio(el('div', 'kd-seg'), label, opts, get, put, (v, n, f) => btn('', n, f)));
  const tiles = (label, n, opts, get, put, pic, cls) => { const g = el('div', 'kd-tiles'); g.style.setProperty('--n', n); return field(label, radio(g, label, opts, get, put, (v, name, f) => btn('kd-tile ' + (cls || ''), name, f, pic(v), name))); };
  const sw = (label, small, get, put) => { const b = btn('kd-sw', label, () => put(!get()), el('span', '', label, small ? el('small', '', small) : null), el('i')); b.setAttribute('role', 'switch'); const sync = () => b.setAttribute('aria-checked', !!get()); syncs.push(sync); sync(); return b; };
  function colour(label, list, key, first) {
    const g = el('div', 'kd-sws'), opts = first ? [first, ...list.filter(c => c[1].toLowerCase() !== first[1].toLowerCase())] : list, get = () => custom[key], sv = el('div', 'kd-sv', el('b')), hu = el('div', 'kd-hu', el('b')), box = el('div', 'kd-hsv', sv, hu); box.hidden = true; let hsv = hex2hsv(get()), mine = '';
    radio(g, label, opts.map(([n, c]) => [c, n]), get, c => { mine = ''; wear({ [key]: c }); }, (c, n, f) => { const i = el('i'); i.style.backgroundColor = c; return btn('', n, f, i); });
    const any = btn('any', label + ': mix your own', () => { box.hidden = !box.hidden; any.setAttribute('aria-expanded', !box.hidden); if (!box.hidden) box.scrollIntoView({ block: 'nearest' }); }, el('i')); g.append(any);
    const send = () => { mine = hsv2hex(...hsv); wear({ [key]: mine }); }; dragArea(sv, p => { hsv[1] = p[0]; hsv[2] = 1 - p[1]; send(); }, true); dragArea(hu, p => { hsv[0] = Math.min(p[0], .9999); send(); }, true);
    const sync = () => { if (get() !== mine) { const n = hex2hsv(get()); hsv = [n[1] < .01 ? hsv[0] : n[0], n[1], n[2]]; mine = get(); } sv.style.setProperty('--hue', hsv2hex(hsv[0], 1, 1)); sv.firstChild.style.left = hsv[1] * 100 + '%'; sv.firstChild.style.top = (1 - hsv[2]) * 100 + '%'; hu.firstChild.style.left = hsv[0] * 100 + '%'; }; syncs.push(sync); sync(); return field(label, g, box);
  }
  function sheet(name, title, tabs, foot) {
    const h = el('h2', '', title), body = el('div', 'kd-body'), s = el('section', 'kd-sheet'), bar = el('div', 'kd-tabs'); s.setAttribute('aria-label', title); s.tabIndex = -1; body.setAttribute('role', 'tabpanel'); bar.setAttribute('role', 'tablist'); const made = {};
    const go = i => { [...bar.children].forEach((b, j) => b.setAttribute('aria-selected', i === j)); body.replaceChildren(...(made[i] ??= tabs[i][1]())); body.scrollTop = 0; if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = bar.children[i].offsetLeft - 60; s.setAttribute('aria-label', title + ', ' + tabs[i][0]); };
    s.append(el('div', 'kd-hd', name === 'pause' ? null : btn('', 'Back', back, ic('back')), h, name === 'pause' ? btn('', 'Resume', () => resume(), ic('close')) : null)); if (tabs.length > 1) { tabs.forEach(([n], i) => { const b = btn('', n, () => go(i)); b.setAttribute('role', 'tab'); bar.append(b); }); s.append(bar); } s.append(body); scroller(body); stage.append(s); go(0); s.go = go; return s;
  }
  // the browser scrolls a turned panel along the wrong axis on some phones, so in the turned stage scrolling is done here
  function scroller(b) { const ax = b.classList.contains('kd-strip') ? 0 : 1; let id = null, y = 0, x = 0, v = 0, t = 0, run = false, stop = false; on(b, 'pointerdown', e => { gest.mode === 'drag' && e.target.closest('.kd-sv,.kd-hu') || (gest.mode = ''); v = 0; run = false; stop = false; if (!ui.rotated || (!ax && e.target.closest('.kd-sl'))) return; rect = host.getBoundingClientRect(); id = e.pointerId;[x, y] = toLocal(e.clientX, e.clientY); t = e.timeStamp; }, { capture: true }); on(b, 'pointermove', e => { if (e.pointerId !== id || gest.mode === 'drag') return; const p = toLocal(e.clientX, e.clientY); if (gest.mode !== 'scroll') { if (ax ? Math.abs(p[1] - y) < 7 || Math.abs(p[1] - y) < Math.abs(p[0] - x) : Math.abs(p[0] - x) < 7 || Math.abs(p[0] - x) < Math.abs(p[1] - y)) return; gest.mode = 'scroll'; y = p[1]; x = p[0]; } const d = ax ? y - p[1] : x - p[0], q = Math.max(1, e.timeStamp - t); b[ax ? 'scrollTop' : 'scrollLeft'] += d; v = v * .6 + d / q * 16 * .4; y = p[1]; x = p[0]; t = e.timeStamp; }, { capture: true });
    const end = e => { if (e.pointerId !== id) return; id = null; if (gest.mode !== 'scroll') return; stop = true; setTimeout(() => { stop = false; }, 60); run = true; const go = () => { if (!run || Math.abs(v) < .3) return; b[ax ? 'scrollTop' : 'scrollLeft'] += v; v *= .95; requestAnimationFrame(go); }; if (e.timeStamp - t < 80) go(); }; on(b, 'pointerup', end, { capture: true }); on(b, 'pointercancel', end, { capture: true }); on(b, 'click', e => { if (stop) { e.stopPropagation(); e.preventDefault(); } }, { capture: true }); }

  // ---------- the car's name, make over model ----------
  const [mk, md] = splitName(spec);
  const nameplate = cls => { const n = el('div', 'kd-title ' + cls, mk ? el('span', 'mk', mk) : null, el('span', 'md', md)); if (md.length > 14) n.classList.add('long'); syncs.push(() => { n.hidden = settings.showName === false; }); n.hidden = settings.showName === false; return n; };
  const flash = nameplate('kd-flash'); let flashT = 0; hud.append(flash);
  const coinN = el('b'), coinS = el('small'), coinBox = el('div', 'kd-coin kd-num', el('i'), coinN, coinS); let coinT = 0; coinBox.hidden = true; hud.append(coinBox);
  function coins(n, note) { coinBox.hidden = false; text(coinN, n.toLocaleString('en')); if (note) { text(coinS, note); coinBox.classList.add('on'); clearTimeout(coinT); coinT = setTimeout(() => coinBox.classList.remove('on'), 3200); } }
  function introduce() { flash.classList.remove('on'); void flash.offsetWidth; flash.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => flash.classList.remove('on'), 4200); }

  // ---------- garage figures, measured by the same physics that drives the car ----------
  function statBars() {
    const rows = [['Power', 'kW', v => Math.round(v), v => v / 600], ['0 to 100', 's', v => v.toFixed(1), v => (13 - v) / 11], ['Top speed', 'km/h', v => Math.round(v), v => v / 360], ['Braking', 'm', v => v.toFixed(0), v => (60 - v) / 34], ['Grip', 'g', v => v.toFixed(2), v => (v - .5) / 1.1]];
    const ui2 = rows.map(([n, unit]) => { const v = el('b'), d = el('em'), f = el('i'), g = el('u'); return { v, d, f, g, row: el('div', 'kd-stat', el('span', '', n), v, el('small', '', unit), d, el('div', 'm', g, f)) }; });
    let base = null, mk2 = null, timer = 0, was = '';
    const measure = c => { const P = mk2?.(spec, { ...c }), b = P?.bench?.(), k = 1 + .35 * c.tune, wing = c.spoiler === 'wing' ? .035 : c.spoiler === 'lip' || c.spoiler === 'duck' ? .008 : 0; return [spec.engine.hp * k * .7355, b?.t100 ?? spec.perf.accel / (1 + .2 * c.tune), b?.top ?? spec.perf.top * (1 + .1 * c.tune), b?.brake100 ?? 38, b?.lat ?? spec.perf.grip * (1 - .02 * c.ride) * (1 + .03 * c.tune) + wing]; };
    const paint = () => { let now; try { base ??= measure(factory); now = measure(custom); } catch (e) { console.warn(e); mk2 = null; base = measure(factory); now = measure(custom); } rows.forEach(([, , fmt, q], i) => { const r = ui2[i], a = +fmt(now[i]), b = +fmt(base[i]); text(r.v, String(fmt(now[i]))); r.f.style.transform = `scaleX(${clamp(q(now[i]), .04, 1)})`; r.g.style.transform = `scaleX(${clamp(q(base[i]), .04, 1)})`; const diff = a - b, better = i === 1 || i === 3 ? diff < 0 : diff > 0; text(r.d, Math.abs(diff) < .005 ? '' : (diff > 0 ? '+' : '\u2212') + Math.abs(diff).toFixed(i === 4 ? 2 : i === 1 ? 1 : 0)); r.d.className = better ? 'up' : 'dn'; }); };
    syncs.push(() => { const k = [custom.tune, custom.spoiler, custom.ride, custom.stiff, custom.arb, custom.bias, custom.press].join(); if (k === was) return; was = k; clearTimeout(timer); timer = setTimeout(paint, 120); });
    import('./physics.js').then(m => { mk2 = m.createPhysics; base = null; paint(); }).catch(() => paint());
    return el('div', 'kd-stats', ui2.map(r => r.row));
  }

  // ---------- panels ----------
  const G = k => () => settings[k], P = k => v => set({ [k]: v }), C = k => () => custom[k], D = k => v => wear({ [k]: v }), weatherTiles = n => tiles('Weather', n, WEATHERS.map(w => [w, W_NAME[w]]), G('weather'), P('weather'), wx);
  const liveBar = el('i'), liveF = field('Steering now', el('div', 'kd-live', liveBar)); syncs.push(() => { liveF.hidden = settings.steer !== 'tilt'; }); const fpsNote = note('');
  const made = {}, build = {
    settings: () => sheet('settings', 'Settings', [
      ['Controls', () => [
        seg('Steer with', [['wheel', 'Mini wheel'], ['tilt', 'Turn the phone']], G('steer'), pickSteer), liveF,
        slider('Wheel turn for full lock', [90, 540, 10], G('wheelTurn'), P('wheelTurn'), v => v + '° each way'), slider('Phone turn for full lock', [15, 80, 1], G('tiltRange'), P('tiltRange'), v => v + '° each way'),
        slider('Steering response', [.5, 2, .05], G('steerSense'), P('steerSense'), v => v < .95 ? 'Gentle near centre' : v > 1.05 ? 'Quick near centre' : 'Even'), slider('Steering smoothing', [0, 1, .05], G('steerFilter'), P('steerFilter'), pct),
        btn('kd-btn', 'Recentre phone steering', () => { if (tilt.on) { tilt.zero(); toast('Steering centred.'); } else toast('Choose "Turn the phone" first.'); }),
        slider('Size of the controls', [.7, 1.3, .05], G('controlSize'), P('controlSize'), pct),
        sw('Swap sides', 'Wheel on the right, pedals on the left', G('swapSides'), P('swapSides')), seg('Gears', [['auto', 'Automatic'], ['manual', 'Manual']], G('gears'), P('gears')), seg('Driving help', [['off', 'Off'], ['normal', 'Normal'], ['full', 'Full']], G('assists'), P('assists')), note('Helps with braking, wheelspin and slides. Turn it off to feel everything the tyres do.'),
        sw('Start the car yourself', 'Turn the key or press the start button. Takes effect on the next drive', G('ignition'), P('ignition')), sw('Nitro', 'Not on the real car. Turn it off for true performance figures', G('nitro'), P('nitro')), seg('Speed in', [['kmh', 'km/h'], ['mph', 'mph']], G('units'), P('units')),
        field('Keyboard', el('dl', 'kd-keys', [['Enter', 'Start the engine'], ['Arrows or WASD', 'Steer, accelerate, brake'], ['Space', 'Handbrake'], ['Shift', 'Nitro'], ['Q and E', 'Gear down, gear up'], ['C', 'Camera'], ['R', 'Back on the road'], ['H', 'Horn'], ['Esc', 'Pause']].flatMap(([k, t]) => [el('dt', '', k), el('dd', '', t)]))), note('A gamepad works too: triggers for the pedals, left stick to steer, bumpers for gears.')]],
      ['Weather and world', () => [weatherTiles(4), slider('Time of day', [0, 23.95, .05], G('time'), P('time'), clock, 'sky'), slider('Time passes', [0, 30, 1], G('timeFlow'), P('timeFlow'), v => v ? `${v} min every second` : 'Stopped'), tiles('Map', 5, MAPS.map(m => [m, M_NAME[m]]), G('map'), v => { if (v !== settings.map) set({ map: v }); }, m => svg('0 0 96 54', m === 'roam' ? ROAMART : MAPART[m]), 'map'), note('Changing the map loads a new road and starts a fresh lap.'), slider('Traffic', [0, 1, .05], G('traffic'), P('traffic'), v => v < .01 ? 'None' : v < .34 ? 'Light' : v < .67 ? 'Medium' : 'Heavy')]],
      ['Graphics', () => [seg('Quality', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], G('quality'), P('quality')), fpsNote, slider('Resolution', [.5, 1, .05], G('scale'), P('scale'), pct), sw('Shadows', '', G('shadows'), P('shadows')), sw('Reflections', 'Wet roads and puddles mirror the scene', G('reflections'), P('reflections')), sw('Ambient occlusion', 'Soft shade in corners and under the car', G('ao'), P('ao')), sw('Bloom', 'Glow around lamps and bright highlights', G('bloom'), P('bloom')), sw('Light shafts', 'Sun and headlamp beams in mist and rain', G('volumetric'), P('volumetric')), slider('Motion blur', [0, 1, .05], G('motionBlur'), P('motionBlur'), pct), slider('Film grain', [0, 1, .05], G('grain'), P('grain'), pct), seg('Colour grade', [['natural', 'Natural'], ['film', 'Film'], ['cool', 'Cool'], ['warm', 'Warm'], ['cinema', 'Cinema'], ['neon', 'Neon'], ['mono', 'Mono']], G('grade'), P('grade'))]],
      ['Sound', () => [slider('Overall volume', [0, 1, .05], G('master'), P('master'), pct), slider('Engine and exhaust', [0, 1.5, .05], G('engine'), P('engine'), pct), slider('Tyres and wind', [0, 1.5, .05], G('road'), P('road'), pct), slider('Rain and surroundings', [0, 1.5, .05], G('ambience'), P('ambience'), pct)]],
      ['Camera', () => [seg('View', CAMERAS.map(c => [c, C_NAME[c]]), G('camera'), P('camera')), slider('Field of view', [50, 100, 1], G('fov'), P('fov'), v => v + '°'), slider('Camera shake', [0, 1, .05], G('shake'), P('shake'), pct), sw('Car name', 'Make and model at the start, on pause and in the garage', G('showName'), P('showName')), sw('Cinema bars', 'Black bands top and bottom', G('bars'), P('bars')), seg('Garage', [['workshop', 'Workshop'], ['studio', 'Studio'], ['night', 'Night']], G('theme'), P('theme')), sw('View swings back', 'After you look around while driving, face forward again', G('lookBack'), P('lookBack')), sw('Look into corners', 'In the cockpit, turns your head the way you steer', G('headLook'), P('headLook'))]],
    ]),
    garage: () => garagePanel(),
    pause: () => { const last = el('dd'), best = el('dd'), top = el('dd'); ui.pauseStats = () => { const f = t => t > 0 ? lapT(t, 2) : 'None yet'; if (roam) { text(last, settings.units === 'mph' ? Math.round(vmax * 2.23694) + ' mph' : Math.round(vmax * 3.6) + ' km/h'); text(best, (odo / 1000).toFixed(1) + ' km'); } else { text(last, f(state?.lap?.last)); text(best, f(state?.lap?.best)); } text(top, M_NAME[settings.map]); }; return sheet('pause', 'Paused', [['Paused', () => [nameplate('kd-pname'), el('dl', 'kd-facts', (roam ? [['Top speed reached', last], ['Driven', best], ['Map', top]] : [['Last lap', last], ['Best lap', best], ['Map', top]]).flatMap(([n, d]) => [el('dt', '', n), d])), btn('kd-btn pri', 'Resume', () => resume()), el('div', 'kd-row2', roam ? btn('kd-btn', 'Map', () => show('map')) : null, btn('kd-btn', 'Garage', () => act('garage')), btn('kd-btn', 'Settings', () => act('settings')), roam ? null : btn('kd-btn', 'Restart lap', () => act('restart')), btn('kd-btn', 'Leave the drive', () => act('exit')))]]]); },
    start: () => startScreen(),
  };
  function garagePanel() {
    const s = el('section', 'kd-sheet kd-garage'), body = el('div', 'kd-body kd-strip'), rail = el('div', 'kd-tabs'), done = btn('kd-done', 'Done', back, el('span', '', 'Done')); s.setAttribute('aria-label', 'Garage'); s.tabIndex = -1; rail.setAttribute('role', 'tablist'); body.setAttribute('role', 'tabpanel');
    const grp = (label, ...kids) => el('div', 'kd-grp', label ? el('div', 'kd-glab', label) : null, el('div', 'kd-gin', ...kids));
    const bare = n => { n.querySelector('.kd-lab')?.remove(); return n; };
    const pops = [], closePops = () => pops.forEach(p => { p.hidden = true; });
    const popup = (label, content) => { const p = el('div', 'kd-pop', content); p.hidden = true; pops.push(p); s.append(p); return () => { const open = p.hidden; closePops(); p.hidden = !open; }; };
    const swatches = (label, list, key, first) => { const f = colour(label, list, key, first), g = f.querySelector('.kd-sws'), box = f.querySelector('.kd-hsv'), any = g.querySelector('.any'); if (box && any) { const t = popup(label, box); box.hidden = false; const a2 = btn('any', label + ': mix your own', t, el('i')); any.replaceWith(a2); } return grp(label, g); };
    const tileRow = (label, ...a) => grp(label, bare(tiles(label, ...a)));
    const plateBtn = () => { const b = btn('kd-btn kd-platebtn', 'Number plate', null), t = popup('Number plate', plate()); b.addEventListener('click', t); syncs.push(() => { b.textContent = custom.plate || 'Add plate'; }); b.textContent = custom.plate || 'Add plate'; return grp('Number plate', b); };
    const pickRow = (label, key, opts) => grp(label, bare(seg(label, opts, C(key), D(key))));
    const badgePick = () => { const inp = el('input'), b = btn('kd-btn', 'Add a badge picture', () => inp.click()), x = btn('kd-btn', 'Use the name', () => wear({ badge: '' })); inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true;
      inp.addEventListener('change', async () => { const f = inp.files[0]; inp.value = ''; if (!f) return; try { const i = new Image, u = URL.createObjectURL(f); i.src = u; await i.decode(); const c = canvasOf(160, 160), q = Math.min(i.naturalWidth, i.naturalHeight); c.getContext('2d').drawImage(i, (i.naturalWidth - q) / 2, (i.naturalHeight - q) / 2, q, q, 0, 0, 160, 160); URL.revokeObjectURL(u); wear({ badge: c.toDataURL('image/jpeg', .82) }); } catch { toast("That picture couldn't be opened."); } });
      return grp('Badge on the wheel', b, x, inp); };
    const CATS = [
      ['Paint', 'hero', () => [swatches('Colour', PAINTS, 'paint', ['Factory colour', spec.look.paint])]],
      ['Panels', 'hero', () => [swatches('Roof', PAINTS, 'roof', ['Match the body', '']), swatches('Bonnet', PAINTS, 'hood', ['Match the body', '']), swatches('Mirrors and handles', PAINTS, 'mirror', ['Match the body', ''])]],
      ['Wraps', 'side', () => [pickRow('Design', 'wrap', [['none', 'None'], ['camo', 'Camo'], ['fade', 'Two-tone fade'], ['slash', 'Race slashes'], ['shards', 'Shards'], ['checker', 'Checkers'], ['carbon', 'Full carbon'], ['flames', 'Flames'], ['splatter', 'Splatter']]), swatches('First colour', PAINTS, 'wrapA'), swatches('Second colour', PAINTS, 'wrapB'), grp('', slider('Pattern size', [0, 1, .05], C('wrapSize'), D('wrapSize'), pct))]],
      ['Finish', 'front', () => [tileRow('Coating', 5, [['gloss', 'Gloss'], ['metallic', 'Metallic'], ['pearl', 'Pearl'], ['matte', 'Matte'], ['chrome', 'Chrome']], C('finish'), D('finish'), ball), tileRow('Stripes', 4, [['none', 'None'], ['twin', 'Twin'], ['single', 'Single'], ['side', 'Sides']], C('stripe'), D('stripe'), v => tinted(stripe(v), 'stripeColor')), swatches('Stripe colour', [['White', '#f4f4f4'], ['Black', '#0d0e10'], ['Red', '#b8111f'], ['Yellow', '#f0b90b'], ['Blue', '#1553a8'], ['Orange', '#d4561a'], ['Silver', '#b4b9be']], 'stripeColor')]],
      ['Wheels', 'wheel', () => [tileRow('Rims', 6, [['five', 'Five spoke'], ['multi', 'Multi spoke'], ['mesh', 'Mesh'], ['turbine', 'Turbine'], ['steel', 'Steel'], ['dish', 'Deep dish']], C('rim'), D('rim'), r => tinted(rim(r), 'rimColor')), swatches('Rim colour', METALS, 'rimColor'), pickRow('Rim size', 'rimSize', [[0, 'Factory'], [.6, 'Small'], [.68, 'Medium'], [.75, 'Large'], [.81, 'Huge']]), swatches('Calipers', ACCENTS, 'caliper')]],
      ['Body', 'side', () => [grp('Spoiler', bare(seg('Spoiler', [['none', 'None'], ['lip', 'Lip'], ['duck', 'Ducktail'], ['wing', 'Wing'], ['roof', 'Roof']], C('spoiler'), D('spoiler')))), grp('', slider('Ride height', [-1, 1, .1], C('ride'), D('ride'), v => Math.abs(v) < .05 ? 'Standard' : `${Math.abs(v * 6).toFixed(1)} cm ${v < 0 ? 'lower' : 'higher'}`)), grp('', slider('Window tint', [0, 1, .05], C('tint'), D('tint'), v => v < .03 ? 'Clear' : pct(v))), pickRow('Grille', 'grille', [['', 'Factory'], ['none', 'Closed'], ['slats', 'Slats'], ['mesh', 'Mesh'], ['split', 'Split'], ['hex', 'Hex'], ['wide', 'Wide']]), pickRow('Arches', 'flare', [[-1, 'Factory'], [.1, 'Slim'], [.55, 'Sport'], [1, 'Wide body']]), pickRow('Exhausts', 'exhausts', [[-1, 'Factory'], [0, 'Hidden'], [1, 'One'], [2, 'Two'], [3, 'Three'], [4, 'Four']]), plateBtn()]],
      ['Lights', 'front', () => [swatches('Headlight colour', [['Warm white', '#fff1dc'], ['Pure white', '#ffffff'], ['Ice blue', '#a9d4ff'], ['Race yellow', '#ffd23a'], ['Amber', '#ff9a2e'], ['Red', '#ff2a2a'], ['Violet', '#a45cff'], ['Green', '#58ff8a']], 'lampTint'), pickRow('Headlight shape', 'lamps', [['', 'Factory'], ['slim', 'Slim'], ['round', 'Round'], ['rect', 'Square'], ['tall', 'Tall'], ['projector', 'Projector'], ['bar', 'Light bar']]), pickRow('Tail light shape', 'tails', [['', 'Factory'], ['slim', 'Slim'], ['bar', 'Full bar'], ['round', 'Round'], ['vertical', 'Upright'], ['rect', 'Square']]), grp('', slider('Smoked headlights', [0, 1, .05], C('lampSmoke'), D('lampSmoke'), pct)), grp('', slider('Smoked tail lights', [0, 1, .05], C('tailSmoke'), D('tailSmoke'), pct))]],
      ['Glow', 'rear', () => [grp('Underglow', bare(seg('Underglow', [['off', 'Off'], ['on', 'On']], C('glow'), D('glow')))), swatches('Glow colour', LIGHTS, 'glowColor'), swatches('Nitro flame', LIGHTS, 'nitroColor')]],
      ['Cabin', 'cabin', () => [swatches('Seats', HIDES, 'seat', ['Factory seats', spec.cabin.seat]), swatches('Doors and trim', HIDES, 'trim', ['Factory trim', spec.cabin.trim]), swatches('Dashboard', HIDES, 'dash', ['Factory dash', spec.cabin.dash]), swatches('Stitching and accents', ACCENTS, 'stitch', ['Factory accents', spec.cabin.accent || '#d1202b']), swatches('Ambient light', LIGHTS, 'ambient', ['Factory light', '#ff2a1c']),
        pickRow('Interior style', 'cabinStyle', [['', 'Factory'], ['sport', 'Sport, suede'], ['luxury', 'Luxury, leather'], ['family', 'Everyday'], ['utility', 'Tough'], ['classic', 'Classic, vinyl']]), pickRow('Dash insert', 'dashTrim', [['', 'Factory'], ['carbon', 'Carbon fibre'], ['wood', 'Wood'], ['brushed', 'Aluminium'], ['gloss', 'Piano black']]), pickRow('Gauges', 'gauges', [['', 'Factory'], ['analog', 'Dials'], ['digital', 'Digital']])]],
      ['Steering', 'cabin', () => [pickRow('Rim', 'wheel', [['', 'Factory'], ['round', 'Round'], ['flat', 'Flat bottom'], ['retro', 'Thin classic']]), pickRow('Centre pad', 'hub', [['', 'Factory'], ['round', 'Round'], ['shield', 'Shield'], ['oval', 'Oval'], ['wide', 'Wide'], ['square', 'Square']]), pickRow('Spokes', 'spokes', [[0, 'Factory'], [2, 'Two'], [3, 'Three'], [4, 'Four']]), pickRow('Shifter', 'shifter', [['', 'Factory'], ['manual', 'Manual'], ['auto', 'Automatic'], ['paddles', 'Paddles']]), badgePick()]],
      ['Power', 'hero', () => [grp('', slider('Power tune', [0, 1, .05], C('tune'), D('tune'), v => v < .01 ? 'Standard' : `+${Math.round(v * 35)}%`)), grp('', power()), grp('Start again', factoryBtn())]],
      ['Setup', 'side', () => [grp('Suspension', slider('Stiffness', [-1, 1, .1], C('stiff'), D('stiff'), v => Math.abs(v) < .05 ? 'Standard' : `${Math.abs(v * 35).toFixed(0)}% ${v < 0 ? 'softer' : 'stiffer'}`), slider('Anti-roll balance', [-1, 1, .1], C('arb'), D('arb'), v => Math.abs(v) < .05 ? 'Standard' : v < 0 ? 'Tail turns in more' : 'Steadier, pushes wide')), grp('Brakes and tyres', slider('Brake balance', [-1, 1, .1], C('bias'), D('bias'), v => Math.abs(v) < .05 ? 'Standard' : v < 0 ? 'More rear' : 'More front'), slider('Tyre pressure', [-1, 1, .1], C('press'), D('press'), v => `${(2.4 + v * .5).toFixed(2)} bar`)), grp('', power()), grp('Start again', factoryBtn())]],
    ];
    const made2 = {};
    s.cur = 0; s.go = i => { s.cur = i; closePops(); [...rail.children].forEach((b, j) => b.setAttribute('aria-selected', i === j)); body.replaceChildren(...(made2[i] ??= CATS[i][2]())); body.scrollLeft = 0; act('focus-' + CATS[i][1]); };
    s.focusNow = () => act('focus-' + CATS[s.cur][1]);
    CATS.forEach(([n], i) => { const b = btn('', n, () => s.go(i), el('span', '', n)); b.setAttribute('role', 'tab'); rail.append(b); });
    s.prepend(el('div', 'kd-gshade'), el('div', 'kd-gtop', btn('kd-back', 'Back', back, ic('back')), nameplate('kd-gname')), statBars());
    s.append(body, el('div', 'kd-rail', rail, done)); scroller(body); stage.append(s); s.go(0); return s;
  }
  function startScreen() {
    const s = el('section', 'kd-sheet kd-start'), e = spec.engine; s.setAttribute('aria-label', spec.name); s.tabIndex = -1;
    const art = m => { if (m !== 'roam') return outline(m); const c = worldMap?.canvas; if (!c) return svg('0 0 96 54', ROAMART); const t = canvasOf(384, 216), g = t.getContext('2d'), h = c.height * .7; g.drawImage(c, c.width * .08, c.height * .15, h * 16 / 9 * (c.width / c.height), h, 0, 0, 384, 216); return t; };
    const cards = el('div', 'kd-maps'); radio(cards, 'Where to drive', ['roam', 'city', 'coast', 'alpine', 'desert'].map(m => [m, M_NAME[m]]), G('map'), v => { if (v !== settings.map) set({ map: v }); }, (v, n, f) => btn('kd-mapc ' + v, n, f, art(v), el('b', '', n)));
    const name = el('h2', 'kd-sname', nameplate('big'));
    const facts = el('dl', 'kd-facts', [['Power', Math.round(e.hp * .7355) + ' kW'], ['0 to 100', spec.perf.accel.toFixed(1) + ' s'], ['Top speed', settings.units === 'mph' ? Math.round(spec.perf.top * .6214) + ' mph' : Math.round(spec.perf.top) + ' km/h']].flatMap(([n, d]) => [el('dt', '', n), el('dd', '', d)]));
    const k = !coarse && note('Keyboard: arrows or WASD to drive, Space for the handbrake, Shift for nitro, Esc to pause.');
    s.append(el('div', 'kd-sshade'), el('div', 'kd-shead', name, facts), el('div', 'kd-smenu', btn('kd-btn', 'Garage', () => act('garage')), btn('kd-btn', 'Settings', () => act('settings'))), el('div', 'kd-sfoot', cards, el('div', 'kd-go', seg('Steer with', [['wheel', 'Mini wheel'], ['tilt', 'Turn the phone']], G('steer'), pickSteer), btn('kd-btn pri', 'Drive', begin))), k || '');
    stage.append(s); return s;
  }
  const tinted = (n, key) => { const f = () => { n.style.color = custom[key]; }; syncs.push(f); f(); return n; };
  function ball(f) { const b = el('span', 'kd-ball'), sync = () => { const c = custom.paint, [r, g, b2] = rgb(c), k = (q, a) => `rgba(${[r, g, b2].map(v => Math.round(clamp(q > 0 ? v + (255 - v) * q : v * (1 + q), 0, 255)))},${a ?? 1})`; b.style.background = f === 'chrome' ? 'linear-gradient(#dfe8f2,#fff 38%,#4a4d55 50%,#8f959e 66%,#e9edf2)' : f === 'matte' ? `radial-gradient(circle at 38% 30%,${k(.22)},${c} 55%,${k(-.5)})` : f === 'metallic' ? `radial-gradient(circle at 36% 26%,#fff 0 5%,${k(.55)} 18%,${c} 48%,${k(-.65)})` : f === 'pearl' ? `radial-gradient(circle at 36% 26%,#fff 0 6%,transparent 20%),linear-gradient(140deg,${k(.45)},${c} 45%,#b58ad8 75%,#7cc4d8)` : `radial-gradient(circle at 36% 26%,#fff 0 9%,transparent 14%),radial-gradient(circle at 40% 34%,${k(.12)},${c} 45%,${k(-.6)})`; }; syncs.push(sync); sync(); return b; }
  function plate() {
    const i = el('input', 'kd-plate'), clean = v => v.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/^ +/, '').slice(0, 8), type = v => { const c = clean(v); if (i.value !== c) i.value = c; wear({ plate: c }); }; i.maxLength = 8; i.value = custom.plate; i.setAttribute('aria-label', 'Number plate, up to 8 letters and digits'); i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('autocapitalize', 'characters'); i.enterKeyHint = 'done'; on(i, 'input', () => type(i.value)); on(i, 'blur', () => { scrollTo(0, 0); layout(); });
    const pad = el('div', 'kd-kp', [...'1234567890QWERTYUIOPASDFGHJKLZXCVBNM'].map(c => btn('', c, () => type(custom.plate + c))), btn('', 'Space', () => type(custom.plate + ' '), '␣'), btn('', 'Delete last character', () => type(custom.plate.slice(0, -1)), '⌫')), f = () => { if (document.activeElement !== i) i.value = custom.plate; i.readOnly = !!ui.rotated; pad.hidden = !ui.rotated; i.inputMode = ui.rotated ? 'none' : 'text'; }; syncs.push(f); f(); return field('Number plate', i, pad); // the phone's own keyboard would open sideways in the turned stage
  }
  function power() { const a = el('dd'), b = el('dd'), c = el('dd'), f = () => { const k = 1 + .35 * custom.tune, h = spec.engine.hp * k; text(a, Math.round(h * .7355) + ' kW'); text(b, Math.round(h) + ' hp'); text(c, Math.round(spec.engine.nm * k) + ' Nm'); }; syncs.push(f); f(); return el('div', '', el('dl', 'kd-facts', [['Power', a], ['Metric horsepower', b], ['Torque', c]].flatMap(([n, d]) => [el('dt', '', n), d])), note('Standard keeps the figures of the real car.')); }
  function factoryBtn() { let sure = false; const b = btn('kd-btn', 'Reset everything to factory', () => { if (!sure) { sure = true; b.textContent = 'Tap again to reset the car'; setTimeout(() => { sure = false; b.textContent = 'Reset everything to factory'; }, 2600); return; } sure = false; b.textContent = 'Reset everything to factory'; wear(defaultCustom(spec)); toast('Back to factory.'); }); return b; }

  // weather picker on the HUD
  let pickT = 0; const picker = el('div', 'kd-pick kd-hit'); on(picker, 'pointerdown', e => { e.stopPropagation(); pickT = 6; });
  radio(picker, 'Weather', [...WEATHERS.map(w => [w, W_NAME[w]])], G('weather'), v => { set({ weather: v }); toast(W_NAME[v] + ' on the way.'); pickT = 1.2; }, (v, n, f) => btn('kd-tile', n, f, wx(v), n)); picker.append(btn('kd-tile', 'More weather and time settings', () => { togglePick(false); act('settings'); made.settings?.go(1); }, svg('0 0 36 36', '<path d="M6 12h13M27 12h3M6 24h3M17 24h13" stroke="currentColor" stroke-width="2.600"/><circle cx="23" cy="12" r="3.700" stroke="currentColor" stroke-width="2.600"/><circle cx="13" cy="24" r="3.700" stroke="currentColor" stroke-width="2.600"/>'), 'More'));
  function togglePick(v = !picker.isConnected) { if (v) { stage.append(picker); pickT = 6; } else picker.remove(); }

  // ---------- which layer is showing ----------
  const gate = { passed: true };
  function open(name) { for (const k in made) made[k].classList.toggle('on', k === name); if (name) { const fresh = !made[name]; made[name] ??= build[name](); if (fresh) made[name].offsetWidth; made[name].classList.add('on'); if (name === 'pause') made[name].querySelector('.kd-body').scrollTop = 0; if (name === 'garage' && !fresh) made[name].focusNow(); if (name === 'start' && !fresh) refresh(); requestAnimationFrame(() => made[name].focus({ preventScroll: true })); } ui.sheet.width = name === 'pause' || name === 'settings' ? ui.sheet.full : 0; }
  function begin() { gated = false; gate.passed = true; const go = () => { tilt.has = false; tilt.warm = 0; }; if (settings.steer === 'tilt') { startTilt().then(go); } open(''); vis(); act('start'); introduce(); }
  function vis() { const d = mode === 'drive' && gate.passed; ctl.classList.toggle('kd-off', !d); hud.classList.toggle('kd-off', !d); }
  function show(name) {
    if (name === 'resume' || name === 'start') name = 'drive'; mode = name; togglePick(false); letGo(); if (name !== 'drive') gated = gated && name !== 'pause';
    gate.passed = !(name === 'drive' && gated); refresh(); ui.pauseStats?.(); atlas.open(name === 'map'); open(name === 'drive' ? gate.passed ? '' : 'start' : name === 'map' ? '' : name); ui.pauseStats?.(); vis(); if (name === 'drive') { stage.focus({ preventScroll: true }); if (tilt.has && Math.abs(tilt.ang) > 1) tilt.zero(); }
  }

  // ---------- toast, loading, errors ----------
  const tst = el('div', 'kd-toast'); tst.setAttribute('role', 'status'); let tstT = 0; function toast(t, sec = 2) { tst.textContent = t; tst.classList.add('on'); clearTimeout(tstT); tstT = setTimeout(() => tst.classList.remove('on'), sec * 1000); }
  const lbar = el('i'), ltext = el('p'), ltitle = el('h2', '', spec.name), lbtns = el('div', 'kd-row2'), lwrap = el('div', 'kd-bar', lbar), load = el('div', 'kd-load', ltitle, ltext, lwrap, lbtns); lwrap.setAttribute('role', 'progressbar'); ltext.setAttribute('role', 'status'); stage.append(tst, load);
  function setLoading(f, t) { f = clamp(+f || 0, 0, 1); lbtns.replaceChildren(); lbtns.hidden = true; lwrap.hidden = false; text(ltitle, spec.name); text(ltext, t ? /[.!?]$/.test(t) ? t : t + '...' : ''); lbar.style.clipPath = `inset(0 ${100 - f * 100}% 0 0)`; lwrap.setAttribute('aria-valuenow', Math.round(f * 100)); load.classList.toggle('on', f < 1); }
  function error(t, retry) { setLoading(0, ''); text(ltitle, 'The drive stopped'); text(ltext, t || 'Something went wrong.'); lwrap.hidden = true; lbtns.hidden = false; lbtns.replaceChildren(...[retry && btn('kd-btn pri', 'Try again', () => { setLoading(0, 'Trying again'); retry(); }), btn('kd-btn', 'Leave the drive', () => act('exit'))].filter(Boolean)); load.classList.add('on'); }

  // ---------- every frame ----------
  const curve = x => { const s = settings.steerSense, a = Math.abs(x); return Math.sign(x) * s * a / (1 + (s - 1) * a); }; // slope s at the centre, always full lock at the end
  // the gas hinges at the floor, so its top swings away from you; the brake hangs from its arm, so its foot does. Both sink, darken and throw less shadow.
  const showPedal = (p, bar, gas) => { const v = Math.round(p.v * 100) / 100; if (v === p.shown) return; p.shown = v; p.el.style.transform = v ? `perspective(260px) translateZ(${-v * 16}px) rotateX(${gas ? v * 36 : -v * 30}deg)` : 'none'; p.el.style.setProperty('--p', v); p.fill.style.transform = `scaleY(${v})`; bar.bar.style.transform = `scaleY(${v})`; bar.style.opacity = v ? 1 : 0; };
  function update(dt, st) {
    dt = clamp(dt || .016, .001, .1); if (st) state = { ...st, s: st.s || st.physics || st.state }; const s = st?.s || st?.physics || st?.state, driving = mode === 'drive' && gate.passed; flush(); readPad(); const cn = st?.camera || settings.camera; if (cn !== camNow) { camNow = cn; stage.classList.toggle('in', cn === 'cockpit'); }
    if (driving && (pad.lx || pad.ly)) spin(pad.lx * dt * ui.width * .55, pad.ly * dt * ui.width * .4);
    // steering: the last thing the driver touched wins
    const lim = settings.wheelTurn * PI / 180, kd = driving ? held('r') - held('l') : 0, sp = Math.abs(s?.speed || 0), full = 1 - .6 * smooth(8, 65, sp); // keys are all or nothing, so they ease off with speed
    if (kd) kSteer = Math.sign(kSteer) === -kd ? damp(kSteer, 0, 16, dt) + kd * dt * 2 : clamp(kSteer + kd * dt * 2.6, -full, full); else kSteer = damp(kSteer, 0, 9, dt);
    if (whl.id == null) { whl.ang = damp(whl.ang, 0, 9.5, dt); if (Math.abs(whl.ang) < .002) whl.ang = 0; }
    let want, tau; if (kd || Math.abs(kSteer) > .02) { want = kSteer; tau = .01; } else if (pad.steer) { want = curve(pad.steer) * full; tau = .06; } else if (settings.steer === 'tilt' && tilt.on) { want = curve(tilt.steer()); tau = .015; } else { want = curve(whl.ang / lim); tau = .012 + .05 * settings.steerFilter; }
    if (!driving) want = settings.steer === 'tilt' && tilt.on ? want : 0; input.steer = Math.abs(want - input.steer) < 5e-4 ? want : input.steer + (want - input.steer) * (1 - Math.exp(-dt / tau));
    const nosOn = driving && settings.nitro && (nosHeld || nosSlide || held('n') || pad.n > .5), B1 = driving ? Math.max(brk.want, held('b'), pad.b) : 0, G1 = driving ? Math.max(gas.want, held('g'), pad.g, nosOn && B1 < .1 ? 1 : 0) : 0, // nitro is no use without the throttle, so it opens it
      ease = (p, w, k) => { p.v += clamp(w - p.v, -dt * 11, dt * k); if (Math.abs(p.v - w) < .004) p.v = w; }; ease(gas, G1, keys.size ? 4.5 : 14); ease(brk, B1, keys.size ? 5 : 16);
    if (ign && driving) { // the pedals move, but the car waits for the key
      engine = st?.engine || engine; if (!ign.gone) { ign.update(dt, engine); if (ign.gone) stage.classList.remove('ign'); } askT -= dt; if (G1 > .3 && (engine === 'off' || engine === 'acc') && askT < 0) { askT = 3; ign.hint(); toast(starter === 'key' ? 'Turn the key to start the engine first.' : 'Press the start button first.'); }
    }
    if (driving && engine === 'on' && !settings.sawLook && s && sp > 1) { set({ sawLook: true }); toast('Drag the screen to look around', 3.5); }
    input.throttle = gas.v; input.brake = brk.v; input.hand = driving && (handHeld || held('h') || pad.h > .5) ? 1 : 0; input.nitro = nosOn && (!ign || engine === 'on') ? 1 : 0; if (nosOn !== nos.lit) { nos.lit = nosOn; nos.classList.toggle('on', nosOn); } input.gearUp = driving && upQ; input.gearDown = driving && dnQ; upQ = dnQ = false;   // each shift is true for exactly one update
    if (picker.isConnected && (pickT -= dt) < 0) togglePick(false);
    if (mode === 'settings') { liveBar.style.transform = `translateX(${input.steer * (ui.sheet.full - 90) / 2}px)`; if (st && (hudT += dt) > .5) { hudT = 0; text(fpsNote, `${Math.round(st.fps || 0)} frames a second on ${st.quality}, drawn at ${st.px || '?'} and sharpened to ${st.out || '?'} dots. One frame takes your phone ${st.gpu ? Math.round(st.gpu) + ' ms' : 'a moment'}; slowest lately ${Math.round(st.worst || 0)} ms.`); } }
    if (!driving) { showPedal(gas, amtG, true); showPedal(brk, amtB, false); return; }
    const ang = whl.id != null || (!(settings.steer === 'tilt' && tilt.on) && !kd && !pad.steer && Math.abs(kSteer) < .02) ? whl.ang : settings.steer === 'tilt' && tilt.on && !kd ? clamp(tilt.ang, -PI, PI) : input.steer * lim;
    wheelEl.classList.toggle('held', whl.id != null);
    { const d = Math.round(clamp(ang * 180 / PI, -359, 359)); if (d !== arcWas) { arcWas = d; arcA.setAttribute('stroke-dasharray', Math.abs(d) + ' 360'); arcA.setAttribute('transform', d < 0 ? 'translate(100 0) scale(-1 1) rotate(-90 50 50)' : 'rotate(-90 50 50)'); } }
    if (f1 && s && (liveT += dt) > .12) { liveT = 0; const q = s.gear + '|' + Math.round(s.speed * 3.6) + '|' + Math.round((s.nitro ?? 1) * 100); if (q !== liveK) { liveK = q; wheelShown = 1e9; } }
    if (Math.abs(ang - wheelShown) > .012 && !keysMode && engine === 'on' && wheelCv.width > 8) { wheelShown = ang; const wk = [custom.wheel, custom.badge, custom.caliper].join(); if (wk !== artKey) { artKey = wk; art = f1 ? f1WheelArt(spec.look.paint) : wheelArt({ ...spec.cabin, wheel: custom.wheel || spec.cabin.wheel }, custom.stitch || spec.cabin.accent || custom.caliper); hub = newHub(); } drawWheel(wheelCv, art, ang); if (f1) { if (s) art.live(wheelCv.getContext('2d'), wheelCv.width, ang, s, settings.units); } else { const hg = wheelCv.getContext('2d'), hz = wheelCv.width; hg.globalAlpha = 1; hg.globalCompositeOperation = 'source-over'; hg.setTransform(Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), hz / 2, hz / 2); hg.drawImage(hub.canvas, -hz * .085, -hz * .085, hz * .17, hz * .17); hg.setTransform(1, 0, 0, 1, 0, 0); } }
    showPedal(gas, amtG, true); showPedal(brk, amtB, false); if (!s) return;
    const n = Math.round(clamp(s.nitro ?? 1, 0, 1) * 100); if (n !== nos.n) { nos.n = n; ringArc.setAttribute('stroke-dasharray', n + ' 100'); nos.classList.toggle('dry', n < 2); }
    if (camNow !== 'cockpit' && (cluT += dt) > .03) { cluT = 0; drawCluster(s, performance.now() / 1000); } if (st.near && st.lap && track?.length > 2) trace.step(st.near, st.lap);
    { const sl = s.slip || [0, 0, 0, 0], drv = spec.drive.wheels, dr = drv === 'FWD' ? Math.max(sl[0], sl[1]) : drv === 'RWD' ? Math.max(sl[2], sl[3]) : Math.max(...sl), help = settings.assists !== 'off'; const f = (l, v) => { l.t = v ? .28 : (l.t || 0) - dt; };
      f(L.abs, s.abs ?? (help && brk.v > .5 && sp > 3 && Math.max(...sl) > .85)); f(L.tc, s.tc ?? (help && gas.v > .3 && brk.v < .1 && dr > .85)); f(L.esc, s.esc ?? (help && sp > 8 && gas.v < .3 && brk.v < .1 && Math.max(sl[2], sl[3]) > .9)); }     // the physics flags last one step, so hold each lamp a moment
    if (roam && (mapT += dt) > .032) { mapT = 0; drawRoam(s, st.traffic?.list || st.traffic); }
    if ((hudT += dt) < .066) return; hudT = 0;      // words, map and lamps 15 times a second
    if (roam) { vmax = Math.max(vmax, Math.abs(s.speed)); odo += Math.abs(s.speed) * .066; roamTick(s, st.near, st.traffic?.list || st.traffic); } else drawDots(s, st.near, st.traffic?.list || st.traffic); if (st.near && track?.length > 2) text(pos, `${(st.near.s / 1000).toFixed(1)} of ${(track.length / 1000).toFixed(1)} km`);
    const lap = st.lap; if (lap && !roam) { text(lt, lap.started === false ? 'First lap' : lapT(lap.time)); text(lbest, lap.best ? 'Best ' + lapT(lap.best, 2) : lap.started === false ? 'Timing starts at the line' : 'No best lap yet'); const d = trace.d; if (d == null) { if (!ldl.hidden) ldl.hidden = true; } else { if (ldl.hidden) ldl.hidden = false; text(ldl, (d < 0 ? '−' : '+') + Math.abs(d).toFixed(2)); const c = d < 0 ? 'kd-dl up' : 'kd-dl dn'; if (ldl.className !== c) ldl.className = c; } }

    light(L.abs, L.abs.t > 0); light(L.tc, L.tc.t > 0); light(L.esc, L.esc.t > 0); light(L.hand, !!input.hand);
    text(wxTime, clock(st.time ?? settings.time)); dress();
  }
  function dispose() { dead.abort(); unlisten(); clearTimeout(tstT); clearTimeout(flashT); clearTimeout(coinT); setHorn(false); stage.remove(); resizeFns = []; }

  setTimeout(() => { if (!dead.signal.aborted) art ??= f1 ? f1WheelArt(spec.look.paint) : wheelArt(spec.cabin, custom.caliper); }, 50);      // shaded while the loading screen is up, not on the first frame of driving
  layout(true); if (track) setTrack(track); dress(); vis(); ldl.hidden = true; document.fonts?.ready.then(() => { cluKey = ''; });
  on(host, 'scroll', () => { host.scrollTop = host.scrollLeft = 0; });
  Object.assign(ui, { coins, update, show, toast, setLoading, error, setTrack, layout, toLocal, dispose, refresh, setWorld, introduce, atlas, onResize: f => { resizeFns.push(f); }, wheelDom: wheelEl, startTilt, recentre: () => tilt.zero() });
  return Object.defineProperties(ui, { mode: { get: () => mode }, tilt: { get: () => ({ on: tilt.on, seen: tilt.seen, deg: tilt.ang * 180 / PI, flat: tilt.flat }) } });
}
