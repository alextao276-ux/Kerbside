// Instancing with culling: every object type keeps all its placements in 64 m cells; when the camera has moved or turned enough,
// the visible ones are gathered into one InstancedMesh per detail level. One draw call per level, nothing behind you is drawn.
import * as THREE from 'three';
import { shallow } from './fleet.js';
const CELL = 64;
export class Scatter {
  constructor(name, { lods, dist, cast = 1, refl = true, near = 70, receive = true, castR = 90, caps = [] }) { Object.assign(this, { name, lods, dist, cast, refl, near, receive, castR, caps }); this.m = []; this.e = []; this.cells = new Map(); this.n = 0; }
  // yaw turns local +z towards (sin yaw, cos yaw); up is an optional unit normal to lean to; e is [seed, lap s, style, extra]
  add(x, y, z, yaw, sx, sy, sz, e, up) {
    const c = Math.cos(yaw), s = Math.sin(yaw); let X = [c, 0, -s], Y = [0, 1, 0], Z = [s, 0, c];
    if (up) { Y = up; const d = Z[0] * Y[0] + Z[1] * Y[1] + Z[2] * Y[2]; Z = [Z[0] - d * Y[0], Z[1] - d * Y[1], Z[2] - d * Y[2]]; const l = Math.hypot(...Z); Z = Z.map(v => v / l); X = [Y[1] * Z[2] - Y[2] * Z[1], Y[2] * Z[0] - Y[0] * Z[2], Y[0] * Z[1] - Y[1] * Z[0]]; }
    this.m.push(X[0] * sx, X[1] * sx, X[2] * sx, 0, Y[0] * sy, Y[1] * sy, Y[2] * sy, 0, Z[0] * sz, Z[1] * sz, Z[2] * sz, 0, x, y, z, 1); this.e.push(e[0], e[1] ?? 0, e[2] ?? 0, e[3] ?? 0);
    const k = Math.floor(x / CELL) * 4096 + Math.floor(z / CELL); (this.cells.get(k) || this.cells.set(k, []).get(k)).push(this.n++); return this.n - 1;
  }
  finish(group) {
    this.M = new Float32Array(this.m); this.E = new Float32Array(this.e); this.m = this.e = null; this.list = [...this.cells].map(([k, ids]) => { let x = 0, z = 0; for (const i of ids) { x += this.M[i * 16 + 12]; z += this.M[i * 16 + 14]; } return { x: x / ids.length, z: z / ids.length, ids: Int32Array.from(ids) }; }); this.cells = null;
    this.mesh = !this.n ? [] : this.lods.map((l, i) => { const g = l.geo.userData.share ? shallow(l.geo) : l.geo.index ? l.geo.clone() : l.geo, cap = Math.min(this.n, this.caps[i] || this.n), o = new THREE.InstancedMesh(g, l.mat, cap); const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); g.setAttribute('aI', a); a.setUsage(THREE.DynamicDrawUsage); o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.frustumCulled = false; o.castShadow = i < this.cast; o.receiveShadow = this.receive && i < 2; if (l.depth) o.customDepthMaterial = l.depth; o.count = 0; o.visible = false; o.matrixAutoUpdate = false; o.name = this.name + i; o.userData.aI = a; o.userData.cap = cap; o.userData.tris = (g.index ? g.index.count : g.attributes.position.count) / 3; group.add(o); return o; });
    return this;
  }
  // v: {x, z, fx, fz, tan}: eye, flat view direction, tangent of the widened half-angle; k scales draw distance
  gather(v, k) {
    const M = this.M, E = this.E, L = this.mesh; if (!L.length) return; const nl = L.length, D = this.dist, far = D[nl - 1] * k; for (const o of L) o.count = 0;
    for (const c of this.list) {
      const dx = c.x - v.x, dz = c.z - v.z, d = Math.hypot(dx, dz), R = CELL * .75; if (d - R > far) continue; const al = dx * v.fx + dz * v.fz, sd = Math.abs(dx * v.fz - dz * v.fx); if (d > this.near + R && (al < -R || sd - R * 1.5 > (al + R) * v.tan)) continue; const all = d + R < this.near;
      for (let q = 0; q < c.ids.length; q++) {
        const i = c.ids[q], m = i * 16, x = M[m + 12] - v.x, z = M[m + 14] - v.z, e = Math.sqrt(x * x + z * z); if (e > far) continue; if (!all && e > this.near) { const a = x * v.fx + z * v.fz; if (a < -20 || Math.abs(x * v.fz - z * v.fx) - 24 > (a + 20) * v.tan) continue; }
        let l = 0; while (l < nl - 1 && e > D[l] * k) l++; const o = L[l]; if (o.count >= o.userData.cap) continue; const n = o.count++, A = o.instanceMatrix.array, B = o.userData.aI.array; for (let j = 0; j < 16; j++) A[n * 16 + j] = M[m + j]; B[n * 4] = E[i * 4]; B[n * 4 + 1] = E[i * 4 + 1]; B[n * 4 + 2] = E[i * 4 + 2]; B[n * 4 + 3] = E[i * 4 + 3];
      }
    }
    for (const o of L) { o.visible = o.count > 0; if (o.count) { const a = o.instanceMatrix, b = o.userData.aI; a.clearUpdateRanges(); a.addUpdateRange(0, o.count * 16); a.needsUpdate = true; b.clearUpdateRanges(); b.addUpdateRange(0, o.count * 4); b.needsUpdate = true; } }
  }
}
