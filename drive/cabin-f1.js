// The steering wheel of a single-seater: two grips, a carbon plate, and the car's whole dashboard on it.
import { clamp, lerp, smooth } from './shared.js';
import { rows, rrect, T, mul, xf, curve } from './cabin-geo.js';
import { PART } from './cabin-wheel.js';
const { sin, cos, PI, abs, pow } = Math;
const RED = [.62, .012, .016], YEL = [.80, .52, .01], GRN = [.02, .42, .06], BLU = [.012, .10, .55], WHT = [.75, .75, .75], CYA = [.02, .42, .55], PUR = [.28, .03, .45], ORG = [.80, .20, .01];
export function buildF1Wheel(B, spec, wh, sw, sh) {
  B.part = PART.wheel; const R = wh.R, tube = wh.tube, rim = a => { const x = R * sin(a); let y = R * cos(a); if (y < -.128) y = -.128 - (y + .128) * -.0; return [x, y]; };
  // grips: moulded rubber, fatter in the palm, on the same circle the hands already know
  for (const s of [1, -1]) { const P = rows(34, t => { const a = s * lerp(.86, 2.18, t), p = rim(a); return [p[0], p[1], 0]; }); B.tube('skin', P, (t, g) => { const k = tube * (1 + .10 * sin(t * PI)) * pow(sin(PI * clamp(t, .03, .97)), .12); return [k, k * 1.12]; }, 16, { col: 'rim', up: [0, 0, 1] });
    // arms joining each grip to the plate, top and bottom
    B.tube('deco', curve([[s * .100, .070, -.012], [s * .118, .086, -.010], [s * .134, .104, -.002]], 12), () => [.0115, .0125], 12, { col: 'decoTint', up: [0, 0, 1] }); B.tube('deco', curve([[s * .092, -.074, -.012], [s * .116, -.086, -.010], [s * .138, -.098, -.002]], 12), () => [.0115, .0125], 12, { col: 'decoTint', up: [0, 0, 1] });
    B.stitch(rows(40, t => { const a = s * lerp(.95, 2.08, t), p = rim(a), k = 1 - tube * .72 / R; return [p[0] * k, p[1] * k, tube * .86]; }), { n: [0, 0, 1], len: .0050, gap: .0036, w: .0008 }); }
  // plate: waisted, bevelled carbon
  const plate = i => rrect(.232, .176, .034, 9, i).map(([x, y]) => [x * (1 - .10 * smooth(.02, .09, abs(y))), y * (1 + .03 * cos(x * 14)) - .002]); B.puck('deco', plate, [[-.004, -.034], [0, -.030], [0, -.010], [.0016, -.0076], [.0050, -.0068]], { col: 'decoTint' });
  B.puck('gloss', i => rrect(sw + .020, sh + .026, .010, 6, i), [[0, -.009], [0, -.0044], [.0014, -.0030]], { m: T(0, .034, 0), col: 'black' });
  { const w = sw / 2, h = sh / 2, y = .030; B.mesh('cluster', [[-w, y - h, -.0022], [w, y - h, -.0022], [w, y + h, -.0022], [-w, y + h, -.0022]], [0, 1, 2, 0, 2, 3], [[0, 0], [1, 0], [1, 1], [0, 1]], { col: [1, 1, 1], ao: 2 }); }
  // shift lights along the top edge
  for (let i = 0; i < 15; i++) { const x = lerp(-.058, .058, i / 14); B.lathe('gloss', [[.0030, -.001], [.0027, .0014], [0, .0022]], 12, { m: T(x, .0735, -.0030), col: i < 5 ? GRN : i < 10 ? RED : BLU, ao: 2 }); }
  // push buttons in collars
  const btn = (x, y, c, r = .0072) => { const m = T(x, y, -.0066); B.lathe('metal', [[r + .0022, -.002], [r + .0021, .0022], [r + .0008, .0034], [r, .0020]], 24, { m, col: 'satin' }); B.lathe('plastic', [[r - .0002, .0015], [r * .92, .0050], [r * .55, .0060], [0, .0058]], 22, { m, col: c }); };
  for (const [x, y, c] of [[-.094, .058, RED], [-.094, .034, WHT], [-.094, .010, YEL], [.094, .058, GRN], [.094, .034, BLU], [.094, .010, ORG], [-.080, -.066, CYA], [.080, -.066, PUR]]) btn(x, y, c);
  // rotary switches: knurled, with a pointer and a ring of positions
  const dial = (x, y, r, c, turn) => { const m = T(x, y, -.0066); B.lathe('matte', [[r + .0052, -.001], [r + .0050, .0008], [r, .0010]], 32, { m, col: 'black' }); for (let i = 0; i < 12; i++) { const a = lerp(-2.4, 2.4, i / 11); B.slab('gloss', .0011, .0032, .0006, .0004, .0002, { m: mul(m, T(sin(a) * (r + .0030), cos(a) * (r + .0030), .0014)), col: WHT, c: 1 }); } B.lathe('gloss', [[r, .0008], [r * .98, .0105], [r * .86, .0126], [0, .0130]], 48, { m, col: c, knurl: a => .035 * cos(a * 18) }); B.slab('gloss', .0024, r * .9, .0010, .0006, .0003, { m: mul(m, T(sin(turn) * r * .42, cos(turn) * r * .42, .0136)), col: WHT, c: 1 }); };
  dial(0, -.050, .0135, RED, .5); dial(-.044, -.040, .0110, YEL, -.7); dial(.044, -.040, .0110, BLU, .2);
  for (const s of [1, -1]) { const m = mul(T(s * .062, .000 - .012, -.0062)); B.slab('gloss', .020, .0060, .0040, .0028, .0010, { m, col: s > 0 ? GRN : RED, c: 4 }); } // thumb rockers under the screen
  // paddles behind: gears above, clutches below
  for (const s of [1, -1]) { B.part = s > 0 ? PART.padR : PART.padL; B.puck('deco', i => rrect(.062, .082, .016, 6, i), [[0, -.046], [0, -.0432], [.0012, -.0420]], { m: T(s * .104, .030, 0), col: 'decoTint' }); B.part = PART.wheel; B.puck('deco', i => rrect(.052, .034, .012, 6, i), [[0, -.050], [0, -.0472], [.0012, -.0460]], { m: T(s * .098, -.050, 0), col: 'decoTint' }); }
  // quick-release hub and column
  B.lathe('metal', [[.020, -.034], [.024, -.040], [.024, -.050], [.030, -.054], [.030, -.062], [.018, -.066]], 40, { col: 'satin' }); B.lathe('matte', [[.018, -.064], [.017, -.200], [.0, -.200]], 24, { col: 'black' }); B.part = 0;
}
