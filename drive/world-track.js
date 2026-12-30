// Track geometry: a closed, smooth centreline built from straights and arcs, sampled about every metre.
// s = distance along the lap, d = signed distance from the centreline (+ = left). No allocation in at() or near().

// Corner lists: [x, z, radius]. The polygon is filleted, then smoothed, so curvature eases in and out like a real road.
export const MAPS_DEF = {
  city: {
    half: 7.4, wall: 8.15, lanes: 4, laneW: 3.5, lampGap: 16, pace: 17, skirt: 13, water: -1.6,
    pts: [[-770, 410, 75], [-250, 392, 700], [330, 425, 700], [660, 400, 70], [672, 120, 420], [610, -120, 300], [668, -470, 95], [330, -520, 420], [40, -455, 380], [-190, -480, 260], [-452, -440, 60], [-430, -168, 34], [-60, -190, 27], [-52, -128, 27], [-420, -88, 420], [-790, -120, 60]],
    tunnel: [[4215, 4450]], shore: [2440, 3390], deckX: 235, start: 60,
  },
  coast: {
    half: 5.1, wall: 7.1, lanes: 2, laneW: 3.7, lampGap: 38, pace: 21, skirt: 12, water: -5,
    pts: [[-760, 300, 120], [-840, 20, 190], [-660, -260, 170], [-420, -300, 120], [-300, -480, 110], [40, -500, 320], [420, -420, 330], [700, -520, 100], [860, -300, 130], [760, -60, 200], [800, 200, 150], [560, 330, 120], [452, 96, 27], [396, 104, 27], [380, 360, 110], [120, 440, 260], [-150, 330, 230], [-420, 440, 240]],
    tunnel: [], start: 1200,
  },
  alpine: {
    half: 4.9, wall: 7.2, lanes: 2, laneW: 3.6, lampGap: 34, pace: 22, skirt: 12, water: -1.4,
    pts: [[-620, 420, 130], [-760, 150, 160], [-640, -160, 200], [-730, -400, 90], [-500, -520, 140], [-330, -330, 26], [-274, -338, 26], [-250, -560, 95], [60, -590, 340], [420, -500, 330], [640, -560, 100], [760, -300, 180], [600, -80, 160], [700, 190, 150], [520, 400, 140], [250, 330, 160], [120, 60, 27], [62, 66, 27], [40, 380, 120], [-260, 470, 380]],
    tunnel: [], start: 60, lake: [390, -285, 190, 165], village: [2060, 2420],
  },
  desert: {
    half: 5, wall: 8.6, lanes: 2, laneW: 3.7, lampGap: 38, pace: 26, skirt: 12, water: null,
    pts: [[-980, 380, 180], [-1010, -60, 260], [-820, -420, 160], [-420, -470, 420], [-190, -330, 130], [-128, -120, 27], [-70, -126, 27], [-10, -350, 120], [300, -450, 240], [460, -640, 90], [760, -620, 120], [860, -330, 200], [700, -90, 27], [642, -96, 27], [560, -330, 0], [380, -150, 90], [480, 160, 170], [800, 250, 120], [780, 480, 110], [300, 420, 520], [-300, 470, 700]],
    tunnel: [], start: 40, stops: [[330, 1], [1300, -1], [2560, 1], [4780, -1], [5420, 1]],
  },
};

