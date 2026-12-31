// The car's exterior as one smooth implicit surface f(x,y,z) (metres, < 0 inside), built from the spec's true dimensions and side profile.
// Big crowned panels meet through curvature-continuous blends, the way real theoretical surfaces are drawn, so nothing is a box or an extrusion.
import { clamp, lerp, smooth } from './shared.js';
import { layout, PLAIN } from './specs.js';
import { relief, blueprint, mould } from './body-details.js';

// C2 smooth max / min. k is about 1.25x the fillet radius at a right-angled corner.
export const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * h * k / 6; };
export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * h * k / 6; };
export const gauss = (v, w) => Math.exp(-(v * v) / (w * w));
const softplus = (v, w) => v / w > 30 ? v : w * Math.log1p(Math.exp(v / w));
// Natural-ish C2 cubic spline through sorted points [[x, y], ...], linear beyond the ends, sampled to a fast table.
export function spline(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0]), n = p.length, m = new Float64Array(n), u = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) { const s = (p[i][0] - p[i - 1][0]) / (p[i + 1][0] - p[i - 1][0]), q = s * m[i - 1] + 2; m[i] = (s - 1) / q; u[i] = (6 * ((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]) - (p[i][1] - p[i - 1][1]) / (p[i][0] - p[i - 1][0])) / (p[i + 1][0] - p[i - 1][0]) - s * u[i - 1]) / q; }
  for (let i = n - 2; i >= 0; i--) m[i] = m[i] * m[i + 1] + u[i];
  const slope = (i, e) => { const h = p[i + 1][0] - p[i][0]; return (p[i + 1][1] - p[i][1]) / h - h / 6 * (e ? -m[i] - 2 * m[i + 1] : 2 * m[i] + m[i + 1]); }, s0 = slope(0, 0), s1 = slope(n - 2, 1);
  return x => {
    if (x <= p[0][0]) return p[0][1] + (x - p[0][0]) * s0;
    if (x >= p[n - 1][0]) return p[n - 1][1] + (x - p[n - 1][0]) * s1;
    let i = 0; while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], a = (p[i + 1][0] - x) / h, b = 1 - a;
    return a * p[i][1] + b * p[i + 1][1] + ((a * a * a - a) * m[i] + (b * b * b - b) * m[i + 1]) * h * h / 6;
  };
}
const table = (fn, a, b, n = 400) => { // cubic (Catmull-Rom) lookup of a smooth function
  const t = new Float64Array(n + 3), k = n / (b - a); for (let i = 0; i < n + 3; i++) t[i] = fn(a + (i - 1) / k);
  return x => { let q = (x - a) * k; q = q < 0 ? 0 : q > n - 1e-6 ? n - 1e-6 : q; const i = q | 0, f = q - i, p0 = t[i], p1 = t[i + 1], p2 = t[i + 2], p3 = t[i + 3] ?? p2; return p1 + .5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0))); };
};

// Per-style character. lean = how far the bonnet edge sits behind the nose tip, sweep = plan-view curvature of the ends, k* = blend radii.
const STYLE = {
  super:       { lean: .115, sweep: .30, rsweep: .27, kc: .34, kn: .12, ks: .13, kd: .07, gk: .055, haunch: .045, wsSweep: .30, rgSweep: .10, tuck: .06, wedge: .05, rlean: .01, bow: .035, archGap: .022 },
  coupe:       { lean: .10, sweep: .20, rsweep: .32, kc: .30, kn: .10, ks: .10, kd: .07, gk: .10, haunch: .020, wsSweep: .24, rgSweep: .16, tuck: .055, wedge: .02, rlean: .07, bow: .032, archGap: .028 },
  sedan:       { lean: .10, sweep: .20, rsweep: .29, kc: .30, kn: .10, ks: .10, kd: .07, gk: .09, haunch: .010, wsSweep: .22, rgSweep: .15, tuck: .055, wedge: .02, rlean: .07, bow: .032, archGap: .030 },
  convertible: { lean: .11, sweep: .20, rsweep: .32, kc: .30, kn: .10, ks: .10, kd: .08, gk: .10, haunch: .018, wsSweep: .24, rgSweep: .16, tuck: .055, wedge: .02, rlean: .07, bow: .032, archGap: .028 },
  hatch:       { lean: .09, sweep: .19, rsweep: .27, kc: .28, kn: .10, ks: .10, kd: .09, gk: .06, haunch: .012, wsSweep: .20, rgSweep: .10, tuck: .05, wedge: .02, rlean: .05, bow: .026, archGap: .030 },
  wagon:       { lean: .10, sweep: .19, rsweep: .23, kc: .28, kn: .10, ks: .10, kd: .09, gk: .06, haunch: .006, wsSweep: .20, rgSweep: .09, tuck: .055, wedge: .02, rlean: .05, bow: .026, archGap: .032 },
  suv:         { lean: .10, sweep: .19, rsweep: .25, kc: .30, kn: .12, ks: .12, kd: .10, gk: .07, haunch: .010, wsSweep: .20, rgSweep: .10, tuck: .05, wedge: .015, rlean: .05, bow: .026, archGap: .042 },
  ute:         { lean: .045, sweep: .13, rsweep: .03, kc: .19, kn: .09, ks: .11, kd: .05, gk: .035, haunch: .0, wsSweep: .17, rgSweep: .03, tuck: .035, wedge: .0, rlean: .015, bow: .020, archGap: .055 },
  van:         { lean: .10, sweep: .20, rsweep: .07, kc: .26, kn: .13, ks: .12, kd: .08, gk: .16, haunch: .0, wsSweep: .18, rgSweep: .03, tuck: .03, wedge: .0, rlean: .02, bow: .016, archGap: .038, wide: 1 },
  truck:       { lean: .035, sweep: .10, rsweep: .02, kc: .17, kn: .09, ks: .10, kd: .05, gk: .035, haunch: .0, wsSweep: .14, rgSweep: .02, tuck: .03, wedge: .0, rlean: .01, bow: .014, archGap: .06 },
};

