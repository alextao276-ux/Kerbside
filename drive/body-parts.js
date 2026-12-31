// Cuts the shell into panels, glass, lamps, grilles and arches, and fits every exterior part for the car's style.
import { clamp, lerp, smooth } from './shared.js';
import { smax } from './body-shape.js';
import { shellGrid, roundPoly } from './body-mesh.js';
import { Stream, V, M, copyTris, calm, sweep } from './body-build.js';
import { CH, PAT } from './body-mats.js';
import { metres, smoothLine, faired } from './body-details.js';

const mk = (b, o) => ({ ...M[b], ...o });
// Arc-length coordinate round the nose or tail at one height, as a smooth function of the plan angle, so lamps can wrap onto the wings.
function arcOf(S, front, y) {
  const sg = front ? 1 : -1, zc = (front ? S.zN : S.zT) - sg * S.W2 * 1.05, N = 120, A = 2.05, r = [], s = [0];
  for (let i = 0; i <= N; i++) { const a = A * i / N, dx = Math.sin(a), dz = Math.cos(a) * sg; let lo = .1, hi = .1; for (let k = 0; k < 90; k++) { hi = lo + .03; if (S.lower(dx * hi, y, zc + dz * hi) > 0) break; lo = hi; } for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; S.lower(dx * m, y, zc + dz * m) < 0 ? lo = m : hi = m; } r.push(lo); if (i) s.push(s[i - 1] + Math.hypot(dx * lo - Math.sin(A * (i - 1) / N) * r[i - 1], Math.cos(a) * lo - Math.cos(A * (i - 1) / N) * r[i - 1])); }
  const at = t => { let i = clamp(t, 0, N - 1e-6), f = i - (i |= 0); return lerp(s[i], s[i + 1], f); }, inv = q => { let i = 0; while (i < N - 1 && s[i + 1] < q) i++; return (i + (q - s[i]) / (s[i + 1] - s[i])) / N * A; };
  let corner = s[N]; for (let i = 2; i < N; i++) { const p = q => [Math.sin(A * q / N) * r[q], Math.cos(A * q / N) * r[q]], a = p(i - 1), b = p(i + 1); if (b[0] - a[0] < -(b[1] - a[1])) { corner = s[i]; break; } }
  const plan = q => { const a = inv(q), i = a / A * N, f = i - (i | 0), k = Math.min(N - 1, i | 0), R = lerp(r[k], r[k + 1], f); return [Math.sin(a) * R, zc + sg * Math.cos(a) * R]; };
  // height of the panel's top edge along the arc: where the skin has turned about 40 degrees upwards
  const tops = []; for (let i = 0; i <= N; i += 4) { const a = A * i / N, dx = Math.sin(a), dz = Math.cos(a) * sg, q = Math.max(.1, r[i] - .075); tops.push(S.height(dx * q, zc + dz * q, S.H, S.lower)); }
  for (let p = 0; p < 6; p++) for (let i = 1; i < tops.length - 1; i++) tops[i] = (tops[i - 1] + tops[i] * 2 + tops[i + 1]) / 4;
  const top = q => { const i = clamp(inv(q) / A * N / 4, 0, tops.length - 1.001), k = i | 0, f = i - k, p1 = tops[k], p2 = tops[k + 1], p0 = tops[k - 1] ?? p1, p3 = tops[k + 2] ?? p2; return p1 + .5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0))); };
  const s2 = (x, z) => at(Math.atan2(Math.abs(x), (z - zc) * sg) / A * N);
  // skin point at arc q and height yy, with normal
  const on = (q, yy, inset = 0) => { const a = inv(q), dx = Math.sin(a), dz = Math.cos(a) * sg; let hi = 2.2, lo = hi; for (let k = 0; k < 120; k++) { lo = hi - .025; if (S.f(dx * lo, yy, zc + dz * lo) < 0 || lo < .1) break; hi = lo; } for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; S.f(dx * m, yy, zc + dz * m) < 0 ? lo = m : hi = m; } const p = [dx * lo, yy, zc + dz * lo], n = S.normal(...p, [0, 0, 0]); return { p: V.add(p, n, -inset), n }; };
  return { s: s2, plan, top, on, corner, front, sg, zc };
}
const LAMPS = { // outlines in (arc fraction of half width or c = corner, drop below the panel edge)
  slim: c => [[.47, -.068], [.50, -.112], [c - .02, -.112], [c + .22, -.070], [c + .32, -.024], [c + .02, -.044], [.60, -.058]],
  twin: c => [[.47, -.050], [.495, -.128], [c - .10, -.138], [c + .10, -.112], [c + .30, -.034], [c + .02, -.030], [.60, -.036]],
  projector: c => [[.52, -.080], [.57, -.175], [c - .06, -.200], [c + .16, -.150], [c + .33, -.026], [c + .10, -.022], [.68, -.044]],
  rect: c => [[.535, -.040], [.545, -.185], [c + .02, -.190], [c + .10, -.170], [c + .12, -.050], [c, -.036]],
  tall: c => [[.60, -.080], [.60, -.235], [.68, -.270], [c + .02, -.235], [c + .15, -.060], [c + .08, -.030], [.70, -.036]],
  bar: c => [[-.6, -.052], [-.6, -.078], [c - .02, -.082], [c + .14, -.072], [c + .20, -.050], [c, -.046]],
};
const TAILS = {
  slim: c => [[.42, -.065], [.445, -.125], [c - .04, -.150], [c + .16, -.135], [c + .25, -.075], [c + .12, -.040], [.70, -.050]],
  bar: c => [[-.6, -.050], [-.6, -.088], [c - .10, -.095], [c + .10, -.110], [c + .20, -.072], [c + .08, -.040]],
  rect: c => [[.50, -.045], [.51, -.200], [c - .02, -.215], [c + .14, -.185], [c + .17, -.075], [c + .02, -.036]],
  vertical: c => [[c - .085, -.050], [c - .075, -.40], [c + .055, -.40], [c + .09, -.33], [c + .085, -.050]],
};
export function buildHalf(S, custom, q) { // q: { loops, around, detail: 0 traffic .. 2 full }
  const { spec, l, W2, H, L, zN, zT, zf, zr, R } = S, look = spec.look, style = spec.style, full = q.detail > 0, DDm = (look.details || []).some(d => d.t === 'mould'), m = shellGrid(S, q);
  const paint = new Stream('paint'), trim = new Stream('trim'), glass = new Stream('glass'), solo = new Stream('trim'), soloP = new Stream('paint'), plates = [], wipers = [], anchors = { exhausts: [], heads: [], tails: [] }, lines = [];
  let skin = m.tris; const classic = S.classic, chromeTrim = classic ? 'chrome' : 'gloss', edge = S.edge;
  const cut = (sdf, tol = .016) => { const r = m.cut(skin, sdf, true, full ? undefined : tol); skin = r.outside; return r; };
  const bigChains = r => r.chains.filter(c => c.ids.length > 3);

  const sillH = (S.tray ? .02 : .035) + .045 * (look.features?.skirt || 0);
  const DD = look.details || [], hasD = (t, v, ok = () => true) => DD.some(d => d.t === t && d.view === v && ok(d.pts.reduce((a, p) => a + p[0], 0) / d.pts.length)), ownNose = hasD('opening', 'front'), ownVent = hasD('opening', 'side', x => x < .44), ownScoop = hasD('opening', 'side', x => x >= .44), ownRear = hasD('opening', 'rear');
  // ---- wheel arches: true openings, rolled lip, dark liner
  const innerX = Math.max(S.halfTyreOut - l.tyreW - .10, DDm ? W2 * .83 : 0), ar = S.archR, cladding = !!(look.clad > .4) && !S.classic, legs = cladding ? .055 : 0;
  for (const za of [zf, zr]) {
    const c = cut(arch(za)); // the hole
    for (const ch of bigChains(c)) {
      const parts = splitChain(m, ch, i => m.p[i * 3] > innerX + .012);
      for (const p of parts) {
        if (full) for (const e of splitChain(m, p, i => m.p[i * 3 + 1] > S.under(m.p[i * 3 + 2]) + sillH + (cladding ? .13 : 0))) sweep(m, e, legs ? (trim.style(mk('black', { r: .6 })), trim) : paint, [[-.0025, .0003, 0], [.0025, -.0008, .45], [.0045, -.004, .9], [.005, -.016, 1]], legs ? {} : { ex: [-1, -1, .75] });
        trim.style(mk('liner', { ao: .5 })); if (!full) { const k = Math.ceil((p.ids.length - 1) / 11); p.ids = p.ids.filter((_, i, a) => i % k === 0 || i === a.length - 1); } const base = trim.count, n = p.ids.length, D = [.012, .10, .24, S.halfTyreOut - innerX + .02], rr = [ar - .002, ar + .008, ar + .012, ar + .010];
        const X0 = p.ids.map(i => m.p[i * 3]);
        for (let i = 0; i < n; i++) { const P = m.pos(p.ids[i]), a = Math.atan2(P[1] - R, P[2] - za), ny = -Math.sin(a), nz = -Math.cos(a); for (let r = 0; r < 4; r++) trim.v([Math.max(innerX - .02, X0[i] - D[r]), R + Math.sin(a) * rr[r], za + Math.cos(a) * rr[r]], [0, ny, nz], { ao: [.75, .5, .3, .15][r] }); }
        for (let i = 0; i < n - 1; i++) for (let r = 0; r < 3; r++) { const a = base + i * 4 + r, b = a + 4; trim.t.push(a, b, b + 1, a, b + 1, a + 1); }
        const c0 = trim.v([innerX - .02, R, za], [1, 0, 0], { ao: .1 }), f0 = trim.count; for (let i = 0; i < n; i++) { const P = m.pos(p.ids[i]), a = Math.atan2(P[1] - R, P[2] - za); trim.v([innerX - .02, R + Math.sin(a) * (ar + .02), za + Math.cos(a) * (ar + .02)], [1, 0, 0], { ao: .18 }); } for (let i = 0; i < n - 1; i++) trim.t.push(c0, f0 + i, f0 + i + 1);
      }
    }
    if (legs) { const c = cut((x, y, z) => Math.max(Math.hypot(z - za, y - R) - ar - legs, .3 - x)); trim.style(mk('black', { r: .62 })); copyTris(m, c.inside, trim, { depth: -.008 }); if (full) for (const ch of bigChains(c)) sweep(m, ch, trim, [[-.008, -.002, 0], [-.004, .0085, 0], [.004, .0095, 0]]); }
  }
  function arch(za) { return (x, y, z) => Math.max(Math.hypot(z - za, y - R) - ar, innerX - x); }
  function trimTris(t) { return t; }

  // ---- underside and lower valance in black
  { const c = cut((x, y, z) => y - S.under(z) - sillH - (cladding ? .13 : 0) * smooth(.3, .6, x)); trim.style(mk('black', { ao: .55, r: .75 })); copyTris(m, c.inside, trim, { ex: (p, n) => ({ ao: n[1] < -.6 ? .25 : .6 }) }); }

  S.S.flatNose = true; const F = arcOf(S, true, (S.noseY + S.yB) / 2 - .02); S.S.flatNose = false; const B = arcOf(S, false, (S.tailY + S.yR) / 2);
  const cF = F.corner, cB = B.corner;

  // ---- glasshouse
  const roofless = style === 'convertible', bandTop = S.crown + .052, wsS = S.signSweep.f / (S.halfBelt * S.halfBelt), rgS = S.signSweep.r / (S.halfBelt * S.halfBelt);
  const wsD = (x, y, z) => S.ws(z + wsS * x * x, y), rgD = (x, y, z) => S.rg()(z - rgS * x * x, y);
  const wsZ = (x, y) => { let z = l.cowl.z - (y - l.cowl.y) * (l.cowl.z - l.roofFront.z) / (l.roofFront.y - l.cowl.y); for (let i = 0; i < 12; i++) z -= wsD(x, y, z) / Math.max(.2, (l.roofFront.y - l.cowl.y) / Math.hypot(l.roofFront.y - l.cowl.y, l.cowl.z - l.roofFront.z)); return z; };
  const rgZ = (x, y) => { let z = l.deck.z; const k = (l.roofRear.y - l.deck.y) / Math.hypot(l.roofRear.y - l.deck.y, l.deck.z - l.roofRear.z); for (let i = 0; i < 22; i++) z = clamp(z + rgD(x, y, z) / Math.max(.25, k), zT - .1, l.roofPeak.z); return z; };
  const pillarX = y => { let x = S.halfRoof; for (let i = 0; i < 12; i++) x = S.glassX(wsZ(x, y), y); return x; }, pillarXr = y => { let x = S.halfRoof; for (let i = 0; i < 12; i++) x = S.glassX(rgZ(x, y), y); return x; };
  const tabl = (f, a, b, n = 24) => { const t = Array.from({ length: n + 1 }, (_, i) => f(lerp(a, b, i / n))); if (l.bubble) for (let k = 0; k < 40; k++) { const o = t.slice(); for (let i = 1; i < n; i++) t[i] = (o[i - 1] + 2 * o[i] + o[i + 1]) / 4; } return y => { const u = clamp((y - a) / (b - a), 0, 1) * n, i = Math.min(n - 1, u | 0); return lerp(t[i], t[i + 1], u - i); }; };
  const pX = tabl(pillarX, l.cowl.y - .15, H), pXr = tabl(pillarXr, l.deck.y - .1, H);
  const frame = classic ? .026 : .018, onWs = (x, y, z) => Math.abs(wsD(x, y, z));
  // windscreen
  const wsTop = l.roofFront.y - .012, wsLow = z => S.height(0, l.cowl.z + .02, H, S.lower);
  const cowlY = wsLow();
  {
    const sdf = (x, y, z) => { const e = pX(y) - frame - .008 + (full ? 0 : .05), a = x - e, top = y - (wsTop - S.crown * .75 * (x / S.halfBelt) ** 2), bot = l.bubble ? .013 - S.lower(x, y, z) : (cowlY + .018 - .055 * (x / S.halfBelt) ** 2) - y; return Math.max(smax(smax(a, top, .07), bot, .06), onWs(x, y, z) - .09, l.roofRear.z * 0 + (zr - z)); };
    const c = cut(sdf); glass.style({ k: 0 }); copyTris(m, c.inside, glass, { depth: .004, ex: p => -sdf(...p) });
    if (full) for (const ch of bigChains(c)) { trim.style(mk(classic ? 'chrome' : 'rubber')); sweep(m, ch, trim, classic ? [[-.014, .000, -.4], [-.010, .005, 0], [-.002, .006, 0], [.004, .003, .5], [.006, -.006, 1]] : [[-.004, .0004, 0], [.002, .0012, 0], [.007, -.001, .4], [.009, -.007, 1]]); }
  }
  // side glass: outline in the side view
  const zA = y => wsZ(pX(y), y) , belt = z => edge(z) + .006, railY = z => S.rail(z) - (classic ? .045 : S.boxTail ? .040 : .052) - .015 * S.box + (S.S.gk > .08 ? -.012 : 0);
  const two = look.doors === 2, zB = l.eye.z - (two ? .52 : .30), zRearTop = l.roofRear.z, rgSlopeZ = y => rgZ(pXr(y), y);
  const cW = { super: .42, coupe: .30, sedan: .20, hatch: .60, wagon: .10, suv: .16, ute: .07, van: .10, truck: .08, convertible: .3 }[style];
  let dloEnd = null;
  if (!roofless) {
    const low = [], high = [], z0 = zA(belt(l.cowl.z - .15)) - .055 - (style === 'super' ? .03 : 0);
    const yb = z => style === 'van' ? Math.max(belt(z), S.belt + .012) : belt(z), panelVan = style === 'van' && look.doors === 2, zE = panelVan ? zB - .25 : null;
    // rear limit at belt and near the roof
    const eb = zE ?? Math.max(rgSlopeZ(belt(l.deck.z)) + cW + .06, zT + .34), et = zE ?? Math.max(rgSlopeZ(railY(l.roofRear.z)) + cW * .55 + .05, zT + .32), N = 16;
    for (let i = 0; i <= N; i++) { const z = lerp(z0, eb, i / N); low.push([z, yb(z)]); }
    const ft = z => railY(z), zt0 = (() => { let z = l.roofFront.z + .4; for (let i = 0; i < 30; i++) { const y = ft(z); z = lerp(z, zA(y) - .046, .5); } return z; })();
    for (let i = 0; i <= N; i++) { const z = lerp(et, zt0, i / N); high.push([z, ft(z)]); }
    // front edge follows the screen pillar
    const fr = []; for (let i = 1; i < 6; i++) { const y = lerp(ft(zt0), yb(z0), i / 6); fr.push([Math.min(zA(y) - (full ? .046 : -.02), z0 + .02), y]); }
    const rearK = { hatch: .04, sedan: .06, coupe: .02, super: .02, suv: .05, wagon: .03 }[style] || 0, rear = [[lerp(eb, et, .5) - rearK, lerp(yb(eb), ft(et), .5)]];
    const pts = [...low, ...(S.tray || panelVan ? [] : rear), ...high, ...fr], rad = pts.map((p, i) => i === 0 ? .03 : i === N ? (style === 'super' ? .05 : .045) : p === high[0] ? .09 : p === high[N] ? .10 : p === rear[0] ? .25 : 0);
    let poly = roundPoly(pts, rad); if (S.win) { // the real window shape, kept clear of the screen pillar and the roof edge
      const q = metres(S.win, S), g = roundPoly(q, .020), hi = z => S.rail(z) - .030; poly = (z, y) => Math.max(g(z, y), z - (zA(y) - (full ? .030 : -.02)), (y - hi(z)) * .9); dloEnd = Math.min(...q.map(p => p[0])); }
    else dloEnd = eb; const dlo = (x, y, z, n) => Math.max(poly(z, y), .25 - x);
    const c = cut(dlo);
    // pillars between the panes
    const pil = [], lean = z => y => z - (y - S.belt) * .10; if (!panelVan && zB > dloEnd + .16) { pil.push([lean(zB), two ? .030 : .052]); if (!two) { const zC = Math.max(zr + R * .55, dloEnd + .24); if (zB - zC > .45 && ['suv', 'wagon', 'hatch', 'van', 'sedan'].includes(style) && zC - dloEnd > .2) pil.push([lean(zC), .022]); } }
    if (style === 'van' && !panelVan && zB - dloEnd > 1.7) pil.push([lean((zB + dloEnd) / 2), .04]);
    let panes = c.inside; trim.style(mk('gloss'));
    for (const [f, w] of pil) { const r = m.cut(panes, (x, y, z) => Math.abs(z - f(y)) - w, false); copyTris(m, r.inside, trim, { depth: .0015 }); panes = r.outside; }
    glass.style({ k: 1 }); const pd = (z, y) => { let d = -poly(z, y); for (const [f, w] of pil) d = Math.min(d, Math.abs(z - f(y)) - w); return d; };
    copyTris(m, panes, glass, { depth: .005, ex: p => pd(p[2], p[1]) });
    if (full) for (const ch of bigChains(c)) { trim.style(mk(classic ? 'chrome' : spec.cabin.style === 'luxury' ? 'satin' : 'gloss')); sweep(m, ch, trim, [[-.011, .0002, -.5], [-.009, .004, -.2], [-.003, .0055, 0], [.003, .004, .5], [.006, -.005, 1]]); }
    S.dlo = poly; S.pillars = pil.map(p => p[0]);
  }
  // rear glass
  if (look.solidBack) { /* the cabin closes in bodywork: no rear window */ } else if (style === 'super') { // short rear screen, then a louvred engine cover down to the tail
    const ins = .045, top = l.roofRear.y - .010, split = lerp(l.deck.y, l.roofRear.y, .60), lowY = l.deck.y + .030, side = (x, y) => x - (pXr(y) - ins), on = (x, y, z) => Math.max(Math.abs(rgD(x, y, z)) - .10, z - l.roofPeak.z), bow = x => .03 * (x / S.halfBelt) ** 2;
    const g1 = (x, y, z) => Math.max(smax(smax(side(x, y), y - (top - bow(x)), .09), split + .012 - bow(x) - y, .05), on(x, y, z)), g2 = (x, y, z) => Math.max(smax(smax(side(x, y) + .010, y - (split - .014 - bow(x)), .05), lowY - y, .06), on(x, y, z));
    const a = cut(g1); glass.style({ k: 1 }); copyTris(m, a.inside, glass, { depth: .004, ex: p => -g1(...p) }); if (full) for (const ch of bigChains(a)) { trim.style(mk('rubber')); sweep(m, ch, trim, [[-.004, .0004, 0], [.002, .0012, 0], [.007, -.001, .4], [.009, -.007, 1]]); }
    const b = cut(g2); trim.style(mk('black', { ao: .25, pat: PAT.hex })); copyTris(m, b.inside, trim, { depth: .045 });
    if (full) { for (const ch of bigChains(b)) { sweep(m, ch, paint, [[-.0025, .0003, 0], [.002, -.0008, .3], [.005, -.004, .8], [.006, -.014, 1]], { ex: [-1, -1, .8] }); trim.style(mk('black', { ao: .35 })); sweep(m, ch, trim, [[.006, -.014, 1], [.008, -.05, 1]]); }
      trim.style(mk('gloss', { r: .30, ao: .9 })); const n = 6, yOn = (x, z) => { let y = l.deck.y; for (let k = 0; k < 10; k++) y -= rgD(x, y, z); return y; }, zT0 = rgZ(0, split - .014), zL0 = rgZ(0, lowY), pitch = (zT0 - zL0) / n;
      for (let i = 0; i < n; i++) { const zf0 = zT0 - pitch * (i + .02); trim.grid((u, v) => { const zc = zf0 - .02, wx = pXr(yOn(0, zc)) - ins - .016, x = wx * u, sw = -.045 * u * u, q = Math.min(1, v * 1.25), z = zf0 + sw - q * pitch * .80, y = yOn(x, z) + lerp(-.006, .014, q) - (v > .8 ? (v - .8) * .09 : 0); return [x, y, z - (v > .8 ? -.004 : 0)]; }, 12, 5, {}); } }
  } else if (!roofless) {
    const solid = style === 'van' && look.doors === 2, lowY = Math.max(l.deck.y + (S.boxTail ? .02 : .03), l.deck.y), topY = l.roofRear.y - (S.boxTail ? .055 : .015), ins = S.boxTail ? .075 : .05;
    const sdf = (x, y, z) => Math.max(smax(smax(x - (pXr(y) - ins), y - (topY - S.crown * .8 * (x / S.halfBelt) ** 2), .10), lowY - .03 * (x / S.halfBelt) ** 2 - y, .09), Math.abs(rgD(x, y, z)) - .10, z - l.roofPeak.z);
    if (!solid) { const c = cut(sdf); glass.style({ k: 1 }); copyTris(m, c.inside, glass, { depth: .004, ex: p => -sdf(...p) }); if (full) for (const ch of bigChains(c)) { trim.style(mk(classic ? 'chrome' : 'rubber')); sweep(m, ch, trim, classic ? [[-.013, 0, -.4], [-.009, .005, 0], [-.002, .006, 0], [.004, .002, .6], [.006, -.006, 1]] : [[-.004, .0004, 0], [.002, .0012, 0], [.007, -.001, .4], [.009, -.007, 1]]); } }
  } else { // open car: everything above the belt behind the screen header goes
    const hdr = (x, y, z) => { const d = -wsD(x, y, z) - .075; return Math.min(d, 1); }; // depth behind the screen
    const open = (x, y, z) => Math.max(Math.min(.050 + wsD(x, y, z), z - l.roofFront.z - .05), edge(z) + .006 - y, (l.deck.z + .02) - z);
    const c = cut(open); void hdr; if (full) for (const ch of bigChains(c)) { trim.style(mk('leather')); sweep(m, ch, trim, [[-.012, .001, -.2], [-.004, .006, 0], [.008, .004, .5], [.014, -.02, 1], [.016, -.045, 1]]); }
    glass.t.length = glass.t.length; // the side panes are dropped below
  }

  // ---- load tray
  const tray = S.tray;
  if (tray) {
    const x1 = W2 - .115, z1 = l.deck.z - .035, z2 = zT + .085, floor = Math.max(S.y0 + .34, 2 * R * .92), p = roundPoly([[-x1, z1], [x1, z1], [x1, z2], [-x1, z2]], .06), c = cut((x, y, z, n) => Math.max(p(x, z), S.tailY - .10 - y));
    trim.style(mk('black', { r: .8, ao: .7 }));
    for (const ch of bigChains(c)) { const down = (P, N, I) => [0, 1, 0]; sweep(m, ch, trim, full ? [[-.022, .001, -.3], [-.016, .008, 0], [-.002, .009, 0], [.006, .004, .6], [.008, -.02, 1], [.010, -(S.tailY - floor), 1]] : [[-.016, .003, 0], [.006, .003, .8], [.010, -(S.tailY - floor), 1]], { dir: down, ex: (P, y) => ({ ao: y < -.1 ? .3 : .9 }) }); }
    trim.style(mk('black', { r: .8, ao: .42, pat: PAT.flute })); trim.grid((u, v) => [x1 * u, floor, lerp(z2, z1, v)], 4, 8, { nrm: () => [0, 1, 0] });
    if (full) { trim.style(mk('liner', { ao: .4 })); for (const s of [1]) trim.pebble([x1 - .13, floor + .02, zr], [.13, .13, ar * .92], .35, { nu: 16, nv: 8 }); }
  }

  // ---- front end
  const tris0 = (t, k) => t, patchTess = (t, d = .02) => t; void tris0; void patchTess;
  const sym = p => [...p, ...p.slice().reverse().map(([a, b]) => [-a, b])];
  const yTf = F.top, top0 = yTf(0), y0 = S.y0, opening = (sdf, { depth = .035, pat = PAT.hex, base = 'black', lip = 'paint', face = [0, 0, 1], rim, ao = .55, cor = .006 } = {}) => {
    const c = cut(sdf); trim.style(mk(base, { pat, ao, r: .4 })); copyTris(m, c.inside, trim, { depth, along: face });
    for (const ch of bigChains(c)) {
      const dir = () => face;
      if (rim && full) { trim.style(mk(rim)); sweep(m, ch, trim, [[-.013, .0003, -.6], [-.010, .006, -.2], [-.002, .009, 0], [.006, .005, .5], [.009, -.004, .9], [.010, -depth - .004, 1]], { dir }); }
      else if (full && lip === 'paint') { sweep(m, ch, paint, [[-.0025, .0003, 0], [cor * .3, -cor * .1, .25], [cor * .75, -cor * .5, .6], [cor, -cor * 1.4, 1], [cor + .003, -.02, 1]], { dir, ex: (P, y) => [-1, -1, y < -.012 ? .35 : .85] }); trim.style(mk('black', { ao: .3 })); sweep(m, ch, trim, [[cor + .003, -.02, 1], [cor + .005, -depth - .004, 1]], { dir }); }
      else { trim.style(mk('black', { ao: .4 })); sweep(m, ch, trim, [[0, 0, .5], [.004, -depth - .004, 1]], { dir }); }
    }
    return c;
  };
  const inF = z => z > zf + R * .3, inB = z => z < zr - R * .3, fY = S.S.fq = style === 'super' ? .55 : 1;
  const lampSets = [], roomUp = (A, q) => { const p = A.plan(Math.max(0, q)), dx = p[0], dz = p[1] - A.zc, h = Math.hypot(dx, dz) || 1, k = (h - .24) / h; return Math.max(0, S.height(dx * k, A.zc + dz * k, H, S.lower) - A.top(Math.max(0, q)) - .02); };
  const seat = (pts, A) => { const q = pts.map(([x, y]) => [x < .03 ? -.08 : x * W, y * H - A.top(Math.max(0, x) * W)]), up = q.map(p => Math.max(-.012, Math.min(.12, roomUp(A, p[0])))), over = clamp(Math.max(...q.map((p, i) => p[1] - up[i])), 0, .11); if (A === F) S.lampDy = over; return q.map((p, i) => [p[0], Math.min(up[i], p[1] - over)]); };
  const lamp = (A, poly, opts) => { // recessed housing, lens, guides
    const arcs = A === F ? inF : DDm ? z => z < zT + .36 : inB, sdf = (x, y, z) => arcs(z) ? poly(A.s(x, z), y - A.top(A.s(x, z))) : .5; const c = cut(sdf, .004); lampSets.push({ A, c, sdf, ...opts }); return c;
  };
  const poly2 = (pts, r) => roundPoly(pts.map(([a, b]) => [a, b * (opts.fy || 1)]), r), opts = { fy: fY };
  const cw = v => v; void cw;
  const W = W2, hasGrille = look.grille !== 'none', faceY = y => y;
  void faceY;
  let headPts = [];
  if (classic && look.grille === 'wide') { // full-width recessed grille with the lamps set into it
    const yc = lerp(top0, S.yB, .42), h = Math.min(.105, (top0 - S.yB) * .52), r = Math.min(.088, h * .93), n = W > .85 ? 2 : 1;
    headPts = look.lamps === 'round' ? [[W * .75, yc, r], ...(n > 1 ? [[W * .75 - r * 2.25, yc, r]] : [])] : [[W * .72, yc, r]];
    const g = roundPoly(sym([[0, yc + h], [W * .86, yc + h * .97], [W * .875, yc], [W * .86, yc - h * .97], [0, yc - h]].slice(0, 5)), .05);
    opening((x, y, z, nn) => inF(z) ? Math.max(g(x, y), .25 - (nn ? 1 : 1) * (z - zf) * .5) : .5, { depth: .055, pat: PAT.fine, rim: 'chrome', ao: .5 });
    lampSets.push({ round: headPts, z: .055 });
    // slim centre bar
    trim.style(mk('chrome')); if (full) { const P = []; for (let i = 0; i <= 10; i++) { const x = W * .55 * i / 10; P.push([x, yc, S.faceZ(x, yc, true) - .02]); } trim.tube(P, .007, { seg: 6 }); }
  } else if (!DD.some(d => d.t === 'bulb')) {
    const own = DD.find(d => d.t === 'lamp'), ps = own ? seat(own.pts, F).map(q => [q[0], q[1] / fY]) : LAMPS[look.lamps] ? LAMPS[look.lamps](cF / W).map(([a, b]) => { const m = look.features || {}, c = cF / W, t = clamp((a - .45) / (c + .3 - .45), 0, 1); let s = a; if (m.lampInner != null && a < c - .05) s = lerp(m.lampInner, c - .05, clamp((a - .47) / (c - .52), 0, 1)); return [s * W, b * (H < 1.7 ? 1 : 1.2) * (m.lampTall ?? 1) - (m.lampDrop ?? 0) * H * .5 - (m.lampSlant ?? 0) * .045 * (1 - t) + (m.lampSlant ?? 0) * .012 * t]; }) : null;
    if (look.lamps === 'round' && !own) { const rq = style === 'coupe' ? 1.02 : 1.35, r = .098 * clamp(H / 1.45, .9, 1.25), sc = Math.min(cF - r * .45, W * .78); lamp(F, (s, q) => Math.hypot(s - sc, (q + r * rq) * (1 / fY)) - r, { kind: 'round', sc, qc: -r * rq, r, front: true }); }
    else lamp(F, poly2(ps, look.lamps === 'rect' ? .03 : .022), { kind: look.lamps === 'round' ? 'projector' : look.lamps, pts: ps, front: true });
  }
  // grille and intakes
  const ft = look.features || {}, has = v => ft[v] != null, gx = v => v * W, yLow = y0 + (style === 'suv' ? .10 : .055) + (cladding ? .1 : 0), yM = S.yB, g1 = has('grilleTop') ? clamp(ft.grilleTop * H, yM, top0 - .03) : top0 - .035 - (look.lamps === 'bar' ? .07 : 0), front = (p, r) => { const f = roundPoly(p, r); return (x, y, z) => inF(z) ? Math.max(f(x, y), (zf + R) - z) : .5; };
  const isUte = style === 'ute' || style === 'truck' || style === 'van' && look.boxy > .6;
  const ownMouth = DD.some(d => d.t === 'opening' && d.view === 'front' && d.pts.some(p => p[0] < .1) && Math.min(...d.pts.map(p => p[1])) < .2), lower = (h1, h2, wTop, wBot, pat = PAT.hex) => { if (ownMouth) return; if (has('intake') && ft.intake > .08 && !classic) { const m = style === 'super' ? lerp(.5, .33, ft.intake) - .07 : .39; wTop = Math.min(wTop, m); wBot = Math.min(wBot, m - .03); } return opening(front(sym([[0, h2], [gx(wTop), h2 - .004], [gx(wBot), h1], [0, h1]]), .035), { depth: .05, pat }); };
  const sculpt = ownNose || !classic && has('intake') && ft.intake > .08, corner = (h1, h2, s0, s1, dy = .03) => { if (!full || sculpt) return; const f = roundPoly([[gx(s0), h2 - .02], [gx(s0) + .05, h1], [gx(s1) - .02, h1 + .005], [gx(s1), h2 + dy], [gx(s1) - .06, h2 + dy + .01]], .022); return opening((x, y, z) => inF(z) ? f(F.s(x, z), y) : .5, { depth: .045, pat: PAT.hex }); };
  const plateY = isUte ? yM - .07 : lerp(yLow, yM, .62);
  const ownG = DD.find(d => d.t === 'grille');
  if (ownG) { let p = metres(ownG, S); const mid = p.some(q => q[0] < .012); if (mid) { p = p.map(q => [Math.max(0, q[0]), q[1]]); } const real = full && (ownG.n || ownG.mat === 'slats' || ownG.mat === 'bars'), g = roundPoly(p, .016), w2 = Math.max(...p.map(q => q[0])), pt = { slats: PAT.slats, mesh: PAT.hex }[ownG.mat] ?? PAT.fine; opening((x, y, z) => inF(z) ? (mid ? Math.min(g(x, y), Math.max(g(.03, y), x - .032)) : g(x, y)) : .5, { depth: (real ? .05 : .03) + .04 * ownG.d, pat: real ? PAT.none : pt, rim: classic || ownG.mat === 'chrome' ? 'chrome' : 'gloss' }); void w2; if (real) S.lat = [(x, y) => mid ? Math.min(g(x, y), Math.max(g(.03, y), x - .032)) : g(x, y), [mid ? 0 : Math.min(...p.map(q => q[0])), w2, Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[1]))], ownG]; if (!ownNose) lower(yLow, Math.max(yLow + .05, Math.min(yM - .02, Math.min(...p.map(q => q[1])) - .06)), .56, .5); }
  else if (!(classic && look.grille === 'wide')) {
    const gb = Math.max(yM - .02, lerp(yLow, g1, .5));
    if (look.grille === 'split') { // two upright openings, wider at the top
      const tallG = has('grilleBottom'), b = tallG ? clamp(ft.grilleBottom * H, y0 + .05, g1 - .08) : Math.max(yLow + .15, g1 - .15), w = has('grilleWidth') ? ft.grilleWidth : .43, gp = tallG ? .028 : .016;
      const f = tallG ? roundPoly([[gp, g1 - .006], [gp, b + .035], [gp + .035, b], [gx(w * .72), b + .004], [gx(w * .93), lerp(b, g1, .34)], [gx(w), lerp(b, g1, .80)], [gx(w * .93), g1 - .004]], .030) : roundPoly([[.016, g1 - .004], [.016, b + .03], [.030, b + .015], [gx(.36), b + .018], [gx(.45), lerp(b, g1, .55)], [gx(.40), g1 - .006]], .022);
      opening((x, y, z) => inF(z) ? f(x, y) : .5, { depth: tallG ? .055 : .04, pat: tallG ? PAT.slats : PAT.fine, rim: 'gloss' }); if (!tallG) lower(yLow, b - .055, .56, .50); if (!has('intake')) corner(yLow + .03, yM - .03, .66, cF / W + .02);
    } else if (look.grille === 'slats') { opening(front(sym([[0, g1], [gx(.46), g1 - .012], [gx(.40), gb - .03], [gx(.32), gb - .05], [0, gb - .05]]), .03), { depth: .035, pat: PAT.slats, rim: 'chrome' }); lower(yLow, gb - .13, .62, .56, PAT.slats); corner(yLow + .02, yM - .05, .72, cF / W + .04); }
    else if (look.grille === 'hex') { const b = yLow + .035; opening(front(sym([[0, g1], [gx(.36), g1], [gx(.47), lerp(b, g1, .62)], [gx(.38), b], [0, b]]), .03), { depth: .045, pat: PAT.hex, rim: 'gloss' }); corner(yLow + .02, yM - .02, .58, cF / W + .04); }
    else if (look.grille === 'wide') { const t = g1 + .005, b = isUte ? lerp(yM, g1, .12) : gb; opening(front(sym([[0, t], [gx(.50), t], [gx(.53), lerp(t, b, .5)], [gx(.50), b], [0, b]]), .035), { depth: .05, pat: PAT.fine, rim: isUte ? 'black' : 'chrome' }); if (full) { trim.style(mk(isUte ? 'black' : 'satin', { r: .45 })); for (const k of [.34, .66]) { const y = lerp(t, b, k), P = []; for (let i = 0; i <= 10; i++) { const x = gx(.50) * i / 10; P.push([x, y, S.faceZ(x, y, true) - .012]); } trim.tube(P, .017, { seg: 8, flat: 1.25 }); } } lower(yLow + (isUte ? .05 : 0), Math.min(yM - .11, yLow + .20), .58, .52); if (isUte) corner(yLow + .07, yLow + .19, .70, cF / W, .0); }
    else if (look.grille === 'mesh') { if (style === 'super') { corner(yLow, yM - .035, .40, cF / W + .06, .02); lower(yLow, yLow + .07, .30, .27); } else { opening(front(sym([[0, g1 - .005], [gx(.47), g1 - .012], [gx(.45), g1 - .06], [0, g1 - .055]]), .014), { depth: .03, pat: PAT.hex, rim: 'gloss' }); lower(yLow, yM - .01, .62, .50); corner(yLow + .015, yM - .02, .70, cF / W + .05); } }
    else { lower(yLow, yLow + .115, .66, .60, PAT.slats); if (style === 'super') corner(yLow, yM - .03, .55, cF / W + .06); }
  }

  // measured aggression: corner intakes with a blade, splitter, wing vents, skirts
  if (!classic && !ownNose && has('intake') && ft.intake > .08) { const k = ft.intake, sG0 = look.grille === 'split' && has('grilleWidth') ? ft.grilleWidth + .05 : style === 'super' ? lerp(.5, .33, k) : lerp(.64, .53, k), sO = cF / W - (style === 'super' ? .06 : .13), sG = look.grille === 'split' ? sG0 : Math.min(sG0, sO - .27), hT = style === 'super' ? lerp(yLow + .09, S.noseY - .105, k) : Math.max(yLow + .07, lerp(yLow + .10, Math.min(yM + .06, g1 - .16, S.noseY - .215), k)), f = roundPoly([[gx(sG), hT], [gx(sG) - .015, yLow + .02], [gx(sO), yLow + .012], [gx(sO) - .05, lerp(yLow, hT, .55)]], .02);
    opening((x, y, z) => inF(z) ? f(F.s(x, z), y) : .5, { depth: .06, pat: PAT.hex });
    if (k > .7 && full && style === 'super' && Math.min(yM + .05, S.noseY - .19) - yLow > .13) { const a = cF - .015, t = Math.min(lerp(yM - .02, yM + .10, k), S.noseY - .19), g = roundPoly([[a - .012, t + .03], [a - .030, yLow + .05], [a + .012, yLow + .035], [a + .034, t - .03]], .009); opening((x, y, z) => inF(z) ? g(F.s(x, z), y) : .5, { depth: .035, pat: PAT.none }); } }
  const lipMat = () => mk('gloss', { r: .30, pat: look.skirtMat === 'carbon' ? PAT.carbon : PAT.none, c: look.skirtMat === 'carbon' ? '#17181a' : '#0b0b0c' });
  const slab = (n, on, out, hgt) => { // a thin shelf following the body: top face, rolled edge, underside
    const row = Array.from({ length: n + 1 }, (_, i) => { const { p, n: nn } = on(i / n), h = Math.hypot(nn[0], nn[2]) || 1, e = out(i / n); return { p, nx: nn[0] / h, nz: nn[2] / h, e }; }), at = u => row[Math.round(u * n)];
    trim.grid((u, v) => { const r = at(u), e = lerp(-.03, r.e, v); return [r.p[0] + r.nx * e, r.p[1] + hgt * (1 - v * .35), r.p[2] + r.nz * e]; }, n, 3, { nrm: () => [0, 1, 0] });
    trim.grid((u, v) => { const r = at(u), a = v * Math.PI, e = r.e + Math.sin(a) * .004; return [r.p[0] + r.nx * e, r.p[1] + lerp(hgt * .65, -.002, v), r.p[2] + r.nz * e]; }, n, 4, { nrm: u => { const r = at(u); return [r.nx, .15, r.nz]; } });
    trim.grid((u, v) => { const r = at(u), e = lerp(r.e, -.03, v); return [r.p[0] + r.nx * e, r.p[1] - .002, r.p[2] + r.nz * e]; }, n, 2, { nrm: () => [0, -1, 0] });
  };
  if (!classic && full && (ft.splitter || 0) > .05) { const k = ft.splitter, q1 = cF + .30; trim.style(lipMat()); slab(40, u => F.on(u * q1, y0 + .040, 0), u => (.012 + .050 * k) * (1 - .55 * smooth(.75, 1, u)) + .012 * k * smooth(.45, .7, u) * (1 - smooth(.85, 1, u)), .016); }
  if (!classic && full && (ft.canards || 0) > .05 && !hasD('flap', 'side') && !hasD('flap', 'front')) { // small winglets stacked on the bumper corner
    const k = ft.canards; trim.style(lipMat()); for (const [y, len, w] of [[lerp(yLow, yM, .95), .17, 1], [lerp(yLow, yM, .62), .20, 1.15]]) { const q0 = cF + .025, on = u => { const h = F.on(q0 + len * u, y + .055 * u, 0); return h; }; slab(14, on, u => (.008 + .034 * k * w) * smooth(0, .75, u), .007); } }
  if (!classic && full && (ft.skirt || 0) > .05) { const k = ft.skirt, a = zf - S.archR - .035, b = zr + S.archR + .035, ys = y0 + .055; trim.style(lipMat()); slab(30, u => { const z = lerp(a, b, u); return { p: [S.halfW(ys + .02, z), ys, z], n: [1, 0, 0] }; }, u => (.010 + .036 * k) * (1 - .4 * Math.sin(u * Math.PI)) + .014 * k * smooth(.86, 1, u), .020); }
  if (!classic && full && (ft.vent || 0) > .05 && !ownVent) { const k = ft.vent, yt = H * .585, hv = lerp(.10, .26, k), za = y => zf - Math.sqrt(Math.max(.01, (S.archR + .085) ** 2 - Math.max(0, y - R) ** 2)) + .012, g = roundPoly([[za(yt - hv) - .055, yt + .002], [za(yt - hv) - .150, yt + .016], [za(yt - hv) - .118, yt - hv * .42], [za(yt - hv) - .032, yt - hv]], .012); opening((x, y, z) => x > W * .55 ? g(z, y) : .5, { depth: .022, pat: PAT.fine, rim: 'gloss', face: [1, 0, 0] }); }
  if (isUte && !classic && full) { const c = cut((x, y, z) => Math.max(y - (yLow + .235 - .05 * smooth(.45, .85, x / W)), zf + R * .4 - z)); trim.style(mk('black', { r: .55 })); copyTris(m, c.inside, trim, { depth: -.010 }); if (full) for (const ch of bigChains(c)) sweep(m, ch, trim, [[-.006, -.004, -.3], [-.004, .007, 0], [.002, .0102, 0]]); }
  // ---- the features traced for this exact model
  // a point drawn on the front or rear view, following the skin round the corner instead of shooting past it
  const arcX = (A, x) => { if (x < .3 * W) return x; const c = A.corner - .02, xc = A.plan(c)[0]; if (x >= xc * .985) return c + (x - xc * .985) * 1.7; let lo = 0, hi = c; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; A.plan(m)[0] < x ? lo = m : hi = m; } return lo; };
  const wrapAt = (A, x, y) => { x = Math.max(0, x); if (x < .5 * W) return [x, y, S.faceZ(x, y, A === F)]; const c = A.corner - .02, xc = A.plan(c)[0]; let s; if (x >= xc * .985) s = c + (x - xc * .985) * 1.7; else { let lo = 0, hi = c; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; A.plan(m)[0] < x ? lo = m : hi = m; } s = lo; } return A.on(s, y, 0).p; };
  // ---- real bars inside a grille or intake: honeycomb walls, slats or uprights, each with its own depth and a lit front edge
  const lattice = (g, box, d, A, back = .012) => { const [x0, x1, y0b, y1] = box, w = x1 - x0, h = y1 - y0b, kind = d.mat, st = d.bar ? partMat({ mat: d.bar }) : mk('gloss', { r: .20, c: '#101113' }), dep = lerp(.016, .034, d.d ?? .5), face = A === F ? 1 : -1, P3 = (x, y) => wrapAt(A, Math.max(0, x), y), key = {}, nrm = (x, y) => { const k = Math.round(x * 100) + '_' + Math.round(y * 50); return key[k] ??= S.normal(...P3(x, y), [0, 0, 0]); };
    const beam = (a, b, hw, k) => { const pts = Array.from({ length: k + 1 }, (_, i) => [lerp(a[0], b[0], i / k), lerp(a[1], b[1], i / k)]).filter(p => p[0] > -1e-6 && g(p[0], p[1]) < -.001); if (pts.length < 2) return; const L = pts.map(([x, y]) => ({ p: V.add(P3(x, y), nrm(x, y), -back), n: nrm(x, y) })), T = lineUp(L.map(q => q.p)), n = L.length - 1, sec = [[-1, -dep, -1, 0], [-1, -.0022, -1, 0], [-1, -.0022, -.7, .7], [-.55, 0, -.7, .7], [-.55, 0, 0, 1], [.55, 0, 0, 1], [.55, 0, .7, .7], [1, -.0022, .7, .7], [1, -.0022, 1, 0], [1, -dep, 1, 0]];
      trim.grid((u, v) => { const i = Math.round(u * n), q = sec[Math.round(v * 9)], c = V.cross(T[i], L[i].n); return [0, 1, 2].map(k2 => L[i].p[k2] + c[k2] * q[0] * hw + L[i].n[k2] * q[1]); }, n, 9, { ex: undefined, nrm: (u, v) => { const i = Math.round(u * n), q = sec[Math.round(v * 9)], c = V.cross(T[i], L[i].n); return V.norm([0, 1, 2].map(k2 => c[k2] * q[2] + L[i].n[k2] * q[3])); } }); };
    trim.style(st); void face;
    if (kind === 'slats') { const n = clamp(d.n || Math.round(h / .034), 1, 16); for (let i = 0; i < n; i++) { const y = y0b + h * (i + .5) / n, hw = clamp(h / n * .17, .0025, .010); beam([x0, y], [x1, y], hw, 40); } }
    else if (kind === 'bars') { const n = clamp(d.n || Math.round(w / .045), 2, 24); for (let i = 0; i < n; i++) { const x = x0 + w * (i + .5) / n; beam([x, y0b], [x, y1], clamp(w / n * .15, .0025, .012), 14); } }
    else { const n = clamp(d.n || Math.round(w / .048), 3, 26), px = w / (n - .5), R3 = px / Math.sqrt(3), hw = clamp(px * .075, .0018, .0055), rowsN = Math.ceil(h / (R3 * 1.5)) + 1; for (let r = -1; r <= rowsN; r++) for (let c = -1; c <= n + 1; c++) { const cx = x0 + (c + (r & 1 ? .5 : 0)) * px, cy = y0b + r * R3 * 1.5, V6 = i => { const a = Math.PI / 6 + i * Math.PI / 3; return [cx + Math.cos(a) * R3, cy + Math.sin(a) * R3]; }; for (let i = 0; i < 3; i++) beam(V6(i), V6(i + 1), hw, 4); } } };
  // ---- separate parts bolted onto the shell: each has its own thickness, edges and material
  const partMat = (d, z = 'gloss') => ({ drl: () => mk('gloss', { c: '#f4f8ff', r: .3, ch: CH.drl, em: 3.2 }), red: () => mk('gloss', { c: '#ff1512', r: .3, ch: CH.tail, em: 2.6 }),  carbon: () => mk('carbon'), chrome: () => mk('chrome', { r: .10 }), silver: () => mk('chrome', { r: .28, c: '#d5d8dc' }), body: () => mk('gloss', { ch: CH.paint, c: '#ffffff' }), black: () => mk('black', { r: .5 }), gloss: () => mk('gloss', { r: .10 }) }[d.mat || z] || (() => mk('gloss', { r: .12 })))();
  const lineUp = (pts, closed) => { const n = pts.length; return pts.map((p, i) => V.norm(V.sub(pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)], pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)]))); };
  const held = (P, Q) => { // only the longest stretch that really lies on the body gets a part
    const ok = P.map(p => p.every(isFinite) && Math.abs(S.f(...p)) < .045 && p[1] > .03 && p[1] < H + .02); let a = 0, b = 0, i = 0; while (i < P.length) { if (!ok[i]) { i++; continue; } let j = i; while (j < P.length && ok[j]) j++; if (j - i > b - a) { a = i; b = j; } i = j; } return b - a < 3 ? null : [P.slice(a, b), Q.slice(a, b), b - a === P.length]; };
  const strap = (P, N, half, tall, st, { closed = false, taper = 0, bare = false } = {}) => { const h = held(P, N); if (!h) return; [P, N] = h; closed = closed && h[2]; // a trim bar lying on the surface: bevelled edges, flat crown
    const T = lineUp(P, closed), n = closed ? P.length : P.length - 1, run = (st2, hw, ht, sec) => { const mA = P[0][0] < .025, mB = P[P.length - 1][0] < .025, e0 = u => taper ? Math.min(1, .15 + Math.min(mA ? 1 : u, mB ? 1 : 1 - u) / taper) : 1, V2 = sec.length - 1; trim.style(st2); trim.grid((u, v) => { const i = Math.round(u * n) % P.length, q = sec[Math.round(v * V2)], b = V.cross(T[i], N[i]), e = e0(u); return [0, 1, 2].map(k => P[i][k] + b[k] * q[0] * hw * e + N[i][k] * q[1] * ht * e); }, n, V2, { nrm: (u, v) => { const i = Math.round(u * n) % P.length, q = sec[Math.round(v * V2)], b = V.cross(T[i], N[i]); return V.norm([0, 1, 2].map(k => b[k] * q[2] + N[i][k] * q[3])); } }); };
    // hard surface: upright walls, a bevel that catches the light, a flat crown, all sitting in a dark shadow gap
    const cx = Math.min(.45, .0024 / half), cy = Math.min(.6, .0024 / tall), S1 = [[-1, -.8, -1, 0], [-1, 1 - cy, -1, 0], [-1, 1 - cy, -.72, .7], [-1 + cx, 1, -.72, .7], [-1 + cx, 1, -.06, 1], [0, 1.03, 0, 1], [1 - cx, 1, .06, 1], [1 - cx, 1, .72, .7], [1, 1 - cy, .72, .7], [1, 1 - cy, 1, 0], [1, -.8, 1, 0]];
    if (half > .0065 && !bare) run(mk('black', { ao: .3 }), half + .0032, .0011, [[-1, -.5, -.5, .8], [-.98, 1, 0, 1], [.98, 1, 0, 1], [1, -.5, .5, .8]]); run(st, half, tall, S1); };
  const plate = (P, D, reach, thick, st) => { const h = held(P, D); if (!h) return; [P, D] = h; // a blade or fin standing off the body: two faces and a rounded edge
    const T = lineUp(P), n = P.length - 1, sec = [[0, -1, 0, -1], [.55, -1, 0, -1], [.94, -.75, .35, -.9], [1, 0, 1, 0], [.94, .75, .35, .9], [.55, 1, 0, 1], [0, 1, 0, 1]]; trim.style(st);
    trim.grid((u, v) => { const i = Math.round(u * n), q = sec[Math.round(v * 6)], b = V.norm(V.cross(T[i], D[i])), r = reach(u); return [0, 1, 2].map(k => P[i][k] - D[i][k] * .02 + D[i][k] * q[0] * (r + .02) + b[k] * q[1] * thick); }, n, 6, { nrm: (u, v) => { const i = Math.round(u * n), q = sec[Math.round(v * 6)], b = V.norm(V.cross(T[i], D[i])); return V.norm([0, 1, 2].map(k => D[i][k] * q[2] + b[k] * q[3])); } }); };
  const loopLine = p => { const n = p.length, o = []; for (let i = 0; i < n; i++) { const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], e = p[(i + 2) % n]; for (let k = 0; k < 7; k++) { const t = k / 7; o.push([0, 1].map(q => b[q] + .5 * t * (c[q] - a[q] + t * (2 * a[q] - 5 * b[q] + 4 * c[q] - e[q] + t * (3 * (b[q] - c[q]) + e[q] - a[q]))) * .9 + (c[q] - b[q]) * t * .1 - .05 * t * (c[q] - a[q]) )); } } return o; };
  const inPoly = (a, b) => { const c = a.reduce((t, q) => [t[0] + q[0] / a.length, t[1] + q[1] / a.length], [0, 0]); let r = false; for (let i = 0, j = b.length - 1; i < b.length; j = i++) if ((b[i][1] > c[1]) !== (b[j][1] > c[1]) && c[0] < (b[j][0] - b[i][0]) * (c[1] - b[i][1]) / (b[j][1] - b[i][1]) + b[i][0]) r = !r; return r; };
  // a hole you can see into: the skin is gone, dark walls run back from its edge and the far wall stops short of the wheel
  const cavern = (sdf, d, v) => { const c = cut(sdf), dep = lerp(.06, .55, d.d), far = p => v === 'front' ? Math.max(.012, Math.min(dep, p[2] - (zf + R + .05))) : v === 'rear' ? Math.max(.012, Math.min(dep, zr - R - .05 - p[2])) : v === 'top' ? dep * .5 : Math.min(dep * .7, Math.max(.02, p[0] - W * .45)), dir = v === 'side' ? [1, 0, 0] : v === 'top' ? [0, 1, 0] : v === 'front' ? [0, 0, 1] : [0, 0, -1];
    trim.style(mk('black', { ao: .30, r: .7, ...(d.mat === 'mesh' ? { pat: PAT.hex } : d.mat === 'slats' ? { pat: PAT.slats } : {}) })); copyTris(m, c.inside, trim, { depth: p => far(p), along: dir });
    for (const ch of bigChains(c)) { sweep(m, ch, d.edge ? (trim.style(partMat({ mat: d.edge })), trim) : paint, [[-.0025, .0003, 0], [.0018, -.0006, .25], [.0045, -.003, .6], [.006, -.0085, 1], [.008, -.022, 1]], { dir: () => dir, ex: d.edge ? undefined : (P, y) => [-1, -1, y < -.012 ? .4 : .9] });
      trim.style(mk('black', { ao: .4, r: .55 })); const n = ch.ids.length, base = trim.count, K = 5; for (let i = 0; i < n; i++) { const p = m.pos(ch.ids[i]), q = m.pos(ch.ids[Math.min(n - 1, i + 1)]), o = m.pos(ch.ids[Math.max(0, i - 1)]), nn = V.norm(V.cross(dir, V.sub(q, o))), f = far(p); for (let k = 0; k <= K; k++) { const t = k / K; trim.v(V.add(p, dir, -.008 - (f - .008) * t), nn, { ao: lerp(.55, .22, t) }); } }
      for (let i = 0; i < (ch.closed ? n : n - 1); i++) for (let k = 0; k < K; k++) { const a = base + i * (K + 1) + k, b = base + ((i + 1) % n) * (K + 1) + k; trim.t.push(a, b, b + 1, a, b + 1, a + 1); } } };
  const cr = (p, t) => { const n = p.length - 1, x = clamp(t, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i, b = p[i], c = p[i + 1], a = p[i - 1] || b.map((q, k) => 2 * q - c[k]), e = p[i + 2] || c.map((q, k) => 2 * q - b[k]); return b.map((q, k) => q + .5 * f * (c[k] - a[k] + f * (2 * a[k] - 5 * q + 4 * c[k] - e[k] + f * (3 * (q - c[k]) + e[k] - a[k])))); }, li = (p, t) => { const n = p.length - 1, x = clamp(t, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)); return p[i].map((q, k) => lerp(q, p[i + 1][k], x - i)); };
  const sheet = d => { // free panel: smooth surface through its rows, a back face, and a rounded edge all the way round
    const RW = d.rows.map(r => r.map(q => [q[0] * W, q[1] * H, zN - q[2] * L])), f = (u, v) => { const c = RW.map(r => cr(r, u)); const p = (d.flat ? li : cr)(c, v); return [Math.max(0, p[0]), p[1], p[2]]; }, wide = Math.max(...RW.map(r => r.length)) - 1, nu = clamp(wide * 5, 6, 90), nv = clamp((RW.length - 1) * (d.flat ? 3 : 5), 4, 40), th = lerp(.003, .035, d.th), e = .004;
    const nor = (u, v) => { const du = V.sub(f(Math.min(1, u + e), v), f(Math.max(0, u - e), v)), dv = V.sub(f(u, Math.min(1, v + e)), f(u, Math.max(0, v - e))); let n = V.cross(du, dv); if (V.len(n) < 1e-10) { const a = clamp(u, .06, .94), b = clamp(v, .06, .94); n = V.cross(V.sub(f(a + .02, b), f(a - .02, b)), V.sub(f(a, b + .02), f(a, b - .02))); } if (f(u, v)[0] < 1e-4) n[0] = 0; return V.len(n) < 1e-12 ? [0, 1, 0] : V.norm(n); };
    const body = d.mat === 'body', out = body ? paint : trim, st = () => body ? paint.style({ ao: 1 }) : trim.style(partMat(d)), ex = body ? [-1, -1, .92] : undefined, G = Array.from({ length: nu + 1 }, (_, i) => Array.from({ length: nv + 1 }, (_, j) => { const p = f(i / nu, j / nv), n = nor(i / nu, j / nv); return { p, n }; }));
    st(); for (const s of [1, -1]) out.grid((u, v) => { const g = G[Math.round(u * nu)][Math.round(v * nv)]; return V.add(g.p, g.n, s * th / 2); }, nu, nv, { ex, nrm: (u, v) => G[Math.round(u * nu)][Math.round(v * nv)].n.map(c => c * s) });
    const loop = []; for (let i = 0; i < nu; i++) loop.push([i, 0, i, 1]); for (let j = 0; j < nv; j++) loop.push([nu, j, nu - 1, j]); for (let i = nu; i > 0; i--) loop.push([i, nv, i, nv - 1]); for (let j = nv; j > 0; j--) loop.push([0, j, 1, j]);
    if (d.edge) trim.style(partMat({ mat: d.edge })); const eo = d.edge ? trim : out, N = loop.length, base = eo.count, seg = 4; for (const [i, j, a, b] of loop) { const g = G[i][j], q = G[a][b], o = V.sub(g.p, q.p), k = V.dot(o, g.n), t = o.map((c, x) => c - g.n[x] * k), l = V.len(t), dir = l > 1e-7 ? t.map(c => c / l) : [0, 0, 0]; if (g.p[0] < 1e-4) dir[0] = 0; for (let s = 0; s <= seg; s++) { const A = (s / seg - .5) * Math.PI, c = Math.cos(A), z = Math.sin(A); eo.v([0, 1, 2].map(x => g.p[x] + (dir[x] * c * .8 + g.n[x] * z) * th / 2), V.norm([0, 1, 2].map(x => dir[x] * c + g.n[x] * z + 1e-9)), d.edge ? undefined : ex); } }
    for (let i = 0; i < N; i++) for (let s = 0; s < seg; s++) { const a = base + i * (seg + 1) + s, b = base + ((i + 1) % N) * (seg + 1) + s; const x = eo.p.slice(a * 3, a * 3 + 3), y = eo.p.slice(b * 3, b * 3 + 3); if (x[0] < 1e-4 && y[0] < 1e-4) continue; eo.t.push(a, b, b + 1, a, b + 1, a + 1); } };
  const bulb = d => { const c = [d.at[0] * W, d.at[1] * H, zN - d.at[2] * L], r = d.r, ax = V.norm([d.out, 0, 1]); if (d.sq) { const sx = V.norm(V.cross([0, 1, 0], ax)), uy = V.cross(ax, sx), q = (a, k, z) => { const f = v => Math.sign(v) * Math.pow(Math.abs(v), .42), A = a * Math.PI * 2; return [0, 1, 2].map(i => c[i] + sx[i] * f(Math.cos(A)) * r * k * 1.12 + uy[i] * f(Math.sin(A)) * r * k * .92 + ax[i] * z); }, loop = (k, z) => Array.from({ length: 33 }, (_, i) => q(i / 32, k, z)); trim.style(mk('gloss', { c: '#f4f8ff', r: .3, ch: CH.drl, em: 3.4 })); trim.tube(loop(1, .004), r * .10, { seg: 6 }); trim.style(mk('chrome', { r: .2, c: '#3a3e44' })); trim.grid((u, v) => q(u, lerp(.92, .55, v), lerp(.002, -.012, v)), 32, 2, { wrapU: true }); trim.style(mk('gloss', { c: '#fff6e4', r: .1, m: .2, ch: CH.head, em: 2.2 })); trim.lathe(V.add(c, ax, -.010), ax, [[0, r * .5], [.006, r * .4], [.010, .001]], 20); anchors.heads.push(c, [-c[0], c[1], c[2]]); return; } trim.style(mk('gloss', { r: .2 })); trim.lathe(c, ax, [[-.07, r * .7], [-.02, r * 1.08], [.004, r * 1.12], [.010, r * 1.04], [.004, r * .95], [-.004, r * .92]], 28); trim.style(mk('chrome', { r: .12, c: '#7d848c' })); trim.lathe(c, ax, [[-.004, r * .95], [-.020, r * .74], [-.024, r * .60]], 32); trim.style(mk('gloss', { c: '#fff6e4', r: .08, m: .2, ch: CH.head, em: 3 })); trim.lathe(c, ax, [[-.026, r * .64], [-.010, r * .56], [-.003, r * .36], [0, .001]], 28); anchors.heads.push(c, [-c[0], c[1], c[2]]); };
  const traced = late => { if (late && full) for (const d of DD) if (d.t === 'bulb') bulb(d); if (late) for (const d of DD) if (d.t === 'sheet' && full) sheet(d); if (full) for (const d of DD) { if ((d.t === 'panel') !== late || d.t === 'sheet' || d.t === 'bulb' || d.t === 'mould') continue; const P = metres(d, S).map(q => d.view !== 'side' && ['opening', 'panel', 'grille'].includes(d.t) && q[0] < .03 * W ? [-.08, q[1]] : q), v = d.view, face = v === 'side' ? [1, 0, 0] : v === 'top' ? [0, 1, 0] : v === 'front' ? [0, 0, 1] : [0, 0, -1];
    const ok = (x, y, z) => v === 'side' ? x > (d.wrap ? -1 : W * .42) : v === 'top' ? y > (z > l.cowl.z - .2 ? S.noseY - .12 : S.belt - .05) : v === 'front' ? inF(z) && (!d.to || z > zN - d.to * L) : inB(z) && (!d.to || z < zT + d.to * L), uv = (x, y, z) => v === 'side' ? [z, y] : v === 'top' ? [x, z] : [x, y];
    const skinAt = ([a, b]) => v === 'side' ? [S.halfW(b, a), b, a] : v === 'top' ? [a, S.height(a, b), b] : wrapAt(v === 'front' ? F : B, a, b);
    if (d.t === 'opening' || d.t === 'panel') { const A = d.to ? null : v === 'front' ? F : v === 'rear' ? B : null, g = roundPoly(A ? P.map(q => [arcX(A, q[0]), q[1]]) : P, .014), sdf = (x, y, z) => { if (!ok(x, y, z)) return .5; const q = A ? [A.s(x, z), y] : uv(x, y, z); return g(q[0], q[1]); };
      if (d.t === 'opening' && d.deep) cavern(sdf, d, v); else if (d.t === 'opening') opening(sdf, { depth: lerp(.018, .07, d.d), pat: { slats: PAT.slats, black: PAT.none, gloss: PAT.none, carbon: PAT.none }[d.mat] ?? PAT.hex, face, ...(['slats', 'bars', 'mesh'].includes(d.mat) && d.n && A && full ? { pat: PAT.none, depth: lerp(.045, .085, d.d) } : {}), rim: d.mat === 'chrome' ? 'chrome' : d.mat === 'gloss' || DD.some(o => o.t === 'panel' && o.view === v && o.mat !== 'body' && o.mat !== 'chrome' && inPoly(d.pts, o.pts)) ? 'gloss' : undefined });
      if (d.t === 'opening' && !d.deep && d.n && A && full && ['slats', 'bars', 'mesh'].includes(d.mat)) { const xs = P.map(q => Math.max(0, q[0])), ys = P.map(q => q[1]), gx2 = (x, y) => g(arcX(A, x), y); lattice(gx2, [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], d, A); }
      if (d.t === 'panel') { const c = cut(sdf), st = d.mat === 'carbon' ? mk('carbon') : d.mat === 'chrome' ? mk('chrome') : mk('gloss', { r: d.mat === 'gloss' ? .08 : .45 }); trim.style(st); copyTris(m, c.inside, trim, { depth: -.003, nor: DDm && d.mat !== 'carbon' ? calm(m, c.inside.concat(c.outside || [])) : undefined }); for (const ch of bigChains(c)) sweep(m, ch, trim, [[-.004, -.003, -.3], [-.002, .0032, 0], [.003, .0035, 0]]); } }
    else if (d.t === 'flap') { const Q = smoothLine(P, 8), n = Q.length - 1, k = d.d; trim.style(d.mat === 'body' ? mk('gloss', { ch: CH.paint ?? 0 }) : d.mat === 'carbon' ? mk('carbon') : lipMat()); slab(n, u => { const i = Math.round(u * n), p = skinAt(Q[i]); return { p, n: v === 'top' ? [0, .2, 1] : S.normal(...p, [0, 0, 0]) }; }, u => lerp(.012, .065, k) * (.35 + .65 * Math.sin(Math.PI * clamp(u, .06, .94))), .007); }
    else if (d.t === 'light') { const LP = v === 'front' && S.lampDy && DD.find(o => o.t === 'lamp' && o.view === v), inL = LP && d.pts.filter(q => q[0] > Math.min(...LP.pts.map(e => e[0])) - .03 && q[0] < Math.max(...LP.pts.map(e => e[0])) + .03 && q[1] > Math.min(...LP.pts.map(e => e[1])) - .03).length > d.pts.length / 2, Q = faired(inL ? P.map(q => [q[0], q[1] - S.lampDy]) : P).map(skinAt), N = Q.map(p => S.normal(...p, [0, 0, 0])), hw = lerp(.0032, .022, d.w ?? d.d * .3), red = d.mat === 'red' || v === 'rear' && !d.col; if (hw > .005) strap(Q, N, hw + .0055, .0035, mk('gloss', { r: .08 }), { taper: .02 }); // a lit bar behind clear plastic, set in a gloss black bezel
      strap(Q, N.map(q => q), hw, (hw > .005 ? .0052 : .0040) + (d.col ? .0030 : 0), red ? mk('gloss', { c: '#ff1512', r: .3, ch: CH.tail, em: 2.6 }) : mk('gloss', { c: d.col ? '#' + [1, 3, 5].map((k, _, l) => { const v = l.map(q => parseInt(d.col.slice(q, q + 2), 16) / 255), m = Math.max(...v) || 1, q = parseInt(d.col.slice(k, k + 2), 16) / 255 / m; return Math.round(255 * Math.pow(q, 1.9)).toString(16).padStart(2, '0'); }).join('') : '#f4f8ff', r: .3, ch: CH.drl, em: d.col ? 1.1 : 3.2 }), { taper: .012, bare: true }); }
    else if (d.t === 'strip') { const hug = v === 'side' && P.some(q => q[1] > H * .88) ? q => [q[0], Math.min(q[1], S.rail(q[0]) - .006)] : q => q, Q = faired(P).map(hug).map(skinAt); strap(Q, Q.map(p => S.normal(...p, [0, 0, 0])), lerp(.0035, .034, d.w ?? d.d), lerp(.003, .010, d.d), partMat(d, 'black'), { taper: .04 }); }
    else if (d.t === 'frame') { const R0 = metres(d, S), mid = v !== 'side' && R0.some(q => q[0] < .03 * W); let Q; if (mid) { const k = R0.filter(q => q[0] >= .03 * W), up = R0.filter(q => q[0] < .03 * W).map(q => q[1]).sort((a, b) => b - a), tp = up[0], bt = up[up.length - 1], h = k[0][1] >= k[k.length - 1][1] ? k : k.slice().reverse(); Q = faired([[0, tp], ...h, ...(up.length > 1 ? [[0, bt]] : [])], false, .014); } else { const e = R0[R0.length - 1]; if (Math.hypot(e[0] - R0[0][0], e[1] - R0[0][1]) < .012) R0.pop(); Q = faired(R0, true, .014); }
      const p3 = Q.map(skinAt); strap(p3, p3.map(p => S.normal(...p, [0, 0, 0])), lerp(.006, .040, d.w ?? d.d), lerp(.006, .020, d.d), partMat(d, 'chrome'), { closed: !mid }); }
    else if (d.t === 'fin' || d.t === 'blade') { const Q = faired(P).map(skinAt), up = d.lift || 0, D0 = Q.map(p => { const n = S.normal(...p, [0, 0, 0]); if (d.t === 'fin') return n; const h = V.norm(v === 'top' ? [n[0] * .2, .35, 1] : [n[0], 0, n[2]]); return V.norm([h[0] * (1 - Math.abs(up) * .7), up, h[2] * (1 - Math.abs(up) * .7)]); }), r = lerp(.012, .14, d.w ?? d.d * .6); plate(Q, D0, u => r * (.55 + .45 * Math.sin(Math.PI * clamp(u, .1, .9))) , lerp(.003, .009, d.d), partMat(d, 'gloss')); }
    else if (d.t === 'badge') { const bt = P[0][0] < .03 * W ? solo : trim, c = skinAt(P[0]), nn = S.normal(...c, [0, 0, 0]), sx = V.norm(V.cross([0, 1, 0], nn)), uy = V.cross(nn, sx), a = lerp(.022, .065, d.w ?? .5), b = a * .62, off = d.d * .03, q = (r, t, h) => [0, 1, 2].map(k => c[k] + sx[k] * Math.cos(t) * a * r + uy[k] * Math.sin(t) * b * r + nn[k] * (h + off)); const dome = (r0, r1, h0, h1, st) => { bt.style(st); bt.grid((u, w) => q(lerp(r0, r1, w), u * Math.PI * 2, lerp(h0, h1, w)), 28, 2, { wrapU: true, nrm: (u, w) => V.norm([0, 1, 2].map(k => nn[k] + (sx[k] * Math.cos(u * 6.283) + uy[k] * Math.sin(u * 6.283)) * (r0 > .9 ? 1.2 : .15 * r0))) }); }; dome(1.12, 1.0, .000, .007, mk('chrome')); dome(1.0, .001, .006, .009, mk('gloss', { c: d.col || '#b3101c', r: .12 })); }
    else if (d.t === 'wing') { // a real wing standing clear of the body: aerofoil, end plates, stands
      const q = d.pts, sp = q.length > 3 ? q : [q[0], q[1], [q[1][0], q[1][1] + .05], q[2]], [cl, tl, tt, ct] = sp, X = Math.max(tl[0], tt[0]) * W, zq = y => zN - y * L, at = u => ({ x: X * u, l: zq(lerp(cl[1], tl[1], Math.pow(u, 1.25))), t: zq(lerp(ct[1], tt[1], Math.pow(u, 1.1))) }), rise = d.lift * .10, y0w = d.h * H - .02, th = lerp(.07, .14, d.d), yAt = u => y0w + rise * u * u;
      const sect = (u, v) => { const a = at(u), c = a.l - a.t, up = v < .5, s = up ? 1 - v * 2 : v * 2 - 1, f = Math.pow(Math.max(0, s), .5) * (1 - s) * 2.6, cam = -.055 * Math.sin(Math.PI * Math.min(1, s)) + .10 * s * s; return [a.x, yAt(u) + cam * c * .8 + (up ? .5 : -.5) * f * th * Math.min(c, .5), a.l - s * c]; };
      trim.style(partMat(d, 'carbon')); trim.grid((u, v) => sect(u, v), 26, 22, { flip: true });
      { const a = at(1), c = a.l - a.t, hgt = lerp(.05, .30, d.w), y1 = yAt(1), P2 = [[a.l + .02, y1 + .03], [a.t - .04, y1 + .05 + hgt * .25], [a.t - .02, y1 - hgt * .55], [a.l - c * .35, y1 - hgt * .5], [a.l + .01, y1 - .03]], cen = P2.reduce((s, r) => [s[0] + r[0] / 5, s[1] + r[1] / 5], [0, 0]); if (d.w > .02) for (const side of [1, -1]) { trim.style(partMat(d, 'carbon')); const b = trim.v([a.x + side * .006, cen[1], cen[0]], [side, 0, 0]); const id = P2.map(r => trim.v([a.x + side * .006, r[1], r[0]], [side, 0, 0])); for (let i = 0; i < 5; i++) side > 0 ? trim.tri(b, id[(i + 1) % 5], id[i]) : trim.tri(b, id[i], id[(i + 1) % 5]); }
        if (d.w > .02) for (let i = 0; i < 5; i++) { const r = P2[i], g = P2[(i + 1) % 5], nn = V.norm([0, -(g[0] - r[0]), g[1] - r[1]]), out = (nn[1] * ((r[1] + g[1]) / 2 - cen[1]) + nn[2] * ((r[0] + g[0]) / 2 - cen[0])) < 0 ? nn.map(e => -e) : nn, k = [[.006, r], [-.006, r], [-.006, g], [.006, g]].map(([dx, e]) => trim.v([a.x + dx, e[1], e[0]], out)); trim.tri(k[0], k[1], k[2]); trim.tri(k[0], k[2], k[3]); trim.tri(k[0], k[2], k[1]); trim.tri(k[0], k[3], k[2]); } }
      if (d.at > .02) { const u = d.at * W / X, a = at(Math.min(.96, u)), c = a.l - a.t, x = a.x, yT = yAt(u) - .01, zb = clamp(lerp(a.l, a.t, .5) + .16, zT + .16, zN), yb = S.height(x, zb) - .02, zb2 = zb - .20 < zT + .04 ? zT + .04 : zb - .20, yb2 = S.height(x, zb2) - .02; if (yT > yb) for (const side of [1, -1]) { trim.style(partMat(d, 'carbon')); trim.grid((s, v) => { const k = 1 - Math.pow(1 - v, 1.6); return [x + side * .008, lerp(lerp(yb, yb2, s), yT, v), lerp(lerp(zb, zb2, s), lerp(a.l - c * .15, a.t + c * .12, s), k)]; }, 6, 10, { nrm: () => [side, 0, 0], flip: side < 0 }); } trim.style(partMat(d, 'carbon')); for (const e of [0, 1]) trim.grid((s, v) => { const k = 1 - Math.pow(1 - v, 1.6); return [x + lerp(-.008, .008, s), lerp(e ? yb2 : yb, yT, v), lerp(e ? zb2 : zb, e ? a.t + c * .12 : a.l - c * .15, k)]; }, 1, 10, { nrm: () => [0, 0, e ? -1 : 1], flip: !!e }); }
    }
    else if (d.t === 'pipe') { for (const [x, y] of P) { if (y < S.under(zT + .1) - .06 || y > S.tailY) continue; const zz = S.faceZ(Math.max(0, x), y, false) - .022, r = lerp(.026, .062, d.d), st = x < .02 ? solo : trim, sq = d.lift ? .45 : 1, o0 = [Math.max(0, x), y, zz], fc = (r0, z0, r1, z1, mt) => { st.style(mt); st.grid((u, w) => { const t = u * Math.PI * 2, f = c => Math.sign(c) * Math.pow(Math.abs(c), sq), rr = lerp(r0, r1, w); return [o0[0] + f(Math.cos(t)) * rr * (sq < 1 ? 1.25 : 1), o0[1] + f(Math.sin(t)) * rr, zz + lerp(z0, z1, w)]; }, 26, 1, { wrapU: true, nrm: (u, w) => V.norm([Math.cos(u * 6.283) * (r1 < r0 ? .2 : 1) * (z1 > z0 && r1 <= r0 && r0 < r * .96 ? -1 : 1), Math.sin(u * 6.283) * (z1 > z0 && r1 <= r0 && r0 < r * .96 ? -1 : 1), -.55]) }); }; const m1 = partMat(d, 'chrome'); fc(r * .97, .10, r, -.02, m1); fc(r, -.02, r * .90, -.024, m1); fc(r * .90, -.024, r * .84, .05, mk('black', { r: .5, ao: .5 })); fc(r * .84, .05, .001, .055, mk('void', { c: '#070606' })); anchors.exhausts.push(o0); if (x >= .02) anchors.exhausts.push([-x, y, zz]); } }
    else if (d.t === 'line') lines.push({ pts: smoothLine(P, 10).map(skinAt) }); } }; if (S.lat) { lattice(...S.lat, F); S.lat = null; } traced(false);
  // ---- rear end
  const tTop = B.top, tq = look.tails, blade3 = !DD.some(d => d.t === 'tail') && DD.find(d => d.t === 'sheet' && d.mat === 'red');
  if (blade3) { const q = blade3.rows[0][Math.max(0, blade3.rows[0].length - 2)]; anchors.tails.push([q[0] * W, q[1] * H, zN - q[2] * L]); }
  else if (tq === 'round' && !DD.some(d => d.t === 'tail')) { const n = style === 'super' ? 1 : 2, r = .072 * clamp(H / 1.4, .9, 1.2), list = n === 1 ? [Math.min(cB - .06, W * .74)] : [Math.min(cB - .03, W * .82), Math.min(cB - .03, W * .82) - r * 2.35], qc = -r * 1.55; for (const sc of list) lamp(B, (s, q) => Math.hypot(s - sc, q - qc) - r, { kind: 'round', sc, qc, r }); }
  else if (tq === 'vertical' && classic) { for (let i = 0; i < 3; i++) { const s0 = Math.min(cB - .10, W * .86) - i * .062, pts = [[s0 - .022, -.055], [s0 - .022, -.225], [s0 + .022, -.225], [s0 + .022, -.055]]; lamp(B, roundPoly(pts, .014), { kind: 'cell', pts, rim: 'chrome', rev: i === 2 }); } }
  else if (DD.some(d => d.t === 'tail')) { const pts = seat(DD.find(d => d.t === 'tail').pts, B); opts.fy = 1; lamp(B, poly2(pts, .016), { kind: tq === 'round' ? 'slim' : tq, pts }); }
  else { const k = tq === 'vertical' ? clamp((S.tailY - y0) / .85, .7, 1.25) : S.boxTail && tq !== 'bar' ? 1.12 : 1, pts = TAILS[tq](cB / W).map(([a, b]) => [a * W, b * k]); opts.fy = 1; lamp(B, poly2(pts, tq === 'bar' ? .012 : .022), { kind: tq, pts }); }
  const rear = (p, r) => { const f = roundPoly(p, r); return (x, y, z) => inB(z) ? f(x, y) : .5; };
  if (style === 'super' && !ownRear) { // open mesh panel slung under a thin, high tail
    const yt = B.top(0) - .040, yb = S.plateY + ph0() + .052, f = roundPoly([[-(gx(.50)), yt], [gx(.50), yt - .004], [gx(.46), yb], [-gx(.46), yb]], .03); if (yt - yb > .03) opening((x, y, z) => inB(z) ? f(x, y) : .5, { depth: .05, pat: PAT.hex, face: [0, 0, -1], ao: .5 });
  }
  function ph0() { return .056; }
  // plate
  const midPipe = DD.find(d => d.t === 'pipe' && d.pts.some(q => q[0] < .24 && Math.abs(q[1] * H - S.plateY) < .12)), pyR = S.plateY, noPlate = !!midPipe || DD.some(d => d.t === 'opening' && d.view === 'rear' && d.deep);
  const pw = .186, ph = .056;
  if (full && !classic && !tray && !noPlate) opening(rear(sym([[0, pyR + ph + .022], [pw + .035, pyR + ph + .020], [pw + .060, pyR - ph - .018], [0, pyR - ph - .020]]), .02), { depth: .022, pat: 0, base: 'black', face: [0, 0, -1], ao: .7 });
  const addPlate = (y, frontSide, off) => { const z = S.faceZ(0, y, frontSide), z2 = S.faceZ(0, y + .05, frontSide), z3 = S.faceZ(0, y - .05, frontSide); plates.push({ y, z: z - off * (frontSide ? 1 : -1), tilt: Math.atan2(z3 - z2, .1) * (frontSide ? 1 : 1), front: frontSide }); };
  if (!noPlate) addPlate(pyR, false, tray ? -.034 : classic ? -.010 : .014); if (style !== 'super' && !look.noPlate && !(look.grille === 'split' && look.features?.grilleBottom != null)) addPlate(classic ? S.yB - .155 : plateY, true, look.grille === 'split' || !classic ? -.012 : -.012);
  if (tray && full) { // step bumper
    const yb = S.tailY - .515, c = cut((x, y, z) => Math.max(y - yb, z - (zr - S.archR - .16))); trim.style(mk('black', { r: .5 })); copyTris(m, c.inside, trim, { depth: (p, n) => -.022 * smooth(yb - .012, yb - .045, p[1]) - .002, ex: (p, n) => ({ ao: n[1] < -.5 ? .35 : .9 }) });
    if (full) { trim.style(mk('black', { r: .45 })); const P = []; for (let i = 0; i <= 18; i++) { const z = lerp(zf - S.archR - .10, zr + S.archR + .10, i / 18); P.push([W2 - .075 - .06 * Math.pow(Math.abs(i / 9 - 1), 6), S.y0 + .035, z]); } trim.tube(P, .042, { seg: 10, flat: .55 }); }
  }
  // lower rear valance with diffuser
  const vH = classic || tray ? 0 : style === 'super' ? .235 : (S.boxTail ? .14 : .135) + .075 * (ft.diffuser || 0), exN = DD.some(d => d.t === 'pipe') ? 0 : look.exhausts, exY = S.under(zT + .1) + (classic ? -.035 : tray ? -.06 : .075), exR = (exN > 2 ? (look.flare > .6 ? .047 : .040) : .046) * (classic ? .85 : 1);
  if (vH) {
    const by = S.under(zT + .05) + vH, wv = style === 'super' ? .80 : .74, f = roundPoly(sym([[0, by], [gx(wv) - .05, by - .004], [gx(wv) + .02, S.under(zT) - .1], [0, S.under(zT) - .1]]), .03), sd = (x, y, z) => inB(z) ? f(x, y) : .5, c = cut(sd);
    trim.style(mk('black', { r: .55, ao: .75 })); copyTris(m, c.inside, trim, { depth: .012, along: [0, 0, -1], ex: (p, n) => ({ ao: n[1] < -.5 ? .3 : .8 }) });
    if (full) for (const ch of bigChains(c)) sweep(m, ch, paint, [[-.0025, .0003, 0], [.002, -.0008, .4], [.005, -.004, .9], [.0055, -.013, 1]], { dir: () => [0, 0, -1], ex: [-1, -1, .8] });
    if (full && (style === 'super' || look.spoiler !== 'none' || exN > 1)) { trim.style(mk('black', { r: .4 })); const nF = style === 'super' ? 3 : (ft.diffuser || 0) > .45 ? 3 : 2; for (let i = 0; i < nF; i++) { const x = (i + .5) * .13, yt = by - .03, yb = S.under(zT + .1) - .004; trim.grid((u, v) => { const y = lerp(yb, yt, v), z = S.faceZ(x, y, false) + .02, zz = lerp(z - .028 * (1 - v * .6), z + .30, u); return [x, Math.max(lerp(y, y - .03 * u, u), S.under(zz) - .02), zz]; }, 4, 4, { nrm: () => [1, 0, 0] }); trim.grid((u, v) => { const y = lerp(yb, yt, v), z = S.faceZ(x, y, false) + .02; return [x - .006 + .012 * u, y, z - .028 * (1 - v * .6)]; }, 1, 5, { nrm: () => [0, 0, -1] }); } }
  }
  if (full && !classic && style !== 'super') { // bumper reflectors and the high brake lamp
    const yr = S.tailY - (S.tailY - y0) * (tray ? .72 : .63), P = []; for (let i = 0; i <= 8; i++) P.push(B.on(lerp(cB - .06, cB + .12, i / 8), yr, -.002).p); trim.style(mk('gloss', { c: '#8c0a0c', r: .12, pat: PAT.prism, ch: CH.tail, em: .12 })); if (!tray) trim.tube(P, .0085, { seg: 8 });
    if (!roofless && !DDm) { const z = l.roofRear.z + (S.boxTail ? ((custom.spoiler ?? look.spoiler) === 'roof' ? 0 : -.055) : tray ? .03 : -.10), P2 = []; for (let i = 0; i <= 6; i++) { const x = .13 * i / 6, zz = z - (S.boxTail ? 0 : .02); P2.push([x, S.height(x, zz) - (S.boxTail && (custom.spoiler ?? look.spoiler) === 'roof' ? -.006 : S.boxTail ? -.001 : .004), zz]); } trim.style(mk('gloss', { c: '#b01012', r: .2, ch: CH.brake, em: 4 })); trim.tube(P2, .006, { seg: 6 }); }
  }
  if (full && !classic && !tray && style !== 'super' && (ft.diffuser || 0) > .85 && look.exhausts === 4 && !DD.length) { // upright outlet at each rear corner
    const a = cB + .015, yt = S.tailY - (S.tailY - y0) * .46, yb = S.under(zT + .1) + .13, g = roundPoly([[a - .008, yt], [a - .030, yb + .02], [a + .012, yb], [a + .036, yt - .035]], .010); if (yt - yb > .08) opening((x, y, z) => inB(z) ? g(B.s(x, z), y) : .5, { depth: .035, pat: PAT.none, face: [0, 0, -1] }); }
  // exhausts
  if (full) {
    const pos = exN === 0 ? [] : exN === 1 ? [[tray ? -1 : 1, .55]] : exN === 2 ? [[2, style === 'super' ? .17 : .60]] : exN === 3 ? [[2, .62], [0, 0]] : [[2, .455], [2, .580]];
    for (const [side, fx] of pos) {
      const x = gx(fx) * (side < 0 ? -1 : 1), zz = S.faceZ(Math.abs(x), Math.max(exY + .02, S.under(zT + .1) + .03), false) - (tray ? -.14 : classic ? -.01 : .012), st = side === 2 ? trim : solo, y = exY + (style === 'super' && !classic ? .055 : 0), o = [x, y, zz];
      st.style(mk(classic || full ? 'chrome' : 'chrome', { r: .16 })); if (full) { st.lathe(o, [0, 0, -1], [[-.05, exR * .94], [.004, exR * .98], [.022, exR], [.026, exR * .985], [.027, exR * .93], [.022, exR * .885], [.006, exR * .87]], 24); st.style(mk('void', { c: '#0b0a09', r: .7 })); st.lathe(o, [0, 0, -1], [[.008, exR * .87], [.002, exR * .80], [.001, exR * .5], [0, .001]], 16); }
      else st.lathe(o, [0, 0, -1], [[-.1, exR], [0, exR], [0, exR], [-.02, .001]], 8);
      anchors.exhausts.push([x, y, zz]); if (side === 2) anchors.exhausts.push([-x, y, zz]);
    }
  }
  if (!full) { // traffic: lamps are flat glowing patches on the skin
    for (const o of lampSets) { if (o.round) { for (const [x, y, r] of o.round) { trim.style({ c: '#e8e4d8', r: .1, m: 0, ch: CH.head, em: 1 }); trim.lathe([x, y, S.faceZ(x, y, true) - .02], [0, 0, 1], [[-.05, r], [0, r], [.012, r * .5], [.014, .001]], 10); } continue; } trim.style(o.front ? { c: '#5d6168', r: .08, m: 0, ch: CH.head, em: 1 } : { c: '#7a0508', r: .12, m: 0, ch: CH.tail, em: 1 }); copyTris(m, o.c.inside, trim); }
    finishSkin(); return done();
  }

  // ---- lamp interiors
  function lampInterior(o) {
    if (o.round) { // free-standing round lamps in the grille recess
      for (const [x, y, r] of o.round) { const z = S.faceZ(x, y, true) - .012, c = [x, y, z]; trim.style(mk('chrome')); trim.lathe(c, [0, 0, 1], [[-.05, r * 1.02], [.004, r * 1.05], [.012, r * 1.0], [.010, r * .93], [0, r * .9]], 32); trim.style(mk('chrome', { r: .16 })); trim.lathe(c, [0, 0, 1], [[0, r * .9], [-.022, r * .7], [-.038, r * .35], [-.042, .001]], 32); trim.style(mk('chrome', { ch: CH.head, em: 5, c: '#fff1da', m: .2, r: .2 })); trim.pebble([x, y, z - .024], [r * .26, r * .26, r * .22], 1, { nu: 14, nv: 8 }); glass.style({ k: 2, ch: CH.head, em: .9 }); glass.lathe(c, [0, 0, 1], [[.006, r * .93], [.013, r * .7], [.018, r * .35], [.020, .001]], 28, { ex: .1 }); anchors.heads.push([x, y, z + .03], [-x, y, z + .03]); } return;
    }
    const { A, c, front, kind } = o, sdf = o.sdf, face = front ? [0, 0, 1] : [0, 0, -1], arcPt = (s, q, inset) => A.on(s, q + A.top(s), inset);
    // housing: walls slope in from the outline
    const depthF = front ? .055 : .030, dd = p => Math.min(depthF, .010 + Math.max(0, -sdf(...p)) * 1.7);
    let tr = tess(m, c.inside, .05);
    trim.style(front ? mk('dark', { c: '#17191c', r: .28, m: .7, ao: .8 }) : mk('gloss', { c: '#3a0406', r: .25, m: .35, pat: PAT.prism, ch: CH.tail, em: .10 })); copyTris(m, tr, trim, { depth: dd, ex: front ? p => ({ ao: lerp(.9, .45, clamp(-sdf(...p) / .04, 0, 1)) }) : undefined });
    // cover lens
    glass.style(front ? { k: 2, ch: CH.drl, em: .05 } : { k: 3, c: kind === 'round' || classic ? '#c20b10' : '#a8060c', ch: CH.tail, em: .16 }); copyTris(m, tr, glass, { depth: .001, ex: p => -sdf(...p) });
    for (const ch of bigChains(c)) { if (o.rim) { trim.style(mk(o.rim)); sweep(m, ch, trim, [[-.007, .0005, -.6], [-.005, .005, 0], [.001, .006, 0], [.004, .0, 1]]); } else { trim.style(mk('gloss')); sweep(m, ch, trim, [[-.0025, .0002, 0], [.0012, .0006, 0], [.0045, -.001, .5], [.006, -.012, 1]]); } }
    const sig = front && (() => { const l = DD.find(d => d.t === 'lamp'); return !!l && DD.some(d => d.t === 'light' && d.view === l.view && d.pts.filter(q => q[0] > Math.min(...l.pts.map(e => e[0])) - .03 && q[0] < Math.max(...l.pts.map(e => e[0])) + .03 && q[1] > Math.min(...l.pts.map(e => e[1])) - .03 && q[1] < Math.max(...l.pts.map(e => e[1])) + .03).length > d.pts.length / 2); })(); // the car's own light signature has been drawn: leave the stock one out
    const guide = (pts, r, st, k = 1) => { if (sig && st.ch !== CH.head) return; trim.style(st); trim.tube(pts.map(([s, q]) => arcPt(s, q, k * .012).p), r, { seg: 6, caps: false, up: face }); };
    const drl = mk('gloss', { c: '#f4f8ff', r: .3, ch: CH.drl, em: 3.2 }), ind = mk('gloss', { c: '#ff8a12', r: .3, ch: CH.indL, em: 7 }), red = mk('gloss', { c: '#ff1512', r: .3, ch: CH.tail, em: 2.6 }), stop = mk('gloss', { c: '#ff1a14', r: .3, ch: CH.brake, em: 6 }), white = mk('gloss', { c: '#f3f6fa', r: .25, ch: CH.reverse, em: 6 });
    const proj = (s, q, r, chn = CH.head) => { const P = arcPt(s, q, front ? .030 : .016), ax = V.norm(V.mix(P.n, face, .75)); trim.style(mk('satin', { r: .22 })); trim.lathe(P.p, ax, [[-.02, r * 1.28], [.006, r * 1.26], [.009, r * 1.18], [.004, r * 1.06], [-.006, r * 1.0]], 24); trim.style(mk('gloss', { c: '#dfe9f5', r: .03, m: .55, ch: chn, em: 6 })); trim.lathe(P.p, ax, [[-.006, r], [.004, r * .86], [.010, r * .55], [.013, r * .2], [.0135, .001]], 20); return P; };
    if (o.kind === 'round') {
      const P = arcPt(o.sc, o.qc, .02), ax = V.norm(V.mix(P.n, face, .6));
      if (front) { trim.style(mk('chrome', { r: .14 })); trim.lathe(V.add(P.p, ax, -.012), ax, [[.012, o.r * .86], [-.008, o.r * .7], [-.022, o.r * .4], [-.026, .001]], 32); trim.style(mk('gloss', { c: '#fff6e4', r: .1, m: .3, ch: CH.head, em: 6 })); trim.pebble(V.add(P.p, ax, -.012), [o.r * .3, o.r * .3, o.r * .26], 1, { nu: 14, nv: 8 }); ring(P.p, ax, o.r * .88, .005, drl); anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); }
      else { ring(P.p, ax, o.r * .80, .007, red); ring(P.p, ax, o.r * .52, .006, stop); trim.style(style === 'super' ? white : stop); trim.lathe(P.p, ax, [[0, o.r * .3], [.006, o.r * .2], [.008, .001]], 16); trim.style(ind); trim.lathe(P.p, ax, [[-.004, o.r * .72], [-.002, o.r * .66], [-.004, o.r * .6]], 24); anchors.tails.push(P.p, [-P.p[0], P.p[1], P.p[2]]); }
      return;
    }
    const pts = o.pts, S0 = Math.min(...pts.map(p => p[0])), S1 = Math.max(...pts.map(p => p[0])), topAt = (s, up) => { // edge of the outline at arc s
      let v = up ? -9 : 9; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; if ((a[0] - s) * (b[0] - s) <= 0 && a[0] !== b[0]) { const y = lerp(a[1], b[1], (s - a[0]) / (b[0] - a[0])) * (front ? fY : 1); v = up ? Math.max(v, y) : Math.min(v, y); } } return v; };
    const run = (a, b, k, n = 14) => Array.from({ length: n + 1 }, (_, i) => { const s = lerp(a, b, i / n), t = topAt(s, true), u = topAt(s, false); return [s, lerp(u, t, k)]; });
    const units = DD.find(d => d.t === (front ? 'lamp' : 'tail') && d.n)?.n; if (front && units) { // separate square light units, each a lit ring round a lens
      const hAll = topAt((S0 + S1) / 2, true) - topAt((S0 + S1) / 2, false); if (units === 4 && (S1 - S0) < hAll * 1.9) { // a round lamp with four points of light and a lit ring
        const sc = (S0 + S1) / 2, qc = (topAt(sc, true) + topAt(sc, false)) / 2, rs = (S1 - S0) / 2, rq = hAll / 2; guide(Array.from({ length: 41 }, (_, k) => [sc + Math.cos(k / 40 * 6.2832) * rs * .84, qc + Math.sin(k / 40 * 6.2832) * rq * .84]), .0045, drl); for (const [u, v] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const P = proj(sc + u * rs * .36, qc + v * rq * .36, Math.min(rs, rq) * .20); if (u > 0 && v > 0) anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); } return; }
      const w = S1 - S0, a = S0 + w * .10, b = S1 - w * .16, st = (b - a) / units; for (let i = 0; i < units; i++) { const s = a + st * (i + .5), t = topAt(s, true), u = topAt(s, false), hh = (t - u) * .30, ww = Math.min(st * .39, .05), c0 = (t + u) / 2, loop = Array.from({ length: 25 }, (_, k) => { const q = k / 24 * Math.PI * 2, f = v => Math.sign(v) * Math.pow(Math.abs(v), .4); return [s + f(Math.cos(q)) * ww, c0 + f(Math.sin(q)) * hh]; }); guide(loop, .0042, drl); const P = proj(s, c0, clamp(Math.min(hh, ww) * .62, .008, .03)); if (i === 1 || units < 2) anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); } guide(run(S1 - w * .14, S1 - .02, .5, 8), .005, ind); return; }
    if (!front && units) { // separate upright light bars
      const w = S1 - S0, st = w * .94 / units; for (let i = 0; i < units; i++) { const s = S0 + w * .03 + st * (i + .5), t = topAt(s, true), u = topAt(s, false), ln = k => [.10, .3, .5, .7, .90].map(q => [s + k * st * .2, lerp(u, t, q)]); guide(ln(-1), .008, red); guide(ln(0), .009, i === units - 1 ? red : stop); guide(ln(1), .008, i === units - 1 ? ind : red); } const P = arcPt(lerp(S0, S1, .5), (topAt(lerp(S0, S1, .5), true) + topAt(lerp(S0, S1, .5), false)) / 2, 0).p; anchors.tails.push(P, [-P[0], P[1], P[2]]); return; }
    if (front) {
      if (kind === 'bar') { guide(run(0, S1 - .03, .5, 34), .0065, drl); guide(run(cF - .02, S1 - .03, .5), .0068, ind); const y = lerp(yLow, yM, .75); for (const s of [cF - .12, cF - .04]) { const P = F.on(s, y, -.002), ax = V.norm(V.mix(P.n, face, .7)); trim.style(mk('gloss')); trim.lathe(P.p, ax, [[-.02, .036], [.004, .035], [.006, .031], [0, .028]], 24); trim.style(mk('gloss', { c: '#dfe9f5', r: .03, m: .55, ch: CH.head, em: 6 })); trim.lathe(P.p, ax, [[0, .028], [.006, .02], [.009, .001]], 18); anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); } return; }
      if (kind === 'twin') { // two angular light signatures, each round a small projector, with the indicator behind
        const qd = (s0, s1) => { const g = (s, k2) => [s, lerp(topAt(s, false), topAt(s, true), k2)], ln = (a, b) => Array.from({ length: 7 }, (_, i) => [lerp(a[0], b[0], i / 6), lerp(a[1], b[1], i / 6)]), w2 = s1 - s0; guide([...ln(g(s0 + w2 * .10, .80), g(s0, .42)), ...ln(g(s0, .42), g(s0 + w2 * .24, .13)).slice(1), ...ln(g(s0 + w2 * .24, .13), g(s1 - w2 * .16, .13)).slice(1), ...ln(g(s1 - w2 * .16, .13), g(s1, .50)).slice(1)], .0062, drl); const sm = lerp(s0, s1, .5), h3 = topAt(sm, true) - topAt(sm, false), P = proj(sm, lerp(topAt(sm, false), topAt(sm, true), .54), clamp(h3 * .21, .013, .026)); anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); };
        const w = S1 - S0; qd(S0 + w * .05, S0 + w * .31); qd(S0 + w * .36, S0 + w * .62); guide(run(S0 + w * .66, S1 - .05, .55, 12), .0055, ind); return;
      }
      if (kind === 'slim') { // blade lamp: a row of small rectangular LED modules above a full-length light strip
        for (let i = 0; i < 3; i++) { const s = lerp(S0 + .07, S0 + (S1 - S0) * .48, i / 2), t = topAt(s, true), u = topAt(s, false), hh = clamp((t - u) * .24 / Math.max(fY, .7), .009, .018), P = arcPt(s, lerp(u, t, .60), .022), ax = V.norm(V.mix(P.n, face, .7)), sx = V.norm(V.cross([0, 1, 0], ax)), uy = V.cross(ax, sx), q = (a, b, d) => [0, 1, 2].map(k => P.p[k] + sx[k] * a + uy[k] * b + ax[k] * d), box = (hw, hh2, d) => trim.grid((a, b) => { const A = a * Math.PI * 2, f = c => Math.sign(c) * Math.pow(Math.abs(c), .35); return q(f(Math.cos(A)) * hw * (b < .5 ? 1 : 1 - (b - .5) * 2), f(Math.sin(A)) * hh2 * (b < .5 ? 1 : 1 - (b - .5) * 2), b < .5 ? d * b * 2 : d); }, 20, 2, { wrapU: true, nrm: (a, b) => b > .4 ? ax : V.norm([0, 1, 2].map(k => sx[k] * Math.cos(a * 6.283) + uy[k] * Math.sin(a * 6.283))) }); trim.style(mk('satin', { r: .3 })); box(.030, hh + .005, .003); trim.style(mk('gloss', { c: '#e6eef8', r: .05, m: .4, ch: CH.head, em: 6 })); box(.025, hh, .006); anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); }
        guide(run(S0 + .02, S1 - .03, .16, 26), .0058, drl); guide(run(lerp(S0, S1, .58), S1 - .06, .62, 12), .0055, ind); return;
      }
      const w = S1 - S0, sA = S0 + w * .20, n = kind === 'tall' || w < .24 ? 1 : 2; let r = .03;
      for (let i = 0; i < n; i++) { const s = kind === 'tall' ? S0 + w * .38 : lerp(sA, S0 + w * .47, n > 1 ? i / (n - 1) : .5), t = topAt(s, true), u = topAt(s, false); r = clamp((t - u) * .34 / Math.max(fY, .75), .018, .045); const P = proj(s, lerp(u, t, .5), r); anchors.heads.push(P.p, [-P.p[0], P.p[1], P.p[2]]); }
      guide(run(S0 + .025, S1 - .035, .12, 22), .0055, drl); if (kind !== 'tall') guide([...run(S0 + .022, S0 + .024, .14, 1), ...run(S0 + .022, S0 + .026, .8, 1)], .0055, drl); guide(run(lerp(S0, S1, .60), S1 - .05, .60, 12), .006, ind);
      if (kind === 'rect' || kind === 'tall') guide(run(S0 + .03, S1 - .03, .90, 16), .005, drl);
    } else {
      const mid = lerp(S0, S1, .5); anchors.tails.push(arcPt(clamp(cB - .05, S0, S1), (topAt(clamp(cB - .05, S0 + .01, S1 - .01), true) + topAt(clamp(cB - .05, S0 + .01, S1 - .01), false)) / 2, 0).p); const tp = anchors.tails[anchors.tails.length - 1]; anchors.tails.push([-tp[0], tp[1], tp[2]]);
      if (kind === 'vertical') { const a = S0 + .035, b = S1 - .035, col = (s, k0, k1) => Array.from({ length: 13 }, (_, i) => [s, lerp(topAt(s, false), topAt(s, true), lerp(k0, k1, i / 12))]); guide(col(a, .06, .94), .007, red); guide(col(b, .06, .94), .007, red); guide(col((a + b) / 2, .56, .92), .013, stop); guide(col((a + b) / 2, .33, .50), .013, ind); guide(col((a + b) / 2, .08, .26), .013, white); }
      else if (kind === 'cell') { const s = mid; guide([.1, .3, .5, .7, .9].map(k => [s, lerp(topAt(s, false), topAt(s, true), k)]), .012, mk('gloss', { c: '#ff1512', r: .3, ch: CH.tail, em: 1.6 })); guide([.2, .5, .8].map(k => [s, lerp(topAt(s, false), topAt(s, true), k)]), .008, o.rev ? white : stop); if (!o.rev) guide([.2, .5, .8].map(k => [s + .008, lerp(topAt(s, false), topAt(s, true), k)]), .006, ind); }
      else if (kind === 'bar') { guide(run(0, S1 - .03, .72, 40), .0065, red); guide(run(cB - .28, S1 - .05, .30), .007, stop); guide(run(cB - .02, S1 - .04, .45), .006, ind); guide(run(cB - .42, cB - .31, .32, 5), .007, white); }
      else { guide(run(S0 + .02, S1 - .03, .84, 22), .0068, red); guide(run(S0 + .03, S1 - .05, .16, 20), .0062, red); guide(run(lerp(S0, S1, .30), S1 - .07, .52, 14), .009, stop); guide(run(lerp(S0, S1, .55), S1 - .06, .34, 10), .0055, ind); guide(run(S0 + .035, lerp(S0, S1, .24), .5, 6), .009, white); }
    }
  }
  function ring(o, ax, r, w, st) { trim.style(st); trim.lathe(o, ax, Array.from({ length: 7 }, (_, i) => { const a = Math.PI * i / 6; return [Math.sin(a) * w, r + Math.cos(a) * w * -1]; }), 32); }
  for (const o of lampSets) lampInterior(o);

  // ---- bumpers and brightwork on classics
  if (classic) for (const fr of [true, false]) { const A = fr ? F : B, y = fr ? S.yB - .075 : S.yR - .10, pts = []; for (let i = 0; i <= 26; i++) { const s = (A.corner + .22) * i / 26, P = A.on(s, y, .010 + .010 * smooth(.86, 1, i / 26)); pts.push(P.p); } trim.style(mk('chrome')); trim.tube(pts, t => .036 * (1 - .55 * smooth(.90, 1, t) ** 2), { seg: 14, flat: 1.0, up: [0, 1, 0] }); }

  // ---- mirrors
  if (!DD.some(d => d.t === 'sheet' && /mirror/.test(d.name))) {
    const zM = Math.min(zA(edge(l.cowl.z - .2) + .06) - .13, l.cowl.z - .22), yb = edge(zM), big = style === 'ute' || style === 'van' || style === 'truck', hx = big ? .098 : .098, hy = big ? .105 : style === 'super' ? .052 : .064, hz = classic ? .035 : .075, x0 = S.halfW(yb + .03, zM), c = [x0 + (style === 'super' ? .135 : .115), yb + (big ? .115 : style === 'super' ? .075 : .078), zM + .015];
    if (classic) { trim.style(mk('chrome')); trim.pebble(c, [.062, .046, .05], .9, { nu: 18, nv: 10 }); trim.tube([[x0 - .02, yb + .01, zM], [x0 + .04, yb + .02, zM + .01], [c[0] - .02, c[1] - .02, c[2]]], .009, { seg: 8 }); trim.style(mk('chrome', { r: .02, c: '#aeb6bd' })); trim.lathe([c[0], c[1], c[2] - .034], [0, 0, -1], [[0, .044], [.004, .040], [.004, .001]], 20, { ex: {} }); }
    else {
      // housing: flat at the back, rounded forward, tapering outboard
      const shape = f => (u, v) => { const a = u * Math.PI * 2, t = v, r = Math.pow(Math.sin(Math.min(1, t) * Math.PI / 2), .62), ca = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), .72), sa = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), .72), px = ca * hx * r, tap = 1 - .16 * (px / hx), py = sa * hy * r * tap; return [c[0] + px, c[1] + py + .012 * (px / hx), c[2] + f * Math.cos(Math.min(1, t) * Math.PI / 2) * (1 - .25 * (px / hx)) - .03 - .035 * (px / hx + 1) * .5]; };
      const s1 = shape(hz * 1.25); paint.style({ ao: 1 }); paint.grid((u, v) => s1(u, v), 26, 9, { wrapU: true, ex: (u, v, p) => [-1, -1, .75 + .25 * smooth(c[1] - hy, c[1], p[1])] });
      trim.style(mk('black')); trim.grid((u, v) => { const p = s1(u, 1); const k = [1, .985, .93, .9][Math.round(v * 3)], dz = [0, -.006, -.007, .004][Math.round(v * 3)]; return [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, p[2] + dz]; }, 26, 3, { wrapU: true, nrm: (u, v) => { const p = s1(u, 1), d = V.norm([p[0] - c[0], p[1] - c[1], 0]); return V.norm([d[0] * (1 - v), d[1] * (1 - v), -.4 - v]); } });
      trim.style(mk('chrome', { r: .02, c: '#b9c2ca' })); trim.grid((u, v) => { const p = s1(u, 1), k = .9 * v; return [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, lerp(c[2] - .03 - .0175, p[2], v) + .004]; }, 26, 1, { wrapU: true, nrm: () => V.norm([-.18, 0, -1]) });
      trim.style(mk('gloss')); const px = x0 - .03; trim.grid((u, v) => { const a = v * Math.PI * 2, t = u, X = lerp(px, c[0] - hx * .45, t), Y = lerp(yb + .004, c[1] - hy * .45, smooth(0, 1, t)), Z = lerp(zM + .03, c[2] + .005, t); return [X, Y + Math.sin(a) * lerp(.014, .012, t), Z + Math.cos(a) * lerp(.060, .032, t)]; }, 6, 12, { wrapV: true });
      trim.style(mk('gloss', { c: '#ff8a12', ch: CH.indL, em: 6, r: .2 })); trim.tube(Array.from({ length: 7 }, (_, i) => { const u = .5 - .22 + .0, a = lerp(-.55, .75, i / 6), p = s1((a / (Math.PI * 2) + 1) % 1, .80); void u; return V.add(p, [0, 0, 1], .0005); }), .0035, { seg: 5 });
    }
  }
  // ---- door handles, wipers, aerial, roof rails
  const sideP = (y, z) => { const x = S.halfW(y, z), n = S.normal(x, y, z, [0, 0, 0]); return { p: [x, y, z], n }; };
  const doorF = Math.min(zf - S.archR - .115, l.cowl.z - .02), doorsZ = two ? [[doorF, Math.max(zB - .16, zr + S.archR * (style === 'super' ? 1.36 : .72))]] : [[doorF, zB - .02], [zB - .02, S.tray ? l.deck.z + .06 : zr + S.archR * .45]];
  for (const [a, b] of doorsZ) {
    const z = b + (two ? .17 : .15), y = S.crease(z) - (style === 'super' ? -.01 : .012), n = 14;
    if (style === 'super') { trim.style(mk('black', { ao: .5 })); const P = Array.from({ length: n + 1 }, (_, i) => V.add(sideP(y, z + .09 - .18 * i / n).p, [1, 0, 0], .001)); trim.tube(P, t => .011 * Math.sin(Math.PI * clamp(t, .04, .96)) + .001, { seg: 8, flat: 1, up: [0, 1, 0] }); continue; }
    const st = classic ? mk('chrome') : null, P = Array.from({ length: n + 1 }, (_, i) => { const t = i / n, q = sideP(y, z + .105 - .21 * t); return V.add(q.p, q.n, .004 + .024 * Math.pow(Math.sin(Math.PI * t), .5)); });
    const out = st ? trim : paint; if (st) trim.style(st); else paint.style({ ao: .95 }); out.tube(P, t => .0115 + .004 * Math.sin(Math.PI * t), { seg: 10, flat: 1.05, up: [0, 1, 0], ex: st ? undefined : [-1, -1, .95] });
    trim.style(mk('liner', { ao: .35 })); const c0 = sideP(y - .002, z); trim.grid((u, v) => { const q = sideP(y - .002 + (v - .5) * .050 * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)), z + (u - .5) * .15); return V.add(q.p, q.n, .0012); }, 12, 4, { nrm: () => c0.n });
  }
  { // wipers lie along the base of the screen
    trim.style(mk('black', { r: .5 })); const y = cowlY + (l.bubble ? .052 : .035), on = (x, yy, h) => { const z = wsZ(Math.abs(x), yy), e = .01, n = V.norm([-(wsZ(Math.abs(x + e), yy) - wsZ(Math.abs(x - e), yy)) / (2 * e), .55, 1]); return [x + n[0] * h, yy + n[1] * h, z + n[2] * h]; };
    const wiper = (x0, x1, lift) => { const st = new Stream('trim'); st.style(mk('black', { r: .5 })); const n = 16, P = Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return on(lerp(x0, x1, t), y + .012 + lift * t, .010); }); st.tube(P, .0052, { seg: 6 }); st.tube(P.filter((_, i) => i > 3 && i < 13).map(p => [p[0], p[1] + .004, p[2] + .010]), .006, { seg: 6 }); const mid = P[8]; st.tube([on(x0 - .02, y - .035, .008), V.mix(on(x0 - .02, y - .035, .012), [mid[0], mid[1] + .004, mid[2] + .014], .6), [mid[0], mid[1] + .004, mid[2] + .012]], .0075, { seg: 7 }); const c0 = on(x0 - .02, y - .035, .008), e1 = on(x0 + .10, y + .10, 0), e2 = on(x0 + .10, y + .34, 0), e3 = on(x0 + .34, y + .10, 0); wipers.push({ s: st, o: c0, ax: V.norm(V.cross(V.sub(e3, e1), V.sub(e2, e1))) }); };
    const q = S.halfBelt; S.wiper = { on, y }; wiper(q * .10, q * .78, .035); wiper(-q * .72, -q * .02, .030);
    // scuttle panel in front of the glass
  }
  if (!roofless && !classic && style !== 'super' && style !== 'truck') { const z = l.roofRear.z + .10, y = S.height(0, z); soloP.style({ ao: 1 }); soloP.grid((u, v) => { const t = u, a = v * Math.PI, h = .034 * Math.pow(Math.sin(Math.min(1, t * 1.0) * Math.PI * .5), 1.4) * (t > .86 ? Math.cos((t - .86) / .14 * Math.PI / 2) : 1), w = .015 * Math.sqrt(Math.sin(Math.PI * clamp(t * .94 + .03, 0, 1))), zz = z + .16 - .20 * t; return [Math.cos(a) * w, S.height(0, zz) - .004 + Math.sin(a) * h, zz]; }, 14, 8, { ex: [-1, -1, 1] }); void y; }
  if (style === 'suv' && look.boxy >= .4 || style === 'wagon') { trim.style(mk(spec.cabin.style === 'luxury' ? 'satin' : 'black')); const P = [], n = 22, a = l.roofFront.z - .16, b = l.roofRear.z + .14; for (let i = 0; i <= n; i++) { const t = i / n, z = lerp(a, b, t), x = S.halfRoof * .86, y = S.height(x, z), h = .042 * Math.pow(Math.sin(Math.PI * clamp(t, .0, 1)), .28); P.push([x, y + h - .006, z]); } trim.tube(P, .0125, { seg: 9, flat: 1.1 }); }

  // ---- spoilers
  spoiler(custom.spoiler ?? look.spoiler);
  function spoiler(kind) {
    if (kind === 'none' || tray) return; const st = paint; st.style({ ao: 1 }); const ex = [-1, -1, 1];
    if (kind === 'roof' && S.bp.top && !custom.spoiler) { /* the traced outline already ends in its own lip */ } else if (kind === 'roof' || S.boxTail && (kind === 'lip' || kind === 'duck')) { const zE = l.roofRear.z, ch = kind === 'roof' ? .17 : .09, wx = pXr(l.roofRear.y - .06) - .045; st.grid((u, v) => { const x = wx * u, sw = .05 * u * u, zz = zE + .10 - sw * .2, y0s = S.height(Math.min(x, S.halfRoof - .02), zz) , t = v * 2, top = t <= 1, w = top ? t : 2 - t, len = ch * (1 - .15 * u * u), z = zz - w * (len + .10), slope = (S.roofC(zz) - S.roofC(zz - .25)) / .25 * .55, y = y0s + (top ? .004 + .010 * Math.sin(Math.PI * Math.min(1, w)) : -.020 * Math.pow(1 - w, .5) - .008) - w * (len + .10) * slope - .02 * u * u * w; return [x, y, z + (top ? 0 : .0)]; }, 12, 16, { ex }); st.grid((u, v) => { const x = wx + v * .006, zz = zE + .10 - .01; void x; const y0s = S.height(Math.min(wx, S.halfRoof - .02), zz), len = ch * .85, slope = (S.roofC(zz) - S.roofC(zz - .25)) / .25 * .55, y = y0s - u * (len + .10) * slope - .02 * u; return [wx, y + lerp(.006, -.026, v), zz - .04 * .2 - u * (len + .10)]; }, 8, 2, { ex, nrm: () => [1, 0, 0] }); return; }
    if (kind === 'lip' || kind === 'duck') { // blade that grows out of the boot's trailing edge and kicks up, with a radiused top
      const h = kind === 'duck' ? .070 : .022, dp = kind === 'duck' ? .17 : .085, wx = W * (style === 'super' ? .80 : .74), tip = x => { let z = S.zT + S.S.rsweep * Math.pow(x / W, 2.3); for (let i = 0; i < 60; i++, z += .004) { const n = S.normal(x, S.height(x, z, H, S.lower), z, [0, 0, 0]); if (n[1] > .86) break; } return z; };
      const tz = Array.from({ length: 25 }, (_, i) => tip(wx * i / 24)); for (let k = 0; k < 6; k++) for (let i = 1; i < 24; i++) tz[i] = (tz[i - 1] + 2 * tz[i] + tz[i + 1]) / 4; const tipZ = u => { const q = clamp(u, 0, 1) * 24, i = Math.min(23, q | 0); return lerp(tz[i], tz[i + 1], q - i); };
      const sec = [[1, 0, -.014], [.72, .12, 0], [.5, .34, 0], [.25, .66, 0], [.08, .93, 0], [0, 1.0, 0], [-.05, .98, 0], [-.075, .88, 0], [-.06, .5, 0], [-.02, 0, -.006]], ns = sec.length - 1;
      st.grid((u, v) => { const x = wx * u, fade = Math.pow(Math.max(0, 1 - Math.pow(u, 5)), .6), k = clamp(v * ns, 0, ns - 1e-6), i = k | 0, f = k - i, a = lerp(sec[i][0], sec[i + 1][0], f), b = lerp(sec[i][1], sec[i + 1][1], f), c = lerp(sec[i][2], sec[i + 1][2], f), z0 = tipZ(u), z = z0 + a * dp, y = S.height(x, Math.max(z0 - .004, z), H, S.lower); return [x, y + b * h * fade + c - .0015, z]; }, 26, 18, { ex }); return; }
    if (kind === 'wing') { const wx = W * .84, zc = S.zT + .20, base = S.height(0, zc + .06, H), y = Math.max(base + .20, S.boxTail ? H + .10 : 0), z = S.boxTail ? l.roofRear.z : zc; trim.style(mk('carbon')); const foil = (u, v) => { const x = wx * u, a = v * Math.PI * 2, c = .15 * (1 - .06 * u * u), X = Math.cos(a), th = .021 * (Math.sin(a) > 0 ? .55 : 1.35) * Math.sin(a) * (1 - .55 * (X * -.5 + .5)); return [x, y + th + .030 * X * -1 * .55 - .010 * u * u, z + X * c * .5 + .02]; }; trim.grid(foil, 16, 18, { wrapV: true }); trim.grid((u, v) => { const a = u * Math.PI * 2; return [wx + .006, y - .012 + (Math.sin(a) * .058), z + .02 + Math.cos(a) * .10]; }, 20, 1, { wrapU: true, nrm: () => [1, 0, 0] }); { const c0 = trim.v([wx + .007, y - .012, z + .02], [1, 0, 0]), f0 = trim.count; for (let i = 0; i <= 20; i++) { const a = i / 20 * Math.PI * 2, s = (c, p) => Math.sign(c) * Math.pow(Math.abs(c), p); trim.v([wx + .007, y - .012 + s(Math.sin(a), .6) * .062, z + .02 + s(Math.cos(a), .6) * .105], [1, 0, 0]); } for (let i = 0; i < 20; i++) trim.tri(c0, f0 + i, f0 + i + 1); } trim.style(mk('black', { r: .35 })); trim.grid((u, v) => { const a = v * Math.PI * 2, x = wx * .56, yb = S.height(x, z + .05, H) - .01, yy = lerp(yb, y - .012, u); return [x + Math.sin(a) * .007, yy, lerp(z + .07, z + .02, u) + Math.cos(a) * lerp(.07, .045, u)]; }, 5, 12, { wrapV: true }); }
  }
  // front splitter and side skirts on the sporty ones
  if (style === 'super' || look.flare > .55 && !tray && style !== 'suv' && !classic) { trim.style(mk(style === 'super' ? 'carbon' : 'black', { r: .35 })); const y = S.under(zN - .05) + .018; const N = 34; let sE = cF; while (sE < cF + .9 && F.plan(sE)[1] > zf + ar + .015) sE += .01; const P = Array.from({ length: N + 1 }, (_, i) => F.on(sE * i / N, y + .018, 0)); const base = trim.count; for (let i = 0; i <= N; i++) { const { p, n } = P[i], d = V.norm([n[0], 0, n[2]]), k = .030 * (1 - smooth(.55, 1, i / N) * .8); for (const [o, h, ny, no] of [[-.05, .004, 1, 0], [k * .7, .002, 1, .1], [k, -.003, .3, 1], [k * .96, -.010, -.5, .8], [-.06, -.012, -1, 0]]) trim.v([p[0] + d[0] * o, y + h, p[2] + d[2] * o], V.norm([d[0] * no, ny, d[2] * no])); } for (let i = 0; i < N; i++) for (let j = 0; j < 4; j++) { const a = base + i * 5 + j; trim.t.push(a, a + 5, a + 6, a, a + 6, a + 1); } }
  if (style === 'super' && !ownScoop) { // tall intake in the haunch, ahead of the rear wheel
    const za = zr + S.archR, y1 = S.crease(za + .2) - .015, y2 = y1 - .33, f = roundPoly([[za + .37, y1 - .005], [za + .085, y1 + .010], [za + .060, y1 - .05], [za + .085, y2 + .03], [za + .115, y2], [za + .160, y2 + .02], [za + .250, y1 - .14]], .028); opening((x, y, z) => Math.max(f(z, y), .3 - x), { depth: .075, pat: PAT.hex, face: V.norm([1, 0, -.35]), ao: .4 });
  }

  panelLines(); traced(true); finishSkin(); return done();

  // ---- shut lines, drawn on the skin and baked into a coverage texture by bakeLines()
  function panelLines() {
    const yS = S.y0 + .095 + (cladding ? .06 : 0), side = (pts, o) => lines.push({ pts: pts.map(([z, y]) => [S.halfW(y, z), y, z]), ...o }), dense = (a, n = 6) => { const o = []; for (let i = 0; i < a.length - 1; i++) for (let j = 0; j < n; j++) o.push([lerp(a[i][0], a[i + 1][0], j / n), lerp(a[i][1], a[i + 1][1], j / n)]); o.push(a[a.length - 1]); return o; };
    const round = (pts, r) => { const o = [pts[0]]; for (let i = 1; i < pts.length - 1; i++) { const a = pts[i - 1], b = pts[i], c = pts[i + 1], la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), t = Math.min(r, la / 2, lc / 2), p = [b[0] + (a[0] - b[0]) / la * t, b[1] + (a[1] - b[1]) / la * t], q = [b[0] + (c[0] - b[0]) / lc * t, b[1] + (c[1] - b[1]) / lc * t]; for (let j = 0; j <= 6; j++) { const w = j / 6; o.push([lerp(lerp(p[0], b[0], w), lerp(b[0], q[0], w), w), lerp(lerp(p[1], b[1], w), lerp(b[1], q[1], w), w)]); } } o.push(pts[pts.length - 1]); return o; };
    const eb = z => edge(z) + .004;
    doorsZ.forEach(([a, b], i) => {
      const last = i === doorsZ.length - 1, arcR = S.archR + .075, pts = [];
      if (i === 0) pts.push([a + .035, eb(a + .035)], [a + .02, lerp(yS, eb(a), .6)], [a - .01, yS]); else pts.push([a - .012, yS]);
      if (last && !two && !tray) { // follow the rear arch
        const y1 = yS, za = zr + Math.sqrt(Math.max(.01, arcR * arcR - (y1 - R) ** 2)); pts.push([za, y1]); for (let k = 1; k < 7; k++) { const an = lerp(Math.asin((y1 - R) / arcR), 1.02, k / 6); pts.push([zr + Math.cos(an) * arcR, R + Math.sin(an) * arcR]); } pts.push([b - .02, eb(b - .02)]);
      } else pts.push([b - .012, yS], [b + (two ? .02 : 0), eb(b)]);
      side(dense(round(pts, .05), 5));
    });
    if (style === 'van' && look.doors === 4) side(dense([[zr + S.archR + .2, S.beltY || S.belt], [zT + .3, S.belt]], 20));
    // bonnet
    const xh = z => W2 * lerp(.77, .86, clamp((z - S.edgeZ) / (l.cowl.z - S.edgeZ), 0, 1)) * (style === 'super' ? .86 : 1), zh = l.cowl.z + .03;
    const crest = x => { let z = zN - S.S.lean * .4 - S.S.sweep * Math.pow(x / W2, 2.3); for (let i = 0; i < 90; i++, z -= .004) if (S.normal(x, S.height(x, z, H, S.lower), z, [0, 0, 0])[1] > (style === 'super' ? .90 : .84)) break; return z - (style === 'super' ? .10 : .006); };
    const pl = [], xe = xh(S.edgeZ - .1) * .97, zE2 = crest(xe); for (let i = 0; i <= 30; i++) { const z = lerp(zh - .06, zE2, i / 30), x = lerp(Math.min(xh(z), F.plan(cF)[0] * .97), xe, smooth(.7, 1, i / 30)); pl.push([x, S.height(x, z, H, S.lower), z]); }
    const clam = DD.some(d => d.t === 'opening' && d.view === 'front' && d.deep); if (!clam) lines.push({ pts: pl }); if (!classic && !clam) { const cr = Array.from({ length: 25 }, (_, i) => crest(xe * (1 - i / 24))); for (let k = 0; k < 40; k++) for (let i = 1; i < 25; i++) cr[i] = (cr[i - 1] + 2 * cr[i] + (cr[i + 1] ?? cr[i - 1])) / 4; lines.push({ pts: cr.map((z, i) => { const x = xe * (1 - i / 24); return [x, S.height(x, z, H, S.lower), z]; }) }); }
    // front bumper to wing, rear bumper to quarter
    const up = R + S.archR * .62, zFA = zf + Math.sqrt(S.archR ** 2 - (up - R) ** 2), sF = cF + .10; if (!classic && !clam) { const a = [S.halfW(up, zFA), up, zFA], P = F.on(sF, F.top(sF) - .11 * fY, 0).p, p = []; for (let i = 0; i <= 14; i++) { const t = i / 14, y = lerp(up, P[1], t), z = lerp(zFA, P[2], t); p.push([S.halfW(y, z), y, z]); } void a; lines.push({ pts: p }); }
    const zRA = zr - Math.sqrt(S.archR ** 2 - (up - R) ** 2), sB = cB + .15; if (!classic && !tray) { const P = B.on(sB, B.top(sB) - (S.boxTail ? .26 : .15), 0).p, p = []; for (let i = 0; i <= 14; i++) { const t = i / 14, y = lerp(up, P[1], t), z = lerp(zRA, P[2], t); p.push([S.halfW(y, z), y, z]); } lines.push({ pts: p }); }
    // boot, tailgate or tray gate
    const face = (x, y) => [x, y, S.faceZ(x, y, false)];
    if (tray) { const x1 = W2 - .10, p = []; for (let i = 0; i <= 16; i++) { const y = lerp(S.tailY - .01, S.tailY - .50, i / 16); p.push(face(x1 - .06, y)); } for (let i = 1; i <= 14; i++) p.push(face((x1 - .06) * (1 - i / 14), S.tailY - .50)); lines.push({ pts: p }); const z = l.deck.z - .012, gp = []; for (let i = 0; i <= 20; i++) { const y = lerp(yS - .02, S.belt + .01, i / 20); gp.push([S.halfW(y, z), y, z]); } lines.push({ pts: gp, w: 2.4 }); }
    else if (S.boxTail) { const x1 = Math.min(W2 * .80, B.plan(Math.max(.3, cB - .04))[0]), yb2 = Math.min(pyR - .10, S.tailY - .34), p = []; const yT = l.deck.y + .05, xT = Math.min(x1, pXr(yT) - .045); for (let i = 0; i <= 22; i++) { const y = lerp(yT, yb2, i / 22); p.push(face(lerp(xT, x1, smooth(0, .35, i / 22)) - .05 * smooth(.6, 1, i / 22), y)); } for (let i = 1; i <= 16; i++) p.push(face((x1 - .05) * (1 - i / 16), yb2)); lines.push({ pts: p }); }
    else { const x1 = W2 * (style === 'super' ? .62 : .70), za = l.deck.z - .02, p = []; for (let z = za; z > S.zT; z -= .012) { const y = S.height(x1, z, H, S.lower); if (S.normal(x1, y, z, [0, 0, 0])[1] < .80) break; p.push([x1, y, z]); } const yS0 = (p[p.length - 1] || [0, S.tailY])[1] - .012; if (style !== 'super') { const yb2 = Math.min(pyR - ph - .05, S.tailY - .20, classic ? 9 : S.y0 + (S.tailY - S.y0) * .54 - .055); for (let i = 0; i <= 16; i++) { const y = lerp(yS0, yb2, i / 16); p.push(face(x1 - .03 * (i / 16), y)); } for (let i = 1; i <= 14; i++) p.push(face((x1 - .03) * (1 - i / 14), yb2)); } lines.push({ pts: p }); }
    if (style === 'van') { const p = []; for (let i = 0; i <= 40; i++) { const y = lerp(l.roofRear.y - .06, S.plateY + .10, i / 40); p.push(face(.003, y)); } lines.push({ pts: p }); }
    // fuel flap, right-hand side only
    if (style !== 'super') { const cy = Math.min(S.crease(zr) - .055, R + S.archR + .11 > S.crease(zr) ? S.crease(zr) + .0 : 9), cz = zr + (tray ? .62 : -.02), p = [], hw = .072; for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 2, s = c => Math.sign(c) * Math.pow(Math.abs(c), .45), z = cz + s(Math.cos(a)) * hw, y = cy + (tray ? -.08 : 0) + s(Math.sin(a)) * hw * .9; p.push([S.halfW(y, z), y, z]); } lines.push({ pts: p, right: true, w: .8 }); }
  }
  function finishSkin() {
    const occ = (p, n) => { const ground = lerp(.55, 1, smooth(-.7, .25, n[1])) * lerp(.72, 1, smooth(S.y0, S.y0 + .38, p[1])); let a = ground; for (const za of [zf, zr]) { const e = Math.hypot(p[2] - za, p[1] - R) - ar; a *= 1 - .22 * Math.exp(-Math.max(0, e) / .035); } if (p[1] > S.belt - .2) a *= 1 - .25 * Math.exp(-Math.pow((p[1] - edge(p[2])) / .018, 2)) * smooth(l.deck.z, l.deck.z + .2, p[2]) * smooth(l.cowl.z + .1, l.cowl.z - .1, p[2]); return a; };
    copyTris(m, skin, paint, { ex: (p, n, i) => [m.uv[i * 2], m.uv[i * 2 + 1], occ(p, n)] });
  }
  function done() {
    // last safety net: nothing may float away from the car, however odd its tracing was
    for (const st of [paint, trim, glass, solo, soloP]) { const P = st.p, out = q => { const x = P[q * 3], y = P[q * 3 + 1], z = P[q * 3 + 2]; return !(x < W2 + .34 && y < Math.max(H + .39, 0) && y > -.05 && z < zN + .34 && z > zT - .44); }; let bad = false; for (let i = 0; i < P.length / 3 && !bad; i++) bad = out(i); if (!bad) continue; const k = []; for (let i = 0; i < st.t.length; i += 3) if (!out(st.t[i]) && !out(st.t[i + 1]) && !out(st.t[i + 2])) k.push(st.t[i], st.t[i + 1], st.t[i + 2]); st.t = k; }
    // body-coloured edges that fall inside a dark or carbon area take that area's finish
    const zones = full ? DD.filter(d => d.t === 'panel' && d.view === 'side' && d.wrap).map(d => ({ g: roundPoly(metres(d, S), .014), d })) : []; if (zones.length) { const keep = [], P = paint.p, N = paint.n, map = new Map(); for (let i = 0; i < paint.t.length; i += 3) { const t = [paint.t[i], paint.t[i + 1], paint.t[i + 2]], y = t.reduce((a, q) => a + P[q * 3 + 1], 0) / 3, z = t.reduce((a, q) => a + P[q * 3 + 2], 0) / 3, h = zones.find(q => q.g(z, y) < .004); if (!h) { keep.push(...t); continue; } trim.style(h.d.mat === 'carbon' ? mk('carbon') : mk('gloss', { r: h.d.mat === 'gloss' ? .08 : .45 })); trim.tri(...t.map(q => { let v = map.get(q); if (v == null) map.set(q, v = trim.v([P[q * 3], P[q * 3 + 1], P[q * 3 + 2]], [N[q * 3], N[q * 3 + 1], N[q * 3 + 2]], { ao: paint.a.aAo[q] })); return v; })); } paint.t = keep; }
    return { paint, trim, glass, solo, soloP, plates, wipers, anchors, lines, m, F, B, S }; }
}
// split a chain into runs where keep(id) holds
function splitChain(m, ch, keep) { const ids = ch.ids, n = ids.length, k = ids.map(keep); if (k.every(Boolean)) return [ch]; let s = 0; if (ch.closed) { s = k.findIndex((v, i) => v && !k[(i + n - 1) % n]); if (s < 0) return []; } const out = []; let run = []; for (let i = 0; i < n; i++) { const j = ch.closed ? (s + i) % n : i; if (k[j]) run.push(ids[j]); else { if (run.length > 2) out.push({ ids: run, closed: false }); run = []; } } if (run.length > 2) out.push({ ids: run, closed: false }); return out; }
// even subdivision so recessed copies have enough points
function tess(m, tris, max) { for (let k = 0; k < 2; k++) { const cut = new Map(), key = (a, b) => a < b ? a * 4194304 + b : b * 4194304 + a, get = (a, b) => { const id = key(a, b); let v = cut.get(id); if (v === undefined) { const d = Math.hypot(m.p[a * 3] - m.p[b * 3], m.p[a * 3 + 1] - m.p[b * 3 + 1], m.p[a * 3 + 2] - m.p[b * 3 + 2]); v = d > max ? m.mid(a, b, .5) : 0; cut.set(id, v); } return v; }, out = []; for (let i = 0; i < tris.length; i += 3) { const a = tris[i], b = tris[i + 1], c = tris[i + 2], x = get(a, b), y = get(b, c), z = get(c, a), n = !!x + !!y + !!z; if (!n) out.push(a, b, c); else if (n === 3) out.push(a, x, z, x, b, y, z, y, c, x, y, z); else if (n === 1) x ? out.push(a, x, c, x, b, c) : y ? out.push(a, b, y, a, y, c) : out.push(a, b, z, z, b, c); else !x ? out.push(z, y, c, a, b, y, a, y, z) : !y ? out.push(a, x, z, x, b, c, x, c, z) : out.push(x, b, y, a, x, y, a, y, c); } tris = out; } return tris; }

