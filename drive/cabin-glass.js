// What the driver sees on the glass: the inner windscreen sheet (rain, running streaks, wiped arcs, wiper blades, dash reflection,
// dust against the sun) and the interior mirror with a live view behind.
import * as THREE from 'three';
import { U, NOISE, clamp, lerp, smooth, markCar } from './shared.js';
import { rrect } from './cabin-geo.js';
import { keepAlpha } from './cabin-tex.js';
const { max, min, hypot, PI, cos } = Math;

// The sheet, as a function of s (-1..1, car left positive) and t (0 cowl .. 1 roof front). Bowed forward in the middle.
export function sheet(l) {
  const a = l.cowl, b = l.roofFront, dz = b.z - a.z, dy = b.y - a.y, L = hypot(dz, dy), nz = -dy / L, ny = dz / L, W0 = l.halfBelt - .045, W1 = l.halfRoof - .02, OFF = .022;
  const P = (s, t) => { const bow = (lerp(.16, .085, t) + .11 * (l.bubble || 0)) * s * s; return [s * lerp(W0, W1, t), lerp(a.y, b.y, t) + ny * OFF - bow * .10, lerp(a.z, b.z, t) + nz * OFF - bow]; };
  return { P, L, W0, W1, n: [0, ny, nz], up: [0, dy / L, dz / L] };
}
export function wiperPlan(l, S) {
  const g = sheet(l), out = min(.70, g.L * .90), pv = -.05;
  return { g, sweep: 1.62, start: .06, pv, a: { w: g.W0 * .74, r0: .15, r1: out }, b: { w: g.W0 * -.04, r0: .15, r1: min(out, g.W0 * .92) } };
}
const VS = `varying vec2 vG; varying vec3 vP, vE; uniform mat4 uCabInv; attribute vec2 g;
void main(){ vG = g; vec4 w = modelMatrix * vec4(position, 1.); vP = position; vE = (uCabInv * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FS = rain => `
precision highp float; varying vec2 vG; varying vec3 vP, vE;
uniform vec3 uN, uUp, uSunC, uSunColor, uAmbient, uFogColor, uDashC; uniform float uNight, uTime, uDashY, uHead; uniform vec4 uDashZ; uniform float uSeatX;
uniform vec4 uWA, uWB; uniform vec4 uWip; uniform vec2 uHalf; uniform float uBand; uniform float uCyc, uPer, uRainAmt, uWetGlass, uSpeed, uFlow, uSide;
${NOISE}
vec3 outside(vec3 d){ // a small stand-in for the scene, enough for what a drop shows
  float h = d.y; vec3 c = mix(uFogColor * 1.05, uAmbient * 1.25 + uFogColor * .25, smoothstep(0., .7, h));
  float a = atan(d.x, d.z) * 7., tree = .10 + .07 * vnoise(vec2(a, 3.)); c = mix(c, uFogColor * .30 + uAmbient * .06, smoothstep(tree, tree - .04, h));
  c = mix(c, uFogColor * .20 + uAmbient * .10, smoothstep(.0, -.12, h));
  vec2 q = vec2(a * 2.2, h * 26.), i = floor(q); float k = h21(i), dd = length(fract(q) - .5); c += uNight * step(.72, k) * smoothstep(.48, .1, dd) * smoothstep(.35, .05, abs(h - .06)) * mix(vec3(3.2, 1.7, .6), vec3(2.2, .35, .15), step(.93, k));
  return c; }
float wipe(vec4 w, vec2 p, out float d){ // seconds since this wiper crossed p; d = distance ahead of the blade line
  vec2 q = vec2(w.x - p.x * uSide, p.y - uWip.z); float r = length(q), a = atan(q.y, q.x); d = 1.;
  float th = uWip.w, in_ = step(uWip.y, a) * step(a, uWip.y + uWip.x) * smoothstep(w.z + .004, w.z, r) * step(w.y, r);
  d = (a - th) * r; vec2 bl = vec2(d, r); d = max(abs(bl.x), max(w.y - r, r - w.z));
  if (in_ < .5) return 60.;
  float f = clamp((a - uWip.y) / uWip.x, 0., 1.), p1 = acos(1. - 2. * f) / 6.28318 * WIPE_T, p2 = WIPE_T - p1;
  float s1 = uCyc - p1, s2 = uCyc - p2; s1 += s1 < 0. ? uPer : 0.; s2 += s2 < 0. ? uPer : 0.; return min(s1, s2); }
