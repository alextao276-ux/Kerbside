// Car physics: one rigid body on four tyres, driven by the engine and gearbox in the spec.
// Conventions (match shared.js / CONTRACT.md): +yaw turns left, +steerAngle and +wheelAngle = left, input.steer -1 = full left.
//   s.pitch and s.roll go straight on the car root:  root.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ')  (+pitch = nose down, +roll = leaning right)
//   s.susp[i] = how far the wheel has moved up into its arch (m, + = compressed), already matched to pitch, roll and heave, so tyres stay on the ground.
//   s.spin[i] = wheel rotation angle (rad), s.omega[i] = wheel speed (rad/s). s.ax forward, s.ay left (m/s2).
//   s.gear = 'R' | 'N' | 1..n. s.shifting = 0, or 1 falling to 0 through a shift. s.boost 0..1. s.load 0..1 = how hard the engine is pulling.
// Terrain: step(dt, input, surface, height) with height(x, z) in metres. Then s.y = ground height under the origin (root.position.y = s.y + s.heave), and s.pitch, s.roll,
//   s.susp follow the ground too. s.speed runs along the slope. s.ax and s.ay are what an accelerometer in the car feels. s.grade and s.bank = slope ahead (+ = uphill) and to the left (+ = left side higher).
//   s.air = seconds airborne (0 on the ground), s.land = landing hit this frame 0..1.5, s.thump = hardest suspension knock this frame 0..1, s.thumpSide -1 right .. 1 left,
//   s.splash and s.brush 0..1 = driving through water and through soft plants, s.surge 0..1 = the first kick of nitro.
// The car stands on real parts: spec.parts holds tyre sizes, gear ratios, final drive, differential, springs, anti-roll bars, brakes, lift and centre of mass (specs.js fills what is missing).
//   Four wheels with their own mass ride on tyre springs; the body hangs on them by springs, dampers and anti-roll bars. Weight transfer, roll, dive, squat, bumps and jumps all come out of that.
//   s.nz[i] = load on each tyre (N), s.fx[i] and s.fy[i] = its forward and sideways force (N, car axes), s.mu[i] = the most it could make now, s.comp[i] = spring travel (m, + = compressed),
//   s.tyreT[i] = tread temperature and s.brakeT[i] = disc temperature (C), s.down = downforce (N).
import { clamp, lerp, smooth } from './shared.js';
const G = 9.81, RHO = 1.2, RAD = Math.PI / 30, { min, max, abs, sign, sqrt, sin, cos, tan, atan, atan2, exp, hypot, tanh } = Math;
const HZ = 240, HMAX = 1 / HZ;
// Tyre curve, normalised: peak of 1 at combined slip 1, falling to 0.85 when fully sliding.
const TC = 1.35, TB = tan(Math.PI / 2 / TC), tyre = s => sin(TC * atan(TB * s));
const DRAGS = { road: 0, kerb: .004, verge: .03, grass: .07, sand: .09, snow: .05, gravel: .028, dirt: .024, track: .022, mud: .08, rock: .035, forest: .06, scrub: .06, field: .075, beach: .07, water: .1 };
const FIRM = { road: 1, kerb: 1, bridge: 1, pavement: 1, plaza: 1 }, WET = { water: 1, river: 1, ford: 1, shallows: 1 };
const SPREAD = [1, 1, 1.9, 2.25, 2.4, 3.6, 4.4, 4.4, 5, 5.2, 4.9]; // first gear / top-speed gear, by number of gears
const AID = { // abs, traction slip target (0 = none), stability strength, body slip where it starts, self-steer, extra front slip at full lock
  off: { abs: 0, tc: 0, esc: 0, beta: 1, self: .3, lock: 1.15 },
  normal: { abs: 1, tc: 1.5, esc: .55, beta: .1, self: .5, lock: .6 },
  full: { abs: 1, tc: .95, esc: 1, beta: .035, self: .7, lock: .35 },
};