// Rasterise shut lines into (loop, angle) space using true surface distances. R = both sides, G = right side only.
export function bakeLines(b, w = 2048, h = 1024) {
  const { grid: g } = b.m, d = new Uint8Array(w * h * 2), P = g.P, nv = g.nv, half = .0042;
  const at = (u, v, o) => { const a = clamp(u, 0, 1) * g.loops, c = clamp(v, 0, 1) * g.around, i = Math.min(g.loops - 1, a | 0), j = Math.min(g.around - 1, c | 0), f = a - i, q = c - j, k = (i * nv + j) * 3, k2 = k + nv * 3; for (let e = 0; e < 3; e++) o[e] = lerp(lerp(P[k + e], P[k + 3 + e], q), lerp(P[k2 + e], P[k2 + 3 + e], q), f); return o; };
  const o = [0, 0, 0], o2 = [0, 0, 0], o3 = [0, 0, 0];
  let hint = -1; const locate = p => { // nearest grid vertex, then a few Gauss-Newton steps in (u, v)
    let best = 1e9, bi = 0; const scan = (i0, i1, j0, j1) => { for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = (i * nv + j) * 3, e = (P[k] - p[0]) ** 2 + (P[k + 1] - p[1]) ** 2 + (P[k + 2] - p[2]) ** 2; if (e < best) { best = e; bi = i * nv + j; } } };
    if (hint >= 0) { const i = hint / nv | 0, j = hint % nv; scan(Math.max(0, i - 3), Math.min(g.loops, i + 3), Math.max(0, j - 3), Math.min(g.around, j + 3)); } if (hint < 0 || best > .0025) { best = 1e9; scan(0, g.loops, 0, g.around); } hint = bi;
    let u = (bi / nv | 0) / g.loops, v = bi % nv / g.around; const eu = .3 / g.loops, ev = .3 / g.around;
    for (let it = 0; it < 5; it++) { at(u, v, o); at(u + (u > .5 ? -eu : eu), v, o2); at(u, v + (v > .5 ? -ev : ev), o3); const su = u > .5 ? -eu : eu, sv = v > .5 ? -ev : ev; let a = 0, bb = 0, c = 0, r1 = 0, r2 = 0; for (let e = 0; e < 3; e++) { const du = (o2[e] - o[e]) / su, dv = (o3[e] - o[e]) / sv, r = p[e] - o[e]; a += du * du; bb += du * dv; c += dv * dv; r1 += du * r; r2 += dv * r; } const D = a * c - bb * bb; if (Math.abs(D) < 1e-12) break; u = clamp(u + (c * r1 - bb * r2) / D, 0, 1); v = clamp(v + (a * r2 - bb * r1) / D, 0, 1); }
    return [u, v];
  };
  b.lineErr = 0; for (const ln of b.lines) { hint = -1; const k = ln.right ? 1 : 0, wd = half * (ln.w || 1); let prev = null, pp = null;
    for (const p of ln.pts) { const q = locate(p); at(q[0], q[1], o); const er = Math.hypot(o[0] - p[0], o[1] - p[1], o[2] - p[2]); b.lineErr = Math.max(b.lineErr, er); if (er > .012) { prev = null; continue; } if (prev && Math.hypot(p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]) < .35 && Math.abs(q[0] - prev[0]) < .12) { // splat the segment
        const steps = Math.max(2, Math.ceil(Math.max(Math.abs(q[0] - prev[0]) * w, Math.abs(q[1] - prev[1]) * h) / .5)); for (let s = 0; s <= steps; s++) { const u = lerp(prev[0], q[0], s / steps), v = lerp(prev[1], q[1], s / steps); at(u, v, o); at(u + 1 / w, v, o2); at(u, v + 1 / h, o3); const mu = Math.max(1e-4, Math.hypot(o2[0] - o[0], o2[1] - o[1], o2[2] - o[2])), mv = Math.max(1e-4, Math.hypot(o3[0] - o[0], o3[1] - o[1], o3[2] - o[2])), cx = u * w - .5, cy = v * h - .5, rx = Math.min(60, Math.ceil(wd * 2 / mu)), ry = Math.min(60, Math.ceil(wd * 2 / mv)); for (let y = Math.max(0, Math.round(cy - ry)); y <= Math.min(h - 1, cy + ry); y++) for (let x = Math.max(0, Math.round(cx - rx)); x <= Math.min(w - 1, cx + rx); x++) { const dist = Math.hypot((x - cx) * mu, (y - cy) * mv), a = 255 * Math.exp(-(dist * dist) / (wd * wd)), id = (y * w + x) * 2 + k; if (a > d[id]) d[id] = a; } } }
      prev = q; pp = p; } }
  return { data: d, w, h };
}

