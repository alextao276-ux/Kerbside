// Kerbside Drive: the world. Four maps, each a closed lap on flat ground with everything beside it generated from a seed.
import * as THREE from 'three';
import { clamp, lerp, damp, smooth, U, QUALITY_ } from './world-dep.js';
import { MAPS_DEF, buildTrack } from './world-track.js';
import { makeTextures, W, loadPhotos, worldMat } from './world-mat.js';
import { makeHeight, buildRoad, buildTerrain, buildWater, barrierMaterial, sweep, finishSweep, stations, PROFILES, fbm, mesh } from './world-ground.js';
import { PROTOS, protoGeometry, facadeMaterial } from './world-build.js';
import { PLANTS, loadPlants, plant, varyTrees, plantMaterial, bakeImpostor, setWindUniform } from './world-plants.js';
import { PROPS, propMaterial, propAtlas, signAtlas, parkedFrom } from './world-props.js';
import { EXAMPLES } from './specs.js';
import { loadFleet } from './fleet.js';
import { Scatter } from './world-scatter.js';
import { createTraffic } from './world-traffic.js';
import { layoutMap } from './world-maps.js';
import { loadRelief } from './world-relief.js';
import { createMirror } from './world-mirror.js';
import { createLife } from './world-life.js';

// How far each kind of thing is drawn on "high", and at which distances its detail drops. far 1 = QUALITY.far.
export const DRAW = {
  building: { dist: [170, 1250], cast: 1, near: 150 }, tree: { dist: [48, 95, 950], cast: 2, near: 80 }, bigprop: { dist: [90, 420], cast: 1 }, prop: { dist: [38, 170], cast: 1 }, small: { dist: [70], cast: 1, refl: false, near: 30 }, panel: { dist: [34, 110], cast: 1, refl: false, near: 40 }, ground: { dist: [26, 62], cast: 0, refl: false, near: 20 }, bush: { dist: [40, 130], cast: 1, refl: false, near: 40 }, car: { dist: [34, 150], cast: 1 }, mesa: { dist: [210, 720, 2800], cast: 2, near: 330 }, sign: { dist: [55, 240], cast: 1 }, far: { dist: [55, 620], cast: 1 },
};
export const CLASS = { lampCity: 'far', lampPost: 'far', pier: 'far', gantry: 'far', pole: 'bigprop', railPanel: 'panel', armPost: 'small', fencePost: 'small', stone: 'small', mesaA: 'mesa', mesaB: 'mesa', butte: 'mesa', car0: 'car', car1: 'car', car2: 'car', bill0: 'far', bill1: 'far', bill2: 'far', bill3: 'far', bill4: 'far', pylonMotel: 'far', pylonFuel: 'far', tank: 'far', lighthouse: 'far', boat: 'far', boulderA: 'bigprop', boulderB: 'bigprop', cactusA: 'bigprop', cactusB: 'bigprop', bench: 'prop', bin: 'prop', planter: 'prop', shelter: 'sign', awning: 'sign', blade: 'sign', signal: 'sign', bush: 'bush', oleander: 'bush', sage: 'bush', scrub: 'bush', agave: 'bush', grass: 'ground', meadow: 'ground', drygrass: 'ground', bunch: 'ground' };
export const ONE_LOD = new Set(['railPanel', 'bench', 'bin', 'planter', 'bollard', 'stone']);