// one layer of drops: xy = lens normal, z = coverage
vec3 drops(vec2 p, float c, float seed, float since, float st, float dens){
  vec2 g = floor(p / c), h = h22(g + seed); float k = h21(g * 1.37 + seed + 4.7), grow = smoothstep(0., .5, since * uRainAmt * 1.6 - k * 1.5) * step(h21(g + seed * 3.1), dens);
  float r = c * mix(.10, .40, k * k) * mix(.5, 1., grow) * step(.01, grow); if (r <= 0.) return vec3(0.);
  vec2 f = p - (g + .5) * c - (h - .5) * (c - 2. * r) * .9; f.y /= st; f += (vnoise(p / c * 5. + seed) - .5) * r * .35; float d = length(f) / r; return vec3(f / r, smoothstep(1., .82, d)); }
void main(){
  vec3 V = normalize(vP - vE), N = normalize(uN + vec3(vP.x * .35, 0., 0.)); float ct = abs(dot(V, N)), F = .04 + .96 * pow(1. - ct, 5.);
  vec3 col = vec3(0.); float al = 0.;
  // the dash top mirrored in the raked glass
  vec3 R = reflect(V, N); float tt = (uDashY - vP.y) / min(R.y, -.02); vec3 H = vP + R * tt; float zf = uDashZ.x - .19 * H.x * H.x, on = smoothstep(uDashZ.y - .04, uDashZ.y + .05, H.z) * smoothstep(zf + .02, zf - .02, H.z) * step(R.y, -.02) * smoothstep(uDashZ.z, uDashZ.z - .08, abs(H.x));
  float slot = smoothstep(.022, .016, abs(H.z - (zf - .055))) * step(abs(abs(H.x) - uDashZ.z * .45), uDashZ.z * .3) * step(.3, fract(H.x * 55.)), hood = smoothstep(.22, .19, abs(H.x - uSeatX)) * smoothstep(zf - .13, zf - .17, H.z);
  float g = .85 + .3 * fbm(H.xz * 26.); vec3 lit = uDashC * g * (1. - .85 * slot) * (1. + .5 * hood) * (uAmbient * .45 + uSunColor * max(uSunC.y, 0.) * .32);
  col += lit * F * 1.5 * on;
  // dust and wipe haze, only visible when it scatters the sun forward
  float sd = max(dot(V, uSunC), 0.), glare = pow(sd, 14.) * .35 + pow(sd, 90.) * 1.2, dirt = fbm(vG * vec2(9., 7.)) * fbm(vG * vec2(31., 24.)) * 3.;
  vec2 sg = vG / .0085, si = floor(sg); float sk = h21(si), sr = mix(.0003, .0011, h21(si + 9.)), speck = step(.80, sk) * smoothstep(sr, sr * .35, length((fract(sg) - .5 - (h22(si) - .5) * .7) * .0085));
  col += uSunColor * glare * (.010 + .030 * dirt + .30 * speck) * (1. - .85 * uWetGlass) + uAmbient * speck * .03 * (1. - uWetGlass);
  al = speck * .05 * (1. - uWetGlass);
${rain ? `
  float da, db, sa = wipe(uWA, vG, da), sb = wipe(uWB, vG, db), since = uWip.x > 0. ? min(sa, sb) : 60.; since = max(since, 0.);
  since *= mix(1., .45, 0.); float W = uWetGlass, sp = smoothstep(9., 34., uSpeed), st = 1. + sp * 1.1;
  vec2 p = vG + vec2((vnoise(vG * 60.) - .5) * .0016, 0.);
  vec3 a = drops(p, .0085, 3., since, st, .62 * W), b = drops(p + .003, .0185, 11., since - .25, st, .55 * W);
  // runners: columns whose head drop slides down when slow and is blown up the glass at speed, leaving beads
  float cw = .034, ci = floor((p.x + .2 * vnoise(vec2(p.y * 9., 1.)) * cw) / cw), ch = h21(vec2(ci, 7.)), cy = .23 + .14 * ch, yy = p.y - uFlow * (.45 + .9 * ch) + ch * 5.; float gi = floor(yy / cy), gk = h21(vec2(ci, gi)), dir = uSpeed > 15. ? 1. : -1.;
  float fx = p.x + .2 * vnoise(vec2(p.y * 9., 1.)) * cw - (ci + .3 + .4 * gk) * cw + (vnoise(vec2(p.y * 38., ci)) - .5) * .006, fy = (fract(yy / cy) - .5) * cy, rr = mix(.0028, .0048, gk) * step(.42, gk) * smoothstep(.35, 1.1, since), tail = -fy * dir;
  vec3 c = vec3(0.); if (rr > 0.) { vec2 q = vec2(fx, fy * (fy * dir < 0. ? .55 : 1.) / st) / rr; c = vec3(q, smoothstep(1., .8, length(q))); float tw = rr * .55 * smoothstep(cy * .62, 0., tail) * step(0., tail); float tm = tw > 2e-4 ? 1. - smoothstep(tw * .4, tw, abs(fx)) : 0.; if (c.z < tm * .9) { float bead = smoothstep(.15, .9, .55 + .45 * sin(yy * 700. + gk * 20. + 3. * vnoise(vec2(yy * 160., ci)))); c = vec3(fx / max(tw, 1e-4) * .8, (vnoise(vec2(yy * 240., ci)) - .5) * .9, tm * bead * .8); } }
  vec3 d = c.z > b.z ? c : b; d = d.z > a.z ? d : a; float m = d.z;
  if (m > .01) { vec2 n = d.xy; float nn = min(dot(n, n), 1.), hz = sqrt(1. - nn); vec3 X = vec3(1., 0., 0.), D = normalize(V - (X * n.x + uUp * n.y) * 1.15 * (.35 + .65 * nn)); vec3 L = outside(D);
    L *= mix(1., .42, smoothstep(.45, 1., nn)) ; vec3 Nd = normalize(-N * sign(dot(N, V)) * hz + (X * n.x + uUp * n.y)); L += uSunColor * (pow(max(dot(D, uSunC), 0.), 60.) * 2.5 + pow(max(dot(reflect(V, Nd), uSunC), 0.), 90.) * 1.5) + (uAmbient * 1.4 + uFogColor * .8) * smoothstep(.30, .12, length(n - vec2(-.35, .48))) * .55;
    float A = m * mix(.55, .93, smoothstep(.15, .9, nn)); col = mix(col, L * A, m); al = max(al * (1. - m), A); }
  else { // the thin film between drops: a milky veil that the blades clear
    float veil = W * (.035 + .10 * smoothstep(.1, 5., since)) * (.55 + .9 * vnoise(vG * vec2(24., 15. / st) + vec2(0., -uFlow * 2.))); float line = smoothstep(.55, 0., since) * smoothstep(.62, .95, vnoise(vec2(length(vec2(uWA.x - vG.x * uSide, vG.y - uWip.z)) * 260., 2.))) * step(since, 50.); veil += line * .10 * W; col += (uFogColor * .75 + uAmbient * .25) * veil; al = max(al, veil); }
  // the blades and arms, seen from inside as silhouettes with a wet edge
  if (uWip.w > uWip.y - .05) { float e = max(fwidth(vG.x), fwidth(vG.y)) + .0002, w = min(da, db), bl = smoothstep(.0062 + e, .0062 - e, w); vec2 qa = vec2(uWA.x - vG.x * uSide, vG.y - uWip.z), qb = vec2(uWB.x - vG.x * uSide, vG.y - uWip.z); float t2 = uWip.w, ra = length(qa), rb = length(qb);
    float arm = min(max(abs(atan(qa.y, qa.x) - t2 + .13 * (1. - ra / (uWA.z * .60))) * ra, ra - uWA.z * .60), max(abs(atan(qb.y, qb.x) - t2 + .13 * (1. - rb / (uWB.z * .60))) * rb, rb - uWB.z * .60)), ar = smoothstep(.0085 + e, .0085 - e, arm); float k = max(bl, ar); vec3 bc = uAmbient * .012 + uFogColor * .012 + (uAmbient * .06 + uFogColor * .05) * smoothstep(.0035, .006, w) * bl; col = mix(col, bc, k); al = max(al, k); }
` : ''}
  // shade band, black ceramic border and its fading dots
  float hw = mix(uHalf.x, uHalf.y, vG.y / uDashZ.w), bd = min(min(hw - abs(vG.x), uDashZ.w - vG.y), max(abs(vG.x) - .042, uDashZ.w - .115 - vG.y) + .018), sh = uBand * smoothstep(.17, .02, uDashZ.w - vG.y) * .42; col = mix(col, uAmbient * vec3(.03, .06, .07), sh); al = max(al, sh);
  vec2 dq = fract(vG / .0038 + vec2(.5 * floor(mod(vG.y / .0038, 2.)), 0.)) - .5; float dr = smoothstep(.040, .021, bd) * .62, fe = fwidth(vG.x) / .0038 + .06, fr = max(smoothstep(.0215, .0195, bd), smoothstep(dr, dr - fe, length(dq)) * step(.02, dr)); col = mix(col, uAmbient * .010 + uFogColor * .008, fr); al = max(al, fr);
  gl_FragColor = vec4(col, clamp(al, 0., 1.));
}`;
export function createGlass(l, S, C, info) {
  const plan = wiperPlan(l, S), g = plan.g, nu = 28, nv = 16, P = [], G = [], I = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const s = i / nu * 2 - 1, t = j / nv, p = g.P(s, t); P.push(...p); G.push(p[0], t * g.L); if (i < nu && j < nv) { const a = j * (nu + 1) + i; I.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1); } }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('g', new THREE.Float32BufferAttribute(G, 2)); geo.setIndex(I);
  const v4 = o => new THREE.Vector4(o.w, o.r0, o.r1, 0), u = { uCabInv: C.uCabInv, uN: { value: new THREE.Vector3(...g.n) }, uUp: { value: new THREE.Vector3(...g.up) }, uSunC: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uFogColor: U.uFogColor, uNight: U.uNight, uTime: U.uTime, uHead: U.uHead, uDashC: { value: new THREE.Color(...info.dashColor) }, uDashY: { value: info.dashY }, uDashZ: { value: new THREE.Vector4(info.dashFront, info.dashRear, info.dashHalf, g.L) }, uSeatX: { value: l.seatX }, uSide: { value: S }, uHalf: { value: new THREE.Vector2(g.W0, g.W1) }, uBand: { value: info.band || 0 },
    uWA: { value: v4(plan.a) }, uWB: { value: v4(plan.b) }, uWip: { value: new THREE.Vector4(plan.sweep, plan.start, plan.pv, 0) }, uCyc: { value: 9 }, uPer: { value: 9 }, uRainAmt: { value: 0 }, uWetGlass: { value: 0 }, uSpeed: { value: 0 }, uFlow: { value: 0 } };
  const mk = rain => { const m = keepAlpha(new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS(rain), defines: { WIPE_T: '1.05' }, side: THREE.DoubleSide, depthWrite: false }), true); const o = new THREE.Mesh(geo, m); o.renderOrder = 30; o.frustumCulled = false; return o; };
  const dry = mk(false), wet = mk(true); wet.visible = false; let cyc = 9, on = false, wetness = 0, first = true;
  const inv = new THREE.Matrix4(), sun = u.uSunC.value;
  return { dry, wet, plan, wiper: 0,
    update(dt, s, rootInv) {
      const r = clamp(s.rain || 0, 0, 1); if (first) { wetness = r > .02 ? 1 : 0; first = false; } wetness += clamp((r > .02 ? 1 : 0) - wetness, -dt / 9, dt / 1.2);
      sun.copy(U.uSunDir.value).transformDirection(rootInv); const per = lerp(3.4, 1.12, smooth(.15, .85, r)), T = 1.05;
      if (r > .02) on = true; cyc += dt; if (cyc >= per) { if (r > .02) cyc %= per; else { on = false; cyc = Math.min(cyc, 60); } }
      const th = cyc < T && on ? .5 * (1 - cos(cyc / T * 2 * PI)) : 0; this.wiper = th; u.uWip.value.w = wetness > 0 && (on || th > 0) ? plan.start + th * plan.sweep : -1;
      u.uCyc.value = cyc; u.uPer.value = per; u.uRainAmt.value = max(r, .25); u.uWetGlass.value = wetness; const v = Math.abs(s.speed || 0); u.uSpeed.value = v; u.uFlow.value = (u.uFlow.value + dt * (v > 15 ? lerp(.12, .85, smooth(15, 45, v)) : -.05 - .05 * r)) % 1000;
      wet.visible = wetness > .01; dry.visible = !wet.visible;
    },
    hold(c) { cyc = c; on = true; }, dispose() { geo.dispose(); dry.material.dispose(); wet.material.dispose(); } };
}

export function createMirror(m, w, h, r, C, l) {
  const o = rrect(w, h, r, 7), P = [0, 0, 0], N = o.length, I = []; for (const p of o) P.push(p[0], p[1], 0); for (let i = 0; i < N; i++) I.push(0, i + 1, (i + 1) % N + 1);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setIndex(I); geo.applyMatrix4(m); const inv = m.clone().invert();
  let rt = null, n = 0, every = 3, cam = null; const u = { tMir: { value: null }, uHas: { value: 0 }, uInv: { value: inv }, uSize: { value: new THREE.Vector2(w, h) }, uFogColor: U.uFogColor, uAmbient: U.uAmbient, uNight: U.uNight, uRear: { value: new THREE.Vector2(l.roofRear.z < -1 ? .47 : .40, l.roofRear.z < -1 ? .44 : .36) } };
  const mat = markCar(new THREE.ShaderMaterial({ uniforms: u, side: THREE.DoubleSide, vertexShader: 'varying vec2 q; uniform mat4 uInv; uniform vec2 uSize; void main(){ q = (uInv * vec4(position, 1.)).xy / uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `precision highp float; varying vec2 q; uniform sampler2D tMir; uniform float uHas, uNight; uniform vec3 uFogColor, uAmbient; uniform vec2 uRear;
