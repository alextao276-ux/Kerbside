// Cabin materials: tiling PBR textures made in code, the icon atlas, and the one shader patch every cabin material shares
// (moving parts by matrix index, baked occlusion on sky light, interior lamps at night).
import * as THREE from 'three';
import { U, patch, markCar, clamp, lerp } from './shared.js';
const { sin, cos, PI, abs, min, max, sqrt, floor, hypot } = Math;
const fr = v => v - floor(v), h2 = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const mod = (a, n) => ((a % n) + n) % n;
function vn(x, y, px, py = px) { const i = floor(x), j = floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const a = mod(i, px), b = mod(i + 1, px), c = mod(j, py), d = mod(j + 1, py); return lerp(lerp(h2(a, c), h2(b, c), u), lerp(h2(a, d), h2(b, d), u), v); }
const fbm = (x, y, p, o = 4) => { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * vn(x, y, p); x *= 2; y *= 2; p *= 2; a *= .5; } return s; };
function worley(x, y, p) { const i = floor(x), j = floor(y); let a = 9, b = 9, id = 0; for (let q = -1; q < 2; q++) for (let r = -1; r < 2; r++) { const m = mod(i + r, p), n = mod(j + q, p), dx = i + r + .5 + (h2(m, n) - .5) * .86 - x, dy = j + q + .5 + (h2(m + 91, n + 17) - .5) * .86 - y, d = sqrt(dx * dx + dy * dy); if (d < a) { b = a; a = d; id = h2(m + 7, n + 3); } else if (d < b) b = d; } return [a, b, id]; }
const st = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };

