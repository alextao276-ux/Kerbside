// Traffic: cars that keep their lane, slow for bends, hold a gap to whatever is in front (you included), and can be shoved.
import * as THREE from 'three';
import { clamp, lerp, damp, rng, U } from './shared.js';
import { EXAMPLES } from './specs.js';
import { carGeometry } from './world-props.js';
import { W } from './world-mat.js';
import { shadowMaterial } from './body-mats.js';
export function createTraffic(track, def, scene, propMat, make, seed, fleet) {
  const fresh = fleet?.traffic(seed);
  const MAX = 20, r = rng('traffic' + seed), lanes = def.lanes === 4 ? [[1.75, 1], [5.25, 1], [-1.75, -1], [-5.25, -1]] : [[def.laneW / 2, 1], [-def.laneW / 2, -1]], L = track.length, pool = [], list = [], group = new THREE.Group(); scene.add(group); let want = 0, own = [];
  const wrap = s => s < 0 ? s + L : s >= L ? s - L : s, rel = (a, b) => { let d = a - b; if (d > L / 2) d -= L; else if (d < -L / 2) d += L; return d; };
  const kinds = ['sedan', 'hatch', 'suv', 'ute', 'sedan', 'suv', 'hatch', 'classic'], paints = ['#d9dadb', '#0f1012', '#7d8287', '#3d4247', '#a11a1f', '#1c3f78', '#e8e9ea', '#24463a', '#b7bcc0', '#8a5a2a'];
  const stand = i => { const k = i % 3, g = carGeometry(k), m = new THREE.InstancedMesh(g, propMat, 1); m.setMatrixAt(0, new THREE.Matrix4()); g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array([r(), 0, 0, 0]), 4)); m.frustumCulled = false; m.castShadow = true; own.push(g); const o = new THREE.Group(); o.add(m); return o; };
  for (let i = 0; i < MAX; i++) {
    let g = null; try { g = fresh ? fresh(shadowMaterial) : make?.(EXAMPLES[kinds[i % kinds.length]], paints[r() * paints.length | 0]) || null; } catch (e) { console.warn('traffic car', e); } if (!g) g = stand(i);
    const solid = g.children.find(o => o.castShadow) || g, b = new THREE.Box3().setFromObject(solid), hf = g.userData.half, hl = hf?.[0] ?? clamp((b.max.z - b.min.z) / 2 || 2.3, 1.2, 6), hw = hf?.[1] ?? clamp((b.max.x - b.min.x) / 2 || .9, .6, 1.3), h = clamp(b.max.y || 1.5, 1, 4); const zc = Number.isFinite(b.min.z) ? (b.max.z + b.min.z) / 2 : 0;
    g.visible = false; group.add(g); pool.push({ g, own: !!solid.geometry?.attributes.aTr, x: 0, z: 0, yaw: 0, speed: 0, halfL: hl, halfW: hw, h, zc, s: 0, ln: 0, d: 0, dir: 1, keen: .82 + r() * .3, acc: 0, brake: 0, loose: 0, vx: 0, vz: 0, wy: 0, on: false, spin: 0, off: 0 });
  }
  // lamps: small lenses laid over each car's corners, bright enough to bloom
  const lg = new THREE.SphereGeometry(1, 10, 6), lm = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ toneMapped: false }), MAX * 4), mt = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p3 = new THREE.Vector3(), s3 = new THREE.Vector3(), col = new THREE.Color(); lm.frustumCulled = false; lm.count = 0; lm.setColorAt(0, col.set(1, 1, 1)); lm.name = 'trafficLamps'; group.add(lm);
  const put = (c, s, ln) => { c.s = wrap(s); c.ln = ln; [c.d, c.dir] = lanes[ln]; c.off = 0; const p = track.at(c.s); c.x = p.x + p.tz * c.d; c.z = p.z - p.tx * c.d; c.yaw = Math.atan2(p.tx * c.dir, p.tz * c.dir); c.speed = 13; c.loose = 0; c.wy = 0; c.acc = 0; };
  const free = (s, ln, me) => pool.every(o => o === me || !o.on || o.ln !== ln || Math.abs(rel(o.s, s)) > 22);
  const T = { list,
    setDensity(k) { want = Math.round(clamp(k, 0, 1) * MAX); },
    // an impulse in m/s on the car's body: it slides, spins and then drives back to its lane
    hit(i, vx, vz) { const c = list[i]; if (!c) return; const f = Math.sin(c.yaw), g = Math.cos(c.yaw); if (!c.loose) { c.vx = f * c.speed; c.vz = g * c.speed; } c.vx += clamp(vx, -30, 30); c.vz += clamp(vz, -30, 30); const lat = vx * g - vz * f; c.wy = clamp(c.wy + lat * .22 * (r() < .5 ? .7 : 1.1), -3.5, 3.5); c.loose = 1.6; },
    update(dt, car) {
      const ps = car ? track.near(car.x, car.z, T.hint) : null, pS = ps ? ps.s : 0, pD = ps ? ps.d : 99, pv = car ? (car.speed ?? 0) * (ps ? Math.sign(Math.sin(car.yaw || 0) * ps.tx + Math.cos(car.yaw || 0) * ps.tz) || 1 : 1) : 0; T.hint = pS; let on = 0;
      for (const c of pool) if (c.on) { const d = rel(c.s, pS); if (on >= want || d > 520 || d < -300) { if (on >= want || Math.abs(d) > 300) { c.on = false; c.g.visible = false; continue; } } on++; }
      for (const c of pool) { if (on >= want) break; if (c.on) continue; for (let t = 0; t < 4; t++) { const ln = r() * lanes.length | 0, first = !T.started, a = first ? 40 + r() * 440 : r() < .8 ? 330 + r() * 170 : -(170 + r() * 110), s = wrap(pS + a); if (free(s, ln, c)) { put(c, s, ln); c.on = true; c.g.visible = true; on++; break; } } } T.started = true;
      list.length = 0; let k = 0; const night = U.uNight.value, dark = Math.max(night, U.uRain.value * .6, W.cover?.value || 0);
      for (const c of pool) {
        if (!c.on) continue; list.push(c);
        if (c.loose > 0) { // sliding after a knock
          const v = Math.hypot(c.vx, c.vz), dec = Math.min(v, 7.5 * dt); if (v > .01) { c.vx -= c.vx / v * dec; c.vz -= c.vz / v * dec; } c.x += c.vx * dt; c.z += c.vz * dt; c.yaw += c.wy * dt; c.wy = damp(c.wy, 0, 1.6, dt); const n = track.near(c.x, c.z, c.s); c.s = n.s; const lim = track.wall - c.halfW - .05;
          if (Math.abs(n.d) > lim) { const o = Math.sign(n.d) * lim, ex = n.d - o, nx = n.tz, nz = -n.tx; c.x -= nx * ex; c.z -= nz * ex; const vn = c.vx * nx + c.vz * nz; if (vn * o > 0) { c.vx -= nx * vn * 1.35; c.vz -= nz * vn * 1.35; c.wy *= -.5; } }
          c.off = n.d - c.d; if (v < 1.2) c.loose -= dt; c.brake = 1; c.speed = c.vx * Math.sin(c.yaw) + c.vz * Math.cos(c.yaw); if (c.loose <= 0) { c.speed = 0; c.loose = 0; }
        } else {
          const p = track.at(c.s + c.dir * (6 + c.speed * 1.1)), cv = Math.abs(p.curve), vm = Math.min(def.pace * c.keen, Math.sqrt(3.4 / Math.max(cv, 1e-4))) * (1 - .22 * U.uWet.value) * (1 - .4 * U.uSnow.value); let gap = 1e3, lv = 0;
          for (const o of pool) { if (o === c || !o.on) continue; const od = o.d + o.off; if (Math.abs(od - c.d - c.off) > 2.1) continue; const g = rel(o.s, c.s) * c.dir - o.halfL - c.halfL; if (g > -3 && g < gap && rel(o.s, c.s) * c.dir > 0) { gap = Math.max(g, .1); lv = o.dir === c.dir && !o.loose ? o.speed : 0; } }
          if (car && Math.abs(pD - c.d - c.off) < 2.0) { const g = rel(pS, c.s) * c.dir - 2.3 - c.halfL; if (g > -2 && g < gap && rel(pS, c.s) * c.dir > 0) { gap = Math.max(g, .1); lv = Math.max(0, pv * c.dir); } }
          const des = 3 + Math.max(0, c.speed * 1.35 + c.speed * (c.speed - lv) / (2 * Math.sqrt(1.8 * 3))); let a = 1.9 * (1 - Math.pow(c.speed / Math.max(vm, .5), 4) - (gap < 900 ? (des / gap) ** 2 : 0)); a = clamp(a, -8.5, 1.9); c.acc = damp(c.acc, a, 7, dt); c.speed = Math.max(0, c.speed + c.acc * dt); if (gap < 1.2) c.speed = 0; c.brake = damp(c.brake, c.acc < -.7 || c.speed < .3 ? 1 : 0, 14, dt);
          const q0 = track.at(c.s); c.s = wrap(c.s + c.dir * c.speed * dt / Math.max(.4, 1 - q0.curve * (c.d + c.off))); const back = Math.min(1, c.speed / 6); c.off = damp(c.off, 0, .9 * back, dt); const p1 = track.at(c.s), d = c.d + c.off + Math.sin(c.s * .021 + c.keen * 40) * .12; const nx = p1.x + p1.tz * d, nz = p1.z - p1.tx * d; c.x = damp(c.x, nx, 18, dt); c.z = damp(c.z, nz, 18, dt); if (Math.hypot(nx - c.x, nz - c.z) > 6) { c.x = nx; c.z = nz; }
          let yw = Math.atan2(p1.tx * c.dir, p1.tz * c.dir) - Math.sign(c.off) * c.dir * Math.min(.35, Math.abs(c.off) * .22) * back, e = yw - c.yaw; e -= Math.round(e / 6.28318) * 6.28318; c.yaw += e * (1 - Math.exp(-(Math.abs(e) > .3 ? .5 + 1.4 * back : 9) * dt)); if (Math.abs(e) > .5) c.speed = Math.min(c.speed, 3);
        }
        c.spin += c.speed * dt / .33; const g = c.g; g.position.set(c.x - Math.sin(c.yaw) * c.zc, 0, c.z - Math.cos(c.yaw) * c.zc); g.rotation.set(clamp(-c.acc * .004, -.02, .03), c.yaw, 0); const ud = g.userData; ud.spin?.(c.spin); ud.at?.(c.s); ud.lod?.(car ? (c.x - car.x) ** 2 + (c.z - car.z) ** 2 : 0, 1); ud.setLights?.(Math.max(dark, .0), c.brake);
        g.visible = !car || (c.x - car.x) ** 2 + (c.z - car.z) ** 2 < 420 * 420;
        const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw); q.setFromAxisAngle(up, c.yaw);
        if (!ud.ownLights) for (const [sx, end] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { const front = end > 0, lit = front ? (c.own ? 0 : dark) : (c.own ? 0 : dark * .5) + c.brake; if (lit < .05) continue; const lx = sx * c.halfW * .70, lz = end * (c.halfL - .07), y = c.h * (front ? .44 : .56); p3.set(c.x + lx * cy + lz * sy, y, c.z - lx * sy + lz * cy); s3.set(front ? .13 : .16, front ? .055 : .05, .05); mt.compose(p3, q, s3); lm.setMatrixAt(k, mt); front ? col.setRGB(13 * lit, 12.2 * lit, 10.8 * lit) : col.setRGB((1.6 * dark + 5.5 * c.brake), .06 * lit, .035 * lit); lm.setColorAt(k, col); k++; }
      }
      lm.count = k; lm.visible = k > 0; if (k) { lm.instanceMatrix.needsUpdate = true; lm.instanceColor.needsUpdate = true; }
      // the six nearest throw light on the road
      const Tn = W.uTraf.value; for (const v of Tn) v.set(0, -9999, 0, 1); if (car && night > .05) { near6.length = 0; for (const c of list) { const e = (c.x - car.x) ** 2 + (c.z - car.z) ** 2; c.e = e; let i = near6.length; if (i < 6) near6.push(c); else if (near6[5].e > e) { near6[5] = c; i = 5; } else continue; while (i > 0 && near6[i - 1].e > near6[i].e) { const t = near6[i]; near6[i] = near6[i - 1]; near6[i - 1] = t; i--; } } for (let i = 0; i < near6.length; i++) { const c = near6[i]; Tn[i].set(c.x, c.z, Math.sin(c.yaw), Math.cos(c.yaw)); } }
    },
    group, dispose() { scene.remove(group); lg.dispose(); lm.material.dispose(); lm.dispose(); own.forEach(g => g.dispose()); group.traverse(o => { if (o.isMesh && o !== lm && !own.includes(o.geometry)) { o.geometry?.dispose?.(); } }); } };
  const near6 = []; return T;
}