// Turn a spec and a customisation into numbers the simulation reads. Everything that gets calibrated lives here too.
function build(spec, custom) {
  const d = spec.dims, e = spec.engine, f = spec.perf, dr = spec.drive, sty = spec.style, ev = e.type === 'ev', tune = clamp(custom?.tune || 0, 0, 1), ride = clamp(custom?.ride || 0, -1, 1);
  const race = sty === 'openwheel', big = sty === 'bus' || sty === 'boxtruck', sport = spec.cabin.style === 'sport' || sty === 'super' || race, old = spec.cabin.style === 'classic', heavy = f.kg > 5000, P = { spec, ev, tune, ride, sport, heavy };
  P.m = f.kg + 75; P.L = d.wheelbase; P.a = d.wheelbase * (1 - f.frontWeight); P.b = d.wheelbase - P.a; P.tr = d.track; P.R = d.tyre / 2;
  P.off = P.L / 2 - P.a; // centre of mass, forward of the origin
  P.h = clamp((spec.parts?.cgH ?? d.height * (ev ? .31 : .365)) + ride * .03, .25, d.track * .62);
  P.Iz = P.m * (d.length * (sty === 'super' ? .25 : .27)) ** 2;
  P.halfL = d.length / 2; P.halfW = d.width / 2; P.nose = d.wheelbase / 2 + d.frontOverhang - P.off; P.tail = P.nose - d.length;
  // Engine torque table: brake torque at full throttle, full boost.
  const wT = e.nmRpm * RAD, wP = e.hpRpm * RAD, pw = e.hp * 735.5, tP = pw / wP, nm = max(tP, min(e.nm, wT > 0 ? pw / wT : 1e9)), wR = e.redline * RAD, idle = ev ? 0 : e.idle;
  const N = 128, tab = P.tab = new Float64Array(N + 2); P.tabK = N / (e.redline * 1.12); P.nm = nm * (1 + .35 * tune); P.redline = e.redline; P.idle = idle;
  for (let i = 0; i < N + 2; i++) {
    const r = i / P.tabK, w = max(r * RAD, 1); let t;
    if (ev) t = 1 / (((w * nm / pw) ** 8 + 1) ** .125) * nm;                       // flat torque, then constant power, with a rounded knee
    else if (r < e.nmRpm) { const x = clamp((r - idle * .6) / max(1, e.nmRpm - idle * .6), 0, 1), low = e.asp === 'turbo' ? .42 : e.asp === 'super' ? .72 : .62; t = nm * (low + (1 - low) * (1 - (1 - x) ** (e.asp === 'turbo' ? 1.7 : 1.9))); }
    else if (r <= e.hpRpm) {
      if (e.asp !== 'na') t = nm / ((1 + (nm * w / pw) ** 14) ** (1 / 14)) * lerp(1, 1.05, smooth(.8, 1, w / wP)), t = min(t, pw / w, nm);
      else { const H = max(1, wP - wT), x = (w - wT) / H, x2 = x * x, x3 = x2 * x; t = min(nm, pw / w, nm * (2 * x3 - 3 * x2 + 1) + tP * (3 * x2 - 2 * x3) - tP / wP * H * (x3 - x2)); } // through both points, flat at peak torque and at peak power
    } else { const x = (r - e.hpRpm) / max(300, e.redline - e.hpRpm); t = pw / w * max(.2, 1 - (e.diesel ? .38 : .13) * x * x); }
    tab[i] = t * (1 + .35 * tune);
  }
  P.fr0 = ev ? 0 : e.litres * (e.diesel ? 15 : 10); P.fr1 = ev ? 0 : e.litres * (e.diesel ? 4.5 : 2.7) / 1000; // friction and pumping: engine braking
  P.turbo = e.asp === 'turbo' && !ev; P.super = e.asp === 'super' && !ev;
  P.boostPart = P.turbo ? clamp(1 - e.litres * (e.diesel ? 75 : 95) / nm, .2, .68) : 0;
  P.spool = (e.diesel ? .5 : .34) * clamp(sqrt(nm / max(1, e.litres) / 190), .75, 1.4); P.nmRpm = max(e.nmRpm, idle * 1.5);
  P.Ie = ev ? .045 + nm * 6e-5 : (.05 + .045 * e.litres * (old ? 1.5 : sty === 'super' ? .6 : 1)) * (e.diesel ? 1.4 : 1); if (heavy) P.Ie *= 1.4;
  // Gears: the top-speed gear meets top speed between peak power and the redline; first gear by the usual spread for that many gears.
  const n = P.n = dr.gears, top = f.top / 3.6, tg = P.tg = n <= 6 ? n : n - (n >= 8 ? 2 : 1); P.top = top * (1 + .1 * tune);
  P.rpmTop = ev ? e.redline * .95 / (1 + .1 * tune) : min(e.redline * .965, lerp(e.hpRpm, e.redline, .5)); if (!ev && tune) P.rpmTop = min(P.rpmTop, e.redline * .965 / (1 + .06 * tune));
  let gt = P.rpmTop * RAD / (top / P.R); const spread = min(SPREAD[n] * (heavy ? 1.9 : 1), max(1, top / 5)), ratio = P.ratio = new Float64Array(n + 1), steps = tg - 1; // ratio[g], overall, 1-based
  for (let g = 1; g <= n; g++) if (g <= tg) { const x = steps ? (tg - g) / steps : 0; ratio[g] = gt * spread ** (x * (.86 + .14 * x)); } else ratio[g] = ratio[g - 1] / 1.24;
  const pt = P.pt = spec.parts, su = P.su = { stiff: clamp(+custom?.stiff || 0, -1, 1), arb: clamp(+custom?.arb || 0, -1, 1), bias: clamp(+custom?.bias || 0, -1, 1), press: clamp(+custom?.press || 0, -1, 1) };
  P.real = false; if (pt.gears && pt.final && pt.gears.length === n) { // the maker's own ratios, if they can reach the known top speed
    const R = pt.gears.map(g => g * pt.final * RAD ** 0), rp = g => top / P.R * R[g] / RAD; let b = -1, bw = 0; for (let g = 0; g < n; g++) { const r = rp(g); if (r > e.redline * 1.01 || r < idle * 1.2) continue; const x = min(r * P.tabK, N), i = x | 0, w = (tab[i] + (tab[i + 1] - tab[i]) * (x - i)) * r; if (w > bw) { bw = w; b = g; } }
    if (b >= 0 && rp(0) > e.redline * 1.3 || n === 1 && b === 0) { for (let g = 0; g < n; g++) ratio[g + 1] = R[g]; P.tg = b + 1; P.rpmTop = min(rp(b), e.redline); P.real = true; } }
  ratio[0] = n > 1 ? ratio[1] * .95 : ratio[1]; // reverse
  P.eff = ev ? .94 : dr.wheels === 'AWD' ? .89 : dr.wheels === 'FWD' ? .91 : .9;
  P.shiftT = dr.gearbox === 'manual' ? (old ? .42 : heavy ? .7 : .3) : dr.gearbox === 'auto' ? (old ? .35 : .15) : .07; P.cut = dr.gearbox === 'manual' ? 0 : dr.gearbox === 'auto' ? .5 : .7; // share of torque kept while shifting
  P.conv = dr.gearbox === 'auto'; P.launch = ev ? 0 : min(e.redline * .6, e.asp === 'turbo' ? max(e.nmRpm * 1.15, idle * 2.2) : lerp(idle, e.redline, sport ? .5 : .4));
  P.up = new Float64Array(n + 2);
  const T = r => { const x = r * P.tabK, i = x | 0; return tab[i] + (tab[i + 1] - tab[i]) * (x - i); }; P.T = T;
  for (let g = 1; g < n; g++) { let r = e.redline * .55; for (; r < e.redline * .982; r += 25) if (T(r) * ratio[g] < T(r * ratio[g + 1] / ratio[g]) * ratio[g + 1]) break; P.up[g] = g >= P.tg ? 1e9 : r; }
  // Drive split per wheel, differentials
  const fs = dr.wheels === 'FWD' ? 1 : dr.wheels === 'RWD' ? 0 : pt.awdFront ?? (ev ? .42 : sport ? .38 : .45); P.w = [fs / 2, fs / 2, (1 - fs) / 2, (1 - fs) / 2]; P.awd = fs > 0 && fs < 1; P.driven = fs;
  P.lsd = { open: .06, lsd: .38, elsd: .5, locked: 3 }[pt.diff]; P.lsd0 = { open: 15, lsd: 70, elsd: 90, locked: 900 }[pt.diff];
  // Tyres
  const grip = f.grip * (1 - .02 * ride) * (1 + .03 * tune); P.grip = grip; P.mu = grip * 1.04; P.kp = old ? .13 : heavy ? .13 : lerp(.125, .09, clamp((f.grip - .8) / .4, 0, 1)); P.ap = (old ? .185 : heavy ? .17 : lerp(.165, .125, clamp((f.grip - .8) / .4, 0, 1)));
  P.bal = dr.wheels === 'FWD' ? 1.04 : dr.wheels === 'AWD' ? (sport || ev ? 1.01 : 1.035) : f.frontWeight < .46 ? .965 : f.frontWeight > .55 ? 1.02 : 1.01; // rear grip against front: the car's cornering balance
  P.apR = P.ap * (dr.wheels === 'FWD' ? .86 : .9); P.loadS = .115;
  // tyre size: a wide tyre carries its load at a lower pressure, so it loses less grip as the load goes up; a low sidewall answers sooner
  const wf = pt.tyreF[0] / 1000, wr = pt.tyreR[0] / 1000, wa = (wf + wr) / 2, side = a => lerp(.88, 1.14, clamp((a - 30) / 40, 0, 1)); P.tw = [wf, wr]; P.Fn = [P.m * G / 4 * wf / wa, P.m * G / 4 * wr / wa]; P.ap *= side(pt.tyreF[1]) * (1 - .06 * su.press); P.apR *= side(pt.tyreR[1]) * (1 - .06 * su.press); P.bal = lerp(P.bal, 1.012, .55);
  const comp = { eco: [55, .10, .10], touring: [65, .08, .12], sport: [75, .09, .11], semi: [88, .15, .12], slick: [95, .24, .14], offroad: [55, .06, .14] }[pt.compound]; P.Topt = comp[0]; P.Tcold = comp[1]; P.Thot = comp[2]; P.press = 1 - .02 * su.press * su.press; P.brakeG = (old ? .24 : .30) + .84 * grip; P.kb = P.brakeG / grip; P.kx = 1.12; P.q = 1; // kb, kx, q, mu are calibrated
  P.Iw = new Float64Array(4); P.F0 = new Float64Array(4); const wm = clamp(P.m * .013, 9, 110); for (let i = 0; i < 4; i++) { P.F0[i] = P.m * G * (i < 2 ? P.b : P.a) / P.L / 2; P.Iw[i] = wm * P.R * P.R * .85; }
  P.sx = .3 * P.R / .33; P.sy = .5 * P.R / .33;
  // Air
  P.area = d.width * d.height * .84; P.cda = f.cd * P.area * (1 + .03 * ride); const wing = custom?.spoiler || spec.look.spoiler; P.cla = -(pt.lift[0] + pt.lift[1]) * d.width * d.height * .84 + (wing !== spec.look.spoiler ? (wing === 'wing' ? .35 : wing === 'lip' || wing === 'duck' ? .06 : 0) - (spec.look.spoiler === 'wing' ? .25 : 0) : 0); P.aeroF = abs(P.cla) > .02 ? clamp(pt.lift[0] / (pt.lift[0] + pt.lift[1]), .1, .9) : .45; P.crr = heavy ? .008 : .0125;
  // Suspension from its parts: ride frequencies give the springs, the anti-roll bars make up the rest of the roll stiffness
  const soft = P.soft = (sport ? .5 : old ? 1.25 : { utility: 1.1, luxury: 1, classic: 1.25 }[spec.cabin.style] || .85) * (1 + .18 * ride);
  P.mu4 = [0, 1].map(i => clamp(P.m * .021 + (pt.disc[i] - 280) * .03, 11, 330)); P.Ms = P.m - 2 * (P.mu4[0] + P.mu4[1]); const kS = 1 + .35 * su.stiff - .1 * ride, fr = [pt.freq[0], pt.freq[1]], ms = [0, 1].map(i => P.F0[i * 2] / G - P.mu4[i]);
  P.Ks = [0, 1].map(i => (2 * Math.PI * fr[i]) ** 2 * ms[i] * kS); P.rc = [pt.rollC[0], pt.rollC[1]]; P.anti = pt.anti; const arm = P.h - (P.rc[0] * P.b + P.rc[1] * P.a) / P.L, kPhi = P.Ms * G * arm / (pt.rollGrad * Math.PI / 180) + P.Ms * G * arm, kSpr = (P.Ks[0] + P.Ks[1]) * P.tr * P.tr / 2, kBar = max(kPhi * .12, kPhi - kSpr);
  const share = clamp(pt.arbFront + .14 * su.arb, .15, .9), total = kSpr + kBar, wantF = share * total; let barF = clamp(wantF - P.Ks[0] * P.tr * P.tr / 2, kBar * .05, kBar * .95); P.Ka = [barF / P.tr / P.tr * (1 + .3 * su.stiff), (kBar - barF) / P.tr / P.tr * (1 + .3 * su.stiff)];
  P.Cd = [0, 1].map(i => 2 * pt.damp * sqrt(P.Ks[i] * ms[i])); P.Kt = [0, 1].map(i => clamp(1.75e5 * sqrt(P.F0[i * 2] / 3800) * (P.tw[i] / .225) ** .4 * (1 + .12 * su.press), 1.1e5, 1.6e6)); P.Ct = [0, 1].map(i => .06 * 2 * sqrt(P.Kt[i] * P.mu4[i])); P.F0s = [0, 1].map(i => ms[i] * G);
  // brakes: disc size sets how much heat they can hold and lose
  P.Cb = [0, 1].map(i => clamp(9.5 * (pt.disc[i] / 340) ** 2.6, 2, 80) * (pt.ceramic ? 520 * .75 : 470)); P.hb = [0, 1].map(i => (pt.disc[i] / 340) ** 2); P.fadeT = pt.ceramic ? [780, 1150] : [480, 860]; P.biasF = clamp(1.06 + .16 * su.bias, .7, 1.4); P.biasR = clamp(.9 - .22 * su.bias, .5, 1.3);

  P.lockA = (heavy ? 42 : sty === 'super' ? 33 : 37) * Math.PI / 180; P.wheelLock = (heavy ? 720 : sport ? 420 : 520) * Math.PI / 180;
  if (race) { P.cla = max(P.cla, 2.7); P.aeroF = .43; P.lockA = .36; P.wheelLock = 3.4; } // wings, slicks, almost no suspension travel
  if (big) { P.lockA = .8; P.wheelLock = 13; }
  // Off the road: how well this car copes, 0 (a supercar) to 1 (a ladder-frame 4x4)
  P.clear = d.clearance + ride * .03; P.rough = clamp(clamp((P.clear - .12) / .11, 0, 1) * .4 + clamp((d.tyre - .62) / .2, 0, 1) * .15 + (dr.wheels === 'AWD' ? .2 : 0) + ({ offroader: .3, ute: .2, truck: .1, suv: .08 }[sty] || 0), 0, 1);
  P.travel = clamp(.055 + P.clear * .42 + (sty === 'offroader' ? .05 : 0), .06, .2); if (race) P.travel = .035; P.droop = P.travel * .9 + .02; P.Iy = P.m * (d.length * .25) ** 2; P.Ix = P.m * (d.width * .37) ** 2;
  P.fade0 = min(90, f.top * .6) / 3.6; P.fade1 = min(135, f.top * .9) / 3.6;
  // Top speed. Force balance there: raise the drag a little if there is power to spare, lower it if there is not, then fall back on a speed governor.
  const rr = P.crr * (1 + (top / 60) ** 2 * .6) * (P.m * G + .25 * RHO * P.cla * top * top) * top, tAt = T(P.rpmTop) / (1 + .35 * tune) * P.rpmTop * RAD * P.eff * .985, want = (tAt - rr) / (.5 * RHO * top ** 3); P.over = 1;
  const k = want / P.cda; P.cda *= clamp(k, .4, 1.12); if (k < .4) P.over = (.5 * RHO * P.cda * top ** 3 + rr) / tAt;
  P.governor = k > 1.12 ? P.top * 1.004 : P.top * 1.03;
  return P;
}