// Styles without their own panel layout borrow the nearest one; proportions still come from the real figures.
export function archetype(s) {
  const o = structuredClone(s), k = o.look, p = o.profile, d = o.dims, m = { offroader: 'suv', micro: 'hatch', openwheel: 'convertible', boxtruck: 'van', bus: 'van' }[s.style]; if (!m) return o; o.style = m;
  if (s.style === 'offroader') { k.boxy = Math.max(k.boxy, .85); k.flare = Math.max(k.flare, .5); }
  if (s.style === 'micro') { k.boxy = Math.max(k.boxy, .45); if (d.height / d.length > .5) o.style = 'van'; }
  if (s.style === 'boxtruck' || s.style === 'bus') { k.boxy = Math.max(k.boxy, .8); k.doors = s.style === 'boxtruck' ? 2 : 4; k.spoiler = 'none'; }
  if (s.style === 'openwheel') { k.flare = 1; p.hoodY = Math.min(p.hoodY, .62); }
  return o;
}
// The same car on this body type's ordinary profile: used when a scanned side view is self-contradictory.
export function plainShape(s) {
  const o = structuredClone(s), P = PLAIN[o.style] || [.46, .6, .29, .67, .44, .975, .54, .72, .95, .86, .72, .7, .64], p = o.profile;
  [p.noseY, p.hoodY] = P; p.cowl = [P[2], P[3]]; p.roofFront = [P[4], P[5]]; p.roofPeak = [P[6], 1]; p.roofRear = [P[7], P[8]]; p.deck = [P[9], P[10]]; p.tailY = P[11]; p.beltY = P[12]; o.dims.clearance = Math.min(o.dims.clearance, .3); return o;
}
export function createShape(spec, { simple = false } = {}) {
  const l = layout(spec), d = spec.dims, k = spec.look, S = { ...STYLE[spec.style] }, box = k.boxy, H = d.height, W2 = d.width / 2, R = l.wheelR;
  const style = spec.style, classic = spec.cabin.style === 'classic', zN = l.noseZ, zT = l.tailZ, zf = l.frontAxle, zr = l.rearAxle, L = d.length;
  const soft = 1.35 - .75 * box; for (const q of ['kc', 'kn', 'ks', 'kd']) S[q] *= soft;
  const ft = k.features || {}, F = (v, d) => v == null ? d : v; // measured features
  if (ft.upright != null) S.lean *= 1.55 - 1.15 * ft.upright; if (ft.noseRound != null) S.sweep *= .45 + 1.1 * ft.noseRound;
  const bp = simple ? {} : blueprint(k.details), side = bp.top ? bp : null; S.rsweep *= 1.22 - .5 * box; if (side) S.lean = clamp((spec.profile.noseX || .03) * d.length, .02, .5);
  S.sweep *= 1.25 - .7 * box; if (classic) { S.lean *= .35; S.sweep *= .45; S.rsweep *= .5; S.kc *= .62; S.tuck *= .8; }
  const y0 = d.clearance, archR = R + S.archGap, halfTyreOut = Math.min(l.halfTrack + l.tyreW / 2, W2 - .014);
  const p = spec.profile, hoodZ = zN - p.cowl[0] / 2 * L, hoodY = p.hoodY * H, noseY = p.noseY * H, tailY = p.tailY * H;
  const boxTail = ['hatch', 'wagon', 'suv', 'van'].includes(spec.style) || l.deck.z - zT < .07 * L, tray = !boxTail && (spec.style === 'ute' || spec.style === 'truck');
  const flare = .010 + .082 * k.flare, doorW = W2 - flare;

  // ---- centre line of the lower body: nose edge, bonnet, scuttle, (belt level under the cabin), boot, tail. Knots are nudged until the blended surface passes through the spec's points.
  const edgeZ = zN - S.lean - .012, tailEdge = zT + (side && !boxTail ? clamp((1 - (spec.profile.tailX || .985)) * L, .015, .3) : S.rlean + .02), belt = l.beltY, deckEdge = l.deck.y;
  const want = [[hoodZ, hoodY], [l.cowl.z, l.cowl.y]], nudge = [0, 0], cabN = { rp: 0, rf: 0, rr: 0, cw: 0, dk: 0, nose: 0, tail: 0 };
  let top0, edge, fendF = 0; const Uy = z => side.top((zN - z) / L) * H, knots = (a, b, n) => side && a - b > .16 ? Array.from({ length: n }, (_, i) => { const z = lerp(a, b, (i + 1) / (n + 1)); return { z, y: Uy(z), n: 0 }; }) : [], hoodK = knots(edgeZ, l.cowl.z, 5), deckK = boxTail || tray ? [] : knots(l.deck.z, tailEdge, 3), roofK = knots(l.roofFront.z, l.roofRear.z, 6);
  const wedge = S.wedge;
  function lines() {
    const midF = l.cowl.z - .35, midR = l.deck.z + (boxTail ? .1 : .30);
    const pts = [[edgeZ, noseY + cabN.nose], ...(hoodK.length ? hoodK.map(q => [q.z, q.y + q.n]) : [[hoodZ, hoodY + nudge[0]]]), ...deckK.map(q => [q.z, q.y + q.n]), [l.cowl.z, l.cowl.y + nudge[1]], [midF - .3, Math.min(l.cowl.y, belt + .05)]];
    if (!hoodK.length && edgeZ - hoodZ > .22) pts.push([(edgeZ + hoodZ) / 2, lerp(noseY + cabN.nose, hoodY + nudge[0], .55 + .19 * (ft.noseRound ?? .4))]); // keeps the bonnet crowned, never dished
    if (midR < midF - .9) pts.push([(midF + midR) / 2, belt + .05]);
    if (l.deck.z - tailEdge > .12) pts.push([l.deck.z, deckEdge + cabN.dk]);
    pts.push([tailEdge, tailY + cabN.tail]);
    // keep the front of the bonnet convex: a gentle crown between edge and mid
    top0 = table(spline(pts), zT - .3, zN + .3, 500);
  }
  const win = simple ? null : (k.details || []).find(q => q.t === 'window'), winLow = z => { if (!win) return null; const x = (zN - z) / L; let m = null; for (let i = 0; i < win.pts.length; i++) { const u = win.pts[i], v = win.pts[(i + 1) % win.pts.length]; if ((x - u[0]) * (x - v[0]) > 0 || Math.abs(u[0] - v[0]) < 1e-6) continue; const y = u[1] + (v[1] - u[1]) * (x - u[0]) / (v[0] - u[0]); m = m == null ? y : Math.min(m, y); } return m == null ? null : m * H - .016; };
  // fender / belt line: the height of the body side's top edge
  const cowlDrop = lerp(.035, .055, 1 - box), deckDrop = tray ? 0 : .035;
  let edges = function () {
    const fend = S.haunch; fendF = Math.max(top0(zf) - .035 + fend, 2 * R + (style === 'super' ? .042 : .075) + S.archGap); const fendR = 2 * R + (style === 'super' ? .125 : .085) + S.archGap;
    const pts = [[edgeZ + .05, noseY - .045], ...(style === 'super' ? [[lerp(edgeZ + .05, zf, .5), lerp(noseY - .045, fendF, .64)]] : []), [zf, fendF], [l.cowl.z - .05, Math.min(l.cowl.y - cowlDrop, belt + .03)], [l.cowl.z - .75, winLow(l.cowl.z - .75) ?? belt]];
    const zb = Math.max(l.deck.z, zT + .25), r = boxTail ? belt + wedge * 1.6 : Math.min(deckEdge - deckDrop, belt + .13);
    if (l.cowl.z - .75 - zr > .5) pts.push([zr + .1, Math.max(fendR, lerp(belt, r, .62) + fend * .6)]);
    if (win) { pts.length -= l.cowl.z - .75 - zr > .5 ? 1 : 0; for (const u of [.45, .72, .93]) { const xs = win.pts.map(q => q[0]), z = zN - lerp(Math.min(...xs), Math.max(...xs), u) * L, y = winLow(z); if (y != null && z < l.cowl.z - .9) pts.push([z, y]); } }
    if (zb < zr - .15) pts.push([zb, r]);
    pts.push([zT + .06, boxTail ? r + .004 : tailY - .05]);
    edge = table(spline(pts.filter((q, i, a) => a.every((o, j) => j >= i || Math.abs(o[0] - q[0]) > .12))), zT - .3, zN + .3, 500);
  };
  // a wing line traced on the side view: how high the front wings or rear haunches stand beside the bonnet or deck
  const fenders = simple ? [] : (k.details || []).filter(q => q.t === 'fender' && q.view === 'side').map(q => { const P = q.pts.map(([x, y]) => [zN - x * L, y * H]).sort((a, b) => a[0] - b[0]), f = P.length > 2 ? spline(P) : z => lerp(P[0][1], P[1][1], (z - P[0][0]) / (P[1][0] - P[0][0])); return { a: P[0][0], b: P[P.length - 1][0], f }; });
  const pod = z => { let m = 0; for (const f of fenders) m = Math.max(m, smooth(f.a - .12, f.a + .10, z) * (1 - smooth(f.b - .10, f.b + .12, z))); return m; };
  const edges0 = edges; edges = () => { edges0(); if (!fenders.length) return; const base = edge; edge = table(z => { let y = base(z); for (const f of fenders) { const w = smooth(f.a - .12, f.a + .10, z) * (1 - smooth(f.b - .10, f.b + .12, z)); if (w > 0) y = lerp(y, f.f(clamp(z, f.a, f.b)), w); } return y; }, zT - .3, zN + .3, 500); };
  lines(); edges();

  // ---- plan view
  const plan = table(z => { if (bp.wide) return -(1 - clamp(bp.wide((zN - z) / L), .5, 1)) * W2; if (z < zr && style === 'super') { const b = clamp((zr - .05 - z) / (zr - zT), 0, 1.3); return -.045 * Math.pow(b, 2.4); } const a = clamp((z - (zf - .1)) / (zN - zf + .1), 0, 1.3), b = clamp(((zr + .1) - z) / (zr - zT + .1), 0, 1.3); return -.075 * (1.3 - .7 * box) * (1 + .7 * (ft.noseRound || 0)) * Math.pow(a, 2.4) - .085 * (1.3 - .7 * box) * Math.pow(b, 2.4); }, zT - .3, zN + .3, 500);
  const yW = lerp(.40, .46, box) * Math.min(H, 1.9) * (l.beltY / H / .64), sill = y0 + .03, shR = (spec.style === 'super' ? .05 : .035);
  // main character line: a soft crease under the belt, rising to the rear
  const cA = edge(l.cowl.z - .75) - .125 * Math.min(1.1, H / 1.5), cB = Math.max(cA + .02, edge(zr) - .105 * Math.min(1.1, H / 1.5)), cz0 = l.cowl.z - .75, cSl = (cB - cA) / (cz0 - zr), sup = style === 'super';
  const crease = z => cA + (cz0 - z) * cSl + .010 * Math.pow((z - (cz0 + zr) / 2) / 1.5, 2);
  const broadF = lerp(.42, .24, box) * (sup ? .95 : 1), broadR = lerp(.50, .26, box) * (sup ? 1.25 : 1), arches = [zf, zr];
  function flareAt(z, y) { // wheel-arch muscle: broad swell plus a tighter lip, fading below the axle line
    let s = 0;
    for (const za of arches) {
      const dz = z - za; if (Math.abs(dz) > archR + 1.5) continue;
      const r = Math.hypot(dz, y - R), e = r - archR, w = za > 0 ? broadF : broadR, g = e < 0 ? 1 : gauss(e, w * lerp(1, 1.18, k.flare)) * lerp(.80, .72, k.flare) + gauss(e, w * .42) * lerp(.20, .28, k.flare);
      s = s + g - s * g;
    }
    return s;
  }
  const dv = { zN, L, H, W2 }, RL = simple ? {} : Object.fromEntries(['side', 'front', 'rear', 'top'].map(v => [v, relief(k.details || [], v, dv)]));
  const bandK = classic || tray ? 0 : smooth(.45, .9, k.flare);
  function sideX(z, y) {
    const t = (y - yW), up = Math.max(t, 0) / (belt - yW), dn = Math.max(-t, 0) / (yW - y0);
    let x = doorW + plan(z) - .034 * up * up - (S.tuck * .8) * dn * dn * dn;
    // the panel above the crease turns in, the one below is scooped: this is what catches a line of light down the side
    const c = y - crease(z), fc = smooth(zN - .15, zf + .1, z); x -= lerp(.34, .52, F(ft.creases, .15)) * softplus(c, lerp(.012, .007, F(ft.creases, 0))) * (.9 - .35 * box) * fc + .30 * (1 - fc) * softplus(c, .05);
    const w = (z - (zf + zr) / 2) / ((zf - zr) / 2), mid = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(w) / 1.02, 2)), 2), rise = lerp(.17, .27, clamp(.5 - w * .5, 0, 1)) * H / 1.45, lo = y - y0 - rise;
    x -= mid * lerp(.024, .010, box) * (1 - .35 * F(ft.creases, 0)) * gauss(lo - .06, .20); // scooped lower door ...
    x += mid * lerp(.014, .010, box) * (1 + .8 * F(ft.creases, 0)) * (1 - smooth(lerp(-.10, -.030, F(ft.creases, 0)), .02, lo)); // ... running into a proud sill
    // rear shoulder: the body swells over the back wheels below the glass
    x += .055 * F(ft.haunch, .15) * gauss(z - zr + .02, .80) * smooth(belt - .46, belt - .06, y) * (1 - .5 * up);
    if (RL.side) x += RL.side(z, y);
    if (bandK > 0) for (const za of arches) { const e = Math.hypot(z - za, y - R) - archR; if (e < .12) x += .011 * bandK * (1 - smooth(.046, .084, e)) * smooth(R * .5, R * .9, y); }
    return x + flare * flareAt(z, y);
  }
  const wellX = halfTyreOut - l.tyreW - .09;
  function topY(z, x) {
    const s = clamp(x / (W2 - .10), 0, 1.25), s2 = s * s, c = top0(z), e = edge(z), up = clamp((e - c) / .06, 0, 1), fp = fenders.length ? pod(z) * up : 0, q0 = lerp(s2 * .8 + s2 * s2 * .2, s2 * s2 * (1.5 - .5 * s2), up), q = fp ? lerp(q0, smooth(.34, .80, s), fp) : q0;
    let y = c + (e - c) * q;
    if (z > l.cowl.z - .4) { // bonnet: power-dome creases running from the screen pillars to the grille
      const a = smooth(l.cowl.z - .1, l.cowl.z + .25, z) * (1 - smooth(edgeZ - .36, edgeZ - .03, z)), xc = lerp(.60, .42, clamp((z - l.cowl.z) / (edgeZ - l.cowl.z), 0, 1)) * W2 * 1.05;
      const hd = F(ft.hood, .12), wd = classic ? .055 : lerp(.055, .020, hd);
      y += a * ((classic ? .012 : lerp(.008, .019, hd)) * (1 - smooth(-wd, wd, x - xc)) - .004);
      if (hd > .3 && !classic) { y += a * .010 * hd * gauss(x - xc + .05, .06); y -= a * .007 * hd * smooth(.08, .16, x - xc) * (1 - smooth(.18, .26, x - xc)); }
      if (classic) y += a * .016 * gauss(x, .16);
    }
    if (RL.top) y += RL.top(x, z);
    if (side && x > wellX - .30) for (const za of arches) { if (fenders.length && fenders.some(f => za > f.a && za < f.b && f.f(za) > R + archR + .05)) continue; const q = archR + (style === 'super' ? .068 : .066), dz = z - za; if (Math.abs(dz) > q + .16) continue; const w0 = q * .93, dome = R + (Math.abs(dz) < w0 ? Math.sqrt(q * q - dz * dz) : Math.sqrt(q * q - w0 * w0) - (Math.abs(dz) - w0) * 2.5) - .5 * (1 - smooth(wellX - .30, wellX - .05, x)); y = smax(y, dome, .07); } // the wing always clears its own wheel, which is what gives a low car its raised arches
    return y;
  }
  const yB = lerp(.30, .36, box) * Math.min(H, 1.75) + (spec.style === 'ute' ? .06 : 0);
  const noseIn = side ? table(y => { const t = clamp(y / H, 0, noseY / H); return side.nose(t) * L + Math.max(0, y - noseY) * .8; }, 0, H + .2, 300) : null, tailIn = side ? table(y => { const m = (boxTail ? tailY : tailY) / H; return (1 - side.tail(clamp(y / H, 0, m))) * L + Math.max(0, y - tailY) * .3; }, 0, H + .2, 300) : null;
  const ext = f => { const a = f(.96), g = (a - f(.90)) / .06; const c = f(.32), z0 = f(.02); return table(s => { s = Math.abs(s); return s < .7 ? lerp(z0 + (c - z0) * (s / .32) ** 2, f(s), smooth(.10, .62, s)) : s < .96 ? f(s) : a + g * (s - .96) + 6 * (s - .96) ** 2; }, -.2, 1.4, 200); }, planF = bp.front ? ext(x => bp.front(x) * L) : null, planR = bp.rear ? ext(x => (1 - bp.rear(x)) * L) : null;
  function frontZ(x, y) {
    const s = x / W2, u = (y - yB) / (noseY - yB), v = (yB - y) / (yB - y0);
    const lean = side ? noseIn(y) : u > 0 ? S.lean * 2.05 * (1 - Math.exp(-u * u / 1.5)) : (classic ? .03 : .055) * v * v;
    return zN - lean - (bp.front ? planF(s) : S.sweep * Math.pow(s, 2.3) * (1 + .15 * clamp(u, 0, 1))) - hollowF(s, y) - (cutIn && style !== 'super' && k.lamps !== 'round' ? .016 * F(ft.creases, .4) * gauss(y - (noseY - .115 * H / 1.43), .030) * smooth(gW, gW + .12, s) : 0) + (RL.front && !S.flatNose ? RL.front(x, y) : 0);
  }
  const cutIn = classic || (k.details || []).some(d => d.view === 'front' && (d.t === 'opening' || d.t === 'indent')) ? 0 : ft.intake == null ? 0 : .026 + .050 * ft.intake, gW = style === 'super' ? .28 : F(ft.grilleWidth, .45), cT = noseY - (style === 'super' ? .085 : k.lamps === 'round' ? .29 : .225 * Math.min(H, 1.7) / 1.45), cL = y0 + .075;
  const hollowF = (s, y) => { // depth of the recessed corner panel: hard upper and inner edges, fading out round the corner
    if (!cutIn || S.flatNose || y > cT + .12 || s < gW - .06) return 0; const top = cT + .050 * smooth(gW, .95, s), k = smooth(top + .010, top - .016, y) * smooth(gW + .015, gW + .055, s) * (1 - smooth(.83, .93, s)); return cutIn * 1.25 * k * clamp((y - cL) / (top - cL), 0, 1); };
  const yR = lerp(.42, .46, box) * Math.min(H, 1.75);
  function rearZ(x, y) {
    const s = x / W2, t = (y - y0) / (tailY - y0);
    const f = 1 - smooth(.55, .92, s); return zT + (side ? tailIn(y) + (classic || tray ? 0 : .012 * f * gauss(t - .62, .10)) : tailP(t, f)) + (planR ? planR(s) : S.rsweep * Math.pow(s, 2.1)) - (RL.rear ? RL.rear(x, y) : 0);
  }
  // tail in side view: lip, hollowed panel, bumper shelf, tuck
  const shelf = boxTail ? .50 : style === 'super' ? .40 : .54, step = tray || classic || simple ? 0 : style === 'super' ? .020 : .036, hollow = simple ? .012 : classic ? .024 : tray ? .010 : style === 'super' ? .075 : boxTail ? .018 : .034;
  const tailA = table(t => hollow * gauss(t - .80, .15) + step * smooth(shelf - .055, shelf + .055, t), -.5, 1.8, 400), tailB = table(t => S.rlean * .75 * smooth(shelf, 1.02, t) + .075 * Math.pow(clamp((shelf - .06 - t) / (shelf - .06), 0, 1.5), 2) + (t > 1 ? (t - 1) * .10 : 0), -.5, 1.8, 400);
  const tailP = (t, f) => tailB(t) + tailA(t) * f + step * .5 * (1 - f) * smooth(shelf - .1, shelf + .1, t);
  const under = table(z => y0 + .16 * smooth(zf + R + .15, zN, z) * (spec.style === 'super' ? .25 : .5) + (spec.style === 'super' ? .10 : .14) * smooth(zr - R - .05, zT, z), zT - .3, zN + .3, 300);
  if (bp.front) { S.kc = lerp(.16, .10, box); S.kcR = S.kc * 1.15; }
  if (ft.noseRound != null && !bp.front) S.kc *= .8 + .6 * ft.noseRound; if (ft.noseRound != null) { S.kn *= .9 + 1.1 * ft.noseRound; }
  const ktF = table(spline([[zN, S.kn], [zN - S.lean - .25, S.kn * 1.25], [zf, S.ks * 1.5], [l.cowl.z, S.ks], [l.cowl.z - .7, .07], [Math.min(l.deck.z + .4, l.cowl.z - 1.2), .07], [zT + .05, S.kd]]), zT - .3, zN + .3, 300);
  const MO = {}, moulds = simple ? [] : (k.details || []).filter(d => d.t === 'mould').map(d => mould(d, { W2, H, L, zN }));
  function lower(x, y, z) {
    let b = y - topY(z, x), kb = ktF(z); for (const q of moulds) if (q.clip && z > q.z0 && z < q.z1 && x < q.x1 && q.at(x, z, MO)) { b = lerp(b, (y - MO.y) * MO.g, MO.m); kb = lerp(kb, .016, MO.m); }
    const a = x - sideX(z, y), c = z - frontZ(x, y), r = rearZ(x, y) - z;
    let f = smax(a, z > 0 ? c : r, z > 0 ? S.kc : S.kcR || S.kc * .95);
    f = smax(f, b, Math.max(moulds.length ? .012 : .03, kb));
    for (const q of moulds) if (!q.clip && z > q.z0 && z < q.z1 && x < q.x1 && q.at(x, z, MO)) { const k = MO.m * smooth(MO.y - MO.t, MO.y - MO.t * .4, y); if (k > 0) f = lerp(f, (y - MO.y) * MO.g, k); }
    return smax(f, under(z) - y, .055);
  }

  // ---- glasshouse
  const plane = (a, b, bow, out) => { // curved panel seen from the side: distance to the line a->b bowed outwards
    const dz = b.z - a.z, dy = b.y - a.y, len = Math.hypot(dz, dy), tz = dz / len, ty = dy / len, nz = ty * out, ny = -tz * out;
    return (z, y) => { const u = (z - a.z) * tz + (y - a.y) * ty, w = u / len; return (z - a.z) * nz + (y - a.y) * ny - 4 * bow * w * (1 - w); };
  };
  const rf = l.roofFront, rp = l.roofPeak, rr = l.roofRear, tall = clamp((H - 1.1) / .5, 0, 1);
  const bubble = side && l.halfBelt < W2 * .78 ? 1 : 0, crown = lerp(.052, .034, box) * lerp(.8, 1, tall) * (1 + 1.0 * bubble), halfBelt = l.halfBelt, halfRoof = l.halfRoof; if (bubble) S.wsSweep *= 1.75; // a narrow cockpit is a canopy, round in every direction
  const tumble = lerp(.030, .014, box), kPillar = lerp(.075, .045, box) * (1 + 1.2 * bubble), kRoofF = classic ? .14 : .085 * (1 + .8 * bubble), kRoofR = boxTail ? lerp(.11, .06, box) : classic ? .20 : .13, kRail = lerp(.115, .075, box) * (1 + .9 * bubble);
  const sag = (a, b) => { const m = (a.z + b.z) / 2, g = (b.y - a.y) / (b.z - a.z); return (Uy(m) - (a.y + b.y) / 2) / Math.hypot(1, g); }, bowF = side ? clamp(sag(l.cowl, rf), .004, .09) : S.bow, bowR = side ? clamp(sag(l.deck, rr), -.02, .11) : boxTail ? .02 : .03;
  let ws, rg, roofC;
  function cab() {
    const f = { z: rf.z, y: rf.y + cabN.rf }, r = { z: rr.z, y: rr.y + cabN.rr };
    ws = plane({ z: l.cowl.z, y: l.cowl.y + cabN.cw }, f, bowF, 1);
    rg = plane({ z: l.deck.z, y: l.deck.y }, r, bowR, -1);
    const pts = [[rf.z, rf.y + cabN.rf], ...(roofK.length ? roofK.map(q => [q.z, q.y + q.n]) : [[rp.z, H + cabN.rp]]), [rr.z, rr.y + cabN.rr]];
    if (!roofK.length && rp.z - rr.z > 1.3) { const g = (H - rr.y) / 1.9; pts.push([lerp(rp.z, rr.z, .5), H - g * .5]); }
    if (!roofK.length && rf.z - rp.z < .12) pts.splice(0, 1, [rp.z + .3, lerp(H, rf.y + cabN.rf, .9)]);
    if (!boxTail && !tray && rr.z - l.deck.z > .5) { const g = (rr.y - l.deck.y) / (rr.z - l.deck.z); pts.push([rr.z - .45, rr.y + cabN.rr - g * .45 * .80]); }
    if (!roofK.length && !boxTail && style !== 'super' && rp.z - rr.z > .45) { const t = .5, za = lerp(rp.z, rr.z, t), drop = H - (rr.y + cabN.rr); pts.push([za, H + cabN.rp * .5 - drop * Math.pow(t, 2.1)]); }
    roofC = table(spline(pts), rr.z - 1, rf.z + 1, 400);
  }
  cab();
  const zMid = (rf.z + rr.z) / 2, zSpan = (l.cowl.z - l.deck.z) / 2, zC = (l.cowl.z + l.deck.z) / 2;
  const rail = z => roofC(clamp(z, rr.z - .3, rf.z + .3)) - crown;
  function glassX(z, y) {
    const e = edge(z), t = softplus((y - e) / Math.max(.15, H * .965 - crown - belt), .02), w = (z - zC) / zSpan;
    const tp = w > 0 ? -.035 * Math.pow(w, 2) : -(boxTail ? .035 : sup ? .235 : .085) * Math.pow(-w, 2.2);
    return lerp(halfBelt, halfRoof, t) + 4 * tumble * t * (1 - t) + tp;
  }
  const signSweep = { f: S.wsSweep * (classic ? 1 : .72) * (1.2 - .5 * box), r: S.rgSweep * (1.2 - .5 * box) };
  function green(x, y, z) {
    const s = x / halfBelt, s2 = s * s, a = x - glassX(z, y), o = y - (roofC(z) - crown * s2);
    let f = smax(ws(z + signSweep.f * s2, y), o, kRoofF);
    f = smax(f, rg(z - signSweep.r * s2, y), kRoofR);
    if (z < l.deck.z + .4) f = smax(f, rearZ(x, y) + .012 - z, .10);
    return smax(f, a, z > zMid ? kPillar + (kRail - kPillar) * smooth(rf.z + .15, rf.z - .25, z) : kRail);
  }
  const gkT = table(z => S.wide ? lerp(.012, S.gk, smooth(l.eye.z - .45, l.eye.z - .95, z)) : lerp(.012, S.gk, smooth(l.deck.z + (rr.z - l.deck.z) * .9 + .25, l.deck.z + (rr.z - l.deck.z) * .35, z)), zT - .3, zN + .3, 300);
  const f = (x, y, z) => { x = Math.abs(x); const a = lower(x, y, z); if (z > l.cowl.z + .45 || (y < belt - .25)) return a; const dp = Math.max(0, belt - .07 - y); return smin(a, green(x, y, z) + 9 * dp * dp, .001 + gkT(z) * smooth(belt - .25, belt - .06, y)); };

  // height of the surface over a plan point, searching down
  const height = (x, z, from = H + .12, g = f) => { let hi = from, lo = from; for (let i = 0; i < 90; i++) { lo = hi - .03; if (g(x, lo, z) < 0) break; hi = lo; if (lo < 0) return 0; } for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; g(x, m, z) < 0 ? lo = m : hi = m; } return (lo + hi) / 2; };
  // half width at a height and station, searching in from outside
  const halfW = (y, z, g = f) => { let hi = W2 + .15, lo = hi; for (let i = 0; i < 70; i++) { lo = hi - .025; if (g(lo, y, z) < 0) break; hi = lo; if (lo < -.02) return 0; } for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; g(m, y, z) < 0 ? lo = m : hi = m; } return (lo + hi) / 2; };
  // furthest z on a horizontal line at (x, y): the nose or tail face
  const faceZ = (x, y, front, g = f) => { const sgn = front ? 1 : -1; let hi = (front ? zN : zT) + sgn * .1, lo = hi; for (let i = 0; i < 160; i++) { lo = hi - sgn * .02; if (g(x, y, lo) < 0) break; hi = lo; } for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; g(x, y, m) < 0 ? lo = m : hi = m; } return (lo + hi) / 2; };
  // fit
  for (let i = 0; i < 9; i++) {
    const q = .85;
    nudge[0] += q * (hoodY - height(0, hoodZ, H + .1, lower));
    nudge[1] += q * (l.cowl.y - height(0, l.cowl.z, H + .1, lower));
    cabN.nose += q * (noseY - height(0, zN - S.lean - .03, H + .1, lower)) * .9;
    cabN.tail += q * (tailY - height(0, zT + S.rlean + .035, H + .1, lower));
    if (l.deck.z - tailEdge > .12) cabN.dk += q * (l.deck.y - height(0, l.deck.z, H + .1, lower));
    cabN.rp += .7 * (H - height(0, rp.z, H + .15, green)); cabN.rf += q * (rf.y - height(0, rf.z, H + .15, green)); cabN.rr += q * (rr.y - height(0, rr.z, H + .15, green));
    if (side) { const hi = z => Math.max(height(0, z, H + .1, lower), height(W2 * .45, z, H + .1, lower)); for (const q of hoodK) q.n = clamp(q.n + .7 * (q.y - hi(q.z)), -.12, .12); for (const q of deckK) q.n = clamp(q.n + .7 * (q.y - hi(q.z)), -.12, .12); for (const q of roofK) q.n = clamp(q.n + .7 * (q.y - height(0, q.z, H + .15, green)), -.1, .1); }
    for (const c in cabN) cabN[c] = clamp(cabN[c], -.12, .12); nudge[0] = clamp(nudge[0], -.1, .1); nudge[1] = clamp(nudge[1], -.1, .1);
    lines(); edges(); cab();
  }
  const normal = (x, y, z, o = [0, 0, 0]) => { const e = .0015, a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), n = Math.hypot(a, b, c) || 1; o[0] = a / n; o[1] = b / n; o[2] = c / n; return o; };
  const plateY = tray ? tailY - .60 : classic ? yR - .02 : boxTail || style === 'super' || k.tails === 'bar' ? lerp(y0 + .16, tailY, boxTail ? .42 : .45) : lerp(y0, tailY, .66);
  const poleY = tray ? tailY - .25 : plateY + .11;
  return { moulded: moulds.length > 0, sculpted: !simple && (moulds.length > 0 || fenders.length > 0 || (k.details || []).some(q => q.deep && q.t === 'indent')), bp, win, winLow, tray, poleY, plateY, spec, l, S, f, lower, green, normal, height, halfW, faceZ, edge, top0, crease, under, sideX, glassX, topY, frontZ, rearZ, roofC: z => roofC(z), rail, ws, rg: () => rg, signSweep, archR, halfTyreOut, boxTail, classic, W2, H, L, zN, zT, zf, zr, R, y0, belt, noseY, hoodY, hoodZ, tailY, yB, yR, crown, halfBelt, halfRoof, zMid, edgeZ, kPillar, flare, doorW, box };
}
