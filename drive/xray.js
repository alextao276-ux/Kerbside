// X-ray view: the car turns to glass and its working parts show. Springs move with the real suspension travel; arrows and rings are the forces the physics is using this instant.
import * as T from 'three';
import { clamp, lerp } from './shared.js';
import { layout } from './specs.js';
const V3 = (x, y, z) => new T.Vector3(x, y, z);
export function createXray(body, cabin, spec) {
  const L = layout(spec), d = spec.dims, pt = spec.parts, e = spec.engine, root = new T.Group(), frame = new T.Group(), junk = [], swapped = [], hidden = []; root.name = 'xray'; root.add(frame);
  const keep = o => (junk.push(o), o), glow = (c, k = 1, o = {}) => keep(new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(k), transparent: true, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false, ...o })), line = (c, k = 1, a = 1) => keep(new T.LineBasicMaterial({ color: new T.Color(c).multiplyScalar(k), transparent: true, opacity: a, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false }));
  // glassy skin: bright only where it turns away from you
  const holo = keep(new T.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: true, blending: T.AdditiveBlending, uniforms: { uC: { value: new T.Color(.22, .62, .80) }, uK: { value: .55 } },
    vertexShader: 'varying vec3 vN, vP; void main(){ vec4 p=vec4(position,1.); vec3 n=normal;\n#ifdef USE_INSTANCING\np=instanceMatrix*p; n=mat3(instanceMatrix)*n;\n#endif\nvec4 m=modelViewMatrix*p; vP=-m.xyz; vN=normalMatrix*n; gl_Position=projectionMatrix*m; }',
    fragmentShader: 'uniform vec3 uC; uniform float uK; varying vec3 vN, vP; void main(){ float f=1.-abs(dot(normalize(vN),normalize(vP))); gl_FragColor=vec4(uC*(.05+uK*f*f*f),1.); }' })), dim = keep(holo.clone()); dim.uniforms.uK.value = .22; dim.uniforms.uC.value = new T.Color(.20, .50, .68);
  const wire = line('#7fe6ff', .62, .5), wire2 = line('#6fd0ee', .36, .4);
  const edges = (g, a) => keep(new T.EdgesGeometry(g, a)), swap = (o, m) => { swapped.push([o, o.material]); o.material = m; };
  const lines = (parent, geo, mat) => { const l = new T.LineSegments(geo, mat); l.frustumCulled = false; l.renderOrder = 7; l.userData.x = 1; parent.add(l); swapped.push([l]); return l; };
  body.root.traverse(o => { if (!o.isMesh || o.userData.x) return; if (o.material?.isShaderMaterial || o.name === 'xray') { if (!/tyre|rim/.test(o.name)) hidden.push([o, o.visible]); return; } swap(o, o.isInstancedMesh ? dim : holo); });
  for (const [o] of hidden) o.userData.xv = 1;
  for (const o of [...body.sprung.children]) if (o.name === 'paint') lines(body.sprung, edges(o.geometry, 24), wire); else if (o.name === 'glass') lines(body.sprung, edges(o.geometry, 30), wire); else if (o.name === 'trim') lines(body.sprung, edges(o.geometry, 38), wire2);
  cabin?.root.traverse(o => { if (o.isMesh && o.visible && o.geometry && !o.userData.x) { const i = swapped.findIndex(q => q[0] === o); if (i < 0) swap(o, dim); else o.material = dim; } });

  // ---- drivetrain, laid out the way this car carries it
  const mech = new T.Group(); frame.add(mech); const mL = line('#9fe8ff', 1.0, .75), mM = keep(holo.clone()); mM.depthTest = false; mM.uniforms.uK.value = .5; mM.uniforms.uC.value = new T.Color(.40, .66, .80);
  const solid = (g, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new T.Mesh(keep(g), mM); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.renderOrder = 6; const l = new T.LineSegments(edges(g, 30), mL); l.renderOrder = 7; m.add(l); mech.add(m); return m; }, cyl = (r, h, n = 14) => new T.CylinderGeometry(r, r, h, n), rod = (a, b, r) => { const v = b.clone().sub(a), m = solid(cyl(r, v.length(), 8), ...a.clone().add(b).multiplyScalar(.5).toArray()); m.quaternion.setFromUnitVectors(V3(0, 1, 0), v.normalize()); return m; };
  const R = L.wheelR, zf = L.frontAxle, zr = L.rearAxle, wheels = spec.drive.wheels, fl = d.clearance + .06, hub = [L.halfTrack, -L.halfTrack], rearE = spec.perf.frontWeight < .45, diffs = [];
  if (e.type !== 'ice') { const n = 6, bw = d.width * .34, z0 = zf - R - .14, z1 = zr + R + .14; for (let i = 0; i < n; i++) for (const s of [-1, 1]) solid(new T.BoxGeometry(bw * .92, .11, (z0 - z1) / n * .9), s * bw / 2, fl + .06, lerp(z0, z1, (i + .5) / n)); }
  if (e.type === 'ev') { if (wheels !== 'RWD') { solid(cyl(.13, .34), .04, R, zf + .10, 0, 0, Math.PI / 2); diffs.push(zf); } if (wheels !== 'FWD') { solid(cyl(.15, .40), .04, R, zr - .10, 0, 0, Math.PI / 2); diffs.push(zr); } }
  else {
    const mid = spec.style === 'super' || spec.style === 'openwheel' || rearE && spec.style !== 'coupe', aft = rearE && spec.style === 'coupe', cross = wheels === 'FWD' && !mid, n = Math.max(1, e.cyl), bank = e.layout === 'v' || e.layout === 'w' ? .62 : e.layout === 'flat' ? 1.45 : 0, two = bank ? 2 : 1, per = Math.ceil(n / two), bore = clamp(.043 * Math.cbrt(e.litres / n / .5), .03, .062), pitch = bore * 2.35, len = per * pitch + .05, zE = mid ? zr + .28 + len / 2 : aft ? zr - .30 - len / 2 : cross ? zf + .10 : zf + .02 - len * .12, yE = fl + .20, g = new T.Group(); g.position.set(cross ? .10 : 0, yE, zE); if (cross) g.rotation.y = Math.PI / 2; mech.add(g);
    const add = (geo, x, y, z, rz = 0) => { const m = solid(geo, x, y, z, 0, 0, rz); g.add(m); return m; }; add(new T.BoxGeometry(bank > 1 ? .22 : .26, .20, len), 0, -.02, 0); const c0 = cyl(bore, .17, 12), pistons = [];
    if (e.layout === 'rotary') for (let i = 0; i < 2; i++) { const m = add(cyl(.17, .09, 24), 0, .08, (i - .5) * .13); m.rotation.x = Math.PI / 2; }
    else for (let b = 0; b < two; b++) for (let i = 0; i < per && b * per + i < n; i++) { const a = two > 1 ? (b ? -bank : bank) : 0; pistons.push(add(c0, -Math.sin(a) * .20, Math.cos(a) * .20, (i - (per - 1) / 2) * pitch + (b ? pitch * .3 : 0), a)); }
    for (let b = 0; b < two; b++) { const a = two > 1 ? (b ? -bank : bank) : 0; if (e.layout !== 'rotary') add(new T.BoxGeometry(.15, .07, len), -Math.sin(a) * .32, Math.cos(a) * .32, 0, a); }
    if (e.asp !== 'na') for (const s of e.cyl > 5 ? [1, -1] : [1]) { const m = add(new T.TorusGeometry(.065, .032, 8, 16), s * .26, .06, len * .28); m.rotation.y = Math.PI / 2; }
    const zG = cross ? zE : mid || aft ? (mid ? zr - .16 : zr + .18) : zE - len / 2 - .30; if (cross) solid(new T.BoxGeometry(.30, .26, .26), -.30, yE - .04, zE); else { const m = solid(new T.CylinderGeometry(.11, .16, .52, 12), 0, yE - .02, zG); m.rotation.x = mid ? -Math.PI / 2 : Math.PI / 2; }
    if (wheels !== 'RWD') { diffs.push(zf); if (!cross) solid(new T.BoxGeometry(.2, .16, .2), .0, R * .9, zf); if (mid || aft) rod(V3(0, fl + .1, zG), V3(0, R * .9, zf), .03); }
    if (wheels !== 'FWD') { diffs.push(zr); if (!mid && !aft) { solid(new T.SphereGeometry(.14, 12, 8), 0, R * .95, zr); rod(V3(0, yE - .04, zG - .26), V3(0, R * .95, zr + .14), .036); } else solid(new T.SphereGeometry(.13, 12, 8), 0, R * .95, zr); }
    else if (wheels === 'AWD') diffs.push(zr);
    const xs = spec.look.exhausts > 1 ? [1, -1] : [1]; for (const s of xs) if (!aft) rod(V3(s * .14, fl + .03, mid ? zr - .1 : zE - len * .3), V3(s * d.width * .24, fl + .06, L.tailZ + .12), .028);
  }
  // ---- wheels: shafts, springs, dampers, arrows, grip rings, readouts
  const coil = (() => { const p = []; for (let i = 0; i <= 150; i++) { const a = i / 150 * Math.PI * 2 * 6.5; p.push(V3(Math.cos(a) * .058, i / 150, Math.sin(a) * .058)); } return keep(new T.TubeGeometry(new T.CatmullRomCurve3(p), 190, .0115, 5)); })();
  const mCoil = [0, 1, 2, 3].map(() => glow('#ffa21f', 2.6)), mUp = glow('#ffffff', 1.5), mPush = glow('#ff4326', 1.9), mRing = line('#35e0c8', 1.1, .8), mLim = glow('#35e0c8', .10, { side: T.DoubleSide }), shaft = keep(new T.CylinderGeometry(.015, .015, 1, 8).translate(0, .5, 0)), head = keep(new T.ConeGeometry(.046, .12, 12).translate(0, .05, 0)), circle = keep(new T.BufferGeometry().setFromPoints(Array.from({ length: 65 }, (_, i) => V3(Math.cos(i / 32 * Math.PI), 0, Math.sin(i / 32 * Math.PI))))), disc = keep(new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2)), damper = keep(cyl(.026, 1, 10).translate(0, .5, 0));
  const arrow = m => { const g = new T.Group(), a = new T.Mesh(shaft, m), b = new T.Mesh(head, m); a.renderOrder = b.renderOrder = 12; g.add(a, b); g.userData = { a, b }; frame.add(g); return g; }, setA = (g, len) => { g.visible = len > .03; g.userData.a.scale.y = Math.max(.001, len - .08); g.userData.b.position.y = Math.max(0, len - .08); };
  const label = () => { const c = document.createElement('canvas'); c.width = 256; c.height = 112; const t = keep(new T.CanvasTexture(c)), m = keep(new T.SpriteMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })), s = new T.Sprite(m); s.scale.set(.60, .262, 1); s.renderOrder = 20; frame.add(s); return { s, c, t, x: c.getContext('2d'), w: '' }; };
  const W = [0, 1, 2, 3].map(i => { const s = i & 1 ? -1 : 1, z = i < 2 ? zf : zr, g = new T.Mesh(coil, mCoil[i]), q = new T.Mesh(damper, mM); g.renderOrder = 11; q.renderOrder = 6; frame.add(g, q); const ring = new T.Line(circle, mRing), fill = new T.Mesh(disc, mLim), ax = diffs.includes(z) ? rod(V3(0, R * .95, z), V3(s * L.halfTrack, R, z), .02) : null; ring.renderOrder = 10; fill.renderOrder = 9; frame.add(ring, fill); return { s, z, g, q, ax, ring, fill, up: arrow(mUp), push: arrow(mPush), lab: label() }; });
  // the wheel edges turn with the wheels
  const rim = body.root.children.find(o => o.isInstancedMesh && o.geometry.index && o.material === dim && o !== body.root), rims = body.root.children.filter(o => o.isInstancedMesh && o.visible); void rim;
  { const g = rims.slice(0, 2).map(o => edges(o.geometry, 34)); body.wheels.forEach((w, i) => { const h = new T.Group(); h.rotation.y = i % 2 ? Math.PI : 0; h.userData.x = 1; w.add(h); swapped.push([h]); for (const q of g) { const l = new T.LineSegments(q, wire2); l.frustumCulled = false; l.renderOrder = 7; h.add(l); } }); }
  body.root.add(root); const hide = v => { for (const [o] of hidden) o.visible = !v && o.userData.vis !== false; }; hide(true);
  const up = V3(0, 1, 0), v = V3(0, 0, 0), sm = Array.from({ length: 4 }, () => [0, 0, 0, 1]), cold = new T.Color('#ffa21f'), hot = new T.Color('#ff3b1a'), KN = 1 / Math.max(5200, spec.perf.kg * 9.81 * .42); let tick = 0;
  return {
    root,
    update(dt, s) {
      hide(true); tick += dt; const k = 1 - Math.exp(-dt * 22), draw = tick > .12; if (draw) tick = 0;
      for (let i = 0; i < 4; i++) {
        const w = W[i], f = i < 2, x = w.s * L.halfTrack, y = s.susp[i], m = sm[i]; m[0] += (s.nz[i] - m[0]) * k; m[1] += (s.fx[i] - m[1]) * k; m[2] += (s.fy[i] - m[2]) * k; m[3] += (s.mu[i] - m[3]) * k;
        const top = R + .46 + (d.height > 1.6 ? .10 : 0), bot = R + .05 + y, len = Math.max(.08, top - bot), sx = x - w.s * (L.tyreW / 2 + .10); w.g.position.set(sx, bot, w.z); w.g.scale.set(1, len, 1); w.q.position.set(sx, R - .06 + y, w.z); w.q.scale.set(1, len * .8, 1); mCoil[i].color.copy(cold).lerp(hot, clamp(s.comp[i] / .06, 0, 1)).multiplyScalar(2.6);
        const cy = y + .012; w.up.position.set(x, cy, w.z); setA(w.up, m[0] * KN); const F = Math.hypot(m[1], m[2]); w.push.position.set(x, cy, w.z); if (F > 1) w.push.quaternion.setFromUnitVectors(up, v.set(m[2] / F, 0, m[1] / F)); setA(w.push, F * KN);
        const r = Math.max(.05, m[3] * KN); w.ring.position.set(x, cy, w.z); w.ring.scale.set(r, 1, r); w.fill.position.copy(w.ring.position); w.fill.scale.copy(w.ring.scale);
        const l = w.lab; l.s.position.set(x + w.s * .42, R * 2 + .34 + y, w.z + (f ? .20 : -.20)); if (draw) { const a = Math.round(s.nz[i] / 9.81 / 5) * 5, tt = Math.round(s.tyreT[i]), bt = Math.round(s.brakeT[i] / 5) * 5, key = a + '|' + tt + '|' + bt; if (key !== l.w) { l.w = key; const c = l.x; c.clearRect(0, 0, 256, 112); c.fillStyle = '#04141ccc'; c.beginPath(); c.roundRect(2, 2, 252, 108, 14); c.fill(); c.font = '700 46px "Barlow Condensed",sans-serif'; c.textAlign = 'center'; c.fillStyle = '#fff'; c.fillText(a + ' kg', 128, 48); c.font = '600 31px "Barlow Condensed",sans-serif'; c.fillStyle = tt > 105 ? '#ff7a4a' : tt < 45 ? '#8fc4ff' : '#8ff0d6'; c.fillText('Tyre ' + tt + '°', 66, 92); c.fillStyle = bt > 500 ? '#ff7a4a' : '#cfe9f2'; c.fillText('Disc ' + bt + '°', 190, 92); l.t.needsUpdate = true; } }
      }
    },
    dispose() { root.removeFromParent(); for (const [o, m] of swapped) if (m) o.material = m; else o.removeFromParent(); for (const [o, was] of hidden) o.visible = was; for (const o of junk) o.dispose?.(); },
  };
}