function sim(P0) {
  let P = P0;
  const s = {
    x: 0, z: 0, yaw: 0, vx: 0, vz: 0, speed: 0, yawRate: 0, rpm: 0, gear: 1, gearNum: 1, wheelAngle: 0, steerAngle: 0, spin: [0, 0, 0, 0], omega: [0, 0, 0, 0], slip: [0, 0, 0, 0], susp: [0, 0, 0, 0], force: [0, 0, 0, 0],
    pitch: 0, roll: 0, heave: 0, ax: 0, ay: 0, load: 0, boost: 0, nitro: 1, nitroOn: false, shifting: 0, limiter: false, onRoad: true, throttle: 0, brake: 0, clutch: 0, abs: false, tc: false, esc: false, beta: 0, impact: 0, scrape: 0, odo: 0, y: 0, grade: 0, bank: 0, air: 0, land: 0, thump: 0, thumpSide: 0, splash: 0, brush: 0, surge: 0, surface: 'road', redline: P.redline, nz: [0, 0, 0, 0], fx: [0, 0, 0, 0], fy: [0, 0, 0, 0], mu: [1, 1, 1, 1], comp: [0, 0, 0, 0], tyreT: [60, 60, 60, 60], brakeT: [60, 60, 60, 60], down: 0,
  };
  const wF = new Float64Array(4), om = new Float64Array(4), dx = new Float64Array(4), dy = new Float64Array(4), sg = new Float64Array(4).fill(1), sr = new Float64Array(4), sd = new Float64Array(4), cs = new Float64Array(4), kap = new Float64Array(4), Tb = new Float64Array(4), Fx = new Float64Array(4), Fmax = new Float64Array(4), hub = new Float64Array(4), hubv = new Float64Array(4), ghv = new Float64Array(4), Hp = new Float64Array(4), tT = new Float64Array(4), tC = new Float64Array(4), wy = new Float64Array(4), bT = new Float64Array(4);
  let we = 0, thr = 0, gear = 1, shiftT = 0, shiftN = 1, since = 9, clutchX = 1, fxT = 0, fyF = 0, fyR = 0, st = 0, fresh = true, up0 = false, dn0 = false, revT = 0, limT = 0, tapT = 9, tapped = false, dist = 0, aid = AID.normal, aidName = 'normal', raw = false, nitroK = 0, brk = 0, coast = 0;
  // terrain: the body rides on its springs over the ground (height Y at the centre of mass, pitch tp, roll tl); ip and il are pitch and roll from braking and cornering
  let hf = null, Y = 0, Yv = 0, tp = 0, tpv = 0, tl = 0, tlv = 0, newG = true, flying = false, airT = 0, wetN = 0, loose = 1, along = 1, surge = 0, thump = 0, thumpS = 0, land = 0, px0 = 0, pz0 = 0, dtLast = 1 / 60, ampK = 1;
  const gh = new Float64Array(4), es = new Float64Array(4), WX = [1, -1, 1, -1]; let gu = 0, gv = 0, gn = 1, con = 1, tslope = 0;
  const settle = () => { newG = true; Y = Yv = tp = tpv = tl = tlv = gu = gv = airT = tslope = 0; gn = con = along = 1; flying = false; es.fill(0); hub.fill(0); hubv.fill(0); ghv.fill(0); gh.fill(0); s.y = s.grade = s.bank = s.air = s.land = 0; if (!hf) { for (let i = 0; i < 4; i++) Hp[i] = 0; newG = false; return; }
    const c = cos(s.yaw), n = sin(s.yaw), x = s.x + n * P.off, z = s.z + c * P.off; let gp = 0, gr = 0; for (let i = 0; i < 4; i++) { const px = WX[i] * P.tr / 2, pz = i < 2 ? P.a : -P.b; gh[i] = hf(x + px * c + pz * n, z - px * n + pz * c); gp += (i < 2 ? 1 : -1) * gh[i] / 2 / P.L; gr += WX[i] * gh[i] / 2 / P.tr; }
    tp = -atan(gp); tl = atan(gr); Y = ((gh[0] + gh[1]) * P.b + (gh[2] + gh[3]) * P.a) / 2 / P.L; s.y = Y + P.off * sin(tp); s.pitch = tp; s.roll = tl; for (let i = 0; i < 4; i++) hub[i] = Hp[i] = gh[i]; newG = false; };
  // Ground under each wheel and gravity along the slope.
  function terrain(h, cY, sY, u, v) {
    const cp = cos(tp), cr = cos(tl), sp = sin(tp), sr_ = sin(tl), cx = s.x + sY * P.off, cz = s.z + cY * P.off, sm = 0; let gp = 0, gr = 0;
    for (let i = 0; i < 4; i++) {
      const px = WX[i] * P.tr / 2, pz = i < 2 ? P.a : -P.b, H = hf(cx + px * cr * cY + pz * cp * sY, cz - px * cr * sY + pz * cp * cY), dh = 0; gh[i] = H; gp += (i < 2 ? .5 : -.5) * H; gr += WX[i] * .5 * H;
    }
    gp /= P.L * cp; gr /= P.tr * cr; const q = 1 / sqrt(1 + gp * gp + gr * gr), sd = hypot(u, v); gn = q; s.grade = gp; s.bank = gr; tslope = sd > .05 ? (gp * u + gr * v) / sd : 0; if (!flying) along = 1 / sqrt(1 + tslope * tslope); gu = -G * gp * q * con; gv = -G * gr * q * con;
    // belly: a ridge between the axles lifts and drags the car if there is not enough clearance
    const hc = hf(cx, cz), belly = hc - (Y + P.clear * .95 + P.travel * .25); if (belly > 0) { Y += min(belly, .05); if (Yv < 0) Yv *= .5; return clamp(belly * 14, .15, 1); } return 0;
  }
  // Body, four wheels, springs, dampers, bars and tyres, one step. Returns the total load on the tyres.
  function chassis(h, down) {
    const sp = sin(tp), cp = cos(tp), sr_ = sin(tl), cr = cos(tl), lim = P.travel; let up = -down, mx = down * P.aeroF * P.a - down * (1 - P.aeroF) * P.b, mr = 0, tot = 0;
    for (let i = 0; i < 4; i++) { const px = WX[i] * P.tr / 2, pz = i < 2 ? P.a : -P.b; es[i] = hub[i] - (Y - pz * sp + px * sr_); ghv[i] = hubv[i] - (Yv - pz * cp * tpv + px * cr * tlv); }
    for (let i = 0; i < 4; i++) {
      const k = i >> 1, px = WX[i] * P.tr / 2, pz = k ? -P.b : P.a, x = es[i], v = ghv[i], Ks = P.Ks[k], F0s = P.F0s[k], over = x - lim * .55, dr = x + P.droop;
      let F = max(0, F0s + Ks * x); if (over > 0) F += Ks * 5 * over * (1 + over / lim * 3); if (dr < 0) F += dr * Ks * 12; // bump stop and droop stop
      F += clamp(P.Cd[k] * (v > 0 ? .72 : 1.28) * v / (1 + abs(v) / 1.6), -F0s * 2.2, F0s * 5) + P.Ka[k] * (x - es[i ^ 1]); // dampers go softer as they move faster; the bar ties left to right
      // the road through the tyre's own spring
      const H = gh[i] + wy[i], Hv = clamp((H - Hp[i]) / h, -14, 14); Hp[i] = H; const xt = H - hub[i], N = xt < -.12 ? 0 : max(0, P.F0[i] + P.Kt[k] * xt + clamp(P.Ct[k] * (Hv - hubv[i]), -P.F0[i], P.F0[i] * 2));
      // links: part of cornering and braking load goes straight through the arms
      const link = WX[i] * (k ? fyR : fyF) * P.rc[k] / P.tr + (k ? -1 : 1) * fxT * P.h * P.anti / P.L / 2;
      const e = max(0, Hv - hubv[i]), q = clamp((max(0, v) - .55) / 3.2, 0, 1) * smooth(.15 * lim, .8 * lim, x); if (q > thump) { thump = q; thumpS = WX[i]; } void e;
      hubv[i] += clamp((N - P.F0[i] - (F - F0s) + link) / P.mu4[k], -900, 900) * h; hub[i] += hubv[i] * h; if (H - hub[i] > .06) { hub[i] = H - .06; if (hubv[i] < Hv) hubv[i] = Hv; }
      const d = F - F0s; up += d; mx -= d * pz; mr += d * px; tot += N; wF[i] = N * gn;
    }
    Yv += clamp(up / P.Ms, -G * 1.05, 160) * h; Y += Yv * h; tpv += (mx - fxT * P.h * (1 - P.anti)) / P.Iy * h; tlv += (mr + fyF * (P.h - P.rc[0]) + fyR * (P.h - P.rc[1])) / P.Ix * h;
    return tot;
  }
  const reset = (x = 0, z = 0, yaw = 0, height) => {
    s.x = x; s.z = z; s.yaw = yaw; s.vx = s.vz = s.speed = s.yawRate = s.wheelAngle = s.steerAngle = s.pitch = s.roll = s.heave = s.ax = s.ay = s.load = s.boost = s.shifting = s.throttle = s.brake = s.clutch = s.beta = s.impact = s.scrape = 0; s.limiter = s.nitroOn = s.abs = s.tc = s.esc = false; s.onRoad = true; s.nitro = 1;
    for (let i = 0; i < 4; i++) { om[i] = dx[i] = dy[i] = cs[i] = kap[i] = Fx[i] = 0; tT[i] = tC[i] = P.Topt - 8; bT[i] = 90; s.nz[i] = P.F0[i]; s.fx[i] = s.fy[i] = s.comp[i] = 0; wF[i] = P.F0[i]; s.spin[i] = s.omega[i] = s.slip[i] = s.susp[i] = s.force[i] = 0; sg[i] = 1; sr[i] = .1; sd[i] = 0; }
    we = P.idle * RAD; thr = shiftT = fxT = fyF = fyR = st = revT = limT = nitroK = brk = coast = 0; tapT = 9; tapped = false; gear = 1; since = 9; clutchX = 1; s.gear = 1; s.gearNum = 1; s.rpm = P.idle; surge = thump = land = wetN = 0; s.thump = s.splash = s.brush = s.surge = 0; if (typeof height === 'function') hf = height; settle();
  };
  const shift = g => { if (g === gear || shiftT > 0 || g > P.n || g < -1) return false; if (gear < 1 || g < 1) { gear = g; shiftT = shiftN = .12; } else { gear = g; shiftT = shiftN = P.ev ? .05 : P.shiftT; } since = 0; return true; };

  function sub(h, inp, cYaw, sYaw) {
    // ---- driver
    const bench = raw, v0 = hypot(s.speed, 0), auto = inp.auto !== false && inp.auto !== 'manual';
    let gas = clamp(+inp.throttle || 0, 0, 1), br = clamp(+inp.brake || 0, 0, 1), hand = clamp(+inp.hand || 0, 0, 1);
    // world velocity of the origin -> centre of mass, body frame
    const u = s.vx * sYaw + s.vz * cYaw, r = s.yawRate, v = s.vx * cYaw - s.vz * sYaw + r * P.off, au = abs(u), spd = hypot(u, v);
    if (gear === -1 && auto) { const t = gas; gas = br; br = t; }  // reversing with the brake pedal
    if (auto) {
      const b = gear === -1 ? gas : br, g = gear === -1 ? br : gas;
      // on a slope a held brake never turns into reverse: tap it twice to back up
      const hilly = hf && (abs(s.grade) > .03 || abs(s.bank) > .08); tapT += h; if (b > .15 && au < .6) tapped = true; else if (b < .05 && tapped) { tapped = false; tapT = 0; }
      if (au > 1) { fresh = false; tapped = false; tapT = 9; } else if (b < .05) fresh = true; // stopping and holding the brake waits; pressing it again reverses at once
      if (gear >= 0 && b > .15 && g < .05 && au < .6) { revT += h; if (revT > (hilly ? (fresh && tapT < 1 ? .1 : 1e9) : fresh ? .1 : 1)) { shift(-1); revT = 0; } } else if (gear === -1 && g > .1 && au < .6) { shift(1); revT = 0; } else revT = 0;
      if (gear === 0 && g > .05) shift(1);
    }
    brk += (br - brk) * (1 - exp(-h / .035)); gas = 1 - (1 - gas) ** 1.5; thr += (gas - thr) * (1 - exp(-h / (P.ev ? .03 : .045)));
    let bellyF = 0; if (hf) bellyF = terrain(h, cYaw, sYaw, u, v);
    // ---- steering: full input asks for just past the front tyres' peak at any speed; opposite lock opens up when the car slides
    const surfG = (sg[0] + sg[1]) * .5, muG = P.grip * surfG * G, vf = v + r * P.a, dirF = spd > 1.5 && u > 1 ? atan2(vf, u) : 0, beta = spd > 2 && u > 0 ? atan2(v, u) : 0;
    st += (clamp(+inp.steer || 0, -1, 1) - st) * (1 - exp(-h * 16));
    let dm = min(P.lockA, atan(P.L * muG / max(4, u * u)) + P.ap * (bench ? 1.2 : aid.lock)); const slide = sign(dirF) * max(0, abs(dirF) - .07);
    if (st * dirF < 0) dm = min(P.lockA, dm + abs(slide)); // countersteer
    const want = -st * dm + (bench ? 0 : slide * aid.self * (1 - .6 * abs(st) * (st * dirF > 0 ? 1 : 0))), rate = (P.heavy ? 1.1 : 2.6) * h * (.35 + P.lockA), del = s.steerAngle += clamp(clamp(want, -P.lockA, P.lockA) - s.steerAngle, -rate, rate);
    s.wheelAngle = del / P.lockA * P.wheelLock * lerp(1, 3.2, smooth(4, 38, au)); s.wheelAngle = clamp(s.wheelAngle, -P.wheelLock, P.wheelLock);
    // ---- loads: the springs, bars, dampers and tyres share the weight out
    const q2 = .5 * RHO * u * u, down = q2 * P.cla;
    { const was = flying, tot = chassis(h, down); s.down = down;
      flying = tot <= 0; con = clamp(tot / (P.m * G * .5), 0, 1); const vh = hypot(s.vx, s.vz), Yo = Yv;
      if (flying) { const gp = -atan(s.grade), gl = atan(s.bank); tpv += ((gp - tp) * 3.2 - tpv * .9) * h; tlv += ((gl - tl) * 3.2 - tlv * .9) * h; } tpv = clamp(tpv, -4, 4); tlv = clamp(tlv, -4, 4); tp += tpv * h; tl += tlv * h;
      if (hf) { if (flying) airT += h; else { if (was && airT > .12) { land = max(land, clamp((vh * tslope - Yo) / 6.5, 0, 1.5)); } if (airT && !was) { airT = 0; } }
        if (flying !== was && vh > .5) { const k = flying ? 1 / sqrt(1 + tslope * tslope) : clamp((1 + Yo / vh * tslope) / sqrt(1 + tslope * tslope), .6, 1.4); s.vx *= k; s.vz *= k; if (flying) along = 1; } }
      const deep = max(es[0], es[1], es[2], es[3]) - P.travel; if (deep > 0) { Y += deep * .5; if (Yv < 0) Yv *= .7; }
    }
    // ---- tyres
    const k = tan(del) / P.L, dL = atan(P.L * k / (1 - k * P.tr * .5)), dR = atan(P.L * k / (1 + k * P.tr * .5));
    let fu = 0, fv = 0, mz = 0, gripSum = 0, sMax = 0, rollF = 0, tX = 0, tYf = 0, tYr = 0; s.abs = false;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, px = i & 1 ? -P.tr / 2 : P.tr / 2, pz = front ? P.a : -P.b, a = i === 0 ? dL : i === 1 ? dR : 0, ca = cos(a), sa = sin(a), wu = u - r * px, wv = v + r * pz;
      const lx = wu * ca + wv * sa, ly = -wu * sa + wv * ca, rim = om[i] * P.R, F = max(0, wF[i]), vt = max(abs(lx), abs(rim)), F0 = P.F0[i];
      // contact patch deflection (relaxation length): a spring at rest, ordinary slip ratio and slip angle at speed
      const vsx = rim - lx, vsy = -ly, kp = P.kp, ap = front ? P.ap : P.apR; dx[i] = (dx[i] + vsx * h) / (1 + vt * h / P.sx); dy[i] = (dy[i] + vsy * h) / (1 + vt * h / P.sy);
      const lowD = .06 * (1 - smooth(1, 5, vt)); let sx = (dx[i] / P.sx + vsx * lowD * .5) / kp, sy = (dy[i] / P.sy + vsy * lowD) / ap, c = hypot(sx, sy);
      const lim = 9; if (c > lim) { const z = lim / c; dx[i] *= z; dy[i] *= z; sx *= z; sy *= z; c = lim; }
      const warm = bench ? 1 : (tT[i] < P.Topt ? 1 - P.Tcold * min(1, ((P.Topt - tT[i]) / 45) ** 2) : 1 - P.Thot * min(1.6, ((tT[i] - P.Topt) / 55) ** 2)) * P.press, mu = P.mu * (front ? 1 : P.bal) * sg[i] * warm * (1 - P.loadS * clamp(F / P.Fn[i >> 1] - 1, -1, 2.6)), kl = sx * om[i] >= 0 && lx * sx >= -.01 ? P.kx : P.kb, fm = mu * F; let g = c > 1e-6 ? tyre(c) / c : TC * TB;
      const X = fm * kl * g * sx, Y = fm * g * sy;
      Fx[i] = X; Fmax[i] = fm * kl; cs[i] = c; kap[i] = sx; if (P.w[i] > 0) { gripSum += fm * P.kx; sMax = max(sMax, abs(sx) > .3 ? c * abs(sx) / max(c, 1e-6) : 0); }
      const bu = X * ca - Y * sa, bv = X * sa + Y * ca; fu += bu; fv += bv; tX += bu; if (front) tYf += bv; else tYr += bv; s.fx[i] = bu; s.fy[i] = bv; s.mu[i] = fm; s.nz[i] = F; mz += pz * bv - px * bu;
      rollF += F * (P.crr * (1 + (au / 60) ** 2 * .6) + sd[i]);
      s.force[i] = F; const sv = hypot(vsx, vsy); if (!bench) { const w = P.tw[i >> 1] / .225, Q = abs(X * vsx + Y * vsy) * .5 + F * P.crr * vt * 2.2; tT[i] += (Q / (2900 * w) - (tT[i] - 24) * (.011 + .00085 * au) * (sg[i] < .85 ? 2.2 : 1) - (tT[i] - tC[i]) * .09) * h; tC[i] += (tT[i] - tC[i]) * .022 * h; if (tT[i] > 190) tT[i] = 190; bT[i] += (Tb[i] * abs(om[i]) / P.Cb[i >> 1] - (bT[i] - 24) * P.hb[i >> 1] * (5 + 1.05 * au) / P.Cb[i >> 1]) * h; } s.slip[i] += (clamp((c - .8) / 2.4, 0, 1.5) * smooth(.4, 2.5, sv) - s.slip[i]) * (1 - exp(-h * 30));
      // brakes: load-proportioned, with a front bias; ABS holds each wheel near its peak
      let bt = brk * P.m * G * P.brakeG * 1.22 * P.R * (F / max(P.m * G * .3, wF[0] + wF[1] + wF[2] + wF[3])) * (front ? P.biasF : P.biasR) * (bench ? 1 : 1 - .5 * smooth(P.fadeT[0], P.fadeT[1], bT[i]));
      if (aid.abs && brk > .05 && lx * lx > 4) { const cap = Fmax[i] * P.R * clamp(1 + 3.2 * (1 - max(c, abs(sx))), .04, 1.6); if (bt > cap) { bt = cap; if (c > .75) s.abs = true; } }
      if (!front && hand > 0) bt = max(bt, hand * 1.5 * Fmax[i] * P.R + 60);
      Tb[i] = bt;
    }
    { const k = 1 - exp(-h * 150); fxT += (tX - fxT) * k; fyF += (tYf - fyF) * k; fyR += (tYr - fyR) * k; }
    if (thr < .02 && au < .45 && abs(v) < .45) for (let i = 0; i < 4; i++) Tb[i] = max(Tb[i], F1(P, i)); // hold at rest
    // ---- gearbox
    const wo = P.w[0] * om[0] + P.w[1] * om[1] + P.w[2] * om[2] + P.w[3] * om[3]; since += h;
    if (shiftT > 0) shiftT = max(0, shiftT - h);
    const gr = gear > 0 ? P.ratio[gear] : gear < 0 ? -P.ratio[0] : 0, wg = wo * gr; let rpm = we / RAD;
    if (auto && gear > 0 && shiftT <= 0 && P.n > 1) {
      const rg = max(0, u) / P.R * gr / RAD, full = P.up[gear], R = P.redline, cruise = P.idle + (min(R, P.nmRpm * 1.25) - P.idle) * (P.turbo ? .72 : .5), t = br > .1 ? 1 : hf ? hillT(thr) : thr, need = gear < P.n ? lerp(min(cruise, full), min(full, R * .982), clamp((t - .08) * 1.25, 0, 1) ** 1.2) : 1e9;
      limT = s.limiter ? limT + h : max(0, limT - h);
      const wait = gear < 2 ? .12 : .3, sliding = max(cs[2], cs[3]) > 1.6 && au > 6 && abs(beta) > .15;
      if (gear < P.n && since > wait && !sliding && !(hf && gear > 0 && weak(rg, thr, cruise, t)) && (rg > need && (thr > .03 || rg > R * .97) || limT > .3 && rg > P.up[gear] * .55 && P.up[gear] < 1e8)) { shift(gear + 1); limT = 0; }
      else if (gear > 1 && since > (br > .1 ? .16 : .35)) { const lo = rg * P.ratio[gear - 1] / gr, upL = min(P.up[gear - 1], R * .982), dn = lerp(min(cruise, upL) * .74, upL * .86, clamp((t - .08) * 1.25, 0, 1) ** 1.6 * (br > .1 ? .75 : 1)); if (lo < dn && !(gear > P.tg && thr < .7 && rg > P.idle * 1.5 && lo > cruise)) shift(gear - 1); }
    }
    const hh = hf && gear && (gear > 0 ? gu < -.2 : gu > .2) && au < 1.2 ? sign(gear) : 0; // hill start: the brakes hold until the engine takes the weight
    // ---- engine
    const shifting = shiftT > 0; let cut = 1; s.shifting = shifting ? shiftT / shiftN : 0;
    if (!P.ev) { if (rpm > P.redline) s.limiter = true; else if (rpm < P.redline - (P.heavy ? 40 : 110) || thr < .1) s.limiter = false; if (s.limiter) cut = 0; }
    const gov = clamp((P.governor * (nitroK > .1 ? 1.12 : 1) - au) / (P.governor * .012), 0, 1); if (gear < 0) cut *= clamp((11 - au) / 2, 0, 1);
    s.nitroOn = !!inp.nitro && thr > .1 && gear > 0 && s.nitro > (s.nitroOn ? 0 : .06) && !raw; nitroK += ((s.nitroOn ? 1 : 0) - nitroK) * (1 - exp(-h / .12)); s.nitro = clamp(s.nitro + h * (s.nitroOn ? -.2 : .038), 0, 1);
    const full = P.T(min(max(0, abs(rpm)), P.redline * 1.1)); let boostF = 1;
    if (P.turbo) { const avail = smooth(P.idle, P.nmRpm, rpm), tgt = avail * min(1, thr * 1.5) * cut * (shifting ? .75 : 1); s.boost += (tgt - s.boost) * (1 - exp(-h / (tgt > s.boost ? P.spool * lerp(1.5, .7, avail) : .22))); boostF = 1 - P.boostPart * clamp(1 - s.boost / max(.05, avail), 0, 1); }
    else if (P.super) s.boost += (thr * smooth(P.idle, P.redline * .7, rpm) - s.boost) * (1 - exp(-h * 25));
    surge += ((s.nitroOn ? 1 : 0) - surge) * (1 - exp(-h / (s.nitroOn ? 1.1 : .15))); s.surge = nitroK * (1 - surge);
    const q = 1 + (P.q - 1) * (1 - smooth(P.fade0, P.fade1, au)), fr = P.fr0 + P.fr1 * max(0, rpm), eng = full * q * P.over * boostF * gov * (1 + (.42 + .2 * s.surge) * nitroK);
    // traction control and shift torque cut
    let tm = 1; if (shifting) tm = P.cut; s.tc = false;
    const wotT = eng * cut * tm; let Te;
    if (P.ev) { const re = thr < .05 && au > 1.5 ? -min(P.nm * .3, P.m * 1.3 * P.R / max(1, abs(gr))) * smooth(1.5, 6, au) * (1 - thr / .05) * (gear < 0 ? 0 : 1) * (wo > 0 ? 1 : 0) : 0; Te = thr * wotT + re; }
    else { Te = -fr + thr * (wotT + fr) * (cut ? 1 : 0); if (rpm < P.idle * 1.25 && cut) Te += clamp((P.idle * RAD - we) * P.Ie * 14 + fr * (1 - thr), -P.nm * .1, P.nm * .5); }
    const tgtS = aid.tc || (bench ? 1.1 : 0); if (tgtS && Te > 0 && gr) { const cap = gripSum * P.R / abs(gr) * clamp(1 + 2.6 * (tgtS - sMax), .03, 2.2); if (Te > cap) { Te = cap; if (sMax > .8) s.tc = true; } }
    if (aid.esc && s.esc && Te > 0) Te *= 1 - .75 * aid.esc * smooth(aid.beta, aid.beta + .22, abs(beta));
    s.load = P.ev ? clamp(Te / max(1, full), -1, 1) : clamp((Te + fr) / max(1, full * q + fr), 0, 1); if (nitroK > .1) s.load = min(1, s.load * 1.05);
    // ---- clutch and differentials: solve for the torque that would lock the engine to the wheels this step, then clamp to what the clutch can hold
    let Tc = 0;
    if (gr) {
      let inv = 1 / P.Ie, rhs = Te / P.Ie; for (let i = 0; i < 4; i++) if (P.w[i]) { inv += (P.w[i] * gr) ** 2 / P.Iw[i]; rhs += gr * P.w[i] * Fx[i] * P.R / P.Iw[i]; }
      const need = ((we - wg) / h + rhs) / inv; let cap = 1e9, mult = 1;
      if (!P.ev) {
        const lo = P.idle * 1.08, rG = wg / RAD, hi = lerp(P.idle * 1.7, P.launch, clamp(thr * 1.3 - .2, 0, 1)), x = max((rpm - lo) / (hi - lo), (rG - lo) / (P.idle * .35)), on = clamp(x, 0, 1);
        cap = P.nm * 2.3 * max(1, P.q) * on * on * (hand > .3 ? .05 : 1); if (thr < .02 && rG < lo) cap = 0;
        if (shifting) cap *= P.cut * .8; else if (since < P.shiftT + .1 && gear > 0) cap *= smooth(-.02, .1, since - P.shiftT) * .75 + .25;
        s.clutch = cap > P.nm * .9 ? 0 : 1 - cap / (P.nm * .9); if (P.conv && we > 1) mult = 1 + .75 * clamp(1 - max(0, rG) / rpm / .85, 0, 1);
      } else s.clutch = 0;
      Tc = clamp(need, -cap, cap); const lose = Tc * gr * wo > 0 ? P.eff : 1; // friction losses only while driving
      we += (Te - Tc) / P.Ie * h; const out = Tc * gr * lose * mult; for (let i = 0; i < 4; i++) om[i] += out * P.w[i] / P.Iw[i] * h;
      if (P.w[0]) couple(0, 1, P.lsd0 + P.lsd * .7 * abs(out) * P.w[0] * 2, h); if (P.w[2]) couple(2, 3, P.lsd0 + P.lsd * abs(out) * P.w[2] * 2, h);
      if (P.awd) { const df = (om[0] + om[1] - om[2] - om[3]) / 2, J = clamp(df * P.Iw[0], -1, 1) === 0 ? 0 : clamp(df * P.Iw[0] * .5, -(40 + .4 * abs(out)) * h, (40 + .4 * abs(out)) * h); om[0] -= J / P.Iw[0]; om[1] -= J / P.Iw[1]; om[2] += J / P.Iw[2]; om[3] += J / P.Iw[3]; }
      if (shifting && !P.ev && gear > 0) we += (clamp(max(wg, P.idle * RAD), 0, P.redline * RAD * 1.02) - we) * (1 - exp(-h / (P.shiftT * .28))); // rev match
    } else { we += Te / P.Ie * h; s.clutch = 1; }
    if (P.ev && !gr) we *= exp(-h * 2); if (!P.ev) we = clamp(we, P.idle * RAD * .55, P.redline * RAD * 1.09);
    for (let i = 0; i < 4; i++) { // tyre reaction, then brakes, which can stop a wheel but never turn it
      om[i] -= Fx[i] * P.R / P.Iw[i] * h; let bt = Tb[i]; if (aid.tc && P.w[i] && kap[i] > tgtS * 1.25 && om[i] > 0) bt += min(.5, .25 * (kap[i] - tgtS * 1.25)) * Fmax[i] * P.R;
      if (hh && om[i] * hh < 0) bt = max(bt, F1(P, i)); const j = bt / P.Iw[i] * h; om[i] = abs(om[i]) <= j ? 0 : om[i] - sign(om[i]) * j; s.spin[i] += om[i] * h;
    }
    // ---- stability control: a limited yaw moment, as if from braking single wheels
    s.esc = false;
    if (aid.esc && !bench && u > 5 && hand < .3) {
      const rr = clamp(u * tan(del - slide * aid.self) / (P.L * (1 + u * u * .0022)), -muG / u, muG / u), over = smooth(aid.beta, aid.beta + .25, abs(beta)) * (beta * r < 0 || beta * (r - rr) < 0 ? 1 : .25), err = r - rr;
      if (over > .02 && err * sign(-beta) > 0) { const M = clamp(-err * P.Iz * 7 * aid.esc * over, -.32 * muG * P.m, .32 * muG * P.m) * con; mz += M; fu -= abs(M) * .55 * sign(u); s.esc = over > .15; }
    }
    // ---- body
    const sm = tanh(u * 4); fu -= sm * rollF + .5 * RHO * P.cda * u * abs(u); fv -= .5 * RHO * P.area * 1.9 * v * abs(v) + tanh(v * 4) * rollF * .5; if (nitroK > .01) fu += P.m * (3.4 + 2.6 * s.surge) * nitroK * con; if (bellyF) { fu -= sign(u) * P.m * bellyF * 5; s.scrape = max(s.scrape, bellyF * .8); } if (wetN) fu -= u * abs(u) * P.m * .035 * wetN;
    s.ax = fu / P.m; s.ay = fv / P.m; const r2 = r + mz / P.Iz * h, uc = s.vx + r * P.off * cYaw, wc = s.vz - r * P.off * sYaw; // centre of mass velocity, world
    const an = s.ax + gu, al = s.ay + gv, nx = uc + (an * sYaw + al * cYaw) * h, nz = wc + (an * cYaw - al * sYaw) * h; px0 = s.x; pz0 = s.z; const yaw0 = s.yaw;
    let cx = s.x + sYaw * P.off + nx * h * along, cz = s.z + cYaw * P.off + nz * h * along; s.yaw += r2 * h; s.yawRate = r2; const c2 = cos(s.yaw), s2 = sin(s.yaw);
    s.x = cx - s2 * P.off; s.z = cz - c2 * P.off; s.vx = nx - r2 * P.off * c2; s.vz = nz + r2 * P.off * s2; s.speed = s.vx * s2 + s.vz * c2; s.beta = beta;
    if (thr < .02 && abs(s.speed) < .06 && abs(v) < .06 && abs(r2) < .03 && !(hf && (flying || hypot(gu, gv) > muG * .8))) { coast += h; if (coast > .15) { if (hf) { s.x = px0; s.z = pz0; s.yaw = yaw0; } s.vx = s.vz = s.speed = s.yawRate = s.ax = s.ay = 0; for (let i = 0; i < 4; i++) om[i] = dx[i] = dy[i] = 0; } } else coast = 0;
    // ---- springs
    dist += au * h;
    for (let i = 0; i < 4; i++) { // road profile under each wheel: rear wheels follow the front ones
      const d2 = dist - (i > 1 ? P.L : 0) + (i & 1 ? 137.3 : 0), A = .0012 + sr[i] * .02 * ampK, y = A * (sin(d2 * .9) * .5 + sin(d2 * 2.3 + 1.7) * .3 + sin(d2 * 5.9 + .4) * .14 + sin(d2 * 14.1) * .06 * min(1, 12 / (au + 1))) * smooth(0, 2, au);
      wy[i] += (y - wy[i]) * (1 - exp(-h * 90)); 
    }
  }
  // gearbox on hills: the slope counts as extra throttle, both to climb and to hold the car back going down
  const hillT = t => { const g = s.grade * (gear < 0 ? -1 : 1); return g > .03 && t > .04 ? min(1, t + (g - .03) * 3.2) : g < -.06 && t < .1 ? min(.55, (-g - .06) * 4) : t; };
  const weak = (rg, t, cruise, th) => { if (s.grade < .03) return false; const upL = min(P.up[gear], P.redline * .982), back = rg - G * s.grade * P.shiftT * (1 - P.cut) / P.R * P.ratio[gear] / RAD, dn = lerp(min(cruise, upL) * .74, upL * .86, clamp((th - .08) * 1.25, 0, 1) ** 1.6);
    if (back < dn + 40) return true; // it would change straight back down
    const n = P.ratio[gear + 1], r = rg * n / P.ratio[gear] - G * s.grade * P.shiftT * (1 - P.cut) / P.R * n / RAD; /* rpm left after the shift */ return r < P.idle * 1.35 || P.T(min(r, P.redline)) * n * P.eff / P.R * max(.2, t) * min(1, P.q) < P.m * G * s.grade * gn * 1.2 + .5 * RHO * P.cda * s.speed * s.speed; }; // would the next gear lose speed?
  let srP = .1;
  const F1 = (P, i) => P.F0[i] * P.R * .8;
  const couple = (i, j, cap, h) => { const I = P.Iw[i], J = clamp((om[i] - om[j]) * I * .5, -cap * h, cap * h); om[i] -= J / I; om[j] += J / I; };
  const surf = f => {
    const c = cos(s.yaw), n = sin(s.yaw), ab = P.rough; let road = 0, wet = 0, lo = 0;
    for (let i = 0; i < 4; i++) {
      const px = i & 1 ? -P.tr / 2 : P.tr / 2, pz = i < 2 ? P.L / 2 : -P.L / 2, o = typeof f === 'function' ? f(s.x + px * c + pz * n, s.z - px * n + pz * c) : f;
      const t = o?.type || 'road'; sg[i] = clamp(o?.grip ?? 1, .05, 2); sr[i] = clamp(o?.rough ?? .1, 0, 1.5); sd[i] = DRAGS[t] ?? (hf && !FIRM[t] ? .04 : 0); if (hf && !FIRM[t]) { lo++; if (WET[t]) wet++; sg[i] *= lerp(.8, 1.14, ab); sd[i] *= lerp(1.6, .65, ab); sr[i] *= lerp(1.2, .85, ab); sd[i] *= lerp(.35, 1, min(1, abs(s.speed) / 14)); } // loose ground drags less at a crawl, so nobody digs in for good
      if (t === 'road' || t === 'kerb') road++; if (i === 0) s.surface = t;
    }
    s.onRoad = road > 1; wetN = wet / 4; ampK = lo ? 1 + lo * .22 : 1;
  };
  const step = (dt, inp, surface, height) => {
    if (!(dt > 0)) return s; dt = min(dt, .1); dtLast = dt; const hn = typeof height === 'function' ? height : null; if (hn !== hf) { hf = hn; settle(); } if (!Number.isFinite(s.x + s.z + s.vx + s.vz + s.yaw + s.yawRate + we + Y + tp + tl)) reset(0, 0, 0); surf(surface); thump = land = 0; if (hf) s.scrape = 0;
    const gu = !!inp.gearUp, gd = !!inp.gearDown; if (gu && !up0) { if (gear < 1 && s.speed > -2) shift(gear < 0 ? (inp.auto === false ? 0 : 1) : 1); else if (gear > 0 && gear < P.n) shift(gear + 1); }
    if (gd && !dn0) { if (gear > 1) { const g = gear - 1; if (s.speed / P.R * P.ratio[g] / RAD < P.redline * 1.03) shift(g); } else if (gear === 1 && s.speed < 2) shift(0); else if (gear === 0 && s.speed < 1.5) shift(-1); } up0 = gu; dn0 = gd;
    const n = Math.ceil(dt * HZ - 1e-6), h = dt / n; for (let i = 0; i < n; i++) sub(h, inp, cos(s.yaw), sin(s.yaw));
    s.rpm = abs(we) / RAD; s.gear = gear > 0 ? gear : gear < 0 ? 'R' : 'N'; s.gearNum = gear; s.throttle = thr; s.brake = brk; s.odo += abs(s.speed) * dt;
    s.pitch = tp; s.roll = tl; const kick = Math.abs(sr[0] - srP) * min(1, abs(s.speed) / 14); srP += (sr[0] - srP) * .4; if (kick > .12) thump = max(thump, min(.8, kick)); // kerbs and edges
    for (let i = 0; i < 4; i++) { s.omega[i] = om[i]; if (abs(s.spin[i]) > 6283.185307179586) s.spin[i] %= Math.PI * 2; s.comp[i] = es[i]; s.susp[i] = clamp(es[i], -P.droop - .02, P.travel + .03); s.tyreT[i] = tT[i]; s.brakeT[i] = bT[i]; }
    if (hf) { s.y = Y + P.off * sin(tp); s.heave = 0; s.air = flying ? airT : 0; s.land = land; if (land > .1) thump = max(thump, land); } else { s.y = 0; s.heave = Y + P.off * sin(tp); }
    s.thump = thump; s.thumpSide = thumpS; const sw = wetN * min(1, abs(s.speed) / 9); s.splash += (sw - s.splash) * (1 - exp(-dt * 12)); s.brush *= exp(-dt * 9);
    return s;
  };
  reset();
  return { s, step, reset, height: () => hf, dt: () => dtLast, P: () => P, setP(p) { P = p; s.redline = p.redline; if (gear > p.n) gear = p.n; }, setAid(n) { aidName = AID[n] ? n : 'normal'; aid = AID[aidName]; }, aid: () => aidName, setRaw(v) { raw = v; }, setSpeed(v, g = 0) { s.vx = sin(s.yaw) * v; s.vz = cos(s.yaw) * v; s.speed = v; for (let i = 0; i < 4; i++) om[i] = v / P.R; if (g) { gear = g; since = 9; } we = max(P.idle * RAD, v / P.R * P.ratio[gear]); } };
}