export function buildTrack(def) {
  const P = def.pts.filter(p => p[2] > 0), n = P.length, raw = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n];
    let ux = a[0] - b[0], uz = a[1] - b[1], vx = c[0] - b[0], vz = c[1] - b[1];
    const ul = Math.hypot(ux, uz), vl = Math.hypot(vx, vz); ux /= ul; uz /= ul; vx /= vl; vz /= vl;
    const half = Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz))) / 2, t = Math.min(b[2] / Math.tan(half), ul * .5, vl * .5), r = t * Math.tan(half);
    let bx = ux + vx, bz = uz + vz; const bl = Math.hypot(bx, bz) || 1, cx = b[0] + bx / bl * r / Math.sin(half), cz = b[1] + bz / bl * r / Math.sin(half);
    const a0 = Math.atan2(b[1] + uz * t - cz, b[0] + ux * t - cx); let da = Math.atan2(b[1] + vz * t - cz, b[0] + vx * t - cx) - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const k = Math.max(4, Math.ceil(Math.abs(da) * r / 1.5));
    for (let j = 0; j <= k; j++) raw.push([cx + Math.cos(a0 + da * j / k) * r, cz + Math.sin(a0 + da * j / k) * r]);
  }
  const resample = (pts, count) => {
    const L = [0]; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; L.push(L[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const T = L[pts.length], N = count || Math.round(T), o = []; let j = 0;
    for (let i = 0; i < N; i++) { const s = i * T / N; while (L[j + 1] < s) j++; const f = (s - L[j]) / (L[j + 1] - L[j] || 1), a = pts[j], b = pts[(j + 1) % pts.length]; o.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
    o.total = T; return o;
  };
  let S = resample(raw);
  for (let pass = 0; pass < 3; pass++) { // three box blurs, about a Gaussian: gives clothoid-like corner entries
    const N = S.length, w = 6, o = []; let sx = 0, sz = 0; for (let k = -w; k <= w; k++) { sx += S[(k + N) % N][0]; sz += S[(k + N) % N][1]; }
    for (let i = 0; i < N; i++) { o.push([sx / (2 * w + 1), sz / (2 * w + 1)]); const q = S[(i + w + 1) % N], p = S[(i - w + N) % N]; sx += q[0] - p[0]; sz += q[1] - p[1]; } S = o;
  }
  S = resample(resample(S)); const N = S.length, length = S.total, step = length / N;
  const X = new Float32Array(N), Z = new Float32Array(N), TX = new Float32Array(N), TZ = new Float32Array(N), C = new Float32Array(N);
  for (let i = 0; i < N; i++) { X[i] = S[i][0]; Z[i] = S[i][1]; }
  for (let i = 0; i < N; i++) { const a = (i + N - 2) % N, b = (i + 2) % N, x = X[b] - X[a], z = Z[b] - Z[a], l = Math.hypot(x, z); TX[i] = x / l; TZ[i] = z / l; }
  for (let i = 0; i < N; i++) { const a = (i + N - 5) % N, b = (i + 5) % N; C[i] = Math.asin(Math.max(-1, Math.min(1, TZ[a] * TX[b] - TX[a] * TZ[b]))) / (10 * step); }
  const A = { x: 0, z: 0, tx: 0, tz: 1, curve: 0 }, B = { s: 0, d: 0, tx: 0, tz: 1 };
  const at = s => {
    let q = s / step; q -= Math.floor(q / N) * N; let i = q | 0; if (i >= N) i = 0; const f = q - i, j = i + 1 === N ? 0 : i + 1;
    A.x = X[i] + (X[j] - X[i]) * f; A.z = Z[i] + (Z[j] - Z[i]) * f; const tx = TX[i] + (TX[j] - TX[i]) * f, tz = TZ[i] + (TZ[j] - TZ[i]) * f, l = 1 / Math.sqrt(tx * tx + tz * tz);
    A.tx = tx * l; A.tz = tz * l; A.curve = C[i] + (C[j] - C[i]) * f; return A;
  };
  let bi = 0, bd = 0;
  const scan = (x, z, i0, count, stride) => { for (let k = 0; k < count; k += stride) { let i = i0 + k; i = i < 0 ? i + N : i >= N ? i - N : i; const a = X[i] - x, b = Z[i] - z, q = a * a + b * b; if (q < bd) { bd = q; bi = i; } } };
  const near = (x, z, hint) => {
    bd = Infinity;
    if (hint >= 0) { let i = Math.round(hint / step) % N; bi = i; scan(x, z, i - 40, 81, 4); scan(x, z, bi - 4, 9, 1); if (bd > 900) bd = Infinity; }
    if (bd === Infinity) { scan(x, z, 0, N, 12); scan(x, z, bi - 12, 25, 1); }
    // finish on the smooth curve: slide along the tangent, twice
    let i = bi, tx = TX[i], tz = TZ[i], u = (x - X[i]) * tx + (z - Z[i]) * tz, dd = (x - X[i]) * tz - (z - Z[i]) * tx, k = 1 - C[i] * dd; let s = i * step + u / (k > .3 ? k : .3);
    const p = at(s < 0 ? s + length : s), u2 = (x - p.x) * p.tx + (z - p.z) * p.tz; s += u2 * .7; s = s < 0 ? s + length : s >= length ? s - length : s;
    B.s = s; B.tx = p.tx; B.tz = p.tz; B.d = (x - p.x) * p.tz - (z - p.z) * p.tx; return B;
  };
  const mini = new Float32Array(Math.ceil(N / 10) * 2); for (let i = 0, k = 0; i < N; i += 10) { mini[k++] = X[i]; mini[k++] = Z[i]; }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity; for (let i = 0; i < N; i++) { minX = Math.min(minX, X[i]); maxX = Math.max(maxX, X[i]); minZ = Math.min(minZ, Z[i]); maxZ = Math.max(maxZ, Z[i]); }
  return { length, half: def.half, wall: def.wall, at, near, mini, N, step, X, Z, TX, TZ, C, bounds: { minX, maxX, minZ, maxZ } };
}
