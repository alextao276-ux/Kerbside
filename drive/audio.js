// Car sound, synthesised from the engine in the spec. No samples.
// The engine is modelled per firing event: each cylinder's exhaust pulse at its real crank angle and on its real bank, down a pipe (waveguide), through a
// muffler; plus intake pulses, valve gear and, for diesels, combustion knock. That is pre-rendered into short seamless loops at a set of engine speeds, on and off
// load, and played as phase-locked, pitched, crossfaded AudioBufferSourceNodes. Every loop holds whole engine cycles starting at crank angle 0, so
// neighbouring loops line up pulse for pulse and never beat or cancel. Channel 0 = exhaust, channel 1 = engine bay.
import { clamp, lerp, smooth, rng } from './shared.js';
const SR = 44100, PI2 = Math.PI * 2, { min, max, abs, exp, sin, cos, tan, tanh, sqrt, round, random } = Math;
const pause = () => new Promise(r => { if (typeof MessageChannel === 'undefined') return setTimeout(r); const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

// ---------------------------------------------------------------- engine description
// Firing order as [crank degrees, bank] over one 720 degree cycle.
export function firing(e) {
  const n = max(1, e.cyl), even = (k, bank) => Array.from({ length: k }, (_, i) => [i * 720 / k, bank(i)]);
  if (e.layout === 'rotary') { const r = clamp(n > 4 ? 2 : n, 1, 4); return { kind: 'rotary', list: even(r * 2, i => i % 2) }; }        // one pulse per rotor per shaft turn
  if (e.layout === 'v' || e.layout === 'w') {
    if (n === 8) return e.redline >= 7900 ? { kind: 'flat-plane V8', list: even(8, i => i % 2) } : { kind: 'cross-plane V8', list: even(8, i => [0, 1, 1, 0, 1, 0, 0, 1][i]) };
    if (n === 10) return { kind: 'V10', list: e.redline > 7400 ? even(10, i => i % 2) : Array.from({ length: 10 }, (_, i) => [(i >> 1) * 144 + (i & 1 ? 54 : 0), i % 2]) }; // big low-revving V10s fire 54/90
    if (n === 2) return { kind: 'V-twin', list: [[0, 0], [270, 1]] };
    return { kind: 'V' + n, list: even(n, i => i % 2) };
  }
  if (e.layout === 'flat') return n === 4 ? { kind: 'boxer 4', list: even(4, i => i >> 1) } : { kind: 'flat-' + n, list: even(n, i => i % 2) };
  return { kind: 'inline-' + n, list: n === 2 ? [[0, 0], [270, 0]] : even(n, i => n === 6 ? i % 2 : 0) };
}
export function describe(spec, custom = {}) {
  const e = spec.engine, f = firing(e), tune = clamp(custom.tune || 0, 0, 1), st = spec.cabin.style, sty = spec.style, truck = spec.perf.kg > 5000 || sty === 'truck', turbo = e.asp === 'turbo', rotary = f.kind === 'rotary';
  const open = clamp((sty === 'super' ? .86 : st === 'sport' ? .6 : st === 'classic' ? .66 : st === 'luxury' ? .16 : st === 'utility' ? .3 : .26) + (f.list.length >= 8 && !truck ? .06 : 0) + tune * .22 - (turbo ? .06 : 0) - (e.diesel ? .14 : 0) + (rotary ? .15 : 0), .08, 1);
  const vc = max(.1, e.litres / max(1, e.cyl)), len = clamp((sty === 'super' || (e.layout === 'flat' && e.cyl === 6) ? .42 : .74) * spec.dims.length, 1, 5);
  return {
    ...f, n: f.list.length, e, open, vc, len, turbo, sup: e.asp === 'super', diesel: e.diesel, rotary, truck, classic: st === 'classic', sport: st === 'sport' || sty === 'super' || tune > .4, tune, ev: e.type === 'ev', idle: e.idle || 800, redline: e.redline,
    boxer: f.kind === 'boxer 4', cross: f.kind === 'cross-plane V8', twoBank: f.list.some(p => p[1]),
    fc: 480 * 13 ** open, seed: spec.name || 'car',
  };
}
export function points(d) { const a = d.idle * .92, b = d.redline * 1.01, n = clamp(round(Math.log(b / a) / Math.log(1.37)) + 1, 4, 9); return Array.from({ length: n }, (_, i) => a * (b / a) ** (i / (n - 1))); }

// One seamless loop. load 0 or 1. Returns { rpm (exact), ex, bay } with whole cycles and all filters in their periodic steady state.
export function renderLoop(d, rpmWant, load) {
  const cyc = 120 / rpmWant, C = max(3, round((rpmWant < d.idle * 1.6 ? 1.15 : rpmWant < d.redline * .45 ? .8 : .6) / cyc)), N = round(C * cyc * SR), rpm = C * 120 * SR / N, per = N / C, R = rng(d.seed + round(rpmWant) + load), x = clamp((rpmWant - d.idle) / (d.redline - d.idle), 0, 1);
  const b0 = new Float32Array(N), b1 = new Float32Array(N), inn = new Float32Array(N), tick = new Float32Array(N), knock = new Float32Array(N), ms = SR / 1000, deg = per / 720;
  const rot = d.rotary, rough = (rot ? lerp(.38, .05, min(1, x * 4)) : d.diesel ? .12 : d.classic ? .13 : .06) * (load ? .7 : 1.25) * lerp(1.3, .7, x);
  // exhaust pulse: fast blowdown, then the piston pushing the rest out. More load = more pressure left at valve opening = a sharper, stronger front.
  const vs = (d.vc / .5) ** .33, tr = ms * (load ? .11 : .3) * vs * (d.turbo ? 1.7 : 1) * (d.diesel ? 1.5 : 1) * (rot ? .55 : 1), td = ms * (load ? 1.25 : 1.6) * vs * lerp(1.35, .8, x), A = load ? 1 : .34, hump = (load ? .3 : .22) * lerp(.7, 1.15, x), hl = 190 * deg;
  const plen = min(N, Math.ceil(hl + td * 4)), headers = d.boxer ? 2.3 : d.classic ? .55 : d.sport ? .18 : .35, half = d.twoBank ? 1 : .5; // spread of runner lengths, ms
  const nc = d.n, runner = Array.from({ length: nc }, (_, i) => (R() - .5) * headers * ms * (d.boxer ? .2 : 1)), trim = Array.from({ length: nc }, () => 1 + (R() - .5) * (d.classic ? .16 : .08));
  for (let c = 0; c < C; c++) for (let i = 0; i < nc; i++) {
    const [an, bank] = d.list[i], amp = A * trim[i] * (1 + (R() - .5) * 2 * rough), t0 = (c * 720 + an + (R() - .5) * rough * 5) * deg + runner[i] + (d.boxer && bank ? 2.3 * ms : 0) + 20, miss = rot && load === 0 && x < .12 && R() < .22 ? .25 : 1, buf = bank ? b1 : b0, k0 = Math.ceil(t0);
    for (let k = 0; k < plen; k++) { const t = k + k0 - t0, p = (1 - exp(-t / tr)) * exp(-t / td) + (t < hl ? hump * sin(Math.PI * t / hl) ** 2 : 0); buf[((k0 + k) % N + N) % N] += amp * miss * p; }
    // intake stroke about 1.1 turns after the exhaust opens; valve ticks; diesel knock near the firing itself
    const ti = (c * 720 + an + 250) * deg, il = (nc > 6 ? 105 : 150) * deg, ia = (load ? 1 : .16) * (1 + (R() - .5) * .1), ki = Math.ceil(ti); for (let k = 0; k < il; k++) inn[(ki + k) % N] -= ia * sin(Math.PI * k / il) ** 1.5;
    if (!rot) for (const [a, g] of [[118, .5], [372, .7], [498, .4]]) tick[round((c * 720 + an + a) * deg) % N] += g * (.7 + R() * .6);
    if (d.diesel) { const a = (load ? 1 : lerp(.72, .12, min(1, x * 3))) * lerp(1, .5, x) * (.55 + R() * .9); for (let k = 0; k < 14; k++) knock[(round((c * 720 + an - 130 + 720) * deg) + k) % N] += a * (R() - .3) * exp(-k / 5); }
    else tick[round((c * 720 + an + 590) * deg) % N] += (d.turbo ? .9 : .35) * (.6 + R() * .8); // injectors
  }
  // filters, run once over the end of the loop first so that the start already carries the tail
  const pre = min(N, round(.32 * SR)), ex = new Float32Array(N), bay = new Float32Array(N), nz = new Float32Array(N); for (let i = 0; i < N; i++) nz[i] = R() * 2 - 1;
  const c0 = 420 + 160 * x + 60 * load, D0 = round(2 * d.len / c0 * SR), D1 = round(2 * d.len * (d.classic ? 1.07 : 1.025) / c0 * SR), dl0 = new Float32Array(D0), dl1 = new Float32Array(D1), refl = lerp(.3, .48, d.open), kl = 1 - exp(-PI2 * lerp(900, 2600, d.open) / SR);
  const fc = d.fc * (load ? 1.4 : .72) * lerp(.85, 1.2, x), g = tan(Math.PI * min(.45, fc / SR)), kq = 1.25, a1 = 1 / (1 + g * (g + kq)), leak = .03 + .2 * d.open ** 2, kr = 1 - exp(-PI2 * 190 / SR), kh = 1 - exp(-PI2 * 28 / SR);
  const pk = (f, q, db) => { const w = PI2 * f / SR, al = sin(w) / 2 / q, G = 10 ** (db / 40), n = 1 + al / G; return [(1 + al * G) / n, -2 * cos(w) / n, (1 - al * G) / n, -2 * cos(w) / n, (1 - al / G) / n]; };
  const big = (2.4 / max(.6, d.e.litres)) ** .28, P1 = pk(118 * big, 1.3, 4), P2 = pk(d.classic || d.cross ? 265 : d.sport ? 460 : 340, 1.5, d.open > .5 ? 5 : 3), P3 = pk(rot ? 1750 : d.sport ? 1250 : 900, 1.3, d.open > .5 ? 5 : 1.5);
  const drive = (load ? lerp(1.1, 2.6, d.open) : .8) * (rot ? 1.5 : 1), turbN = (load ? .2 : .1) * (d.turbo ? 1.25 : 1) * (rot ? 1.4 : 1), mix1 = !d.twoBank ? 0 : d.boxer ? .72 : d.cross ? .3 : d.kind === 'flat-6' ? .84 : .93;
  let i0 = 0, i1 = 0, f0 = 0, f1 = 0, s1 = 0, s2 = 0, rl = 0, hp = 0, z = [0, 0, 0, 0, 0, 0]; const [a, bq, cq] = [P1, P2, P3];
  // engine bay resonators: [freq, decay, gain] excited by ticks or knock; intake trumpet
  const res = d.diesel ? [[820, .0035, .8], [1650, .003, 1], [2700, .0022, .8], [4300, .0015, .5]] : [[2300, .0011, .5], [4100, .0009, .8], [6400, .0007, .5]], rz = res.map(([f, t]) => { const r = exp(-1 / (t * SR)); return [2 * r * cos(PI2 * f / SR), -r * r, 0, 0]; });
  const fi = (d.sport ? 430 : d.classic ? 260 : 330) * (.5 / d.vc) ** .2 * (d.turbo ? .8 : 1), wi = PI2 * fi / SR, ri = exp(-Math.PI * fi / 2.4 / SR), i2 = 2 * ri * cos(wi), i3 = -ri * ri, wj = PI2 * fi * 2.7 / SR, rj = exp(-Math.PI * fi * 2.7 / 3 / SR), j2 = 2 * rj * cos(wj), j3 = -rj * rj; let u1 = 0, u2 = 0, v1 = 0, v2 = 0, nl = 0, nh = 0, bh = 0;
  const inG = (load ? 1 : .35) * (d.diesel ? .22 : d.turbo ? .55 : 1), inN = load ? .1 : .06, tkG = lerp(.5, 1, x) * (d.classic ? 1.5 : 1), kn = 1 - exp(-PI2 * 2600 / SR), kn2 = 1 - exp(-PI2 * 500 / SR);
  for (let n = -pre; n < N; n++) {
    const i = (n + N) % N, m = n + pre, e0 = b0[i], e1 = b1[i], ns = nz[i];
    // two pipes with an inverted, dulled reflection from the open end
    let y0 = e0 * (1 + ns * turbN), y1 = e1 * (1 + nz[(i + 7919) % N] * turbN); const q0 = m % D0, q1 = m % D1; f0 += (dl0[q0] - f0) * kl; f1 += (dl1[q1] - f1) * kl; y0 -= refl * f0; y1 -= refl * f1; dl0[q0] = y0; dl1[q1] = y1;
    let v = (half === 1 ? y0 + y1 * mix1 : y0); hp += (v - hp) * kh; v = tanh((v - hp) * drive) / drive; rl += (v - rl) * kr; v = v * .45 + (v - rl) * 1.1; // steep pulses distort, then the open end radiates highs better than lows
    const h = (v - s1 * (g + kq) - s2) * a1, bp = s1 + g * h, lp = s2 + g * bp; s1 = bp + g * h; s2 = lp + g * bp; let o = lp + leak * v; // muffler: two-pole low pass with a leak
    for (let p = 0; p < 3; p++) { const c = p === 0 ? a : p === 1 ? bq : cq, w = o, r = c[0] * w + z[p * 2]; z[p * 2] = c[1] * w - c[3] * r + z[p * 2 + 1]; z[p * 2 + 1] = c[2] * w - c[4] * r; o = r; }
    // engine bay
    const fl = inn[i], qn = nz[(i + 3001) % N]; nl += (qn - nl) * kn; nh += (nl - nh) * kn2; const un = (fl * .06 + (nl - nh) * abs(fl) * inN * .5) * inG, uu = un + i2 * u1 + i3 * u2; u2 = u1; u1 = uu; const vv = un * .8 + j2 * v1 + j3 * v2; v2 = v1; v1 = vv; let bo = uu * .5 + vv * .35;
    const src = d.diesel ? knock[i] * 1.5 + tick[i] * .12 : tick[i] * .16 * tkG; for (let r = 0; r < rz.length; r++) { const q = rz[r], w = src + q[0] * q[2] + q[1] * q[3]; q[3] = q[2]; q[2] = w; bo += w * res[r][2] * (d.diesel ? .34 : .5); }
    bo += (e0 + e1) * .16; bh += (bo - bh) * kh * 1.5; bo -= bh; if (n >= 0) { ex[n] = o; bay[n] = bo; }
  }
  // Hold the firing note itself: at some speeds a pipe resonance would let a half order or an overtone drown it. Whole cycles, so this stays seamless.
  { const part = h => { const w = PI2 * h * C / N, k = 2 * cos(w); let p = 0, q = 0; for (let i = 0; i < N; i++) { const s = ex[i] + k * p - q; q = p; p = s; } const re = p - q * cos(w), im = q * sin(w); return [2 / N * sqrt(re * re + im * im), re, im]; }; // Goertzel, for the h-th multiple of the cycle
    let sub = 0, over = 0; for (let h = 1; h < nc; h++) sub = max(sub, part(h)[0]); for (let h = 2; h < 6; h++) over = max(over, part(h * nc)[0]);
    const F = part(nc), hz = nc * rpm / 120, want = max(sub * 1.35, over * lerp(.6, 1.6, smooth(40, 85, hz))); if (F[0] < want) { // x[n] = 2/N * Re(X e^(iw(n-N)))
      let cs = 0, sn = 0; const w = PI2 * nc * C / N; for (let i = 0; i < N; i++) { cs += ex[i] * cos(w * i); sn += ex[i] * sin(w * i); } const g = (want / max(1e-9, F[0]) - 1) * 2 / N; for (let i = 0; i < N; i++) ex[i] += g * (cs * cos(w * i) + sn * sin(w * i)); } }
  const level = (b, t) => { let s = 0, p = 0, dc = 0; for (let i = 0; i < N; i++) dc += b[i]; dc /= N; for (let i = 0; i < N; i++) { b[i] -= dc; s += b[i] * b[i]; } s = sqrt(s / N) || 1; const k = t / s; for (let i = 0; i < N; i++) { const v = b[i] * k; b[i] = abs(v) > .6 ? (v < 0 ? -1 : 1) * (.6 + .4 * tanh((abs(v) - .6) / .4)) : v; p = max(p, abs(b[i])); } return p; };
  level(ex, load ? lerp(.12, .23, x) : lerp(.07, .062, x)); level(bay, load ? lerp(.09, .2, x) : d.diesel ? lerp(.05, .02, min(1, x * 3)) : lerp(.034, .024, x)); return { rpm, ex, bay, cycles: C };
}

// ---------------------------------------------------------------- one-shots and noise beds, all rendered once
const wrapFade = (b, n) => { const N = b.length - n, o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = b[i]; for (let i = 0; i < n; i++) { const t = i / n; o[i] = b[i] * sqrt(t) + b[N + i] * sqrt(1 - t); } return o; }; // crossfade tail into head: seamless noise
const bandpass = (b, f, q) => { let l = 0, h = 0; const g = 2 * sin(Math.PI * min(f, SR / 7) / SR), o = new Float32Array(b.length); for (let i = 0; i < b.length; i++) { l += g * h; const p = b[i] - l - h / q; h += g * p; o[i] = h; } return o; };
const norm = (b, pk) => { let p = 1e-9; for (const v of b) p = max(p, abs(v)); for (let i = 0; i < b.length; i++) b[i] *= pk / p; return b; };
const rmsTo = (b, t) => { let s = 0; for (const v of b) s += v * v; s = t / (sqrt(s / b.length) || 1); for (let i = 0; i < b.length; i++) b[i] *= s; return b; };
const make = (sec, f) => { const N = round(sec * SR), o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = f(i / SR, i); return o; };
const FX = {
  white: r => rmsTo(wrapFade(make(2.3, () => r() * 2 - 1), 8000), .25),
  pink: r => { let a = 0, b = 0, c = 0; return rmsTo(wrapFade(make(3.2, () => { const w = r() * 2 - 1; a = .99765 * a + w * .099; b = .963 * b + w * .2965; c = .57 * c + w * 1.0527; return a + b + c + w * .1848; }), 9000), .22); },
  roll: r => { const n = make(3.1, () => r() * 2 - 1), a = bandpass(n, 850, 1.1), b = bandpass(n, 170, 1.4), c = bandpass(n, 2100, 1.2); return rmsTo(wrapFade(make(3.1, (t, i) => a[i] * .8 + b[i] * 1.5 + c[i] * .25), 9000), .2); },
  gravel: r => { let e = 0; const o = make(2.6, () => { if (r() < .018) e += r() ** 3 * 2; e *= .985; return e * (r() * 2 - 1); }); return rmsTo(wrapFade(bandpass(o, 2300, .8), 7000), .2); },
  squeal: r => { let p = 0, q = 0, w = 0, d = 0; return rmsTo(wrapFade(make(2.4, () => { w += ((r() * 2 - 1) - w) * .004; d += ((r() * 2 - 1) - d) * .02; const f = 830 * (1 + w * 1.6 + d * .25); p += f / SR; q += f * 1.507 / SR; return (sin(PI2 * p) + .55 * sin(PI2 * p * 2 + .5) + .3 * sin(PI2 * p * 3) + .35 * sin(PI2 * q)) * (1 + d * 3) + (r() * 2 - 1) * .5; }), 9000), .2); },
  scrape: r => { let e = 0; const n = make(2.4, () => { if (r() < .004) e = 1; e *= .996; return (r() * 2 - 1) * (.35 + e); }), a = bandpass(n, 1450, 5), b = bandpass(n, 2650, 7), c = bandpass(n, 420, 2), h = bandpass(n, 4700, 5); return rmsTo(wrapFade(make(2.4, (t, i) => a[i] + b[i] * .8 + c[i] + h[i] * .5), 8000), .22); },
  roof: r => { const N = round(3.2 * SR), o = new Float32Array(N), M = N - 8000; for (let k = 0; k < 950; k++) { const at = (r() * M) | 0, f = 380 + r() * 1500, a = r() ** 3 * .9 + .05, tau = SR * (.002 + r() * .006), L = min(2200, (tau * 6) | 0); for (let i = 0; i < L; i++) o[(at + i) % M] += a * sin(PI2 * f * i / SR) * exp(-i / tau); } let l = 0; for (let i = 0; i < M; i++) { l += ((r() * 2 - 1) - l) * .12; o[i] += l * .12; } return rmsTo(o.slice(0, M), .13); },
  thunder: r => { let a = 0, b = 0, g = 0, c = 0; return norm(make(6, t => { const w = r() * 2 - 1; if (r() < .00035) g = .35 + r(); g *= .99993; a += (w - a) * .012; b += (a - b) * .03; c += (w - c) * .3; const env = min(1, t / .02) * exp(-t / 1.9) * (.45 + g); return (b * 14 + a * 1.5) * env + c * exp(-t / .09) * .5; }), .95); },
  hit: r => { let l = 0; return norm(make(.7, t => { const w = r() * 2 - 1; l += (w - l) * .2; return sin(PI2 * (62 * t + 1.6 * (1 - exp(-t * 28)))) * exp(-t / .1) * 1.1 + l * exp(-t / .055) * 1.6 + w * exp(-t / .012) * .5 + (sin(PI2 * 311 * t) + sin(PI2 * 523 * t) * .7 + sin(PI2 * 887 * t) * .5) * exp(-t / .07) * .22 + (r() < .006 * exp(-t / .2) ? w * .5 : 0); }), .95); },
  glass: r => { const o = new Float32Array(round(.9 * SR)); for (let k = 0; k < 46; k++) { const at = (r() ** 2 * .5 * SR) | 0, f = 2600 + r() * 6500, a = r() * .5, tau = SR * (.008 + r() * .03); for (let i = 0; i < tau * 5 && at + i < o.length; i++) o[at + i] += a * sin(PI2 * f * i / SR) * exp(-i / tau); } return norm(o, .7); },
  bov: r => { let l = 0, h = 0; return norm(make(.5, t => { const w = r() * 2 - 1, f = lerp(.36, .1, min(1, t / .3)); l += f * h; const p = w - l - h * .9; h += f * p; return h * min(1, t / .006) * exp(-t / .13); }), .8); },
  flutter: r => { let l = 0, h = 0, p = 0; return norm(make(.62, t => { const w = r() * 2 - 1, f = .2; l += f * h; const q = w - l - h * .55; h += f * q; p += lerp(30, 17, t / .62) / SR; const c = p % 1; return h * exp(-c * 5) * min(1, c * 30) * exp(-t / .28); }), .8); },
  nitro: r => { const n = make(2.3, () => r() * 2 - 1), a = bandpass(n, 5600, 1), b = bandpass(n, 260, 1.1), c = bandpass(n, 900, 1.5); return rmsTo(wrapFade(make(2.3, (t, i) => a[i] * .9 + b[i] * 1.6 + c[i] * .5), 8000), .25); },
  crunch: r => { let e = 0; const n = make(2.2, () => { if (r() < .006) e = r(); e *= .9965; return (r() * 2 - 1) * (.1 + e); }); return rmsTo(wrapFade(bandpass(n, 1200, .8), 7000), .2); },
  // the lock's detents: a hard tick, then the spring behind it
  click: r => { let l = 0; return norm(make(.09, t => { const w = r() * 2 - 1; l += (w - l) * .5; return l * exp(-t / .0016) * 1.6 + (sin(PI2 * 2900 * t) * .5 + sin(PI2 * 4700 * t) * .35) * exp(-t / .004) + (t > .012 ? (sin(PI2 * 1700 * t) * .4 + w * .2) * exp(-(t - .012) / .006) : 0) + sin(PI2 * 240 * t) * exp(-t / .012) * .5; }), .8); },
  // the fuel pump priming under the back seat
  prime: r => { let p = 0, l = 0; return norm(make(1.5, t => { p += (188 + 22 * min(1, t * 5)) / SR; l += ((r() * 2 - 1) - l) * .12; return (sin(PI2 * p) + .5 * sin(PI2 * p * 2.02) + .25 * sin(PI2 * p * 5.1) + l * 1.2) * min(1, t / .05) * min(1, max(0, 1.5 - t) / .12); }), .5); },
  // a wheel dropping into a hole: a dull body knock and a little rattle
  thump: r => { let l = 0, m = 0; return norm(make(.34, t => { const w = r() * 2 - 1; l += (w - l) * .06; m += (w - m) * .3; return (sin(PI2 * (48 * t + .9 * (1 - exp(-t * 30)))) * exp(-t / .07) + l * exp(-t / .045) * 2.2 + (m - l) * exp(-t / .02) * .25) * min(1, t / .002) * min(1, (.34 - t) / .05); }), .8); },
  // leaves and twigs dragging along the bodywork
  rustle: r => { let e = 0; const n = make(2.1, () => { if (r() < .0016) e = .3 + r(); e *= .9993; return (r() * 2 - 1) * (.08 + e * (r() < .15 ? 1.6 : .7)); }), a = bandpass(n, 3400, .8), b = bandpass(n, 900, 1); return rmsTo(wrapFade(make(2.1, (t, i) => a[i] + b[i] * .6), 7000), .18); },
  // spray thrown up under the car
  splash: r => { let l = 0; const n = make(2.2, () => r() * 2 - 1), a = bandpass(n, 700, .7), b = bandpass(n, 2900, .8); return rmsTo(wrapFade(make(2.2, (t, i) => { l += ((r() * 2 - 1) - l) * .002; return (a[i] * 1.2 + b[i] * .7) * (1 + l * 14); }), 8000), .22); },
};
// How each loose surface sounds: level, pitch, brightness (Hz)
const LOOSE = { verge: [1, 1, 5000], grass: [.55, .95, 3000], sand: [.9, .8, 2200], beach: [.8, .75, 2000], gravel: [1.1, 1.05, 5500], dirt: [.85, .8, 2400], track: [.95, .9, 3500], rock: [1.1, 1.2, 6000], mud: [.8, .55, 900], forest: [.75, .85, 2800], scrub: [.75, .9, 3400], field: [.65, .85, 2600] }, HARD = { road: 1, kerb: 1, bridge: 1, pavement: 1, plaza: 1 }, NATURE = { grass: 1, forest: 1, scrub: 1, field: 1, dirt: 1, track: 1 };
// An exhaust pop: unburnt fuel going off in the pipe
const pop = (r, d) => { let l = 0; const f = 95 + r() * 60, k = r(); return norm(make(.22, t => { const w = r() * 2 - 1; l += (w - l) * (.25 + .3 * d.open); return l * exp(-t / (.008 + .012 * k)) * 2 + sin(PI2 * f * t) * exp(-t / .035) * .9 + sin(PI2 * f * 2.63 * t + 1) * exp(-t / .02) * .6; }), .9); };
// Starter motor: gear whine that labours on each compression stroke
const starter = (r, d) => { let p = 0, l = 0; const T = d.truck ? 1 : .72, hz = 4.6 * d.n / 4 * .9; return norm(make(T + .06, t => { const c = .5 + .5 * sin(PI2 * hz * t), f = (d.classic ? 270 : 360) * (1 - .16 * c) * min(1, .4 + t * 6); p += f / SR; l += ((r() * 2 - 1) - l) * .2; return ((p % 1) * 1.4 - .7 + .5 * sin(PI2 * p * 2.98) + l * .8) * (.5 + .5 * c) * min(1, t / .02) * min(1, max(0, T + .05 - t) / .05); }), .5); };

export function createAudio(spec, custom = {}, opt = {}) {
  let d = describe(spec, custom), ctx = null, live = null, on = false, dead = false, gen = 0; const cfg = { master: .9, engine: 1, road: .7, ambience: .7 };
  const R = rng((spec.name || 'car') + 'fx'), raw = { loops: null, fx: {}, pops: null, starter: null }; let ready;
  // ---- rendering starts at once, in slices, and needs no AudioContext
  let left = 6; const breathe = async t0 => { if (performance.now() - t0.t > left) { await pause(); t0.t = performance.now(); } };
  async function render() {
    const me = ++gen, t0 = { t: performance.now() }; let loops = null;
    if (!d.ev) { loops = []; const pts = points(d), order = [0, ...pts.keys()].filter((v, i) => i === 0 || v !== 0); for (const i of order) for (const load of [0, 1]) { const l = renderLoop(d, pts[i], load); (loops[i] ??= { rpm: pts[i] })[load ? 'on' : 'off'] = l; await breathe(t0); if (me !== gen || dead) return; } }
    raw.loops = loops;
    for (const k in FX) if (!raw.fx[k]) { raw.fx[k] = FX[k](R); await breathe(t0); if (me !== gen || dead) return; }
    raw.pops = d.ev ? [] : [0, 1, 2, 3].map(() => pop(R, d)); raw.starter ??= d.ev ? null : starter(R, d); await breathe(t0);
  }
  ready = render();

  // ---- the graph
  const bufferAt = (rate, ...ch) => { const b = new AudioBuffer({ length: ch[0].length, numberOfChannels: ch.length, sampleRate: rate }); ch.forEach((c, i) => b.copyToChannel(c, i)); return b; }, buffer = (...ch) => bufferAt(SR, ...ch);
  function graph() {
    const G = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }, F = (type, f, q, to) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (to) b.connect(to); return b; };
    const loop = (buf, to, when = 0) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(to); s.start(when); L.src.push(s); return s; };
    const osc = (type, f, to) => { const o = ctx.createOscillator(); if (typeof type === 'string') o.type = type; else o.setPeriodicWave(type); o.frequency.value = f; o.connect(to); o.start(); L.src.push(o); return o; };
    const L = live = { src: [], G, F, osc, bufs: {}, last: new Map() }, fx = L.bufs; for (const k in raw.fx) fx[k] = buffer(raw.fx[k]); fx.pops = raw.pops.map(p => buffer(p)); if (raw.starter) fx.starter = buffer(raw.starter);
    // master: gentle compressor, then a soft clipper so that nothing can ever hit the rail
    const clip = ctx.createWaveShaper(), cv = new Float32Array(1025); for (let i = 0; i < 1025; i++) { const x = i / 512 - 1, a = abs(x) * 1.6; cv[i] = (x < 0 ? -1 : 1) * (a < .55 ? a : .55 + .42 * tanh((a - .55) / .42)); } clip.curve = cv; clip.connect(ctx.destination);
    L.master = G(0, G(1 / 1.6, clip)); const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -15; comp.knee.value = 14; comp.ratio.value = 3.2; comp.attack.value = .006; comp.release.value = .16; comp.connect(L.master); const trim = G(.74, comp); // the browser adds make-up gain
    // a little more weight under the engine: a low shelf, with a subsonic cut so it costs no headroom
    const weight = F('lowshelf', 150, .7, trim), sub = F('highpass', 28, .7, weight); weight.gain.value = 3.5; L.eng = G(1, sub); L.road = G(1, trim); L.amb = G(1, trim); L.dry = trim;
    // cabin: a very short, dull room
    const hz = ctx.sampleRate, ir = new Float32Array(round(.11 * hz)), ir2 = new Float32Array(ir.length); for (const b of [ir, ir2]) { let l = 0; for (let i = 0; i < b.length; i++) { l += ((R() * 2 - 1) - l) * .35; b[i] = l * exp(-i / (hz * .021)); } for (const [t, g] of [[.0031, .5], [.0052, .38], [.0079, .3], [.0113, .2]]) b[round(t * hz * (b === ir ? 1 : 1.13))] += g; }
    const conv = ctx.createConvolver(); conv.normalize = true; conv.buffer = bufferAt(hz, ir, ir2); // a convolver only takes a buffer at the output's own rate, which is 48 kHz on phones
    L.wet = G(0, trim); conv.connect(L.wet); L.room = G(1, conv);
    // exhaust and engine bay paths, each with a filter that closes in the cabin
    L.exG = G(1, L.eng); L.exF = F('lowpass', 9000, .5, L.exG); L.exB = F('peaking', 95, .9, L.exF); L.exB.gain.value = 0; L.exSend = G(.5, L.room); L.exG.connect(L.exSend); L.cut = G(1, L.exB); L.chop = G(1, L.cut);
    L.bayG = G(.3, L.eng); L.bayF = F('lowpass', 9000, .5, L.bayG); L.baySend = G(.6, L.room); L.bayG.connect(L.baySend); L.bay = G(1, L.bayF);
    const lfo = osc('square', 15, L.lfoF = F('lowpass', 90, .5)); L.lfoG = G(0, L.chop.gain); L.lfoF.connect(L.lfoG); L.lfo = lfo;
    const t0 = ctx.currentTime + .03;
    if (raw.loops) { // all loops start together and are pitched by the same factor of their own speed, so their crank angles stay equal
      const split = ctx.createChannelSplitter(2); L.engIn = G(0); L.engIn.connect(split); split.connect(L.chop, 0); split.connect(L.bay, 1);
      L.loops = raw.loops.map(p => { const o = { rpm: p.rpm }; for (const k of ['off', 'on']) { const g = o[k + 'G'] = G(0, L.engIn); o[k + 'R'] = p[k].rpm; o[k] = loop(buffer(p[k].ex, p[k].bay), g, t0); o[k].playbackRate.value = d.idle / p[k].rpm; } return o; });
    }
    // induction
    if (d.turbo && !d.ev) { L.tuG = G(0, L.bay); L.tu1 = osc('sine', 2000, L.tuG); const g2 = G(.35, L.tuG); L.tu2 = osc('sine', 3000, g2); L.tuNG = G(0, L.bay); L.tuN = F('bandpass', 3000, 2.2, L.tuNG); loop(fx.white, L.tuN); }
    if (d.sup) { const n = new Float32Array(9), z = new Float32Array(9); n.set([0, 1, .5, .32, .3, .12, .1, .05, .04]); L.scG = G(0, L.bay); L.sc = osc(ctx.createPeriodicWave(z, n), 200, L.scG); }
    // gear mesh: final drive and gear pair
    { const n = new Float32Array(7), z = new Float32Array(7); n.set([0, 1, .42, .2, .1, .06, .03]); L.gwG = G(0, L.bay); L.gw = osc(ctx.createPeriodicWave(z, n), 100, L.gwG); }
    if (d.e.type !== 'ice') { // motor: orders of shaft speed. 8 poles, 48 slots, reduction gear of 27 teeth; the inverter sings on its own
      const wave = o => { const n = new Float32Array(97), z = new Float32Array(97); for (const k in o) { n[k] = o[k] * cos(k); z[k] = o[k] * sin(k * 2.4); } return ctx.createPeriodicWave(z, n, { disableNormalization: true }); };
      L.evG = G(0, L.bay); L.evLP = F('lowpass', 7000, .5, L.evG); L.ev1G = G(0, L.evLP); L.ev1 = osc(wave({ 4: .16, 8: .34, 9: .1, 16: .1, 24: .3, 27: .14, 48: .16, 54: .05, 72: .04, 96: .03 }), 0, L.ev1G); L.ev2G = G(0, L.evLP); L.ev2 = osc(wave({ 8: .2, 24: .12, 27: .3, 48: .3, 54: .1, 96: .08 }), 0, L.ev2G);
      L.invG = G(0, L.bay); L.inv = osc('triangle', 8000, G(.6, L.invG)); L.inv2 = osc('sine', 8400, G(.35, L.invG)); L.inv3 = osc('sine', 7600, G(.35, L.invG)); L.avG = G(0, L.eng); L.av1 = osc('sine', 220, L.avG); L.av2 = osc('sine', 331, G(.6, L.avG)); L.av3 = osc('triangle', 440, G(.18, L.avG));
    }
    // road and air
    const bed = (name, k, bus, type, f, q) => { const g = L[k + 'G'] = G(0, bus), fl = L[k + 'F'] = F(type, f, q, g); L[k] = loop(fx[name], fl); return g; };
    bed('roll', 'ro', L.road, 'lowpass', 3000, .5); bed('gravel', 'gr', L.road, 'lowpass', 5000, .5); bed('crunch', 'sn', L.road, 'lowpass', 5000, .5); bed('squeal', 'sq', L.road, 'lowpass', 5000, .6); bed('white', 'sp', L.road, 'highpass', 2600, .5); bed('scrape', 'sc2', L.road, 'lowpass', 7000, .5);
    bed('rustle', 'ru', L.road, 'lowpass', 8000, .5); bed('splash', 'wa', L.road, 'lowpass', 7000, .5); bed('pink', 'ci', L.amb, 'lowpass', 190, .8); bed('pink', 'le', L.amb, 'bandpass', 2600, .5); // city hum, leaves
    L.kbG = G(0, L.road); L.kbF = F('lowpass', 420, 2, L.kbG); L.kb = osc('sawtooth', 20, L.kbF); // rumble strip
    bed('pink', 'wi', L.amb, 'lowpass', 600, .6); bed('white', 'wh', L.amb, 'bandpass', 1500, .7); bed('pink', 'gu', L.amb, 'bandpass', 380, 1.1); bed('roof', 'rr', L.amb, 'lowpass', 5000, .5); bed('white', 're', L.amb, 'bandpass', 4200, .4); bed('nitro', 'ni', L.eng, 'lowpass', 9000, .5);
    L.roSend = G(.35, L.room); L.roG.connect(L.roSend); L.rrSend = G(.5, L.room); L.rrG.connect(L.rrSend); L.niSend = G(.3, L.room); L.niG.connect(L.niSend);
    L.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : G(1); L.pan.connect(L.amb); bed('pink', 'tr', L.pan, 'lowpass', 1400, .6);
    // horn: two notes a third apart, or a truck's air horn
    L.hoG = G(0, L.dry); L.hoF = F('lowpass', d.truck ? 1500 : 2900, .8, L.hoG); const hp = F('peaking', d.truck ? 600 : 1900, 1.2, L.hoF); hp.gain.value = 8; for (const f of d.truck ? [155, 196, 233] : d.classic ? [330, 415] : [418, 512]) osc('sawtooth', f, G(.3, hp));
    return L;
  }
  // ---- parameter ramps; tiny changes are skipped
  let now = 0; const T = (p, v, tc = .03) => { const l = live.last.get(p); if (l !== undefined && abs(v - l) <= abs(l) * .004 + 1e-5) return; live.last.set(p, v); p.setTargetAtTime(v, now, tc); };
  function shot(buf, to, gain = 1, rate = 1, delay = 0, lp = 0, send = 0) {
    if (!buf || !live) return; const s = ctx.createBufferSource(), g = live.G(gain, to); s.buffer = buf; s.playbackRate.value = rate; let f = null; if (lp) { f = live.F('lowpass', lp, .5, g); s.connect(f); } else s.connect(g); let q = null; if (send) { q = live.G(send, live.room); g.connect(q); }
    s.onended = () => { s.disconnect(); g.disconnect(); f?.disconnect(); q?.disconnect(); }; s.start(ctx.currentTime + delay); return s;
  }
  // one bird: a few short sliding whistles
  function chirp(g) {
    const t0 = ctx.currentTime + .02, base = 2300 + random() * 2200, n = 2 + (random() * 4 | 0), up = random() < .5 ? 1.25 : .8, o = ctx.createOscillator(), a = live.G(0), pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) { pan.pan.value = random() * 1.6 - .8; a.connect(pan); pan.connect(live.amb); } else a.connect(live.amb);
    a.gain.setValueAtTime(0, t0); o.connect(a); for (let i = 0; i < n; i++) { const t = t0 + i * (.09 + .03 * random()), f = base * (1 + random() * .15); o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * up, t + .055); a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + .012); a.gain.linearRampToValueAtTime(0, t + .06); }
    o.start(t0); o.stop(t0 + n * .13 + .1); o.onended = () => { o.disconnect(); a.disconnect(); pan?.disconnect(); };
  }
  const st = { rpm: 0, load: 0, thr: 0, boost: 0, gear: 1, lift: 9, popT: 0, popN: 0, limT: 9, nitro: false, age: 0, flare: 0, flareT: 9, cock: null, gust: 0, near: null, thumpT: 0, birdT: 3, wet: false, pend: [], hornOn: false, boardT: 0, eng: 'auto' };
  const crankT = () => d.ev ? 0 : raw.starter ? raw.starter.length / SR - .08 : d.truck ? .98 : .7;
  const wakeUp = () => { st.age = 0; const t = ctx.currentTime; live.master.gain.setValueAtTime(0, t); live.master.gain.linearRampToValueAtTime(cfg.master, t + .06); live.last.set(live.master.gain, cfg.master); };
  const ignite = () => { const t = ctx.currentTime; st.flareT = -crankT();
    if (d.ev) { for (const [f, w] of [[523, 0], [784, .13], [1046, .26]]) { const g = live.G(0, live.amb), o = ctx.createOscillator(); o.frequency.value = f; o.connect(g); g.gain.setValueAtTime(0, t + w); g.gain.linearRampToValueAtTime(.09, t + w + .03); g.gain.setTargetAtTime(0, t + w + .05, .16); o.start(t + w); o.stop(t + w + 1.2); o.onended = () => { o.disconnect(); g.disconnect(); }; } }
    else shot(live.bufs.starter, live.bay, .9); };

  // ---- page life: iOS suspends or interrupts audio, so come back on return and on the next touch
  let held = false; const wake = () => { if (on && !held && ctx && !dead && !hidden() && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume?.().catch(() => {}); }, hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const vis = () => { if (!ctx || !on || opt.context) return; if (hidden()) ctx.suspend().catch(() => {}); else wake(); }, away = () => { if (ctx && on && !opt.context) ctx.suspend().catch(() => {}); };
  const listen = a => { if (typeof document === 'undefined') return; const f = a ? 'addEventListener' : 'removeEventListener'; document[f]('visibilitychange', vis); window[f]('pagehide', away); window[f]('pageshow', wake); window[f]('focus', wake); for (const e of ['pointerdown', 'touchend', 'keydown']) window[f](e, wake, { passive: true }); };

  const api = {
    get ready() { return ready; }, get context() { return ctx; }, info: () => ({ kind: d.kind, pulses: d.n, open: d.open, fc: d.fc, points: raw.loops?.map(l => l.rpm), ready: !!raw.pops }),
    // Call from a tap: the context is made and resumed inside the gesture, the sound follows as soon as the loops are ready.
    async start() {
      if (on || dead) return; on = true; left = 14; try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
      if (!ctx) { try { ctx = opt.context || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); } catch { on = false; return; } listen(true); if (!opt.context) ctx.resume?.().catch(() => {}); }
      let w; do { w = ready; await w; } while (w !== ready); if (dead || !on || live) return; try { graph(); } catch (e) { console.error(e); if (live) { try { kill(live); } catch {} live = null; } return; } live.lv = null; api.set({}); wakeUp(); st.flareT = st.eng === 'off' ? -1e9 : 9; if (st.eng === 'auto') ignite();
    },
    // the driver's key: 'off' keeps the engine silent, ignite() cranks it and returns how long the starter turns
    hold() { st.eng = 'off'; st.flareT = -1e9; },
    ignite() { st.eng = 'on'; if (live) ignite(); return crankT(); },
    click(k = 1) { if (live) shot(live.bufs.click, live.bay, .5 * k, .95 + random() * .1, 0, 0, .2); },
    prime() { if (live && !d.ev && !d.classic) shot(live.bufs.prime, live.bay, .16, 1, .06, 900, .3); },
    set(s) { for (const k in cfg) if (Number.isFinite(s?.[k])) cfg[k] = clamp(s[k], 0, 1.5); if (!live) return; now = ctx.currentTime; if (st.age > .1 && !held) T(live.master.gain, cfg.master, .05); T(live.eng.gain, cfg.engine, .05); T(live.road.gain, cfg.road * 1.1, .05); T(live.amb.gain, cfg.ambience * 1.1, .05); T(live.wet.gain, st.cock ? .55 : 0, .08); },
    setCustom(c) { const n = describe(spec, c || {}), same = abs(n.open - d.open) < .02; custom = c || {}; if (same) return; d = n; st.rpm = 0; const mine = gen + 1; ready = render().then(() => { if (live && on && !dead && gen === mine) { st.rpm = 0; const old = live; now = ctx.currentTime; old.master.gain.cancelScheduledValues(now); old.master.gain.setTargetAtTime(0, now, .04); setTimeout(() => kill(old), 400); graph(); st.age = 1; st.flareT = st.eng === 'off' ? -1e9 : 9; live.master.gain.setTargetAtTime(cfg.master, now, .08); live.last.set(live.master.gain, cfg.master); api.set({}); st.cock = null; } }); },
    pause(v) { // fades out, then stops the clock; the car's sound carries on from the same place
      v = !!v; if (v === held) return; held = v; if (!ctx || !on || opt.context || ctx.state === 'closed') return; if (v) { api.horn(false); if (live) { now = ctx.currentTime; T(live.master.gain, 0, .025); } setTimeout(() => { if (held && on) ctx.suspend().catch(() => {}); }, 140); }
      else { wake(); if (live) { now = ctx.currentTime; T(live.master.gain, cfg.master, .04); } } },
    horn(v) { v = !!v; if (!live || v === st.hornOn) return; st.hornOn = v; now = ctx.currentTime; T(live.hoG.gain, v ? (st.cock ? .16 : .3) : 0, v ? .012 : .03); },
    hit(k = .5) { if (!live) return; k = clamp(k, 0, 1.6); if (k < .03) return; shot(live.bufs.hit, live.road, .25 + k * .85, 1.25 - k * .35 + random() * .1, 0, 900 + 7000 * k, .3); if (k > .55) shot(live.bufs.glass, live.road, (k - .4) * .5, .9 + random() * .2, .02); },
    thunder(delay = 0, k = 1) { if (!live) return; const far = clamp(delay / 6, 0, 1); shot(live.bufs.thunder, live.amb, k * lerp(1.1, .5, far), lerp(1.05, .8, far) * (.93 + random() * .14), max(0, delay), lerp(6000, 420, far ** .6) * (st.cock ? .5 : 1), .15); },
    stop() { if (dead) return; dead = true; on = false; gen++; listen(false); const c = ctx, l = live; live = null; if (!c) return; try { l?.master.gain.cancelScheduledValues(c.currentTime); l?.master.gain.setTargetAtTime(0, c.currentTime, .03); } catch {} setTimeout(() => { if (l) kill(l); if (!opt.context) c.close?.().catch(() => {}); }, 180); },
    update(dt, s, env = {}) {
      const L = live; if (!L || !s || ctx.state === 'closed') return; now = ctx.currentTime; dt = min(dt, .1); st.age += dt; st.flareT += dt; const B = L.bufs;
      const v = abs(s.speed || 0), sp = Math.hypot(s.vx || 0, s.vz || 0) || v, cock = !!env.cockpit, rain = clamp(env.rain || 0, 0, 1), type = env.surfaceType || s.surface || 'road', mk = !!HARD[type], lo = LOOSE[type], red = d.redline, thr = s.throttle ?? s.load ?? 0;
      // ---- view
      if (cock !== st.cock) { st.cock = cock; const k = .09; T(L.exF.frequency, cock ? lerp(520, 1500, d.open) : 12000, k); T(L.exB.gain, cock ? 5 : 0, k); T(L.bayF.frequency, cock ? 3600 : 11000, k); T(L.wet.gain, cock ? .55 : 0, k); T(L.roF.frequency, cock ? 750 : 3200, k); T(L.sqF.frequency, cock ? 2100 : 7000, k); T(L.niF.frequency, cock ? 2600 : 11000, k); T(L.sc2F.frequency, cock ? 2600 : 8000, k); if (st.hornOn) T(L.hoG.gain, cock ? .16 : .3); }
      // ---- engine
      let rpm = max(0, s.rpm || 0), load = clamp(s.load || 0, 0, 1); const jump = load - st.load; st.load = load;
      if (!d.ev && L.loops) {
        const f = st.flareT; if (f < 0) rpm = d.idle * .5; else if (f < 2) rpm = max(rpm, d.idle * (1 + 1.1 * smooth(0, .16, f) * exp(-max(0, f - .16) * 2.6))); if (f > 0 && f < .25) load = max(load, .55);
        rpm *= 1 + (rpm < d.idle * 1.4 ? .006 * sin(now * 2.7) + .005 * sin(now * 6.1) : 0); T(L.engIn.gain, f > -.02 ? 1 : 0, .025);
        if (abs(rpm - st.rpm) > st.rpm * .0004) { st.rpm = rpm; for (const p of L.loops) { p.off.playbackRate.setTargetAtTime(rpm / p.offR, now, .018); p.on.playbackRate.setTargetAtTime(rpm / p.onR, now, .018); } }
        const P = L.loops, lr = Math.log(max(1, rpm)), up = load ** .55, off = sqrt(max(0, 1 - up * up)); let k = 0; while (k < P.length - 2 && rpm > P[k + 1].rpm) k++; const t = clamp((lr - Math.log(P[k].rpm)) / Math.log(P[k + 1].rpm / P[k].rpm), 0, 1);
        for (let i = 0; i < P.length; i++) { const w = i === k ? (1 - t) ** .8 : i === k + 1 ? t ** .8 : 0; T(P[i].onG.gain, w * up, .022); T(P[i].offG.gain, w * off * .95, .022); }
        T(L.exG.gain, cock ? lerp(.7, .95, d.open) : 1, .09); T(L.bayG.gain, cock ? .85 : d.diesel ? .55 : .3, .09);
        // limiter: 15 Hz spark cut
        if (s.limiter) st.limT = 0; else st.limT += dt; const li = st.limT < .1 && !d.diesel; T(L.lfoG.gain, li ? .32 : 0, .02); T(L.chop.gain, li ? .62 : 1, .02);
        // gear change: a dip, and a crack from the quick boxes on the way up
        if (s.gear !== st.gear) { const a = +s.gear || 0, b = +st.gear || 0; if (a > b && b > 0 && load + thr > .8) { L.cut.gain.setTargetAtTime(.3, now, .006); L.cut.gain.setTargetAtTime(1, now + (spec.drive.gearbox === 'manual' ? .12 : .045), .02); if (d.sport && spec.drive.gearbox !== 'manual' && rpm > red * .55) shot(B.pops[(random() * 4) | 0], L.exB, .55 + .3 * d.open, .75 + random() * .2, .02); } st.gear = s.gear; }
        // overrun: pops after lifting off at speed
        if (thr < .08 && rpm > red * .42) { st.lift += dt; if (st.popN > 0 && (st.popT -= dt) < 0) { st.popN--; st.popT = .03 + random() ** 2 * .22; const g = (.12 + random() ** 2 * .55) * (.35 + .75 * d.open); shot(B.pops[(random() * 4) | 0], L.exB, g, .8 + random() * .7, random() * .015); if (random() < .3) shot(B.pops[(random() * 4) | 0], L.exB, g * .6, 1.1 + random() * .5, .025 + random() * .03); } }
        else if (thr > .5 && rpm > red * .5 && !d.diesel && (d.sport || (d.classic && d.open > .6))) { st.popN = (d.sport ? 7 : 3) + ((random() * 8 * d.open) | 0); st.popT = .05; st.lift = 0; }
        // turbo: whistle with shaft speed, hiss with flow, and the air let go when the throttle shuts
        if (d.turbo) { const b = s.boost || 0, f0 = (d.truck ? 1500 : 2100) + (d.truck ? 3600 : 6200) * sqrt(b); T(L.tu1.frequency, f0, .05); T(L.tu2.frequency, f0 * 1.31, .05); T(L.tuG.gain, .018 * b * b * (cock ? 1.3 : 1) * (d.diesel ? 1.7 : 1), .05); T(L.tuN.frequency, 1500 + 3500 * b, .05); T(L.tuNG.gain, .16 * b ** 1.5 * (.35 + .65 * load), .05); st.hold = max(b, (st.hold || 0) - dt * 2); if (jump < -.35 && st.hold > .45 && st.age > 2 && now - (st.bovT || 0) > .5) { st.bovT = now; const fl = !d.diesel && (d.tune > .3 || d.classic); shot(fl ? B.flutter : B.bov, L.bay, (d.diesel ? .16 : fl ? .75 : d.sport ? .5 : .24) * st.hold, (d.truck ? .6 : .92) + random() * .12, 0, 0); } }
        if (d.sup) { T(L.sc.frequency, max(20, rpm / 60 * 9.3), .018); T(L.scG.gain, (.012 + .085 * load) * smooth(.08, .8, rpm / red), .04); }
      } else if (d.ev) { T(L.exG.gain, 0); T(L.bayG.gain, cock ? .8 : .62, .09); }
      // ---- gear mesh and motors
      const wh = v / (spec.dims.tyre / 2) / PI2, rev = s.gear === 'R'; T(L.gw.frequency, clamp(wh * (rev ? 62 : 41), 10, 6000), .02); T(L.gwG.gain, (d.ev ? .012 : rev ? .06 : .008 + .018 * d.tune + (d.classic || d.truck ? .02 : 0)) * smooth(1, 14, v) * (.4 + .6 * abs(s.load || 0)) * (cock ? 1.6 : 1), .04);
      if (L.ev1) { const hz = rpm / 60 * (d.ev ? 1 : .6), ld = s.load || 0, m = d.ev ? 1 : .15, go = smooth(1, 40, hz); T(L.ev1.frequency, hz, .018); T(L.ev2.frequency, hz * 1.0008, .018); T(L.evG.gain, m * .5 * go * lerp(1, .55, smooth(120, 280, hz)), .04); T(L.ev1G.gain, .2 + .8 * max(0, ld), .04); T(L.ev2G.gain, .12 + 1.5 * max(0, -ld) + .25 * max(0, ld), .04); T(L.evLP.frequency, 2200 + 6500 * abs(ld), .05);
        const c = 7600 + 1700 * smooth(20, 200, hz); T(L.inv.frequency, c, .06); T(L.inv2.frequency, c + hz * 8, .03); T(L.inv3.frequency, c - hz * 8, .03); T(L.invG.gain, m * .016 * abs(ld) * (1 - .8 * smooth(4, 30, v)), .04); T(L.avG.gain, d.ev ? (cock ? .012 : .05) * (1 - smooth(5, 9, v)) * smooth(.15, 1, v) : 0, .1); const a = 200 + v * 22; T(L.av1.frequency, a, .06); T(L.av2.frequency, a * 1.503, .06); T(L.av3.frequency, a * 2.01, .06); }
      // ---- nitro
      const ni = !!s.nitroOn; if (ni !== st.nitro) { st.nitro = ni; if (ni) shot(B.bov, L.eng, .5, 1.5, 0, 0, .2); else shot(B.bov, L.eng, .4, .8); } T(L.niG.gain, ni ? (cock ? .42 : .55) : 0, ni ? .05 : .09); T(L.ni.playbackRate, .85 + .3 * rpm / red, .06);
      // ---- tyres
      const q = clamp(v / 45, 0, 1.6), rg = q ** 1.15 * (cock ? .62 : .5); T(L.roG.gain, mk ? rg * (type === 'kerb' ? 1.3 : 1) : rg * .5, .05); T(L.ro.playbackRate, .62 + .5 * q, .08); T(L.grG.gain, lo ? min(.85, sp * .035) * lo[0] * (cock ? .6 : 1) : 0, .05); T(L.gr.playbackRate, (.6 + .5 * q) * (lo ? lo[1] : 1), .08); if (lo) T(L.grF.frequency, lo[2] * (cock ? .55 : 1), .08); T(L.snG.gain, type === 'snow' ? min(.7, sp * .045) : 0, .05);
      T(L.spG.gain, mk ? rain * min(.5, (v / 40) ** 1.4 * .5) * (cock ? .35 : 1) : 0, .08); T(L.kbG.gain, type === 'kerb' ? min(.5, sp * .03) : 0, .02); T(L.kb.frequency, clamp(sp / .32, 5, 180), .02);
      const sl = s.slip || [0, 0, 0, 0], sm = max(sl[0], sl[1], sl[2], sl[3]), sa = (sl[0] + sl[1] + sl[2] + sl[3]) / 4, qz = clamp((sm - .06) * .9 + sa * .4, 0, 1); T(L.sqG.gain, mk ? qz ** 1.3 * .5 * smooth(.5, 5, max(sp, sm * 8)) * (1 - .75 * rain) : 0, .035); T(L.sq.playbackRate, lerp(1.16, .84, qz) * (1 + .05 * sin(now * 3.3)) * (d.truck ? .7 : 1), .05); if (!mk && sm > .3) T(L.grG.gain, .5 * sm, .04);
      T(L.sc2G.gain, clamp((s.scrape || 0) * .7, 0, .7), .03); T(L.sc2.playbackRate, .75 + .5 * q, .05); if ((s.impact || 0) > .04 && opt.autoHit) api.hit(s.impact);
      // ---- suspension, water, plants
      st.thumpT -= dt; const knock = max(s.thump || 0, min(1, s.land || 0)); if (knock > .14 && st.thumpT <= 0) { st.thumpT = .11; shot(B.thump, L.road, min(.8, .15 + knock * .65) * (cock ? 1 : .7), 1.15 - knock * .3 + random() * .12, 0, cock ? 1400 : 5000, cock ? .25 : 0); if ((s.land || 0) > .5) shot(B.hit, L.road, min(.6, s.land * .4), .7, 0, 900, .2); }
      const wet = clamp(s.splash || 0, 0, 1); T(L.waG.gain, wet * .6 * (cock ? .6 : 1), .05); T(L.wa.playbackRate, .75 + .4 * q, .08); if (wet > .15 && !st.wet) { st.wet = true; shot(B.splash, L.road, min(.8, .25 + v * .025), 1.3, 0, 3500); } else if (wet < .04) st.wet = false;
      const br = clamp(s.brush || 0, 0, 1); T(L.ruG.gain, br * .55 * (cock ? .65 : 1), br > .05 ? .025 : .12); T(L.ru.playbackRate, .8 + .4 * q, .1);
      // ---- place: env.place = 'city' | 'nature' | 'coast'; without it, open ground counts as nature
      const place = env.place || (NATURE[type] ? 'nature' : ''), calm = (1 - smooth(8, 30, v)) * (cock ? .45 : 1), night = clamp(env.night || 0, 0, 1);
      T(L.ciG.gain, place === 'city' ? .32 * (cock ? .5 : 1) * (1 - .5 * night) : 0, .8); T(L.leG.gain, place === 'nature' ? (.018 + .03 * clamp(env.wind || 0, 0, 1.5)) * calm : 0, .8);
      if (place === 'nature' && night < .5 && rain < .2 && calm > .2 && (st.birdT -= dt) < 0) { st.birdT = 1.5 + random() * 5; chirp(.03 * calm * cfg.ambience); }
      // ---- air, rain, passing cars
      const wv = v / 40, wind = clamp(env.wind || 0, 0, 1.5); T(L.wiG.gain, min(1.1, wv * wv * (cock ? .3 : .42)), .08); T(L.wiF.frequency, (cock ? 260 : 420) + 900 * wv * (cock ? .5 : 1), .1); T(L.whG.gain, min(.25, wv ** 3 * .05) * (cock ? .8 : 1), .08); T(L.whF.frequency, 900 + 900 * wv, .1); st.gust = .5 + .3 * sin(now * .47) + .2 * sin(now * 1.13 + 1); T(L.guG.gain, wind * .3 * st.gust * (cock ? .35 : 1), .25); T(L.guF.frequency, 260 + 320 * st.gust * (.5 + wind), .3);
      T(L.rrG.gain, rain * (cock ? .85 : .12), .2); T(L.reG.gain, rain * (cock ? .05 : .2), .2);
      const tr = env.traffic?.list || (Array.isArray(env.traffic) ? env.traffic : null); if (tr && Number.isFinite(s.x)) { // nearest car: air pushed aside, panned to its side
        let bd = 1e9, bs = 0, side = 0; const cy = cos(s.yaw), sy = sin(s.yaw); for (let i = 0; i < tr.length; i++) { const c = tr[i]; if (!c) continue; const dx = c.x - s.x, dz = c.z - s.z, dd = dx * dx + dz * dz; if (dd < bd) { bd = dd; side = dx * cy - dz * sy; bs = Math.hypot(sin(c.yaw) * (c.speed || 0) - (s.vx || 0), cos(c.yaw) * (c.speed || 0) - (s.vz || 0)); } }
        const g = bd < 2500 ? clamp(bs / 45, 0, 1.4) * 14 / (bd + 12) : 0; T(L.trG.gain, min(.75, g) * (cock ? .55 : 1), .04); T(L.trF.frequency, (cock ? 500 : 900) + bs * 25, .08); if (L.pan.pan) T(L.pan.pan, clamp(-side / 6, -.85, .85), .04);
      } else T(L.trG.gain, 0, .1);
      st.thr = thr;
    },
  };
  function kill(l) { for (const s of l.src) { try { s.stop(); } catch {} s.disconnect(); } l.src.length = 0; l.master.disconnect(); }
  return api;
}
