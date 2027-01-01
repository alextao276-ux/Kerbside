// Free roam: the island's shape, its road network and one height field that both the ground mesh and the car use.
// Sea in the west and south, a flat harbour city, hills, a lake basin and a mountain with a hairpin pass. x grows east, z grows south.
import { clamp, lerp, smooth } from './shared.js';
import { fbm, noise, ridge } from './world-ground.js';
import { relief } from './world-relief.js';

export const SIZE = 5120, HALF = SIZE / 2, CELL = 4, N = SIZE / CELL + 1, WATER = -1.2;
export const QUAY = { x: -1104, z0: -372, z1: 432 };
// type: half width, traffic speed m/s, traffic lanes each way, kerbs, steepest grade, limit km/h, pavement width
export const TYPES = [
  { half: 7, pace: 14, lanes: [1.75, 5.25], kerb: true, grade: .06, limit: 60, walk: 4.6 },   // 0 avenue
  { half: 5.6, pace: 11.5, lanes: [1.7], kerb: true, grade: .07, limit: 50, walk: 4.2 },      // 1 street with parking
  { half: 4.9, pace: 22, lanes: [1.8], grade: .06, limit: 100 },                               // 2 coast road and main roads
  { half: 3.2, pace: 14, lanes: [1.5], grade: .09, limit: 70 },                                // 3 country lane
  { half: 4.5, pace: 15, lanes: [1.75], grade: .11, limit: 60 },                               // 4 mountain pass
  { half: 4.6, pace: 0, lanes: [], grade: .16, limit: 0 },                                     // 5 dirt
  { half: 17, pace: 0, lanes: [], grade: .01, limit: 0 },                                      // 6 runway
  { half: 46, pace: 0, lanes: [], grade: .01, limit: 0 },                                      // 7 drift pad
  { half: 3.9, pace: 10, lanes: [1.75], kerb: true, grade: .08, limit: 40, walk: 2.2 },        // 8 suburban street
];
// the city grid: 14 streets by 15, an L wrapped round the lake park
const GX = [-1080, -940, -800, -660, -520, -380, -200, -20, 180, 380, 620, 860, 1100, 1340], GZ = [-690, -510, -330, -210, -90, 30, 150, 270, 390, 560, 740, 930, 1130, 1340];
const GXN = ['Quayside Drive', 'Anchor Street', 'Foundry Street', 'Lantern Avenue', 'Mercer Street', 'Orchard Street', 'Bellwether Street', 'Sable Street', 'Tram Street', 'Corvane Avenue', 'Finch Street', 'Exchange Street', 'Halyard Street', 'Eastgate'], GZN = ['Highline Road', 'Mill Street', 'Northgate', 'Ropewalk', 'Canal Street', 'Meridian Avenue', 'Glass Street', 'Tanner Street', 'Copper Street', 'Harbour Avenue', 'Saffron Street', 'Weaver Street', 'Beacon Avenue', 'Southgate'];
const inGrid = (i, j) => i >= 0 && j >= 0 && i < GX.length && j < GZ.length && (GX[i] <= 380 || GZ[j] >= -90), AVX = [0, 3, 9], AVZ = [5, 9, 12];
// name: [x, z, height]
const NODES = {
  B: [-1500, -1300, 0], C: [-1380, -2080, 16], D: [-420, -2200, 24], S: [240, -1520, 118], V: [-800, -1080, 26], G: [-1190, 980, 0], H: [-800, 1760, 0], I: [-180, 2060, 3],
  N: [1400, -620, 10], P1: [-20, 1480, 3], P2: [170, 1600, 4], P3: [330, 1500, 4],
  R1: [1640, 420, 13], R2: [1640, 980, 17], R3: [1700, 1560, 12], T1: [2000, 1000, 22], T2: [2080, 420, 20], J: [480, 2060, 5], J3: [900, 2080, 6], A1: [900, 1956, 6], A2: [900, 1864, 6], A3: [900, 1817, 6], W0: [540, 1800, 6], W1: [1420, 1800, 6], E0: [760, 1910, 6], E1: [1040, 1910, 6], U: [1750, -600, 15],
};
// [from, to, type, name, control points [x, z, radius]]
const EDGES = [
  ['g0_0', 'B', 2, 'Corniche Road', [[-1170, -830, 160], [-1370, -1040, 220]]],
  ['B', 'C', 2, 'Marrow Road', [[-1570, -1540, 260], [-1500, -1850, 240]]],
  ['C', 'D', 2, 'Skerry Road', [[-1160, -2230, 200], [-760, -2130, 220]]],
  ['D', 'S', 4, 'Harrow Pass', [[-190, -2130, 120], [-30, -1950, 60], [255, -1900, 40], [215, -1790, 40], [60, -1755, 34], [110, -1665, 34], [330, -1690, 40], [330, -1590, 50]], 'ramp'],
  ['S', 'g9_0', 4, 'Harrow Pass', [[200, -1440, 60], [190, -1366, 60], [385, -1330, 23], [390, -1268, 23], [90, -1240, 23], [84, -1178, 23], [440, -1150, 23], [446, -1088, 23], [70, -1064, 23], [66, -1002, 23], [440, -970, 24], [452, -900, 30], [385, -820, 50]], 'ramp'],
  ['B', 'V', 3, 'Thornwood Road', [[-1270, -1180, 180], [-1020, -1210, 160]]],
  ['V', 'g6_0', 3, 'Thornwood Road', [[-560, -960, 160], [-330, -1000, 130], [-210, -850, 110]]],
  ['V', 'g3_0', 3, 'Mill Lane', [[-700, -930, 130]]],
  ['g9_0', 'N', 2, 'Willowmere Road', [[600, -790, 200], [1000, -810, 260]]],
  ['N', 'g13_4', 2, 'Willowmere Road', [[1440, -380, 240]]],
  ['g0_8', 'G', 2, 'Strand Road', [[-1120, 520, 140], [-1190, 700, 200]]],
  ['G', 'H', 2, 'Strand Road', [[-1205, 1240, 300], [-1060, 1540, 280]]],
  ['g3_13', 'H', 3, 'Dune Road', [[-670, 1560, 160]]],
  ['H', 'I', 2, 'Strand Road', [[-500, 1985, 300]]],
  ['g6_13', 'I', 2, 'Beacon Road', [[-190, 1700, 260]]],
  ['I', 'J', 2, 'Strand Road', [[130, 2100, 300]]],
  ['g7_13', 'P1', 8, 'Fern Street', []], ['P1', 'P2', 8, 'Fern Street', [[40, 1590, 70]]], ['P2', 'P3', 8, 'Hollow Way', [[290, 1600, 70]]], ['P3', 'g9_13', 8, 'Wren Road', [[375, 1430, 50]]],
  ['g10_13', 'J', 3, 'Gull Lane', [[610, 1560, 140], [470, 1720, 120]]],
  ['g13_7', 'R1', 2, 'Barley Road', [[1480, 300, 160]]], ['g13_10', 'R2', 3, 'Stonebeck Lane', [[1480, 830, 170]]],
  ['R1', 'R2', 2, 'Barley Road', [[1700, 720, 260]]], ['R2', 'R3', 3, 'Threshing Lane', [[1640, 1270, 200]]], ['R2', 'T1', 3, 'Larkfield Lane', [[1820, 1040, 170]]], ['T1', 'T2', 3, 'Larkfield Lane', [[2130, 700, 200]]], ['T2', 'R1', 3, 'Windmill Lane', [[1860, 500, 160]]], ['T2', 'g13_5', 3, 'Quarry Lane', [[2060, 180, 120], [1760, 90, 150], [1540, 34, 160]]], ['R3', 'T1', 3, 'Harvest Lane', [[1860, 1440, 170], [1980, 1220, 160]]],
  ['J', 'J3', 2, 'Gull Road', [[680, 2110, 220]]], ['J3', 'R3', 3, 'Gull Road', [[1300, 2110, 180], [1600, 1960, 140], [1690, 1760, 170]]],
  ['J3', 'A1', 3, 'Field gate', []], ['A2', 'A3', 3, 'Field gate', []], ['W0', 'W1', 6, 'Gull Field runway', []], ['E0', 'E1', 7, 'Gull Field pad', []],
  ['N', 'U', 5, 'Dustbowl track', [[1580, -660, 90]]], ['U', 'U', 5, 'Dustbowl track', [[1775, -760, 60], [1900, -920, 60], [2070, -850, 44], [2010, -660, 34], [2180, -560, 46], [2270, -340, 60], [2090, -210, 50], [1960, -370, 36], [1850, -290, 40], [1745, -430, 60]], 'dirt'],
];
export const PLACES = [
  ['Port Kessel', -300, 150, 'city'], ['Lantern Quay', -1072, 90, 'harbour'], ['Old Exchange', 860, 560, 'city'], ['Southbank', -520, 1130, 'city'], ['Highline', -380, -510, 'city'], ['Willowmere Park', 860, -95, 'lake'], ['Marrow Point', -1545, -1330, 'lighthouse'], ['Thornwood', -640, -1000, 'forest'], ['Harrow Pass', 236, -1512, 'pass'], ['Mount Corvane', 950, -1740, 'peak'],
  ['Fernhollow', 170, 1600, 'suburb'], ['Saltgrass Beach', -1200, 1130, 'beach'], ['Barley Flats', 1900, 1030, 'farm'], ['Stonebeck', 1640, 980, 'village'], ['Dustbowl', 1990, -790, 'dirt'], ['Gull Field', 900, 1905, 'drift'], ['Skerry Cliffs', -960, -2170, 'view'], ['Quarry Lane', 1800, 100, 'view'],
];
const LOOP = ['g0_0', 'B', 'C', 'D', 'S', 'g9_0', 'g9_1', 'g9_2', 'g9_3', 'g9_4', 'g9_5', 'g8_5', 'g7_5', 'g6_5', 'g5_5', 'g4_5', 'g3_5', 'g2_5', 'g1_5', 'g0_5', 'g0_4', 'g0_3', 'g0_2', 'g0_1'];
export const LAKE = [900, -430, 398, 266];