const ROAD = { grip: 1, rough: .05, type: 'road' }, inp0 = () => ({ steer: 0, throttle: 0, brake: 0, hand: 0, nitro: false, gearUp: false, gearDown: false, auto: true });
function run100(S, tMax, target = 27.7778) { // standing start, full throttle
  const i = inp0(); S.setAid('normal'); S.reset(); S.step(1 / 60, i, ROAD); i.throttle = 1; let t = 0, v = 0; const h = 1 / 120;
  while (t < tMax) { S.step(h, i, ROAD); const w = S.s.speed; t += h; if (w >= target) return t - h * (w - target) / max(1e-6, w - v); v = w; } return 1e3;
}
function latG(S, log) { // steady cornering limit: hold speed, wind the steering on slowly
  const P = S.P(), i = inp0(), v = min(22, P.top * .6); S.reset(); S.setRaw(true); S.setAid('normal'); S.setSpeed(v, 0); let g = P.n; for (; g > 1 && v / P.R * P.ratio[g] / RAD < max(P.idle * 1.8, P.redline * .3); g--); S.setSpeed(v, g); i.auto = false;
  let best = 0, f = 0; for (let t = 0; t < 7; t += 1 / 120) { i.steer = -min(1, t / 6); i.throttle = clamp((v - S.s.speed) * .6 + .1, 0, .6); S.step(1 / 120, i, ROAD); f += ((S.s.ay * cos(S.s.beta) - S.s.ax * sin(S.s.beta)) / G - f) * .03; if (abs(S.s.beta) > .3) break; if (t > 1) best = max(best, f); if (log) log(t, S.s, f); } S.setRaw(false); return best;
}
function brakeRun(S) { const i = inp0(); S.reset(); S.setAid('normal'); S.setSpeed(28.2, max(1, S.P().n - 1)); i.brake = 0; let d = 0; for (let t = 0; t < .02; t += 1 / 240) S.step(1 / 240, i, ROAD); i.brake = 1; let on = false; for (let t = 0; t < 20 && S.s.speed > .3; t += 1 / 240) { S.step(1 / 240, i, ROAD); if (S.s.speed <= 27.7778) on = true; if (on) d += S.s.speed / 240; } return d; }