float sq(vec2 p, vec2 b, float r){ p = abs(p) - b + r; return length(max(p, 0.)) + min(max(p.x, p.y), 0.) - r; }
void main(){ vec2 s = vec2(.5 - q.x, q.y + .5); vec3 c; if (uHas > .5) c = texture2D(tMir, s).rgb; else { float h = q.y - .02; c = mix(uFogColor * .24, mix(uFogColor, uAmbient * 1.1, smoothstep(.0, .6, h)), smoothstep(-.02, .02, h)); }
  vec2 p = vec2(q.x * 3.9, q.y); float k = sq(vec2(p.x * (1. + p.y * .16), p.y + .01), vec2(uRear.x * 3.9, uRear.y), .22), hd = min(sq(vec2(abs(p.x) - .98, p.y + .50), vec2(.34, .26), .16), 9.); float a = smoothstep(.0, .035, max(k, -hd));
  c = mix(c * .82, uAmbient * .022 + uFogColor * .01, a); float e = max(abs(q.x) * 2., abs(q.y) * 2.); c += smoothstep(.975, 1., e) * (uAmbient * .12);
  gl_FragColor = vec4(c, 1.);\n#include <dithering_fragment>\n}`.replace('#include <dithering_fragment>', '\n#include <dithering_fragment>\n') }));
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; const c0 = new THREE.Vector3().setFromMatrixPosition(m), dir = new THREE.Vector3(), up = new THREE.Vector3(), pos = new THREE.Vector3(), q = new THREE.Quaternion();
  return { mesh, set every(v) { every = v; }, get texture() { return rt?.texture || null; },
    render(renderer, scene, hide, root) {
      if (n++ % every) return false;
      if (!rt) { rt = new THREE.WebGLRenderTarget(384, 100, { type: THREE.HalfFloatType, generateMipmaps: false }); cam = new THREE.PerspectiveCamera(11.5, 3.9, .4, 320); u.tMir.value = rt.texture; }
      root.updateWorldMatrix(true, false); pos.copy(c0).applyMatrix4(root.matrixWorld); dir.set(0, -.035, -1).transformDirection(root.matrixWorld); up.set(0, 1, 0).transformDirection(root.matrixWorld); cam.up.copy(up); cam.position.copy(pos); cam.lookAt(dir.add(pos)); cam.updateMatrixWorld();
      const was = hide.map(o => o.visible), t = renderer.getRenderTarget(), sh = renderer.shadowMap.autoUpdate, rf = U.uReflOn.value, tm = renderer.toneMapping, cs = renderer.outputColorSpace; hide.forEach(o => { o.visible = false; });
      renderer.shadowMap.autoUpdate = false; U.uReflOn.value = 0; renderer.toneMapping = THREE.NoToneMapping; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(t);
      renderer.shadowMap.autoUpdate = sh; U.uReflOn.value = rf; renderer.toneMapping = tm; hide.forEach((o, i) => { o.visible = was[i]; }); u.uHas.value = 1; return true;
    },
    dispose() { geo.dispose(); mat.dispose(); rt?.dispose(); } };
}