export async function createWorld(renderer, scene, { map = 'city', seed = 1, quality = 'high', makeTrafficCar = null } = {}) {
  await loadRelief(map); if (map === 'roam') return (await import('./world-roam.js')).createRoam(renderer, scene, { seed, quality, makeTrafficCar });
  if (!MAPS_DEF[map]) map = 'city';
  const def = MAPS_DEF[map], track = buildTrack(def), L = track.length, H = makeHeight(map, track, def), city = map === 'city', root = new THREE.Group(), ground = new THREE.Group(), breathe = () => new Promise(r => setTimeout(r)); root.name = 'world-' + map; root.add(ground); scene.add(root);
  let Q = QUALITY_(quality); setWindUniform(U.uWind); W.uSeaX.value = map === 'city' ? -1e9 : 1e9;

  // ---- lap features the shaders and the layout both need ----
  const inTun = (s, m = 0) => def.tunnel.some(([a, b]) => s > a - m && s < b + m), streets = [];
  if (city) for (let s = 150; s < L - 80;) { const bent = [-32, -16, 0, 16, 32].some(k => Math.abs(track.at(s + k + L).curve) > 1 / 330), p = track.at(s); if (bent || inTun(s, 60) || Math.abs(p.x - def.deckX) < 40) { s += 8; continue; } const x = { s, len: {} }; const X = p.x, Z = p.z, lx = p.tz, lz = -p.tx; for (const side of [1, -1]) { let q = 0; if (side < 0 && s > def.shore[0] - 30 && s < def.shore[1] + 30) { x.len[side] = 0; continue; } for (q = 20; q < 150; q += 5) { const d = def.wall + q, n = track.near(X + lx * side * d, Z + lz * side * d); if (Math.abs(n.d) < d - 6 && Math.abs(n.d) < 48) break; } x.len[side] = q < 42 ? 0 : q - 6; } if (x.len[1] || x.len[-1]) { streets.push(x); s += 175 + (s * 7 % 60); } else s += 20; }
  const info = { streets, cover: s => { let c = 0; for (const [a, b] of def.tunnel) c = Math.max(c, smooth(a - 4, a + 16, s) * (1 - smooth(b - 16, b + 4, s))); return c; }, cross: s => { let b = 99; for (const x of streets) { let e = s - x.s; if (e > L / 2) e -= L; else if (e < -L / 2) e += L; if (Math.abs(e) < Math.abs(b)) b = e; } return clamp(b, -99, 99); }, quay: s => city && s > def.shore[0] && s < def.shore[1], mask: city ? (x, z) => fbm(x / 90, z / 90) : map === 'alpine' ? (x, z) => smooth(.42, .56, fbm(x / 118 + 11, z / 118)) : (x, z) => fbm(x / 60, z / 60) };
  const inR = (s, a, b) => s > a && s < b; info.lamps = city ? () => true : map === 'coast' ? s => fbm(s / 210, 3) > .43 : map === 'alpine' ? s => inR(s, def.village[0] - 60, def.village[1] + 40) : s => def.stops.some(([a]) => Math.abs(a - s) < 80);

  // ---- textures ----
  const T = makeTextures(renderer), half = quality === 'low' ? .5 : 1, signs = signAtlas(half), props = propAtlas(half), leaves = (await Promise.all([loadPlants(), loadPhotos()]))[0]; await breathe();
  Object.assign(W, {}); W.tNoise.value = T.noise; W.tAsph.value = T.asphalt; W.tTurf.value = T.turf; W.tRock.value = T.rock; W.tBrick.value = T.brick; W.tWater.value = T.water; W.tCaus.value = T.caus; W.uLampG.value.set(0, 0, 0, 0); W.tSigns.value = signs; W.tAtlas.value = props; W.uRockT.value = { city: 0, coast: 0, alpine: 1, desert: 2 }[map]; W.uLampCol.value.set(...(city ? [1, .74, .46] : map === 'coast' ? [1, .70, .38] : [1, .66, .34]));

  // ---- layout, lamps ----
  const lay = layoutMap(map, def, track, H, info, seed); await breathe();
  const lampTex = new THREE.DataTexture(lay.lamps, lay.lampCount, 1, THREE.RGBAFormat, THREE.FloatType); lampTex.needsUpdate = true; W.uLampTex.value = lampTex; W.uLamp.value.set(lay.lampCount, lay.lampGap, 0, L);

  // ---- ground ----
  const roads = buildRoad(map, def, track, H, ground, info), terr = buildTerrain(map, def, track, H, ground, info), cx = (track.bounds.minX + track.bounds.maxX) / 2, cz = (track.bounds.minZ + track.bounds.maxZ) / 2; await breathe();
  const water = buildWater(map, def, terr.water, ground, cx, cz);

  // ---- barriers, in lengths that can be culled ----
  const barM = barrierMaterial(), walls = new THREE.Group(); root.add(walls);
  { const chunk = 240, n = Math.ceil(L / chunk); for (let c = 0; c < n; c++) { const out = { pos: [], nor: [], idx: [], B: [] }, a = c * L / n, b = (c + 1) * L / n; for (const w of lay.bars) { const s0 = Math.max(a, w.a), s1 = Math.min(b, w.b); if (s1 - s0 < .5) continue; sweep(track, PROFILES[w.type], w.side, def.wall, stations(track, s0, s1), out, w.flag || 0); } finishSweep(out, barM, walls); } }
  if (city) buildCity({ def, track, info, H, walls, ground, barM, roads, L });
  if (lay.items && info.poles) { const pts = []; info.poles.forEach((a, i) => { const b = info.poles[(i + 1) % info.poles.length]; if (!a || !b || Math.hypot(a[0] - b[0], a[2] - b[2]) > 75) return; for (const o of [-1, -.45, .45, 1]) { let px, py, pz; for (let k = 0; k <= 10; k++) { const t = k / 10, x = lerp(a[0] + a[3] * o, b[0] + b[3] * o, t), z = lerp(a[2] + a[4] * o, b[2] + b[4] * o, t), y = lerp(a[1], b[1], t) + 9.28 - 1.5 * 4 * t * (1 - t); if (k) pts.push(px, py, pz, x, y, z); px = x; py = y; pz = z; } } }); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x0c0c0d, transparent: true, opacity: .75, depthWrite: false })); l.name = 'wires'; root.add(l); }

  // ---- instanced things ----
  const types = {}, propM = propMaterial(), facM = facadeMaterial(), mats = [propM, facM, barM], geos = [], things = new THREE.Group(); root.add(things); let slot = 0;
  const fleet = makeTrafficCar ? await loadFleet() : null; fleet?.park(lay.items, seed); varyTrees(lay.items);
  for (const name in lay.items) {
    let lods, cls = CLASS[name], mine = fleet && name.startsWith('fleet'); if (mine) { cls = 'car'; lods = fleet.lods(name); } else if (PROTOS[name]) { cls = 'building'; lods = [0, 1].map(l => ({ geo: protoGeometry(name, l), mat: facM })); }
    else if (PLANTS[name]) { const sp = plant(name), gnd = cls === 'ground', pm = plantMaterial(sp, leaves, gnd ? DRAW.ground.dist[1] : 0); mats.push(pm.mat, pm.depth); lods = [0, 1].map(l => ({ geo: sp.make(l), mat: pm.mat, depth: pm.depth })); if (!cls) { cls = 'tree'; lods.push(bakeImpostor(renderer, lods[0].geo, sp, leaves)); mats.push(lods[2].mat); } if (name === 'scrub' || name === 'agave') lods.length = 1; }
    else { const f = PROPS[name]; lods = ONE_LOD.has(name) && name !== 'railPanel' ? [{ geo: f(0), mat: propM }] : (cls === 'mesa' ? [0, 1, 2] : [0, 1]).map(l => ({ geo: f(l), mat: propM })); cls ??= 'small'; if (cls === 'car' && makeTrafficCar) { try { const g = parkedFrom(makeTrafficCar(EXAMPLES[{ car0: 'sedan', car1: 'hatch', car2: 'suv' }[name]], '#ffffff')); if (g) lods[0].geo = g; } catch (e) { console.warn('parked car', e); } } }
    const D = DRAW[cls]; let dist = [...D.dist]; if (cls === 'building') { dist = [140, PROTOS[name].h < 45 && city ? 560 : 1250]; } if (mine) dist = name === 'fleetShade' ? [90] : [20, 62, 190]; if (dist.length > lods.length) dist = dist.slice(-lods.length); if (lods.length > dist.length) lods.length = dist.length;
    const S = new Scatter(name, { lods, dist, cast: D.cast, refl: D.refl ?? true, near: D.near ?? 60 }); for (const [x, y, z, yaw, sx, sy, sz, e, up] of lay.items[name]) S.add(x, y, z, yaw, sx, sy, sz, e, up); S.finish(things); S.slot = slot++; S.lite = ['ground', 'small', 'panel', 'prop', 'bush'].includes(cls) || name === 'fleetShade'; types[name] = S; if (name === 'fleetShade') { mats.push(lods[0].mat); S.cast = 0; for (const o of S.mesh) { o.castShadow = o.receiveShadow = false; o.renderOrder = 1; } } if (!mine || name === 'fleetShade') lods.forEach(l => geos.push(l.geo)); if (slot % 6 === 0) await breathe();
  }
  const scat = Object.values(types), noRefl = scat.filter(s => !s.refl).flatMap(s => s.mesh), probeLite = scat.filter(s => s.lite).flatMap(s => s.mesh);

  // ---- traffic ----
  const traffic = createTraffic(track, def, scene, propM, makeTrafficCar, seed, fleet);
  const vents = []; if (city) for (let s = 40; s < L; s += 95) { if (info.cover(s) > 0 || info.cover((s + 20) % L) > 0) continue; const p = track.at(s), d = (s / 95 | 0) % 2 ? 1.75 : -1.75; vents.push([p.x + p.tz * d, p.z - p.tx * d]); }
  const life = createLife(scene, { steam: vents, leaves: map === 'desert' ? 0 : 130, birds: 27, lampCol: W.uLampCol, leafy: () => tun ? 0 : map === 'alpine' ? .9 : .45, seed: 'life' + seed });
  // Two real lights ride along at the nearest street lamps, for the cars only: world materials ignore point lights and use the analytic lamps.
  const carLamps = [0, 1].map(() => { const l = new THREE.PointLight(W.uLampCol.value, 0, 0, 2); l.position.set(0, 8, 0); root.add(l); return l; });

  // ---- planar reflection about y = 0 ----
  const mirror = createMirror(renderer, scene, { quality: () => Q, need: wet => api.reflections !== false && (wet || (water && api.waterNear)), hide: off => { off(ground); for (const o of noRefl) off(o); for (const c of traffic.list) if ((c.x - v.x) ** 2 + (c.z - v.z) ** 2 > 5600) off(c.g); } }), beforeRender = mirror.render;

  // ---- per frame ----
  const v = { x: 1e9, z: 0, fx: 0, fz: 1, tan: 1 }, dir = new THREE.Vector3(); let frame = 0, hintC = 0, tun = 0;
  function cull(camera, force) {
    camera.getWorldDirection(dir); const e = camera.matrixWorld.elements, l = Math.hypot(dir.x, dir.z) || 1, fx = dir.x / l, fz = dir.z / l, tan = Math.min(4, Math.tan(Math.atan(1 / camera.projectionMatrix.elements[0]) + .2) / Math.max(.25, l)), mv = Math.hypot(e[12] - v.x, e[14] - v.z), turned = fx * v.fx + fz * v.fz;
    const all = force || mv > 60 || turned < .9; if (!all && mv < 4 && turned > .9962 && Math.abs(tan - v.tan) < .05) { if (pend === 0) return; } else pend = 3;
    v.x = e[12]; v.z = e[14]; v.fx = fx; v.fz = fz; v.tan = tan; const k = Q.far / 1600; if (all) { pend = 0; for (const s of scat) s.gather(v, kOf(s, k)); return; } pend--; for (const s of scat) if (s.slot % 3 === pend) s.gather(v, kOf(s, k)); // spread over three frames
  }
  let pend = 0; const kOf = (s, k) => s.dist.at(-1) > 200 ? Math.max(.45, k) : lerp(.6, 1, Math.min(1.25, Q.density)) * 1; 
  const sph = new THREE.Sphere();
  const api = {
    probeLite, track, map, reflections: true, waterNear: !!water,
    start: (() => { const s = def.start, d = def.laneW / 2 * (city ? 3 : 1), p = track.at(s); return { x: p.x + p.tz * d, z: p.z - p.tx * d, yaw: Math.atan2(p.tx, p.tz), s }; })(),
    update(dt, camera, car) {
      W.uT.value = (W.uT.value + dt) % 3600; const night = U.uNight.value; W.uLamp.value.z = damp(W.uLamp.value.z, smooth(.25, .6, night), 3, Math.min(dt, .1)); if (frame < 2) W.uLamp.value.z = smooth(.25, .6, night);
      if (car && Number.isFinite(car.x)) { U.uCarPos.value.set(car.x, 0, car.z); if (Number.isFinite(car.yaw)) U.uCarFwd.value.set(Math.sin(car.yaw), 0, Math.cos(car.yaw)); }
      const e = camera.matrixWorld.elements; camera.updateMatrixWorld(); cull(camera, frame++ < 1); const n = track.near(e[12], e[14], hintC); hintC = n.s; tun = info.cover(n.s) * (Math.abs(n.d) < 10 ? 1 : 0);
      if (water) api.waterNear = !tun;
      if (car) { const s = track.near(car.x, car.z, hintC).s, k0 = Math.floor(s / lay.lampGap - .5); let b = [], z = W.uLamp.value.z; best.length = 0; for (let i = -1; i < 3; i++) { const k = ((k0 + i) % lay.lampCount + lay.lampCount) % lay.lampCount * 4, A = lay.lamps; if (!A[k + 3]) continue; const d = (A[k] - car.x) ** 2 + (A[k + 2] - car.z) ** 2; let j = best.length; best.push(k); D[k] = d; while (j > 0 && D[best[j - 1]] > D[best[j]]) { const t = best[j]; best[j] = best[j - 1]; best[j - 1] = t; j--; } } const d3 = best.length > 2 ? D[best[2]] : 2400; for (let i = 0; i < 2; i++) { const l = carLamps[i], k = best[i]; if (k === undefined || z < .01) { l.intensity = 0; continue; } l.position.set(lay.lamps[k], lay.lamps[k + 1], lay.lamps[k + 2]); l.intensity = 230 * z * lay.lamps[k + 3] * clamp((d3 - D[k]) / (d3 * .5 + 1), 0, 1); } if (info.cover(s) > .2) { carLamps[0].position.set(car.x, 5.2, car.z); carLamps[0].intensity = 40 * info.cover(s); } }
      traffic.update(Math.min(dt, .1), car); life.update(dt, camera, Math.min(1, Q.particles ?? 1));
    },
    beforeRender,
    surface(x, z) { const n = track.near(x, z, sHint); sHint = n.s; const a = Math.abs(n.d), wet = U.uWet.value * (1 - info.cover(n.s)), sn = U.uSnow.value * (1 - info.cover(n.s)); if (a <= def.half) { const off = city ? 0 : smooth(def.half - .5, def.half, a); S.type = sn > .45 ? 'snow' : 'road'; S.grip = lerp((1 - .27 * wet) * (1 - .22 * off), .40, sn); S.rough = .06 + .25 * off + .12 * sn; } else if (city) { S.type = 'kerb'; S.grip = lerp(.92 - .3 * wet, .36, sn); S.rough = .55; } else if (map === 'desert') { S.type = 'sand'; S.grip = .58 - .05 * wet; S.rough = .6; } else { S.type = sn > .45 ? 'snow' : a < def.half + 1.6 ? 'verge' : 'grass'; S.grip = lerp(.66 - .2 * wet, .32, sn); S.rough = .7; } return S; },
    traffic, covered: s => info.cover(s), get tunnel() { return tun; },
    setQuality(q) { Q = QUALITY_(q); if (!Q.refl) mirror.free(); v.x = 1e9; api.setDensity?.(); },
    stats() { const o = { types: {}, tris: 0, calls: 0 }; for (const s of scat) s.mesh.forEach((m, i) => { if (!m.visible) return; const t = m.count * m.userData.tris; o.types[s.name + i] = [m.count, t]; o.tris += t; o.calls++; }); return o; }, layout: lay, info, def, height: H, group: root,
    dispose() { scene.remove(root); traffic.dispose(); life.dispose(); mirror.dispose(); T.dispose(); signs.dispose(); props.dispose(); if (!leaves.userData.keep) leaves.dispose(); lampTex.dispose(); root.traverse(o => { o.geometry?.dispose?.(); if (o.isInstancedMesh) o.dispose(); for (const m of [].concat(o.material || [])) { m.userData.own?.forEach(t => t.dispose()); m.dispose(); } }); geos.forEach(g => g.dispose()); mats.forEach(m => m.dispose()); U.uReflOn.value = 0; U.uRefl.value = null; },
  };
  track.tunnel = (x, z) => { const n = track.near(x, z); return info.cover(n.s) > .5; }; track.cover = s => info.cover(s);
  const S = { grip: 1, rough: 0, type: 'road' }, best = [], D = {}; let sHint = 0; traffic.setDensity(.5);
  return api;
}