const CACHE = new Map();
function calibrate(spec, stock) { // finds mu, kb, kx, q on the stock car; the tuned car then uses the same numbers, so tuning shows up as real gains
  const key = JSON.stringify([spec.parts, spec.dims, spec.engine, spec.drive, spec.perf, spec.style, spec.cabin.style, spec.look.spoiler]); if (CACHE.has(key)) return CACHE.get(key);
  const P = build(spec, stock), S = sim(P), want = spec.perf.grip;
  for (let i = 0; i < 3; i++) { const g = latG(S); if (abs(g - want) < .006 * want) break; P.mu *= clamp(want / max(.1, g), .7, 1.4); }
  const dWant = 27.7778 ** 2 / 2 / G / ((spec.cabin.style === 'classic' ? .24 : .30) + .84 * want); if (P.top > 29) for (let i = 0; i < 2; i++) P.kb *= clamp(brakeRun(S) / dWant, .75, 1.35);
  const target = spec.perf.accel;
  if (P.top > 28.3) {
    // traction the quoted time needs, given the weight on the driven wheels
    const ag = 27.7778 / target / G * 1.22, share = P.awd ? 1 : P.driven ? spec.perf.frontWeight - ag * P.h / P.L : 1 - spec.perf.frontWeight + ag * P.h / P.L; P.kx = clamp(ag / max(.25, share) / want, 1.12, 4);
    let lo = .2, hi = 1, tl, t = 0; const cap = target * 1.6 + 4, f = q => { P.q = q; return run100(S, cap); };
    for (let round = 0; round < 6; round++) {
      hi = 1; t = f(hi); while (t > target && hi < 3) { lo = hi; hi *= 1.25; const n = f(hi); if (n > t - .02 && n > target) { t = n; break; } t = n; }
      if (t <= target + .02) break; P.kx *= 1.18; if (round && P.shiftT > .06) P.shiftT *= .72; lo = .2; // not power: grip, or quicker shifts
    }
    for (let i = 0; i < 11; i++) { const q = (lo + hi) / 2; t = f(q); if (abs(t - target) < .025) break; if (t > target) lo = q; else hi = q; }
    P.t100 = t;
  }
  const c = { mu: P.mu / P.grip, kb: P.kb, kx: P.kx, q: P.q, shiftT: P.shiftT, t100: P.t100 }; if (CACHE.size > 40) CACHE.clear(); CACHE.set(key, c); return c;
}