// fn(u, v) -> { h height (m), r roughness 0..1, c [r,g,b] sRGB 0..1 optional }; size = metres per tile
const RECIPES = {
  leather: { n: 256, size: .085, f: (u, v) => { const [a, b, id] = worley(u * 30 + fbm(u * 6, v * 6, 6, 2) * .8, v * 30, 30), e = st(0, .34, b - a), wr = fbm(u * 5, v * 5, 5); return { h: (e * .8 + id * .25 + wr * .5) * .00042, r: lerp(.72, .5, e) + (wr - .5) * .16 }; } },
  vinyl: { n: 256, size: .085, f: (u, v) => { const [a, b, id] = worley(u * 24 + fbm(u * 8, v * 8, 8, 2), v * 24 + fbm(v * 8, u * 8, 8, 2), 24), e = st(.02, .3, b - a); return { h: (e + id * .4) * .0004, r: lerp(.6, .4, e) }; } },
  plastic: { n: 256, size: .07, f: (u, v) => { const [a, b, id] = worley(u * 34, v * 34, 34), e = st(0, .4, b - a); return { h: (e * .7 + id * .3) * .00026, r: .66 + .14 * (1 - e) + (fbm(u * 8, v * 8, 8, 3) - .5) * .1 }; } },
  tough: { n: 256, size: .1, f: (u, v) => { const [a, b, id] = worley(u * 26, v * 26, 26), e = st(.03, .3, b - a); return { h: (e + id * .5) * .00046, r: .74 + .12 * (1 - e) }; } },
  alcantara: { n: 256, size: .11, f: (u, v) => { const n = fbm(u * 5, v * 5, 5, 4), f = vn(u * 128, v * 128, 128), g = .90 + n * .16 + (f - .5) * .16; return { h: f * .0002 + n * .00035, r: .92 + .08 * f, c: [g, g, g] }; } },
  carbon: { n: 256, size: .032, f: (u, v) => { const x = u * 8, y = v * 8, i = floor(x), j = floor(y), over = mod(i + j, 4) < 2, a = fr(x) - .5, b = fr(y) - .5, t = over ? a : b, l = over ? fr((y + mod(i, 4)) / 2) : fr((x + mod(j, 4)) / 2), fib = vn(over ? u * 128 : u * 6, over ? v * 6 : v * 128, over ? 128 : 6, over ? 6 : 128), g = (over ? .3 : .17) + fib * .1 - abs(t) * .12; return { h: (1 - t * t * 3) * .00022 + sin(l * PI) * .00016 + fib * .00002, r: .34 + fib * .12, c: [g, g, g * 1.03] }; } },
  brushed: { n: 256, size: .09, f: (u, v) => { const n = vn(u * 5, v * 256, 5, 256) * .6 + vn(u * 13, v * 128, 13, 128) * .4, g = .88 + n * .14; return { h: n * .00007, r: .27 + n * .2, c: [g, g, g] }; } },
  satin: { n: 128, size: .05, f: (u, v) => { const n = vn(u * 64, v * 64, 64); return { h: n * .00002, r: .3 + n * .06 }; } },
  gloss: { n: 128, size: .3, f: (u, v) => { const n = fbm(u * 8, v * 8, 8, 4), s = vn(u * 64, v * 64, 64); return { h: 0, r: .1 + n * .08 + (s > .93 ? .3 : 0) }; } },
  wood: { n: 512, size: .34, f: (u, v) => { const w = fbm(u * 3, v * 5, 5, 4), k = v * 9 + (fbm(u * 2, v * 3, 6, 3) - .5) * 5 + w * .7, ring = fr(k * 1), g = st(0, .75, ring) * (1 - st(.86, 1, ring)), p = vn(u * 26, v * 256, 26, 256), pore = p > .8 ? 1 : 0, fig = .5 + .5 * sin(u * 24 * PI + w * 9), t = clamp(.22 + g * .5 + (p - .5) * .22 + (fig - .5) * .1, 0, 1), d = 1 - pore * .3; return { h: -pore * .00003, r: .2 + pore * .2 + g * .05, c: [lerp(.20, .60, t) * d, lerp(.085, .34, t) * d, lerp(.035, .165, t) * d] }; } },
  fabric: { n: 256, size: .036, f: (u, v) => { const x = u * 32, y = v * 32, o = mod(floor(x) + floor(y), 2), a = fr(x) - .5, b = fr(y) - .5, n = vn(u * 64, v * 64, 64), g = .90 + n * .10 + (o ? .04 : -.04); return { h: (1 - (o ? a * a : b * b) * 4) * .00012 + n * .00005, r: .95, c: [g, g, g] }; } },
  suede: { n: 256, size: .05, f: (u, v) => { const n = fbm(u * 6, v * 6, 6, 4), f = vn(u * 128, v * 128, 128); return { h: f * .00006 + n * .0003, r: .72 + .2 * f + (n - .5) * .2 }; } },
  carpet: { n: 256, size: .09, f: (u, v) => { const n = vn(u * 100, v * 100, 100) * .6 + vn(u * 200, v * 200, 200) * .4, m = fbm(u * 5, v * 5, 5, 3), g = .6 + n * .5 + m * .2; return { h: n * .0009, r: .98, c: [g, g, g] }; } },
};
const cache = {};
// Repeating normal + roughness (G) + optional albedo, in metres so the grain is life size on every part.
export function pbr(name, aniso = 4) {
  const R = RECIPES[name], n = R.n;
  let d = cache[name];
  if (!d) {
    const H = new Float32Array(n * n), N = new Uint8Array(n * n * 4), O = new Uint8Array(n * n * 4); let C = null;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const q = R.f(x / n, y / n), i = y * n + x; H[i] = q.h; O[i * 4] = 255; O[i * 4 + 1] = clamp(q.r, 0, 1) * 255; O[i * 4 + 2] = 255; O[i * 4 + 3] = 255; if (q.c) { C ??= new Uint8Array(n * n * 4); for (let k = 0; k < 3; k++) C[i * 4 + k] = clamp(q.c[k], 0, 1) * 255; C[i * 4 + 3] = 255; } }
    const px = R.size / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, dx = (H[y * n + (x + 1) % n] - H[y * n + (x + n - 1) % n]) / (2 * px), dy = (H[(y + 1) % n * n + x] - H[(y + n - 1) % n * n + x]) / (2 * px), l = 1 / sqrt(1 + dx * dx + dy * dy); N[i * 4] = (.5 - dx * l * .5) * 255; N[i * 4 + 1] = (.5 - dy * l * .5) * 255; N[i * 4 + 2] = (.5 + l * .5) * 255; N[i * 4 + 3] = 255; }
    d = cache[name] = { N, O, C };
  }
  const mk = (a, srgb) => { if (!a) return null; const t = new THREE.DataTexture(a, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.repeat.setScalar(1 / R.size); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
  return { normalMap: mk(d.N), roughnessMap: mk(d.O), map: mk(d.C, true) };
}

// ---- icon atlas: white shapes with alpha, tinted by vertex colour and lit at night ----
const CELLS = 'fan ac frost rear heat recirc auto up down vol prev next phone mic plus minus cruise hazard lock window mirror light mode esc start wiper indl indr park P R N D S gate5 gate6 gate7 gate4 perf solid soft temp tempB seatl seatr info menu beam hand oil batt key usb v12 ring ok m1 m2 gap trac flag bag'.split(' ');
export const cell = n => { const i = max(0, CELLS.indexOf(n)), x = i % 8, y = floor(i / 8), e = .0045; return [x / 8 + e, 1 - (y + 1) / 8 + e, (x + 1) / 8 - e, 1 - y / 8 - e]; };
export function iconAtlas(aniso = 4) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024; const g = cv.getContext('2d'); g.strokeStyle = g.fillStyle = '#fff'; g.lineCap = g.lineJoin = 'round';
  const L = (...p) => { g.beginPath(); p.forEach((v, i) => i % 2 || (i ? g.lineTo(v, p[i + 1]) : g.moveTo(v, p[i + 1]))); g.stroke(); }, A = (x, y, r, a = 0, b = 2 * PI, f) => { g.beginPath(); g.arc(x, y, r, a, b); f ? g.fill() : g.stroke(); }, F = (...p) => { g.beginPath(); p.forEach((v, i) => i % 2 || (i ? g.lineTo(v, p[i + 1]) : g.moveTo(v, p[i + 1]))); g.closePath(); g.fill(); };
  const TX = (t, s = 58, y = 0, w = 700) => { g.font = `${w} ${s}px "Helvetica Neue",Arial,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 0, y + s * .04); };
  const waves = (x, y) => { for (const k of [-1, 0, 1]) { g.beginPath(); g.moveTo(x + k * 15, y + 18); g.bezierCurveTo(x + k * 15 - 12, y + 6, x + k * 15 + 12, y - 6, x + k * 15, y - 18); g.stroke(); } }, gate = (n, r) => { const c = Math.ceil((n + (r ? 1 : 0)) / 2); for (let i = 0; i < c; i++) { const x = (i - (c - 1) / 2) * 26; L(x, -26, x, 26); } L(-(c - 1) * 13, 0, (c - 1) * 13, 0); g.font = '700 19px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; for (let i = 1; i <= n + 1; i++) { const q = i > n ? 'R' : String(i), k = i - 1; g.fillText(q, ((k >> 1) - (c - 1) / 2) * 26, k % 2 ? 42 : -42); } };
  const D = {
    fan() { for (let i = 0; i < 3; i++) { g.save(); g.rotate(i * 2 * PI / 3); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-26, -14, -20, -44, 6, -40); g.bezierCurveTo(24, -34, 14, -14, 0, 0); g.fill(); g.restore(); } A(0, 0, 7, 0, 7, 1); }, ac() { TX('A/C', 48); }, frost() { g.beginPath(); g.moveTo(-42, 24); g.quadraticCurveTo(0, -4, 42, 24); g.lineTo(34, -26); g.quadraticCurveTo(0, -44, -34, -26); g.closePath(); g.stroke(); waves(0, 4); }, rear() { g.strokeRect(-38, -26, 76, 50); waves(0, 0); }, heat() { waves(0, -12); L(-28, 26, 28, 26); },
    recirc() { g.beginPath(); g.moveTo(-44, 18); g.lineTo(-40, -4); g.lineTo(-20, -8); g.lineTo(-8, -26); g.lineTo(20, -26); g.lineTo(32, -8); g.lineTo(44, -2); g.lineTo(44, 18); g.closePath(); g.stroke(); A(4, 2, 12, -2.4, 2); }, auto() { TX('AUTO', 38); }, up() { L(-22, 12, 0, -14, 22, 12); }, down() { L(-22, -12, 0, 14, 22, -12); }, vol() { F(-32, -10, -14, -10, 4, -28, 4, 28, -14, 10, -32, 10); A(4, 0, 18, -.8, .8); A(4, 0, 32, -.8, .8); }, prev() { F(24, -22, 24, 22, -4, 0); F(-2, -22, -2, 22, -30, 0); }, next() { F(-24, -22, -24, 22, 4, 0); F(2, -22, 2, 22, 30, 0); },
    phone() { g.save(); g.rotate(-.7); g.lineWidth = 15; g.beginPath(); g.arc(0, -18, 32, .5, PI - .5); g.stroke(); g.restore(); }, mic() { g.lineWidth = 22; L(0, -22, 0, 0); g.lineWidth = 7; A(0, -2, 22, 0, PI); L(0, 20, 0, 36); L(-14, 36, 14, 36); }, plus() { L(-20, 0, 20, 0); L(0, -20, 0, 20); }, minus() { L(-20, 0, 20, 0); }, cruise() { A(0, 6, 32, PI * .85, PI * 2.15); L(0, 6, 16, -14); F(-44, -20, -30, -26, -36, -10); }, hazard() { g.lineWidth = 9; L(0, -32, 36, 28, -36, 28, 0, -32); L(0, -10, 16, 16, -16, 16, 0, -10); }, lock() { g.fillRect(-24, -4, 48, 36); A(0, -8, 17, PI, 0); }, window() { g.strokeRect(-30, -32, 60, 60); L(-14, 0, 0, 14, 14, 0); L(0, -18, 0, 14); }, mirror() { g.beginPath(); g.ellipse(0, 0, 38, 24, 0, 0, 7); g.stroke(); L(-14, 12, 14, -12); }, light() { g.beginPath(); g.arc(-2, 0, 24, -PI / 2, PI / 2); g.closePath(); g.stroke(); for (const y of [-18, 0, 18]) L(-14, y, -42, y); }, mode() { TX('MODE', 38); }, esc() { TX('ESC', 42, -10); TX('OFF', 28, 24); },
    start() { TX('ENGINE', 21, -22); TX('START', 30, 2); TX('STOP', 26, 27); }, wiper() { A(0, 26, 46, -2.5, -.64); L(0, 26, 24, -10); }, indl() { F(-42, 0, -6, -34, -6, -14, 40, -14, 40, 14, -6, 14, -6, 34); }, indr() { F(42, 0, 6, -34, 6, -14, -40, -14, -40, 14, 6, 14, 6, 34); }, park() { A(0, 0, 27); TX('P', 34); A(0, 0, 42, -.7, .7); A(0, 0, 42, PI - .7, PI + .7); }, gate5() { gate(5, 1); }, gate6() { gate(6); }, gate7() { gate(7, 1); }, gate4() { gate(4); },
    perf() { for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) A(-56 + i * 16 + (j % 2 ? 8 : 0) - 4, -56 + j * 16, 4.6, 0, 7, 1); }, solid() { g.fillRect(-64, -64, 128, 128); }, soft() { const q = g.createRadialGradient(0, 0, 4, 0, 0, 58); q.addColorStop(0, '#fff'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(-64, -64, 128, 128); }, temp() { TX('21.5', 50); }, tempB() { TX('21.0', 50); }, seatl() { L(-14, -34, -8, 14, 24, 14); waves(20, -14); }, seatr() { L(14, -34, 8, 14, -24, 14); waves(-20, -14); }, info() { TX('i', 60); }, menu() { for (const y of [-18, 0, 18]) L(-26, y, 26, y); }, beam() { g.beginPath(); g.arc(-2, 0, 24, -PI / 2, PI / 2); g.closePath(); g.stroke(); for (const y of [-18, 0, 18]) L(-14, y, -42, y + 10); }, usb() { L(-30, 0, 30, 0); F(30, -8, 44, 0, 30, 8); A(-32, 0, 7, 0, 7, 1); L(-10, 0, 2, -18, 14, -18); L(-2, 0, 8, 16, 18, 16); }, v12() { TX('12V', 44); }, ring() { g.lineWidth = 5; A(0, 0, 56); }, ok() { TX('OK', 48); }, m1() { TX('M1', 46); }, m2() { TX('M2', 46); }, gap() { F(-44, 16, -40, 0, -24, -4, -14, -20, 10, -20, 20, 16); for (const x of [30, 40, 50]) L(x, -8, x, 14); }, trac() { L(-24, 30, -10, 8, -24, -10); L(24, 30, 10, 8, 24, -10); F(-22, -36, 22, -36, 28, -16, -28, -16); }, bag() { TX('AIRBAG', 30); }, hand() { TX('PULL', 34); },
  };
  CELLS.forEach((n, i) => { g.save(); g.beginPath(); g.rect(i % 8 * 128, floor(i / 8) * 128, 128, 128); g.clip(); g.translate(i % 8 * 128 + 64, floor(i / 8) * 128 + 64); g.lineWidth = 7; (D[n] || (() => TX(n.toUpperCase(), n.length > 1 ? 44 : 76)))(); g.restore(); });
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t;
}

// ---- shared shader patch ----
export const PARTS = 22;
export const makeUniforms = () => ({ uParts: { value: Array.from({ length: PARTS }, () => new THREE.Matrix4()) }, uCabInv: { value: new THREE.Matrix4() }, uCabEnv: { value: .85 }, uBack: { value: 0 }, uAmb: { value: new THREE.Color(0, 0, 0) }, uHandO: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
  uLampP: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, uLampC: { value: [0, 0, 0, 0].map(() => new THREE.Color(0, 0, 0)) } });
export function cabMat(C, params, kind = '', extra) {
  const M = params.clearcoat != null ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial, m = new M({ vertexColors: true, side: THREE.DoubleSide, ...params });
  patch(m, 'cab' + kind, s => {
    for (const k of ['uParts', 'uCabInv', 'uCabEnv', 'uBack', 'uAmb', 'uLampP', 'uLampC', 'uHandO']) s.uniforms[k] = C[k];
    if (extra) Object.assign(s.uniforms, extra); s.uniforms.uAmbient = U.uAmbient; s.uniforms.uSunColor = U.uSunColor;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
attribute float ao; attribute float part; uniform mat4 uParts[${PARTS}]; uniform mat4 uCabInv; varying float vAo; varying vec3 vCP; varying vec3 vCN;`)
      .replace('#include <beginnormal_vertex>', 'mat4 cabP = uParts[int(part + .5)];\nvec3 objectNormal = mat3(cabP) * normal;')
      .replace('#include <begin_vertex>', 'vec3 transformed = (cabP * vec4(position, 1.)).xyz; vAo = ao; { mat4 q = uCabInv * modelMatrix; vCP = (q * vec4(transformed, 1.)).xyz; vCN = mat3(q) * objectNormal; }');
    if (kind === 'glove') s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `{ vec2 w = fwidth(vColor.rg) * .7 + .015, e = abs(vColor.rg - .5); vec2 k = smoothstep(-w, w, vColor.rg - .5); vec3 c = mix(mix(uGlove[0], uGlove[1], k.x), uGlove[2], k.y); diffuseColor.rgb *= c * (1. - .55 * (1. - smoothstep(w.x, w.x + .05, e.x)) * (1. - k.y)); }`).replace('#include <common>', 'uniform vec3 uGlove[3];\n#include <common>');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying float vAo; varying vec3 vCP; varying vec3 vCN; uniform float uCabEnv, uBack; uniform vec3 uAmb, uLampP[4], uLampC[4], uAmbient, uSunColor; uniform vec4 uHandO[6];`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + (kind === 'icon' ? 'totalEmissiveRadiance = vAo > 2.5 ? diffuseColor.rgb * .9 : vAo > 1.5 ? uAmb : diffuseColor.rgb * uBack; if (vAo > 1.5 && vAo < 2.5) diffuseColor.rgb = vec3(.08);' : ''))
      .replace('#include <aomap_fragment>', `
{ float a = min(vAo, 1.), nv = saturate(dot(normal, normalize(vViewPosition)));
  #ifndef HAND
  { vec3 hn = normalize(vCN) * faceDirection; for (int i = 0; i < 6; i++) { vec3 d = uHandO[i].xyz - vCP; float r2 = uHandO[i].w * uHandO[i].w, l2 = dot(d, d) + 1e-6; a *= 1. - .85 * clamp((dot(hn, d) / sqrt(l2) + .35) * r2 / max(l2, r2), 0., 1.); } } // hands shade what they hold
  #endif
  reflectedLight.indirectDiffuse *= a * uCabEnv;
  reflectedLight.indirectSpecular *= saturate(pow(nv + a, exp2(-9. * roughnessFactor - 1.)) - 1. + a) * uCabEnv;
  ${params.clearcoat != null ? 'clearcoatSpecularIndirect *= a * uCabEnv;' : ''}
  vec3 q = vec3(0.), n = normalize(vCN) * faceDirection;
  for (int i = 0; i < 4; i++) { vec3 d = uLampP[i] - vCP; float r = dot(d, d) + .003; q += uLampC[i] * (max(dot(n, d) / sqrt(r), 0.) + .06) / (r + .02); }
  // sun and sky bounced once off seats and trim, so shaded corners stay readable
  q += (uAmbient * .38 + uSunColor * .05) * (.35 + .65 * a) * (1. + 1.2 * max(-n.y, 0.));
  reflectedLight.indirectDiffuse += diffuseColor.rgb * q * (.25 + .75 * a); }`);
  });
  return markCar(m);
}
// Transparent cabin pieces must leave the destination alpha alone (0 = car, 1 = world).
export const keepAlpha = (m, premultiplied) => { m.transparent = true; m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = premultiplied ? THREE.OneFactor : THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; return m; };