// Tunnel, elevated road, quay and side streets.
function buildCity({ def, track, info, H, walls, ground, barM, roads, L }) {
  const B = () => ({ pos: [], nor: [], idx: [], B: [] }), wall = def.wall, arcP = (cx, cy, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
  for (const [a, b] of def.tunnel) {
    // bore: straight walls into a flattened arch; then the outside shell with a rounded portal and a planted roof
    const bore = [[-(wall + .55), .1], [-(wall + .55), 3.4], ...arcP(-(wall - 1.05), 3.9, 1.6, Math.PI, Math.PI / 2 + .25, 6), [-3, 5.86], [0, 5.95], [3, 5.86], ...arcP(wall - 1.05, 3.9, 1.6, Math.PI / 2 - .25, 0, 6), [wall + .55, 3.4], [wall + .55, .1]];
    const shell = [[13.2, -.4], [13.2, 6.9], [13.0, 7.3], [12.6, 7.5], [11.9, 7.5], [11.8, 7.2], [-11.8, 7.2], [-11.9, 7.5], [-12.6, 7.5], [-13.0, 7.3], [-13.2, 6.9], [-13.2, -.4]];
    for (let s = a; s < b - 1; s += (b - a) / 2) { const o = B(), S = stations(track, s, s + (b - a) / 2); sweep(track, { kind: 6, loops: [bore] }, 1, 0, S, o, -1); sweep(track, { kind: 7, loops: [shell] }, 1, 0, S, o, 0); finishSweep(o, barM, walls); }
    // portals: the face between bore and shell
    const o = B(); for (const [s, f] of [[a, -1], [b, 1]]) { const p = track.at(s), top = u => Math.abs(u) > 12.6 ? 7.3 : 7.5, n = 48, base = o.pos.length / 3; const under = u => { const x = Math.abs(u); if (x >= wall + .55) return -.4; for (let i = 1; i < bore.length; i++) { const [x0, y0] = bore[i - 1], [x1, y1] = bore[i]; if (x0 <= -x && x1 >= -x && x1 - x0 > 1e-6) return lerp(y0, y1, (-x - x0) / (x1 - x0)); } return 3.4; }; const us = []; for (let i = 0; i <= n; i++) us.push(lerp(-13.2, 13.2, i / n)); us.push(wall + .5499, wall + .5501, -(wall + .5499), -(wall + .5501)); us.sort((x, y) => x - y); for (const u of us) for (const y of [under(u), top(u)]) { o.pos.push(p.x + p.tz * u + p.tx * f * .02, y, p.z - p.tx * u + p.tz * f * .02); o.nor.push(p.tx * f, 0, p.tz * f); o.B.push(s + u, y, 7, 0); } for (let i = 0; i < us.length - 1; i++) { const k = base + i * 2; o.idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } } finishSweep(o, barM, walls);
  }
  { // elevated road: a straight line dressed up as a track so the sweeper can use it
    const line = { at: s => ({ x: def.deckX, z: s, tx: 0, tz: 1, curve: 0 }) }, prof = [[-7.6, 10.5], [-7.72, 10.4], [-7.75, 9.5], [-7.6, 9.32], [-4.6, 8.9], [-4.0, 8.7], [4.0, 8.7], [4.6, 8.9], [7.6, 9.32], [7.75, 9.5], [7.72, 10.4], [7.6, 10.5], [7.45, 10.5], [7.3, 9.75], [-7.3, 9.75], [-7.45, 10.5], [-7.6, 10.5]];
    for (let z = -1160; z < 660; z += 260) { const o = B(), S = []; for (let q = z; q <= Math.min(660, z + 260) + .1; q += 20) S.push(q); sweep(line, { kind: 1, loops: [prof] }, 1, 0, S, o, 0); finishSweep(o, barM, walls); } }
  { // quay wall with a coping, and wharves closing its ends
    const prof = { kind: 3, loops: [[[-.5, .135], [-.42, .24], [-.3, .27], [.05, .27], [.12, .2], [.12, .05], [.0, -.05], [.12, -4]]] }, [s0, s1] = def.shore; for (let s = s0; s < s1 - 1; s += 160) { const o = B(); sweep(track, prof, -1, 15.55, stations(track, s, Math.min(s1, s + 160)), o, 0); finishSweep(o, barM, walls); }
    for (const [s, f] of [[s0, 1], [s1, -1]]) { const p = track.at(s), X = p.x + p.tx * f * 2, Z = p.z + p.tz * f * 2, tx = p.tx, tz = p.tz, line = { at: q => ({ x: X - tz * (13 + q), z: Z + tx * (13 + q), tx: -tz, tz: tx, curve: 0 }) }, o = B(), S = []; for (let q = 0; q <= 620; q += 20) S.push(q); sweep(line, { kind: 1, loops: [[[-13, -4], [-13, -.1], [-12.9, .12], [-12.7, .2], [12.7, .2], [12.9, .12], [13, -.1], [13, -4]]] }, 1, 0, S, o, 0); finishSweep(o, barM, walls); } }
  { // side streets use the road material: s runs outwards from the junction
    const pos = [], nor = [], R = [], C = [], idx = [], W2 = 5.6; for (const x of info.streets) for (const side of [1, -1]) { const len = x.len[side]; if (!len) continue; const p = track.at(x.s), X = p.x, Z = p.z, tx = p.tx, tz = p.tz, lx = tz * side, lz = -tx * side; for (let q = 0; q <= len - 8; q += 8) { const base = pos.length / 3, D = def.wall + .75 + q; for (const [o, y] of [[-W2 - .2, .10], [-W2, .15], [0, .155], [W2, .15], [W2 + .2, .10]]) { const e = q === 0 ? 0 : 0; pos.push(X + lx * D + tx * o, y, Z + lz * D + tz * o); nor.push(0, 1, 0); R.push(q, clamp(o, -7.3, 7.3), 99, 0); C.push(0, .15, 0, x.s - q); } if (q) for (let i = 0; i < 4; i++) { const a = base - 5 + i, c = base + i; side > 0 ? idx.push(a, a + 1, c, c, a + 1, c + 1) : idx.push(a, c, a + 1, c, c + 1, a + 1); } } }
    const o = new THREE.Mesh(mesh(pos, nor, idx, { aR: [R, 4], aC: [C, 4] }), roads[0].material); o.receiveShadow = true; o.matrixAutoUpdate = false; o.name = 'streets'; ground.add(o); }
}