export function createPhysics(spec, custom = {}) {
  const cal = calibrate(spec, { tune: 0, ride: 0, spoiler: spec.look.spoiler });
  const make = c => { const P = build(spec, c); P.mu = P.grip * cal.mu; P.kb = cal.kb; P.kx = cal.kx; P.q = cal.q; P.shiftT = cal.shiftT; return P; };
  let P = make(custom), scratch = null; const S = sim(P), s = S.s;
  // ---- walls and traffic. Call once a frame after step(). Returns { impact 0..1+, scrape 0..1, x, z, nx, nz, car } (reused object); also left in s.impact, s.scrape.
  const hit = { impact: 0, strength: 0, scrape: 0, x: 0, z: 0, nx: 0, nz: 0, car: -1 }, hints = [0, 0, 0, 0, 0], cool = new Map(), A = new Float64Array(8), B = new Float64Array(8); let first = true;
  const push = (px, pz, nx, nz, e, mu, invM2 = 0, ox = 0, oz = 0) => { // impulse at world point p along n (towards the car), against something moving at (ox, oz)
    const sy = sin(s.yaw), cy = cos(s.yaw), cx = s.x + sy * P.off, cz = s.z + cy * P.off, rx = px - cx, rz = pz - cz, r = s.yawRate, vx = s.vx + r * P.off * cy, vz = s.vz - r * P.off * sy;
    const pvx = vx + r * rz - ox, pvz = vz - r * rx - oz, vn = pvx * nx + pvz * nz; if (vn >= 0) return 0;
    const rn = rz * nx - rx * nz, j = -(1 + e) * vn / (1 / P.m + invM2 + rn * rn / P.Iz), tx = -nz, tz = nx, vt = pvx * tx + pvz * tz, rt = rz * tx - rx * tz, jt = clamp(-vt / (1 / P.m + invM2 + rt * rt / P.Iz), -mu * j, mu * j);
    const ix = nx * j + tx * jt, iz = nz * j + tz * jt, nr = r + clamp((rz * ix - rx * iz) / P.Iz, -2.5, 2.5), nvx = vx + ix / P.m, nvz = vz + iz / P.m; s.yawRate = nr; s.vx = nvx - nr * P.off * cy; s.vz = nvz + nr * P.off * sy; push.jx = ix; push.jz = iz; return -vn;
  };
  const corners = (o, x, z, yaw, f, b, w) => { const c = cos(yaw), n = sin(yaw); for (let i = 0; i < 4; i++) { const l = i & 1 ? -w : w, k = i < 2 ? f : b; o[i * 2] = x + l * c + k * n; o[i * 2 + 1] = z - l * n + k * c; } };
  // ---- open world: world.solid(x, z, yaw, halfL, halfW) tests the car's box; n points out of the obstacle, towards the car
  const free = { x: 0, z: 0, yaw: 0, ok: false }, prev = { x: 0, z: 0, ok: false };
  function solids(world) {
    const dt = S.dt(), N = spec.dims.wheelbase / 2 + spec.dims.frontOverhang, mid = N - spec.dims.length / 2, hl = spec.dims.length / 2, hw = P.halfW * .97;
    const at = (x, z, l = 0, f = 0, k = 1) => { const c = cos(s.yaw), n = sin(s.yaw); return world.solid(x + n * (mid + f) + c * l, z + c * (mid + f) - n * l, s.yaw, hl * k, hw * k); };
    if (prev.ok) { // fast cars must not jump through thin things: test along the way
      const mx = s.x - prev.x, mz = s.z - prev.z, d = hypot(mx, mz), n = d < 12 ? Math.ceil(d / .6) : 1;
      for (let i = 1; i < n; i++) { const x = prev.x + mx * i / n, z = prev.z + mz * i / n, q = at(x, z); if (q && !q.soft && q.nx * mx + q.nz * mz < 0) { s.x = x; s.z = z; break; } }
    }
    let q = at(s.x, s.z);
    for (let it = 0; q && it < 4; it++) {
      const nx = q.nx, nz = q.nz, depth = q.depth, soft = q.soft, c = cos(s.yaw), n = sin(s.yaw);
      // where on the car is the contact: ask each quarter of the box
      let ql = 0, qf = 0, qw = 0; for (let i = 0; i < 4; i++) { const l = (i & 1 ? -hw : hw) / 2, f = (i < 2 ? hl : -hl) / 2, a = at(s.x, s.z, l, f, .5); if (a) { const w = a.depth + .02; ql += l * w; qf += f * w; qw += w; } }
      if (qw) { ql *= 2 / qw; qf *= 2 / qw; } else { ql = -hw * clamp((nx * c - nz * n) * 3, -1, 1); qf = -hl * clamp((nx * n + nz * c) * 3, -1, 1); }
      const px = s.x + n * (mid + qf) + c * ql, pz = s.z + c * (mid + qf) - n * ql, sp = hypot(s.vx, s.vz);
      hit.x = px; hit.z = pz; hit.nx = nx; hit.nz = nz;
      if (soft) { // bushes and small posts: drag above walking pace, a nudge towards the side that caught, no push
        const k = clamp(.35 + depth * 1.2, 0, 1), v1 = sp > 3 ? 3 + (sp - 3) * exp(-1.5 * k * dt) : sp, f = sp > 1e-6 ? v1 / sp : 1;
        s.vx *= f; s.vz *= f; s.yawRate += clamp(ql / hw, -1, 1) * min(sp, 25) * .012 * k * dt * 8; s.brush = max(s.brush, clamp(sp / 9, 0, 1)); break;
      }
      const vn = push(px, pz, nx, nz, .22, .18); if (vn > 0) hit.impact = max(hit.impact, vn / 11);
      hit.scrape = max(hit.scrape, clamp(sp / 22, 0, 1) * min(1, depth * 25 + .3));
      s.x += nx * (depth + .003); s.z += nz * (depth + .003); q = at(s.x, s.z);
    }
    if (q && !q.soft) { // wedged: go back to the last clear pose, or else dig outwards until clear
      const nx = q.nx, nz = q.nz;
      if (free.ok && hypot(free.x - s.x, free.z - s.z) < 6) { s.x = free.x; s.z = free.z; s.yaw = free.yaw; s.vx *= .3; s.vz *= .3; s.yawRate *= .3; q = at(s.x, s.z); }
      for (let d = .25; q && !q.soft && d < 60; d *= 1.6) { s.x += q.nx * d; s.z += q.nz * d; s.vx *= .5; s.vz *= .5; q = at(s.x, s.z); }
      const vn = s.vx * nx + s.vz * nz; if (vn < 0) { s.vx -= vn * nx; s.vz -= vn * nz; }
    }
    if (!q || q.soft) { free.x = s.x; free.z = s.z; free.yaw = s.yaw; free.ok = true; }
    prev.x = s.x; prev.z = s.z; prev.ok = true; s.speed = s.vx * sin(s.yaw) + s.vz * cos(s.yaw);
  }
  function collide(track, traffic, world) {
    const open = !!(world?.open && world.solid); if (open) track = null;
    hit.impact = hit.scrape = 0; hit.car = -1; const N = spec.dims.wheelbase / 2 + spec.dims.frontOverhang, Tl = N - spec.dims.length;
    if (track) {
      const c = track.near(s.x, s.z, first ? undefined : hints[4]); hints[4] = c.s; const reach = hypot(P.halfW, max(N, -Tl)) + .1;
      if (abs(c.d) + reach > track.wall) {
        corners(A, s.x, s.z, s.yaw, N, Tl, P.halfW * .97); let worst = 0, wx = 0, wz = 0;
        for (let i = 0; i < 4; i++) {
          const q = track.near(A[i * 2], A[i * 2 + 1], hints[4]), over = abs(q.d) - track.wall; if (over <= 0) continue; const sd = q.d > 0 ? -1 : 1, nx = sd * q.tz, nz = -sd * q.tx, sp = hypot(s.vx, s.vz);
          const vn = push(A[i * 2], A[i * 2 + 1], nx, nz, .22, .16); if (vn > 0) hit.impact = max(hit.impact, vn / 11); hit.scrape = max(hit.scrape, clamp(sp / 22, 0, 1) * min(1, over * 25 + .3)); hit.x = A[i * 2]; hit.z = A[i * 2 + 1]; hit.nx = nx; hit.nz = nz; if (over > worst) { worst = over; wx = nx; wz = nz; }
        }
        if (worst > 0) { s.x += wx * worst; s.z += wz * worst; s.speed = s.vx * sin(s.yaw) + s.vz * cos(s.yaw); }
      } first = false;
    }
    if (traffic?.list) {
      const R0 = hypot(P.halfL, P.halfW), list = traffic.list;
      for (let i = 0; i < list.length; i++) {
        const t = list[i]; if (!t) continue; const rr = R0 + hypot(t.halfL, t.halfW), ex = t.x - s.x, ez = t.z - s.z; if (ex * ex + ez * ez > rr * rr) continue;
        corners(A, s.x, s.z, s.yaw, N, Tl, P.halfW * .97); corners(B, t.x, t.z, t.yaw, t.halfL, -t.halfL, t.halfW);
        let best = 1e9, nx = 0, nz = 0, sep = false; for (let k = 0; k < 4 && !sep; k++) { // separating axes: forward and left of each box
          const y = k < 2 ? s.yaw : t.yaw, ax = k & 1 ? cos(y) : sin(y), az = k & 1 ? -sin(y) : cos(y); let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
          for (let c = 0; c < 4; c++) { const p = A[c * 2] * ax + A[c * 2 + 1] * az, q = B[c * 2] * ax + B[c * 2 + 1] * az; a0 = min(a0, p); a1 = max(a1, p); b0 = min(b0, q); b1 = max(b1, q); }
          const d1 = a1 - b0, d2 = b1 - a0; if (d1 <= 0 || d2 <= 0) sep = true; else if (min(d1, d2) < best) { best = min(d1, d2); const g = d1 < d2 ? -1 : 1; nx = ax * g; nz = az * g; }
        } if (sep) continue;
        // contact point: average of the corners of each box that are inside the other
        let px = 0, pz = 0, n = 0; for (let k = 0; k < 4; k++) { if (inside(A[k * 2], A[k * 2 + 1], t.x, t.z, t.yaw, t.halfL, t.halfW)) { px += A[k * 2]; pz += A[k * 2 + 1]; n++; } if (inside(B[k * 2], B[k * 2 + 1], s.x + sin(s.yaw) * (N + Tl) / 2, s.z + cos(s.yaw) * (N + Tl) / 2, s.yaw, P.halfL, P.halfW)) { px += B[k * 2]; pz += B[k * 2 + 1]; n++; } }
        if (n) { px /= n; pz /= n; } else { px = (s.x + t.x) / 2; pz = (s.z + t.z) / 2; }
        const m2 = 500 * t.halfL * 2 * t.halfW * .85, tvx = sin(t.yaw) * t.speed, tvz = cos(t.yaw) * t.speed, vn = push(px, pz, nx, nz, .25, .3, 1 / m2, tvx, tvz); s.x += nx * (best + .01); s.z += nz * (best + .01);
        if (vn > .2) { hit.impact = max(hit.impact, vn / 11); hit.car = i; hit.x = px; hit.z = pz; hit.nx = nx; hit.nz = nz; traffic.hit?.(i, -push.jx / m2, -push.jz / m2); } else hit.scrape = max(hit.scrape, .3);
        s.speed = s.vx * sin(s.yaw) + s.vz * cos(s.yaw);
      }
    }
    if (open) solids(world);
    hit.strength = s.impact = hit.impact; s.scrape = S.height() ? max(s.scrape, hit.scrape) : hit.scrape; return hit; // on terrain keep a belly scrape from step()
  }
  const inside = (x, z, cx, cz, yaw, hl, hw) => { const ex = x - cx, ez = z - cz, c = cos(yaw), n = sin(yaw); return abs(ex * n + ez * c) <= hl + .02 && abs(ex * c - ez * n) <= hw + .02; };
  const api = {
    s, step: S.step, collide, reset(x, z, yaw, height) { S.reset(x, z, yaw, height); first = true; free.ok = prev.ok = false; }, setCustom(c) { P = make(c || {}); S.setP(P); },
    get assists() { return S.aid(); }, set assists(n) { S.setAid(n); }, setAssists: n => S.setAid(n),
    info: () => ({ ratios: Array.from(P.ratio), topGear: P.tg, launch: { ...cal }, torque: r => P.T(r), upshift: Array.from(P.up), redline: P.redline }),
    _lat: log => latG(sim(P), log),
    bench() { // measured, not looked up
      scratch ??= sim(P); scratch.setP(P); const t100 = P.top > 27.9 ? run100(scratch, 90) : null, brake100 = P.top > 29 ? brakeRun(scratch) : null, lat = latG(scratch), i = inp0(); scratch.setAid('normal'); scratch.reset(); i.throttle = 1; let t = 0, q400 = 0, top = 0, v5 = 0; const o = scratch.s.odo;
      while (t < 400) { scratch.step(1 / 60, i, ROAD); t += 1 / 60; const v = scratch.s.speed; top = max(top, v); if (!q400 && scratch.s.odo - o > 402.3) q400 = t; if ((t % 5) < 1 / 60) { if (q400 && v - v5 < .02 && t > 15) break; v5 = v; } }
      return { t100, top: top * 3.6, q400, brake100, lat };
    },
  };
  return api;
}
// Free function form of the same helper.
export const collide = (physics, track, traffic, world) => physics.collide(track, traffic, world);
