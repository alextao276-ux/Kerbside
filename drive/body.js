// The car's exterior. createBody: the player's car; createTrafficCar: the same generator, cheap; bodyFromGLB: a user's own model behind the same interface.
import * as THREE from 'three';
import { clamp, damp, disposeTree, lerp, markCar, patch, U } from './shared.js';
import { cleanSpec, defaultCustom, layout } from './specs.js';
import { createShape, archetype, plainShape } from './body-shape.js';
import { buildHalf, bakeLines, bakeNormals } from './body-parts.js';
import { Stream } from './body-build.js';
import { CH, paintMaterial, setPaint, trimMaterial, glassMaterial, tyreMaterial, blurMaterial, shadowMaterial, glowMaterial, flameMaterial, plateTexture } from './body-mats.js';
import { createFormula } from './body-f1.js';
import { tyreGeometry, rimGeometry, caliperGeometry, blurGeometry } from './body-wheels.js';

const DETAIL = { low: { loops: 104, around: 44, detail: 1 }, medium: { loops: 124, around: 52, detail: 1 }, high: { loops: 150, around: 66, detail: 2 }, ultra: { loops: 176, around: 76, detail: 2 } };
const vec = a => new THREE.Vector3(...a);

// Any car must build: try its own profile, then the body type's ordinary one at the same real size.
export async function createBody(rawSpec, custom, opts) {
  if (rawSpec?.style === 'openwheel') try { return await createFormula(rawSpec, custom, opts); } catch (e) { console.warn('single-seater rejected', e); }
  const s = archetype(cleanSpec(rawSpec));
  try { return await buildBody(s, custom, opts); } catch (e) { console.warn('profile rejected, using the plain one', e?.message); }
  try { return await buildBody(plainShape(s), custom, opts); } catch (e) { console.warn('plain profile rejected', e?.message); const t = plainShape(s); t.dims.length = Math.min(t.dims.length, 5.4); t.dims.wheelbase = Math.min(t.dims.wheelbase, 3.2); t.dims.frontOverhang = Math.min(t.dims.frontOverhang, .95); t.dims.tyre = Math.min(t.dims.tyre, .8); return buildBody(t, custom, opts); }
}
async function buildBody(rawSpec, custom, { quality = 'high' } = {}) {
  const spec = cleanSpec(rawSpec); let cur = { ...defaultCustom(spec), ...custom }; const q = DETAIL[quality] || DETAIL.high;
  const S = createShape(spec), l = S.l; await 0;
  const root = new THREE.Group(); root.name = 'car'; const shell = new THREE.Group(); shell.name = 'sprung'; root.add(shell);
  const shared = { uCh: { value: new Float32Array(12) }, uTintRim: { value: new THREE.Color() }, uTintCal: { value: new THREE.Color() }, uTintPaint: { value: new THREE.Color() }, uLampC: { value: new THREE.Color(1, .95, .87) }, uSmoke: { value: new THREE.Vector3() } };
  const mats = { paint: null, trim: trimMaterial(shared), glass: glassMaterial(shared), tyre: tyreMaterial(), blur: blurMaterial(), flame: flameMaterial() };
  const lineTex = new THREE.DataTexture(new Uint8Array(2), 1, 1, THREE.RGFormat); lineTex.needsUpdate = true; mats.paint = paintMaterial(lineTex);
  const mesh = (g, m, parent = shell, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = cast; o.frustumCulled = false; parent.add(o); return o; };
  const parts = {}, anchors = { exhausts: [], heads: [], tails: [] }; let plateMat, shapeKey = '';

  function buildShell() {
    const b = buildHalf(S, cur, q); shapeKey = cur.spoiler;
    const baked = bakeLines(b, quality === 'low' ? 1024 : 2048, quality === 'low' ? 512 : 1024), t = new THREE.DataTexture(baked.data, baked.w, baked.h, THREE.RGFormat); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; mats.paint.userData.u.uLines.value.dispose(); mats.paint.userData.u.uLines.value = t;
    { const nb = bakeNormals(b, ...(quality === 'low' ? [512, 256] : quality === 'medium' ? [640, 320] : [768, 384])), nt = new THREE.DataTexture(nb.data, nb.w, nb.h, THREE.RGBAFormat, THREE.HalfFloatType); nt.minFilter = THREE.LinearMipmapLinearFilter; nt.magFilter = THREE.LinearFilter; nt.generateMipmaps = true; nt.anisotropy = 4; nt.needsUpdate = true; const pu = mats.paint.userData.u; pu.uSkinN.value?.dispose(); pu.uSkinN.value = nt; pu.uSkinOn.value = 1; }
    const geo = { paint: b.paint.mirrored().join(b.soloP).geometry(), trim: b.trim.mirrored().join(b.solo).geometry(), glass: b.glass.mirrored().geometry() };
    for (const k in geo) { if (parts[k]) { parts[k].geometry.dispose(); parts[k].geometry = geo[k]; } else { parts[k] = mesh(geo[k], mats[k], shell, k !== 'glass'); parts[k].name = k; } }
    parts.glass.renderOrder = 5; parts.glass.receiveShadow = false;
    if (!parts.wipers) parts.wipers = b.wipers.map(({ s, o, ax }) => { const g = s.geometry(); g.translate(-o[0], -o[1], -o[2]); const m = mesh(g, mats.trim); m.position.set(...o); m.userData.ax = vec(ax); return m; });
    for (const k in anchors) anchors[k].length = 0; for (const k in b.anchors) anchors[k].push(...b.anchors[k].map(vec));
    if (!anchors.exhausts.length) for (const s of [1, -1]) anchors.exhausts.push(vec([s * S.W2 * .5, S.under(S.zT + .05) + .09, S.faceZ(S.W2 * .5, S.under(S.zT + .05) + .09, false)]));
    if (!parts.plates) { // both number plates in one draw
      const p = [], n = [], uv = [], ix = []; for (const { y, z, tilt, front } of b.plates) { const s = front ? 1 : -1, k = p.length / 3, sy = Math.sin(clamp(tilt * s, -.5, .5)), cy = Math.cos(tilt); for (const [a, c, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) { p.push(a * s * .186, y + c * .047 * cy, z - s * c * .047 * sy); n.push(0, sy * s * 0 + .05, s); uv.push(u, v); } ix.push(k, k + 1, k + 2, k, k + 2, k + 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); plateMat = markCar(new THREE.MeshStandardMaterial({ roughness: .4, metalness: .1, polygonOffset: true, polygonOffsetFactor: -1 })); parts.plates = mesh(g, plateMat, shell, false); parts.plates.receiveShadow = true; }
    S.sideY = [S.y0 + .13, S.y0 + .24];
  }
  buildShell();

  // ---- wheels: four instances each of tyre, rim and caliper
  const R = l.wheelR, tw = l.tyreW, hub = S.halfTyreOut - tw / 2, pos = [[hub, zf()], [-hub, zf()], [hub, zr()], [-hub, zr()]]; function zf() { return S.zf; } function zr() { return S.zr; }
  const wheels = pos.map(([x, z], i) => { const g = new THREE.Group(); g.name = ['FL', 'FR', 'RL', 'RR'][i]; g.rotation.order = 'YXZ'; g.position.set(x, R, z); root.add(g); return g; });
  const inst = (g, m, n = 4, cast = true) => { const o = new THREE.InstancedMesh(g, m, n); o.castShadow = cast; o.receiveShadow = cast; o.frustumCulled = false; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); root.add(o); return o; };
  let rims, calF, calR, blur, tyres, rimKey = '';
  function buildWheels() {
    rimKey = cur.rim; const rr = R * spec.look.rimSize, rim = rimGeometry(cur.rim, R, tw, rr, { classic: S.classic, lod: 1, own: cur.rim === 'own' ? spec.look.wheel : null }); for (const o of [rims, blur, calF, calR]) if (o) { root.remove(o); o.geometry.dispose(); o.dispose?.(); }
    tyres ??= inst(tyreGeometry(R, tw, rr), mats.tyre); rims = inst(rim.geometry(), mats.trim); blur = inst(blurGeometry(rim, rr), mats.blur, 4, false); blur.renderOrder = 2; blur.visible = false;
    calF = inst(caliperGeometry(rim.disc, true).geometry(), mats.trim, 4); calR = null;
  }
  buildWheels();

  // ---- road-level planes and nitro flames
  const half = new THREE.Vector2(S.W2 - .02, S.L / 2 - .04), zc = (S.zN + S.zT) / 2, plane = new THREE.PlaneGeometry(S.W2 * 2 + 2.4, S.L + 2.4).rotateX(-Math.PI / 2).translate(0, 0, zc);
  const shadow = mesh(plane, shadowMaterial(half, zc, new THREE.Vector4(hub, S.zf, S.zr, tw)), root, false); shadow.position.y = .006; shadow.renderOrder = 1;
  const glow = mesh(plane, glowMaterial(half, zc), root, false); glow.position.y = .009; glow.renderOrder = 2;
  const flames = mesh(flameGeo(anchors.exhausts), mats.flame, shell, false); flames.renderOrder = 6; flames.visible = false;
  function flameGeo(ex) {
    const p = [], n = [], f = [], t = [], N = 18, G = 12; ex.forEach((o, e) => { for (const [ly, len, r0, r1] of [[0, .95, .040, .062], [1, .50, .024, .022]]) { const b = p.length / 3; for (let i = 0; i <= N; i++) { const s = i / N, r = (lerp(r0, r1, Math.sin(Math.min(1, s * 1.6) * Math.PI / 2)) * (ly ? 1 + .35 * Math.cos(s * 31 - .6) * Math.exp(-s * 2) : 1)) * Math.pow(1 - s, .55); for (let j = 0; j <= G; j++) { const a = j / G * Math.PI * 2; p.push(o.x + Math.cos(a) * r, o.y + Math.sin(a) * r, o.z - .01 - s * len); n.push(Math.cos(a), Math.sin(a), 0); f.push(ly, s, e * 1.7 + ly); } } for (let i = 0; i < N; i++) for (let j = 0; j < G; j++) { const a = b + i * (G + 1) + j, c = a + G + 1; t.push(a, c, c + 1, a, c + 1, a + 1); } } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('aF', new THREE.Float32BufferAttribute(f, 3)); g.setIndex(t); return g;
  }

  const st = { brake: 0, head: 0, rev: 0, nitro: 0, t: 0, ride: 0, cockpit: false, il: 0, ir: 0, wipe: 0 }, mA = new THREE.Matrix4(), mB = new THREE.Matrix4(), flip = new THREE.Matrix4().makeRotationY(Math.PI), rideNow = () => (cur.ride || 0) * (cur.ride < 0 ? .035 : .06);
  const body = {
    root, wheels, anchors, spec, sprung: shell, shape: S, rideHeight: 0,
    update(dt, s = {}) {
      st.t += dt; const u = shared.uCh.value, v = Math.abs(s.speed || 0);
      st.brake = damp(st.brake, s.brake > .02 ? 1 : 0, 24, dt); st.head = damp(st.head, s.head || 0, 9, dt); st.rev = damp(st.rev, s.reverse ? 1 : 0, 18, dt); st.nitro = damp(st.nitro, s.nitro || 0, s.nitro > st.nitro ? 14 : 8, dt);
      const on = st.t * 1.42 % 1 < .52 ? 1 : 0, ind = s.indicator || 0; st.il = damp(st.il, ind < 0 ? on : 0, 22, dt); st.ir = damp(st.ir, ind > 0 ? on : 0, 22, dt);
      u[CH.head] = st.head * 3.2; u[CH.drl] = .75 + st.head * .9; u[CH.tail] = .10 + st.head * 1.5 + st.brake * 1.7; u[CH.brake] = .02 + st.brake * 2.4; u[CH.reverse] = st.rev; u[CH.indL] = st.il; u[CH.indR] = st.ir;
      mats.paint.userData.u.uSpeed.value = clamp(v / 25, 0, 1);
      body.rideHeight = shell.position.y = damp(shell.position.y, rideNow(), 6, dt);
      const spin = clamp((v / R - 22) / 45, 0, 1); mats.blur.userData.u.uBlur.value = spin * .9; blur.visible = spin > .01 && !st.cockpit;
      for (let i = 0; i < 4; i++) {
        const g = wheels[i], w = s.spin?.[i] || 0; g.position.y = R + (s.susp?.[i] || 0); g.rotation.y = i < 2 ? s.steer || 0 : 0; g.rotation.x = 0; g.updateMatrix(); mA.copy(g.matrix); if (i % 2) mA.multiply(flip);
        calF.setMatrixAt(i, i > 1 ? mA.multiply(i % 2 ? rearCalR : rearCal) : mA); if (i > 1) { mA.copy(g.matrix); if (i % 2) mA.multiply(flip); }
        g.rotation.x = w % (Math.PI * 2); g.updateMatrix(); mB.copy(g.matrix); if (i % 2) mB.multiply(flip); tyres.setMatrixAt(i, mB); rims.setMatrixAt(i, mB); blur.setMatrixAt(i, mA);
      }
      for (const o of [tyres, rims, calF, blur]) o.instanceMatrix.needsUpdate = true;
      if ((s.rain || 0) > .04 || st.wipe > 0) { st.wipe += dt * lerp(.62, 1.15, clamp(s.rain || 0, 0, 1)); if (st.wipe >= 1) st.wipe = (s.rain || 0) > .04 ? st.wipe - 1 : 0; const a = 1.42 * (.5 - .5 * Math.cos(st.wipe * Math.PI * 2)); for (const w of parts.wipers) w.quaternion.setFromAxisAngle(w.userData.ax, a); }
      mats.flame.uniforms.uN.value = st.nitro; flames.visible = st.nitro > .02 && !st.cockpit;
      
    },
    setCustom(c) {
      const prev = cur; cur = { ...cur, ...c }; if (cur.spoiler !== shapeKey) buildShell(); if (cur.rim !== rimKey) buildWheels();
      setPaint(mats.paint, cur, S.sideY); shared.uTintPaint.value.set(cur.mirror || cur.paint); shared.uLampC.value.set(cur.lampTint || '#fff1dc'); shared.uSmoke.value.set(+cur.lampSmoke || 0, +cur.tailSmoke || 0, 0); mats.paint.userData.u.uRoofX.value = S.classic || S.boxTail && S.box > .7 ? 9 : S.halfRoof - .055; mats.paint.userData.u.uReg.value.set(l.cowl.z, Math.max(l.beltY + .16, Math.min(l.roofFront.y, l.roofRear.y) - .10), l.cowl.y + .12, spec.dims.length); shared.uTintRim.value.set(cur.rimColor); shared.uTintCal.value.set(cur.caliper); mats.blur.color.set(cur.rimColor); mats.glass.userData.u.uTint.value = clamp(+cur.tint || 0, 0, 1);
      glow.visible = cur.glow === 'on'; glow.material.uniforms.uCol.value.set(cur.glowColor); glow.material.uniforms.uK.value = lerp(1.1, 2.2, U.uNight.value); mats.flame.uniforms.uCol.value.set(cur.nitroColor);
      if (!plateMat.map || prev.plate !== cur.plate) { plateMat.map?.dispose(); plateMat.map = plateTexture(cur.plate); plateMat.needsUpdate = true; }
    },
    setCockpit(on) { st.cockpit = !!on; mats.glass.userData.u.uInside.value = on ? 1 : 0; for (const o of [rims, calF, parts.plates, ...parts.wipers]) o.visible = !on; glow.visible = cur.glow === 'on'; if (on) blur.visible = flames.visible = false; },
    dispose() { root.removeFromParent(); for (const o of [tyres, rims, calF, blur]) o.dispose(); mats.paint.userData.u.uLines.value.dispose(); mats.paint.userData.u.uSkinN.value?.dispose(); const keep = mats.tyre.normalMap; mats.tyre.normalMap = null; disposeTree(root); for (const k in mats) mats[k].dispose(); mats.tyre.normalMap = keep; },
  };
  const rearCal = new THREE.Matrix4().makeScale(1, 1, -1), rearCalR = rearCal; // rear calipers sit ahead of the axle
  body.setCustom({}); shell.position.y = rideNow(); body.update(0, {});
  body.stats = () => { let t = 0, d = 0; root.traverse(o => { if (o.isMesh && o.visible) { const n = (o.geometry.index?.count || o.geometry.attributes.position.count) / 3; t += n * (o.isInstancedMesh ? o.count : 1); d++; } }); const p = {}; for (const k of ['paint', 'trim', 'glass']) p[k] = parts[k].geometry.index.count / 3; p.rim = rims.geometry.index.count / 3; p.tyre = tyres.geometry.index.count / 3; p.cal = calF.geometry.index.count / 3; return { triangles: t | 0, draws: d, ...p }; };
  return body;
}

// ---- traffic: same shape generator, coarse mesh, one merged vertex-coloured mesh. Geometry is cached per spec, so a street of cars shares a few buffers.
const trafficCache = new Map(); let trafficMat;
export function createTrafficCar(rawSpec, color) {
  rawSpec = archetype(rawSpec);
  const spec = cleanSpec(rawSpec), paint = new THREE.Color(color || spec.look.paint), key = JSON.stringify([spec.style, spec.dims, spec.profile, spec.look.lamps, spec.look.tails, spec.look.grille, spec.look.boxy, spec.look.flare, spec.look.doors]);
  let c = trafficCache.get(key);
  if (!c) {
    const S = createShape(spec, { simple: true }), b = buildHalf(S, { spoiler: 'none' }, { loops: 28, around: 12, detail: 0 }), pos = [], nor = [], col = [], mat = [], idx = [];
    const push = (s, f) => { s.orient(); const o = pos.length / 3; for (let i = 0; i < s.count; i++) { pos.push(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]); nor.push(s.n[i * 3], s.n[i * 3 + 1], s.n[i * 3 + 2]); const [r, g, bl, rough, tint, ch] = f(i, s); col.push(r, g, bl); mat.push(rough, tint, ch); } for (let i = 0; i < s.t.length; i += 3) { const [a, c2, e] = [s.t[i], s.t[i + 1], s.t[i + 2]]; if (s.n[a * 3 + 1] + s.n[c2 * 3 + 1] + s.n[e * 3 + 1] < -2.1 && s.p[a * 3 + 1] < .36) continue; idx.push(a + o, c2 + o, e + o); } };
    push(b.paint.mirrored(), (i, s) => { const a = s.a.aAo[i]; return [a, a, a, .28, 1, 0]; });
    push(b.trim.mirrored(), (i, s) => { const a = s.a.color, q = Math.max(.25, s.a.aPat[i * 2 + 1]); return [a[i * 3] * q, a[i * 3 + 1] * q, a[i * 3 + 2] * q, clamp(s.a.aMat[i * 4], .08, 1), 0, s.a.aMat[i * 4 + 2] === CH.head ? 1 : s.a.aMat[i * 4 + 2] === CH.tail ? 2 : 0]; });
    push(b.glass.mirrored(), (i, s) => { const k = s.a.aGl[i * 4]; return k > 2.5 ? [.35, .01, .012, .15, 0, 2] : k > 1.5 ? [.55, .58, .62, .08, 0, 1] : [.018, .022, .026, .04, 0, 0]; });
    // wheels: tyre, face and hub with a few painted spokes
    const w = new Stream('trim'), l = S.l, R = l.wheelR, tw = l.tyreW, rr = R * spec.look.rimSize, hub = S.halfTyreOut - tw / 2; for (const z of [S.zf, S.zr]) { const o = [hub, R, z]; w.style({ c: '#121314', r: .85 }); w.lathe(o, [1, 0, 0], [[-tw * .45, rr], [-tw * .42, R * .985], [tw * .38, R], [tw * .49, R * .90], [tw * .46, rr]].reverse(), 14); w.style({ c: '#8f9398', r: .35, m: 0 }); w.lathe(o, [1, 0, 0], [[tw * .46, rr], [tw * .40, rr * .92], [tw * .34, rr * .5], [tw * .36, .001]].reverse(), 15, { ex: (i, u) => ({ c: i > 0 && i < 3 && Math.floor(u * 15 + .01) % 3 > 1 ? [.02, .02, .022] : [.33, .34, .36] }) }); }
    push(w.mirrored(), (i, s) => { const a = s.a.color; return [a[i * 3], a[i * 3 + 1], a[i * 3 + 2], s.a.aMat[i * 4], 0, 0]; });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('aTr', new THREE.Float32BufferAttribute(mat, 3)); g.setIndex(idx);
    const sh = new THREE.PlaneGeometry(S.W2 * 2 + 1.2, S.L + 1.2).rotateX(-Math.PI / 2).translate(0, 0, (S.zN + S.zT) / 2); c = { g, sh, half: new THREE.Vector2(S.W2 - .02, S.L / 2 - .04), zc: (S.zN + S.zT) / 2, wh: new THREE.Vector4(hub, S.zf, S.zr, tw), sm: null }; trafficCache.set(key, c);
  }
  trafficMat ??= patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, metalness: 0 }), 'kbtraffic', s => {
    s.uniforms.uNight = U.uNight; s.uniforms.uWet = U.uWet; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aTr; varying vec3 vTr;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTr=aTr;');
    // material.color carries the paint through a per-mesh uniform (three uploads it for each mesh's own material clone)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTr; uniform float uNight,uWet;').replace('#include <color_fragment>', 'diffuseColor.rgb = vColor*mix(vec3(1.),diffuse,vTr.y);').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vTr.x;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vTr.z>1.5 ? vec3(1.,.03,.02)*(.10+2.6*uNight) : vTr.z>.5 ? vec3(1.,.93,.8)*(.20+7.*uNight) : vec3(0.);');
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nif(vTr.y>.5||vTr.x<.1) material.specularColor = vec3(.055);');
  });
  const m = trafficMat.clone(); m.userData = { patches: trafficMat.userData.patches }; m.onBeforeCompile = trafficMat.onBeforeCompile; m.customProgramCacheKey = trafficMat.customProgramCacheKey; m.color.copy(paint);
  const root = new THREE.Group(), body = new THREE.Mesh(c.g, m); body.castShadow = true; body.receiveShadow = true; root.add(body); c.sm ??= shadowMaterial(c.half, c.zc, c.wh); const sh = new THREE.Mesh(c.sh, c.sm); sh.position.y = .005; sh.renderOrder = 1; root.add(sh); root.userData.half = [spec.dims.length / 2, spec.dims.width / 2]; return root;
}
export function disposeTraffic() { for (const c of trafficCache.values()) { c.g.dispose(); c.sh.dispose(); c.sm?.dispose(); } trafficCache.clear(); trafficMat?.dispose(); trafficMat = null; }