// ---------- the bare land ----------
const COAST = [[-2600, -1640], [-2080, -1560], [-1850, -1610], [-1540, -1628], [-1300, -1556], [-1020, -1426], [-740, -1324], [-480, -1130], [-400, -1108], [470, -1108], [570, -1140], [740, -1238], [980, -1256], [1240, -1262], [1540, -1120], [1760, -866], [1985, -590], [2090, -190], [2190, 200], [2290, 900], [2360, 1500], [2420, 2600]];
const coastX = z => { let i = 1; while (i < COAST.length - 1 && COAST[i][0] < z) i++; const a = COAST[i - 1], b = COAST[i], p = COAST[Math.max(0, i - 2)], q = COAST[Math.min(COAST.length - 1, i + 1)], h = b[0] - a[0], t = clamp((z - a[0]) / h, 0, 1), m0 = (b[1] - p[1]) / (b[0] - p[0] || 1) * h, m1 = (q[1] - a[1]) / (q[0] - a[0] || 1) * h, t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * a[1] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * b[1] + (t3 - t2) * m1; };
// metres inland from the shore (negative at sea)
export function shore(x, z) { const c = coastX(z), sl = (coastX(z + 20) - coastX(z - 20)) / 40, city = smooth(-470, -400, z) * (1 - smooth(450, 560, z)); const n = (fbm(x / 170 + 3, z / 170) - .5) * 70 * (1 - city); const big = (fbm(x / 420 + 8, z / 420 + 3, 3) - .5) * 330, E = 2400 - x + n * 1.1 + Math.min(big, 60), No = z + 2395 + n + Math.min(big * .8, 40), So = 2330 - z + n; const cut = (a, b, r) => a < r && b < r ? r - Math.hypot(r - a, r - b) : Math.min(a, b); return Math.min((x - c) / Math.hypot(1, sl) + n * .45, cut(E, No, 620), cut(E, So, 760), cut((x + 1760) * 1.2, No, 330)); }
const bd = (x, z, a, b, c, d) => Math.hypot(Math.max(a - x, x - b, 0), Math.max(c - z, z - d, 0));
export const cityness = (x, z) => Math.min(bd(x, z, -1180, 442, -752, 1402), bd(x, z, 380, 1402, -146, 1402));
const box = (x, z, x0, x1, z0, z1) => Math.hypot(Math.max(x0 - x, x - x1, 0), Math.max(z0 - z, z - z1, 0));
const lakeU = (x, z) => Math.hypot((x - LAKE[0]) / LAKE[2], (z - LAKE[1]) / LAKE[3]) + (fbm(x / 130 + 5, z / 130) - .5) * .42;
export function baseHeight(x, z) {
  const cd = shore(x, z), cy = cityness(x, z), n = fbm(x / 430 + 2, z / 430 + 7, 4), m = fbm(x / 118 + 9, z / 118, 3) - .5; if (cy <= 0) return cd < 0 ? Math.max(-9, cd * .8) : 0;
  const cliff = (1 - smooth(-900, -620, z)) * smooth(.35, .6, fbm(x / 260 + 1, z / 260 + 8)) + smooth(1500, 2100, x) * .6;
  let y = cd < 0 ? Math.max(-16, cd * lerp(.06, .5, cliff) - 1.2) : lerp(smooth(95, 200, cd) * 2.8 + Math.min(.08, cd * .036 - 1.2), lerp(smooth(0, 26, cd), smooth(88, 150, cd), smooth(-700, -1000, x) * smooth(-1700, -1450, z)) * (9 + 13 * n), cliff);
  const inland = smooth(30, 420, cd) * smooth(0, 420, cy), u = lakeU(x, z), lk = smooth(1.12, 1.75, u);
  const wood = smooth(700, 200, Math.hypot((x + 560) * .75, z + 1080)), farm = smooth(500, 1000, x) * smooth(-150, 250, z);
  y += inland * lk * ((n - .28) * (30 + 46 * wood + 12 * farm) + m * (7 + 12 * wood));
  // the mountain: a ridge line with a saddle where the pass goes over
  const zr = -1690 + 90 * Math.sin(x / 390 + .6) + 60 * (noise(x / 210, 2) - .5), dz = z - zr, w = dz > 0 ? lerp(690, 820, smooth(200, 700, x)) : 640, t = Math.abs(dz) / w;
  if (t < 1.25 && x > -700) { const P = smooth(-640, 60, x) * 120 + smooth(120, 880, x) * 230 - smooth(1000, 1450, x) * 70 - smooth(1500, 2420, x) * 280, r = ridge(x / 520 + 2.2, z / 520 + 5, 7), q = Math.pow(clamp(1 - t / 1.22, 0, 1), lerp(1.12, 1.55, smooth(250, 700, x))), k = smooth(330, 760, x) + .22, gully = (r - .34) * k; y += Math.max(0, P) * q * (1 + gully * 1.25) + q * (1 - q) * 4 * gully * 70 * smooth(0, 200, P) + q * m * 26;
    const up = smooth(430, 760, x); if (up > 0 && q > .03) { const wx = x + (fbm(x / 150 + 4, z / 150, 3) - .5) * 190, wz = z + (fbm(x / 150, z / 150 + 21, 3) - .5) * 190, U = wx * .81 + wz * .59, V = wz * .81 - wx * .59, a = ridge(U / 262 + 7.3, V / 262 + 3.1, 6), b = ridge(V / 74 + 1.7, U / 74 + 8.9, 4); y += up * Math.sqrt(q) * (1 - .35 * q) * ((a - .34) * 260 + (b - .36) * 34); } } // crags, gullies and side ridges, clear of the pass
  // the shoulders of the pass: an even slope for the hairpins to climb, so they need no great banks
  { const pm = 1 - smooth(0, 230, box(x, z, 20, 500, -2060, -900)); if (pm > 0) { const s = z > -1520 ? lerp(120, 12, clamp((z + 1520) / 640, 0, 1)) : lerp(120, 26, clamp((-1520 - z) / 640, 0, 1)); y = lerp(y, s + m * 16, pm * .93); } }
  // quarry-like mounds round the dirt track
  const dt = 1 - smooth(120, 460, Math.hypot((x - 2010) * .8, z + 560)); y += dt * (noise(x / 46, z / 46) * 9 + noise(x / 105 + 4, z / 105) * 12 - 6);
  y = lerp(6, y, smooth(20, 260, box(x, z, 520, 1440, 1770, 1970))); // the airfield is level
  y = lerp(y, -7, (1 - smooth(.86, 1.08, u))); if (u < 1.6 && u > 1.02) y = Math.max(y, .7 * smooth(1.02, 1.16, u));
  if (cd > 0 && u > 1.02) y = Math.max(y, Math.min(.08, cd * .036 - 1.2) + 2.5 * smooth(120, 220, cd) * smooth(90, 200, cy) * smooth(1.25, 1.6, u)); return lerp(cd < 0 ? Math.max(-9, cd * .8) : 0, y, smooth(0, 60, cy));
}
// ---------- roads ----------
function curve(p0, mid, p1) { // rounded corners, then a blur that eases into them
  const P = [p0, ...mid, p1], n = P.length, raw = [[p0[0], p0[1]]];
  for (let i = 1; i < n - 1; i++) { const a = P[i - 1], b = P[i], c = P[i + 1]; let ux = a[0] - b[0], uz = a[1] - b[1], vx = c[0] - b[0], vz = c[1] - b[1]; const ul = Math.hypot(ux, uz), vl = Math.hypot(vx, vz); ux /= ul; uz /= ul; vx /= vl; vz /= vl; const h = Math.acos(clamp(ux * vx + uz * vz, -1, 1)) / 2; if (h > 1.565) { raw.push([b[0], b[1]]); continue; }
    const t = Math.min(b[2] / Math.tan(h), ul * (i === 1 ? .8 : .5), vl * (i === n - 2 ? .8 : .5)), r = t * Math.tan(h); let bx = ux + vx, bz = uz + vz; const bl = Math.hypot(bx, bz), cx = b[0] + bx / bl * r / Math.sin(h), cz = b[1] + bz / bl * r / Math.sin(h), a0 = Math.atan2(b[1] + uz * t - cz, b[0] + ux * t - cx); let da = Math.atan2(b[1] + vz * t - cz, b[0] + vx * t - cx) - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; const k = Math.max(4, Math.ceil(Math.abs(da) * r)); for (let j = 0; j <= k; j++) raw.push([cx + Math.cos(a0 + da * j / k) * r, cz + Math.sin(a0 + da * j / k) * r]); }
  raw.push([p1[0], p1[1]]); return raw;
}
const resample = (p, st) => { const L = [0]; for (let i = 1; i < p.length; i++) L.push(L[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); const T = L.at(-1), n = Math.max(4, Math.round(T / st)), o = []; let j = 0; for (let i = 0; i <= n; i++) { const s = i * T / n; while (j < p.length - 2 && L[j + 1] < s) j++; const f = clamp((s - L[j]) / (L[j + 1] - L[j] || 1), 0, 1); o.push([lerp(p[j][0], p[j + 1][0], f), lerp(p[j][1], p[j + 1][1], f)]); } o.total = T; return o; };
const blur = (p, w, closed) => { const n = p.length; return p.map((q, i) => { const k = closed ? w : Math.min(w, i, n - 1 - i); let x = 0, z = 0; for (let j = -k; j <= k; j++) { const a = p[closed ? (i + j + n - 1) % (n - 1) : i + j]; x += a[0]; z += a[1]; } return [x / (2 * k + 1), z / (2 * k + 1)]; }); };

export function buildNet() {
  const nodes = {}, edges = []; const node = (id, x, z, y) => nodes[id] = { id, x, z, y, arms: [] };
  GX.forEach((x, i) => GZ.forEach((z, j) => { if (inGrid(i, j)) node('g' + i + '_' + j, x, z, 0); })); for (const k in NODES) node(k, ...NODES[k]);
  const defs = []; GX.forEach((x, i) => GZ.forEach((z, j) => { if (!inGrid(i, j)) return; if (inGrid(i + 1, j) && !(j === 4 && i === 4)) defs.push(['g' + i + '_' + j, 'g' + (i + 1) + '_' + j, AVZ.includes(j) ? 0 : 1, GZN[j], []]); if (inGrid(i, j + 1)) defs.push(['g' + i + '_' + j, 'g' + i + '_' + (j + 1), AVX.includes(i) ? 0 : 1, GXN[i], []]); })); defs.push(...EDGES.map(d => [...d.slice(0, 4), [...d[4]], d[5]]));
  { const use = {}; defs.forEach((d, i) => { (use[d[0]] ??= []).push([i, 0]); (use[d[1]] ??= []).push([i, 1]); }); for (const id in use) { if (use[id].length !== 2 || use[id][0][0] === use[id][1][0]) continue; const P = nodes[id], q = use[id].map(([i, end]) => { const d = defs[i], m = d[4]; if (m.length) return end ? m.at(-1) : m[0]; const o = nodes[end ? d[0] : d[1]]; return [o.x, o.z]; }), l = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), tx = (q[1][0] - q[0][0]) / l, tz = (q[1][1] - q[0][1]) / l; P.bend = true; use[id].forEach(([i, end], k) => { const w = k ? 45 : -45, c = [P.x + tx * w, P.z + tz * w, 110], m = defs[i][4]; end ? m.push(c) : m.unshift(c); }); } }
  let total = 0; for (const [a, b, type, name, mid, prof] of defs) { const A = nodes[a], B = nodes[b], closed = a === b; let p = resample(curve([A.x, A.z], mid, [B.x, B.z]), 2); for (let k = 0; k < 3; k++) p = blur(p, mid.length ? 5 : 0, false); p = resample(p, 2); const T = TYPES[type], e = { i: edges.length, A, B, type, T, name, half: T.half, limit: T.limit, prof, closed, n: p.length, len: p.total, step: p.total / (p.length - 1), i0: total, t0: 0, t1: p.total, road: { name, limit: T.limit, type, half: T.half } }; e.p = p; total += p.length; edges.push(e); A.arms.push({ e, end: 0 }); B.arms.push({ e, end: 1 }); }
  const X = new Float32Array(total), Z = new Float32Array(total), TX = new Float32Array(total), TZ = new Float32Array(total), C = new Float32Array(total), Y = new Float32Array(total), G = new Float32Array(total), K = new Float32Array(total), E = new Uint16Array(total);
  for (const e of edges) { const { p, n, i0 } = e; for (let i = 0; i < n; i++) { const a = p[Math.max(0, i - 1)], b = p[Math.min(n - 1, i + 1)], x = b[0] - a[0], z = b[1] - a[1], l = Math.hypot(x, z), k = i0 + i; X[k] = p[i][0]; Z[k] = p[i][1]; TX[k] = x / l; TZ[k] = z / l; E[k] = e.i; } for (let i = 0; i < n; i++) { const a = i0 + Math.max(0, i - 3), b = i0 + Math.min(n - 1, i + 3); C[i0 + i] = Math.asin(clamp(TZ[a] * TX[b] - TX[a] * TZ[b], -1, 1)) / ((b - a) * e.step); } delete e.p; }
  // profiles: follow the smoothed land, never steeper than the type allows, level at the junctions
  for (const e of edges) { const { n, i0, step, T } = e, y0 = e.A.y, y1 = e.B.y, flat = Math.min(16, e.len * .2), run = e.len - 2 * flat; let t = new Float32Array(n);
    if (e.A.id[0] === 'g' && e.B.id[0] === 'g' || T.half > 10) t.fill(y0); else if (e.prof === 'ramp') for (let i = 0; i < n; i++) { const q = clamp((i * step - flat) / run, 0, 1), w = .06, m = 1 / (1 - w); t[i] = lerp(y0, y1, q < w ? m * q * q / (2 * w) : q > 1 - w ? 1 - m * (1 - q) ** 2 / (2 * w) : m * (q - w / 2)); }
    else { for (let i = 0; i < n; i++) t[i] = baseHeight(X[i0 + i], Z[i0 + i]); const g = Math.max(T.grade, Math.abs(y1 - y0) / Math.max(run, 1) * 1.05); const sm = w => { const o = new Float32Array(n); let s = 0, c = 0; for (let i = 0; i < Math.min(w, n); i++) { s += t[i]; c++; } for (let i = 0; i < n; i++) { if (i + w < n) { s += t[i + w]; c++; } if (i - w - 1 >= 0) { s -= t[i - w - 1]; c--; } o[i] = s / c; } t = o; }, cone = k => { for (let i = 0; i < n; i++) { const a = Math.max(0, i * step - flat) * g * k, b = Math.max(0, (n - 1 - i) * step - flat) * g * k; let lo = Math.max(y0 - a, y1 - b), hi = Math.min(y0 + a, y1 + b); if (lo > hi) lo = hi = (lo + hi) / 2; t[i] = clamp(t[i], lo, hi); } };
      const coast = y0 === 0 && y1 === 0 && T.half === 4.9; if (coast) t.fill(0); else { const w = e.type === 5 ? 12 : 22; sm(w); sm(w); for (let k = 0; k < 6; k++) { for (let i = 1; i < n; i++) t[i] = clamp(t[i], t[i - 1] - g * step, t[i - 1] + g * step); for (let i = n - 2; i >= 0; i--) t[i] = clamp(t[i], t[i + 1] - g * step, t[i + 1] + g * step); cone(1); sm(8); } cone(1); sm(4); }
      if (e.prof === 'dirt') for (let i = 0; i < n; i++) { const s = i * step, k = smooth(30, 60, s) * smooth(30, 60, e.len - s), h = q => { const d = (s - q) / 11; return d < -1.6 || d > 1 ? 0 : d < 0 ? smooth(-1.6, 0, d) : 1 - smooth(0, 1, d); }; t[i] += k * (.22 * Math.sin(s / 3.4) * smooth(.5, .7, noise(s / 60, 1)) + 1.5 * (h(330) + h(760) + h(1180)) + .5 * Math.sin(s / 17)); } }
    for (let i = 0; i < n; i++) Y[i0 + i] = t[i];
    for (let q = 0; q < 3; q++) for (let i = 1; i < n - 1; i++) Y[i0 + i] = (Y[i0 + i - 1] + 2 * Y[i0 + i] + Y[i0 + i + 1]) / 4; Y[i0] = y0; Y[i0 + n - 1] = y1;
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); G[i0 + i] = (Y[i0 + b] - Y[i0 + a]) / ((b - a) * step); let c = 0; for (let j = -5; j <= 5; j++) c += C[i0 + clamp(i + j, 0, n - 1)]; const s = i * step, k = smooth(6, 34, s) * smooth(6, 34, e.len - s); K[i0 + i] = T.kerb || T.half > 10 ? 0 : clamp(c / 11 * (e.type === 5 ? 4 : 2.6), -.065, .065) * k * (y0 === 0 && y1 === 0 ? 0 : 1); } }

  // ---- height field: roads pressed into the land ----
  const c16 = 16, n16 = SIZE / c16 + 3, B = new Float32Array(n16 * n16); for (let j = 0; j < n16; j++) for (let i = 0; i < n16; i++) B[j * n16 + i] = baseHeight((i - 1) * c16 - HALF, (j - 1) * c16 - HALF);
  const H = new Float32Array(N * N), WT = [0, 1, 2, 3].map(k => { const t = k / 4, u = 1 - t; return [u * u * u / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6]; }), row = new Float32Array(n16 * 4);
  { const tmp = new Float32Array(N * n16); for (let j = 0; j < n16; j++) for (let i = 0; i < N; i++) { const q = i >> 2, w = WT[i & 3], o = j * n16 + q; tmp[j * N + i] = B[o] * w[0] + B[o + 1] * w[1] + B[o + 2] * w[2] + (q + 3 < n16 ? B[o + 3] : B[o + 2]) * w[3]; } for (let j = 0; j < N; j++) { const q = j >> 2, w = WT[j & 3], a = q * N, b = a + N, c = b + N, d = q + 3 < n16 ? c + N : c; for (let i = 0; i < N; i++) H[j * N + i] = tmp[a + i] * w[0] + tmp[b + i] * w[1] + tmp[c + i] * w[2] + tmp[d + i] * w[3]; } }
  const SY = new Float32Array(N * N), SW = new Float32Array(N * N), DM = new Float32Array(N * N).fill(99);
  for (const e of edges) { const h = e.half, R = h + 46, grid = e.A.id[0] === 'g' && e.B.id[0] === 'g'; for (let i = 0; i < e.n; i += 2) { const k = e.i0 + i, x = X[k], z = Z[k], tx = TX[k], tz = TZ[k], y = Y[k], g = G[k], b = K[k], i0 = Math.max(0, Math.ceil((x - R + HALF) / CELL)), i1 = Math.min(N - 1, Math.floor((x + R + HALF) / CELL)), j0 = Math.max(0, Math.ceil((z - R + HALF) / CELL)), j1 = Math.min(N - 1, Math.floor((z + R + HALF) / CELL));
      for (let j = j0; j <= j1; j++) { const dz = j * CELL - HALF - z; for (let q = i0; q <= i1; q++) { const dx = q * CELL - HALF - x, d2 = dx * dx + dz * dz; if (d2 > R * R) continue; const al = dx * tx + dz * tz, la = dx * tz - dz * tx, o = j * N + q, aa = Math.abs(al), dm = (aa < 2.2 ? Math.abs(la) : Math.sqrt(la * la + (aa - 2) * (aa - 2))) - h; if (dm < DM[o]) DM[o] = dm; let w = 1 / (d2 + 3); w = w * w * w; SW[o] += w; SY[o] += w * (y + g * clamp(al, -6, 6) - b * clamp(la, -h - 4, h + 4)); } } } }
  for (let o = 0; o < N * N; o++) { const x = (o % N) * CELL - HALF, z = ((o / N) | 0) * CELL - HALF, d = DM[o], cy = cityness(x, z); if (d < 46) { const f = SY[o] / SW[o], e = d - 5.5; if (e <= 0) { H[o] = f; continue; } const df = H[o] - f, r = clamp(Math.abs(df) * (df > 0 ? 1.7 : 2.1), 7, 40), k = smooth(0, r, e); H[o] = f + df * k; } if (cy > 30 && H[o] > .6) { const k = smooth(4, 22, d) * smooth(30, 90, cy); H[o] += k * ((noise(x / 21, z / 21) - .5) * 1.1 + (noise(x / 9.5, z / 9.5) - .5) * .45) * (H[o] > 60 ? 2.2 : 1); } }
  if (relief) for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) { const d = relief.at(i * CELL - HALF, j * CELL - HALF); if (d > .05 || d < -.05) H[j * N + i] += d * smooth(14, 40, DM[j * N + i]); }
  const height = (x, z) => {
    if (x > QUAY.x - .6 && x < -1080 && z > QUAY.z0 && z < QUAY.z1) return 0;
    let u = (x + HALF) / CELL, v = (z + HALF) / CELL; u = u < 1 ? 1 : u > N - 3 ? N - 3 : u; v = v < 1 ? 1 : v > N - 3 ? N - 3 : v; const i = u | 0, j = v | 0, t = u - i, s = v - j, t2 = t * t, t3 = t2 * t, s2 = s * s, s3 = s2 * s, a = 1 - 3 * t + 3 * t2 - t3, b = 3 * t3 - 6 * t2 + 4, c = -3 * t3 + 3 * t2 + 3 * t + 1, o = (j - 1) * N + i - 1, o1 = o + N, o2 = o1 + N, o3 = o2 + N;
    return ((H[o] * a + H[o + 1] * b + H[o + 2] * c + H[o + 3] * t3) * (1 - 3 * s + 3 * s2 - s3) + (H[o1] * a + H[o1 + 1] * b + H[o1 + 2] * c + H[o1 + 3] * t3) * (3 * s3 - 6 * s2 + 4) + (H[o2] * a + H[o2 + 1] * b + H[o2 + 2] * c + H[o2 + 3] * t3) * (-3 * s3 + 3 * s2 + 3 * s + 1) + (H[o3] * a + H[o3 + 1] * b + H[o3 + 2] * c + H[o3 + 3] * t3) * s3) / 36;
  };
  const normal = (x, z, out = { x: 0, y: 1, z: 0 }, e = .7) => { const a = height(x - e, z) - height(x + e, z), b = height(x, z - e) - height(x, z + e), l = 1 / Math.sqrt(a * a + b * b + 4 * e * e); out.x = a * l; out.y = 2 * e * l; out.z = b * l; return out; };

  // ---- nearest road: every 8 m cell knows its closest station ----
  const M = SIZE / 8, NI = new Uint16Array(M * M).fill(65535), at8 = v => clamp((v + HALF) / 8 | 0, 0, M - 1), D2 = (k, i, j) => { const e = edges[E[k]], d = Math.hypot(X[k] - (i * 8 + 4 - HALF), Z[k] - (j * 8 + 4 - HALF)); return d - (e.half > 10 ? e.half : 0); };
  for (let k = 0; k < total; k++) { const i = at8(X[k]), j = at8(Z[k]), o = j * M + i; if (NI[o] === 65535 || D2(k, i, j) < D2(NI[o], i, j)) NI[o] = k; }
  const chk = (o, i, j, i2, j2) => { if (i2 < 0 || j2 < 0 || i2 >= M || j2 >= M) return; const k = NI[j2 * M + i2]; if (k === 65535 || k === NI[o]) return; if (NI[o] === 65535 || D2(k, i, j) < D2(NI[o], i, j)) NI[o] = k; };
  for (let pass = 0; pass < 2; pass++) { for (let j = 0; j < M; j++) { for (let i = 0; i < M; i++) { const o = j * M + i; chk(o, i, j, i - 1, j); chk(o, i, j, i, j - 1); chk(o, i, j, i - 1, j - 1); chk(o, i, j, i + 1, j - 1); } for (let i = M - 1; i >= 0; i--) chk(j * M + i, i, j, i + 1, j); } for (let j = M - 1; j >= 0; j--) { for (let i = M - 1; i >= 0; i--) { const o = j * M + i; chk(o, i, j, i + 1, j); chk(o, i, j, i, j + 1); chk(o, i, j, i + 1, j + 1); chk(o, i, j, i - 1, j + 1); } for (let i = 0; i < M; i++) chk(j * M + i, i, j, i - 1, j); } }
  const P0 = { x: 0, z: 0, tx: 0, tz: 1, curve: 0, y: 0 };
  const eAt = (e, s, o = P0) => { let q = clamp(s / e.step, 0, e.n - 1.0001), i = q | 0; const f = q - i, k = e.i0 + i, j = k + 1; o.x = X[k] + (X[j] - X[k]) * f; o.z = Z[k] + (Z[j] - Z[k]) * f; const tx = TX[k] + (TX[j] - TX[k]) * f, tz = TZ[k] + (TZ[j] - TZ[k]) * f, l = 1 / Math.sqrt(tx * tx + tz * tz); o.tx = tx * l; o.tz = tz * l; o.curve = C[k] + (C[j] - C[k]) * f; o.y = Y[k] + (Y[j] - Y[k]) * f; return o; };
  // nearest point on any road: e edge, rs metres along it, d signed offset (+ left of the edge's own direction)
  const R0 = { e: null, rs: 0, d: 0, tx: 0, tz: 1, x: 0, z: 0, curve: 0, over: 0 }, PN = { x: 0, z: 0, tx: 0, tz: 1, curve: 0, y: 0 };
  const nearest = (x, z, o = R0) => {
    let k = NI[at8(z) * M + at8(x)]; const e = edges[E[k]], lo = e.i0, hi = e.i0 + e.n - 1; let b = (X[k] - x) ** 2 + (Z[k] - z) ** 2; for (let dir = -1; dir < 2; dir += 2) { let q = k; for (let m = 0; m < 60; m++) { const w = q + dir; if (w < lo || w > hi) break; const c = (X[w] - x) ** 2 + (Z[w] - z) ** 2; if (c >= b) break; b = c; q = w; } if (q !== k) { k = q; break; } }
    let s = (k - lo) * e.step + (x - X[k]) * TX[k] + (z - Z[k]) * TZ[k]; let p = eAt(e, s, PN); s = clamp(s + ((x - p.x) * p.tx + (z - p.z) * p.tz) * .8, 0, e.len); p = eAt(e, s, PN); o.e = e; o.rs = s; o.x = p.x; o.z = p.z; o.tx = p.tx; o.tz = p.tz; o.curve = p.curve; o.d = (x - p.x) * p.tz - (z - p.z) * p.tx; const al = (x - p.x) * p.tx + (z - p.z) * p.tz; o.over = Math.hypot(o.d, al) - e.half; return o; // over: metres beyond the edge of the road
  };

  // ---- junctions: how far each arm is cut back, and the rounded corners between arms ----
  for (const id in nodes) { const J = nodes[id]; if (!J.arms.length) continue; for (const a of J.arms) { const p = eAt(a.e, a.end ? a.e.len - 7 : 7), q = Math.hypot(p.x - J.x, p.z - J.z); a.ux = (p.x - J.x) / q; a.uz = (p.z - J.z) / q; a.ang = Math.atan2(a.uz, a.ux); a.T = 0; a.h = a.e.half; }
    J.arms.sort((a, b) => a.ang - b.ang); J.y = J.y; const m = J.arms.length; if (m < 2 || J.bend) { for (const a of J.arms) a.through = true; continue; } J.cor = [];
    for (let i = 0; i < m; i++) { const a = J.arms[i], b = J.arms[(i + 1) % m]; let ph = b.ang - a.ang; if (ph <= 0) ph += 2 * Math.PI; const R = a.e.T.kerb && b.e.T.kerb ? 5.5 : 9; let c = null; const na = [-a.uz, a.ux], nb = [b.uz, -b.ux]; // edge of a towards b, edge of b towards a
      if (ph < 2.7) { const det = a.ux * -b.uz + b.ux * a.uz, rx = nb[0] * b.h - na[0] * a.h, rz = nb[1] * b.h - na[1] * a.h, ta = (rx * -b.uz + b.ux * rz) / det, tb = (a.ux * rz - a.uz * rx) / det, t = R / Math.tan(ph / 2); a.T = Math.max(a.T, clamp(ta + t, 3, 34)); b.T = Math.max(b.T, clamp(tb + t, 3, 34)); c = [J.x + na[0] * a.h + a.ux * ta, J.z + na[1] * a.h + a.uz * ta]; } else { a.T = Math.max(a.T, 3); b.T = Math.max(b.T, 3); }
      J.cor.push({ a, b, c }); }
    // the two straightest arms carry on through; others give way
    let best = -.75, th = null; for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) { const a = J.arms[i], b = J.arms[j], c = a.ux * b.ux + a.uz * b.uz + (Math.max(a.e.type, b.e.type) < 3 ? 0 : .1); if (c < best) { best = c; th = [a, b]; } } for (const a of J.arms) a.through = m === 3 && !!th?.includes(a); J.urban = J.arms.every(a => a.e.T.kerb);
    for (const a of J.arms) { a.T = Math.min(a.T, a.e.len * .45); if (a.end) a.e.t1 = a.e.len - a.T; else a.e.t0 = a.T; } }

  // ---- the scenic loop ----
  const raw = [], span = []; LOOP.forEach((id, i) => { const to = LOOP[(i + 1) % LOOP.length], e = edges.find(q => q.A.id === id && q.B.id === to || q.B.id === id && q.A.id === to), rev = e.A.id !== id, n = Math.floor((e.t1 - e.t0) / 2); span.push({ e, rev, i0: raw.length }); for (let j = 0; j <= n; j++) { const p = eAt(e, rev ? e.t1 - j * 2 : e.t0 + j * 2); raw.push([p.x, p.z]); }
    const J = nodes[to], nx = LOOP[(i + 2) % LOOP.length], f = edges.find(q => q.A.id === to && q.B.id === nx || q.B.id === to && q.A.id === nx), P = { ...eAt(e, rev ? e.t0 : e.t1) }, Q = { ...eAt(f, f.A.id === to ? f.t0 : f.t1) }; span.at(-1).i1 = raw.length - 1; const m = Math.max(2, Math.round(Math.hypot(P.x - Q.x, P.z - Q.z) / 2)); for (let j = 1; j < m; j++) { const t = j / m, u = 1 - t; raw.push([u * u * P.x + 2 * u * t * J.x + t * t * Q.x, u * u * P.z + 2 * u * t * J.z + t * t * Q.z]); } });
  const Ln = raw.length, LS = new Float32Array(Ln + 1); for (let i = 0; i < Ln; i++) { const a = raw[i], b = raw[(i + 1) % Ln]; LS[i + 1] = LS[i] + Math.hypot(b[0] - a[0], b[1] - a[1]); } const length = LS[Ln]; for (const sp of span) { sp.e.loop = { rev: sp.rev, s0: LS[sp.i0], s1: LS[sp.i1] }; }
  const LT = raw.map((_, i) => { const a = raw[(i + Ln - 2) % Ln], b = raw[(i + 2) % Ln], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
  const LA = { x: 0, z: 0, tx: 0, tz: 1, curve: 0, y: 0 }, at = s => { s -= Math.floor(s / length) * length; let a = 0, b = Ln; while (b - a > 1) { const m = (a + b) >> 1; if (LS[m] <= s) a = m; else b = m; } const f = (s - LS[a]) / (LS[a + 1] - LS[a] || 1), j = (a + 1) % Ln, p = raw[a], q = raw[j], u = LT[a], v = LT[j]; LA.x = lerp(p[0], q[0], f); LA.z = lerp(p[1], q[1], f); const tx = lerp(u[0], v[0], f), tz = lerp(u[1], v[1], f), l = Math.hypot(tx, tz) || 1; LA.tx = tx / l; LA.tz = tz / l; const w = LT[(a + Ln - 3) % Ln], y = LT[(a + 3) % Ln]; LA.curve = Math.asin(clamp(w[1] * y[0] - w[0] * y[1], -1, 1)) / 12; LA.y = height(LA.x, LA.z); return LA; };
  const NR = { s: 0, d: 0, tx: 0, tz: 1, x: 0, z: 0, road: edges[0].road, half: 7, over: 0, on: false, rs: 0, edge: 0, curve: 0 };
  const near = (x, z, hint) => { const n = nearest(x, z), L = n.e.loop, r = L?.rev ? -1 : 1; NR.on = !!L; NR.s = L ? lerp(L.s0, L.s1, clamp((L.rev ? n.e.t1 - n.rs : n.rs - n.e.t0) / (n.e.t1 - n.e.t0), 0, .99999)) : hint >= 0 ? hint : 0; NR.d = n.d * r; NR.tx = n.tx * r; NR.tz = n.tz * r; NR.x = n.x; NR.z = n.z; NR.curve = n.curve * r; NR.road = n.e.road; NR.half = track.half = n.e.half; NR.over = n.over; NR.rs = n.rs; NR.edge = n.e.i; return NR; };
  const mini = new Float32Array(Math.ceil(Ln / 5) * 2); for (let i = 0, k = 0; i < Ln; i += 5) { mini[k++] = raw[i][0]; mini[k++] = raw[i][1]; }
  const track = { length, half: 7, wall: Infinity, at, near, mini, bounds: { minX: -HALF, maxX: HALF, minZ: -HALF, maxZ: HALF }, tunnel: () => false, cover: () => 0 };
  return { nodes, edges, X, Z, TX, TZ, C, Y, E, H, DM, height, normal, nearest, eAt, track, total };
}