// The skin's true normals sampled about every 7 mm, so creases and highlights stay smooth and sharp whatever the mesh density.
export function bakeNormals(b, w = 768, h = 384) {
  const g = b.m.grid, S = b.S, P = g.P, nv = g.nv, d = new Uint16Array(w * h * 4), n = [0, 0, 0], hf = v => { if (v > -6e-5 && v < 6e-5) return 0; const s = v < 0 ? 32768 : 0; v = Math.abs(v); let e = Math.floor(Math.log2(v)); if (e > 0) return s | 15360; return e < -14 ? s : s | (e + 15) << 10 | Math.min(1023, (v / 2 ** e - 1) * 1024); };
  for (let x = 0; x < w; x++) { const a = (x + .5) / w * g.loops, i = Math.min(g.loops - 1, a | 0), f = a - i;
    for (let y = 0; y < h; y++) { const c = (y + .5) / h * g.around, j = Math.min(g.around - 1, c | 0), q = c - j, k = (i * nv + j) * 3, k2 = k + nv * 3, at = e => lerp(lerp(P[k + e], P[k + 3 + e], q), lerp(P[k2 + e], P[k2 + 3 + e], q), f), X = at(0), Y = at(1), Z = at(2);
      let px = X, py = Y, pz = Z; for (let r = 0; r < 3; r++) { // walk back onto the true surface by its real slope: steep channels are not a unit distance field
        const v = S.f(px, py, pz); if (Math.abs(v) < .0006) break; const e2 = .002, gx = (S.f(px + e2, py, pz) - S.f(px - e2, py, pz)) / .004, gy = (S.f(px, py + e2, pz) - S.f(px, py - e2, pz)) / .004, gz = (S.f(px, py, pz + e2) - S.f(px, py, pz - e2)) / .004, gg = Math.max(.25, gx * gx + gy * gy + gz * gz), st = clamp(v / gg, -.02, .02); px -= gx * st; py -= gy * st; pz -= gz * st; }
      S.normal(px, py, pz, n);
      const id = (y * w + x) * 4; d[id] = hf(n[0]); d[id + 1] = hf(n[1]); d[id + 2] = hf(n[2]); d[id + 3] = 15360; } }
  return { data: d, w, h };
}