// ---- a user's own model behind the same interface
export async function bodyFromGLB(buffer, rawSpec, custom, opts = {}) {
  const spec = cleanSpec(rawSpec); let gltf; try { const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'); gltf = await new Promise((ok, no) => new GLTFLoader().parse(buffer, '', ok, no)); } catch (e) { console.warn('glb unreadable, using the generated body', e); return createBody(spec, custom, opts); }
  const src = gltf.scene, l = layout(spec), box = o => new THREE.Box3().setFromObject(o, true), root = new THREE.Group(), shell = new THREE.Group(), holder = new THREE.Group(); root.name = 'car'; root.add(shell); shell.add(holder); holder.add(src); src.updateMatrixWorld(true);
  const meshes = []; src.traverse(o => { if (o.isMesh && o.geometry?.attributes.position) meshes.push(o); }); if (!meshes.length) { return createBody(spec, custom, opts); }
  // drop floors and backdrops, then stand the car on its wheels: longest horizontal side = length
  let b = box(src), size = b.getSize(new THREE.Vector3()); for (const m of meshes) { const s = box(m).getSize(new THREE.Vector3()), flat = Math.min(s.x, s.y, s.z), big = Math.max(s.x, s.y, s.z); if (/ground|floor(?!mat)|plane|shadow|backdrop|sky/i.test(m.name) && flat < big * .01 && big > Math.max(size.x, size.y, size.z) * .8) m.visible = false; }
  const visBox = () => { const q = new THREE.Box3(); holder.updateMatrixWorld(true); for (const m of meshes) if (m.visible) q.expandByObject(m, true); return q; };
  b = visBox(); size = b.getSize(new THREE.Vector3()); if (size.x > size.z && size.x > size.y) holder.rotation.y = Math.PI / 2; else if (size.y > size.z && size.y > size.x) holder.rotation.x = -Math.PI / 2;
  b = visBox(); size = b.getSize(new THREE.Vector3()); const k = spec.dims.length / size.z; holder.scale.setScalar(k);
  const name = m => [m.name, m.parent?.name, ...[].concat(m.material).map(x => x?.name)].join(' ');
  const isWheel = m => /wheel|tyre|tire|rim|felge|rueda|roue/i.test([m.name, m.parent?.name, m.parent?.parent?.name].join(' ')) && !/steer|arch|well|spare|lenk/i.test([m.name, m.parent?.name, m.parent?.parent?.name].join(' '));
  const face = () => { // which end is the nose: lamp names first, then the end with the lower top edge (the bonnet)
    const c = visBox().getCenter(new THREE.Vector3()); let v = 0; for (const m of meshes) { const z = box(m).getCenter(new THREE.Vector3()).z - c.z; if (/head ?_?(light|lamp)|bonnet|hood|windshield|windscreen|grill/i.test(name(m))) v += Math.sign(z) * 3; if (/tail ?_?(light|lamp)|brake ?_?light|trunk|boot|exhaust|rear ?_?(light|lamp)/i.test(name(m))) v -= Math.sign(z) * 3; } if (v) return v; const bb = visBox(), p = new THREE.Vector3(); let f = 0, r = 0; for (const m of meshes) { const a = m.geometry.attributes.position, st = Math.max(1, a.count / 4000 | 0); for (let i = 0; i < a.count; i += st) { p.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld); const t = (p.z - bb.min.z) / (bb.max.z - bb.min.z); if (t > .82 && t < .95) f = Math.max(f, p.y); if (t < .18 && t > .05) r = Math.max(r, p.y); } } return r - f; };
  if (face() < 0) { const h2 = new THREE.Group(); shell.remove(holder); h2.add(holder); h2.rotation.y = Math.PI; shell.add(h2); }
  shell.updateMatrixWorld(true); b = visBox(); const c = b.getCenter(new THREE.Vector3()); shell.children[0].position.set(-c.x, -b.min.y, l.noseZ - b.max.z); shell.updateMatrixWorld(true); b = visBox();
  // wheels: by name, else by shape (round in the side view, low, near a corner)
  const groups = [[], [], [], []], put = m => { const q = box(m), s = q.getSize(new THREE.Vector3()), o = q.getCenter(new THREE.Vector3()); if (s.x > spec.dims.width * .6 || s.z > spec.dims.tyre * 1.7) return false; groups[(o.z > 0 ? 0 : 2) + (o.x > 0 ? 0 : 1)].push(m); return true; };
  let found = 0; for (const m of meshes) if (m.visible && isWheel(m) && put(m)) found++;
  if (groups.some(g => !g.length)) { for (const g of groups) g.length = 0; found = 0; for (const m of meshes) { const q = box(m), s = q.getSize(new THREE.Vector3()), o = q.getCenter(new THREE.Vector3()); if (m.visible && Math.abs(s.y / s.z - 1) < .08 && s.y > spec.dims.tyre * .45 && s.y < spec.dims.tyre * 1.35 && s.x < s.y * .8 && o.y < spec.dims.tyre * .75 && Math.abs(o.x) > spec.dims.width * .22 && put(m)) found++; } }
  const ok = groups.every(g => g.length), wheels = groups.map((g, i) => { const w = new THREE.Group(); w.name = ['FL', 'FR', 'RL', 'RR'][i]; w.rotation.order = 'YXZ'; const q = new THREE.Box3(); if (ok) { for (const m of g) q.expandByObject(m, true); q.getCenter(w.position); } else w.position.set((i % 2 ? -1 : 1) * l.halfTrack, l.wheelR, i < 2 ? l.frontAxle : l.rearAxle); root.add(w); w.updateMatrixWorld(true); if (ok) for (const m of g) w.attach(m); w.userData.y = w.position.y; return w; });
  const spinning = wheels.map(w => { const s = new THREE.Group(), st = new THREE.Group(); for (const m of [...w.children]) (/caliper|pad|brake(?!.*(disc|disk|rotor))/i.test(name(m)) ? st : s).add(m); w.add(s, st); return s; });
  // materials by name
  const paints = new Set(), glass = new Set(), lights = { head: new Set(), tail: new Set(), ind: new Set() }, all = new Set();
  root.traverse(o => { if (!o.isMesh) return; o.castShadow = o.receiveShadow = true; o.frustumCulled = false; for (const m of [].concat(o.material)) { all.add(m); const n = (m.name || '') + ' ' + o.name; if (/glass|window|windshield|windscreen/i.test(n) && !/head|tail|lamp|light|gasket|seal|wiper/i.test(n)) { glass.add(m); o.castShadow = false; } else if (/tail|brake ?_?light|stop ?_?(light|lamp)|rear ?_?(light|lamp)/i.test(n)) lights.tail.add(m); else if (/head ?_?(light|lamp)|drl|low ?beam|high ?beam/i.test(n)) lights.head.add(m); else if (/signal|indicator|blinker/i.test(n)) lights.ind.add(m); else if (/paint|body(?!.*(under|interior|glass))|carros|coat|lack|exterior/i.test(m.name || '')) paints.add(m); } });
  if (!paints.size) { let best = null, area = 0; const cnt = new Map(); root.traverse(o => { if (o.isMesh && !wheels.some(w => { let p = o; while (p) { if (p === w) return true; p = p.parent; } return false; })) { const s = box(o).getSize(new THREE.Vector3()), a = s.x * s.z + s.y * s.z, m = [].concat(o.material)[0]; if (glass.has(m)) return; cnt.set(m, (cnt.get(m) || 0) + a); } }); for (const [m, a] of cnt) if (a > area) { area = a; best = m; } if (best) paints.add(best); }
  for (const m of all) markCar(m); for (const m of glass) { m.transparent = true; m.depthWrite = false; m.roughness = Math.min(m.roughness ?? .05, .06); if ('transmission' in m) m.transmission = 0; }
  const map0 = new Map([...paints].map(m => [m, m.map])); let cur = { ...defaultCustom(spec), ...custom }; const base = custom && custom.paint; const bb = b.getSize(new THREE.Vector3()), zF = b.max.z - .12, zR = b.min.z + .05, half = new THREE.Vector2(Math.min(bb.x / 2, spec.dims.width / 2) - .02, spec.dims.length / 2 - .04), zc = l.noseZ - spec.dims.length / 2, plane = new THREE.PlaneGeometry(half.x * 2 + 2.4, spec.dims.length + 2.4).rotateX(-Math.PI / 2).translate(0, 0, zc), shadow = new THREE.Mesh(plane, shadowMaterial(half, zc, new THREE.Vector4(Math.abs(wheels[0].position.x), wheels[0].position.z, wheels[2].position.z, l.tyreW))), glow = new THREE.Mesh(plane, glowMaterial(half, zc)); shadow.position.y = .006; shadow.renderOrder = 1; glow.position.y = .009; glow.renderOrder = 2; root.add(shadow, glow);
  const st = { t: 0, h: 0, b: 0 }, emis = (set, hex, v) => { for (const m of set) if (m.emissive) { m.emissive.set(hex); m.emissiveIntensity = v; } }, y = H => spec.dims.height * H;
  const body = { root, wheels, spec, sprung: shell, rideHeight: 0, fromGLB: true, foundWheels: ok ? found : 0, anchors: { exhausts: [1, -1].map(s => new THREE.Vector3(s * half.x * .55, l.sillY + .08, zR)), heads: [1, -1].map(s => new THREE.Vector3(s * half.x * .75, y(.45), zF)), tails: [1, -1].map(s => new THREE.Vector3(s * half.x * .75, y(.58), zR)) },
    update(dt, s = {}) { st.t += dt; st.h = damp(st.h, s.head || 0, 9, dt); st.b = damp(st.b, s.brake > .02 ? 1 : 0, 24, dt); emis(lights.head, '#fff4e4', .6 + st.h * 9); emis(lights.tail, '#ff1408', .15 + st.h * 1.6 + st.b * 6); emis(lights.ind, '#ff8a12', s.indicator && st.t * 1.42 % 1 < .52 ? 6 : 0); body.rideHeight = shell.position.y = damp(shell.position.y, (cur.ride || 0) * (cur.ride < 0 ? .035 : .06), 6, dt); wheels.forEach((w, i) => { w.position.y = w.userData.y + (s.susp?.[i] || 0); w.rotation.y = i < 2 ? s.steer || 0 : 0; if (ok) spinning[i].rotation.x = (s.spin?.[i] || 0) % (Math.PI * 2); }); },
    setCustom(cst) { cur = { ...cur, ...cst }; if (base || cst?.paint) for (const m of paints) { m.color.set(cur.paint); m.map = null; const f = cur.finish; m.metalness = f === 'chrome' ? 1 : f === 'metallic' ? .6 : f === 'pearl' ? .3 : .05; m.roughness = f === 'matte' ? .6 : f === 'chrome' ? .05 : .35; if ('clearcoat' in m) m.clearcoat = f === 'matte' ? .1 : 1; m.needsUpdate = true; } for (const m of glass) { m.opacity = lerp(.22, .8, clamp(+cur.tint || 0, 0, 1)); m.color.set('#0a0f10'); } glow.visible = cur.glow === 'on'; glow.material.uniforms.uCol.value.set(cur.glowColor); glow.material.uniforms.uK.value = 1.6; },
    setCockpit(on) { wheels.forEach(w => { w.visible = !on; }); }, dispose() { for (const [m, t] of map0) t?.dispose(); root.removeFromParent(); disposeTree(root); }, stats: () => { let t = 0, d = 0; root.traverse(o => { if (o.isMesh && o.visible) { t += (o.geometry.index?.count || o.geometry.attributes.position.count) / 3; d++; } }); return { triangles: t | 0, draws: d }; } };
  body.setCustom({}); body.update(0, {}); return body;
}
