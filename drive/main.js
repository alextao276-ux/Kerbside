// Runs one driving session: loads the parts, steps the car, moves the camera, draws the frame.
import * as THREE from 'three';
import { U, clamp, lerp, damp, disposeTree } from './shared.js';
import { createXray } from './xray.js';
import { cleanSpec, layout, defaultCustom, withCustom, structKey, startKind, EXAMPLES } from './specs.js';
import { defaultSettings, QUALITY, WEATHERS, CAMERAS } from './settings.js';
import { createSky } from './sky.js';
import { createPost, crispTextures } from './post.js';
import { createWorld } from './world.js';
import { createProbe } from './world-probe.js';
import { createBody, createTrafficCar, bodyFromGLB } from './body.js';
import { createCabin } from './cabin.js';
import { createPhysics } from './physics.js';
import { createAudio } from './audio.js';
import { createUI } from './ui.js';
import { createFX } from './fx.js';
import { createGarage } from './garage.js';

const tick = () => new Promise(r => { let d = false; const f = () => { if (!d) { d = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 60); });
const DUST = { city: '#8d877c', coast: '#a8977a', alpine: '#6f6248', desert: '#b98a5c' };

export async function startDrive({ host, spec: raw, custom, settings, glb, onSettings, onCustom, onExit, onAction, onCoins, coins = 0, start = 'drive' }) {
  const spec = cleanSpec(raw), L = layout(spec); custom = { ...defaultCustom(spec), ...custom }; settings = { ...defaultSettings, ...settings }; if (settings.sv !== 3) Object.assign(settings, { sv: 3, quality: 'auto', grain: defaultSettings.grain, motionBlur: defaultSettings.motionBlur }); // once, for everyone who saved the older, softer picture
  let dead = false, paused = true, raf = 0; const stops = [];
  const canvas = document.createElement('canvas');
  const state = { camera: settings.camera, fps: 60, lap: { time: 0, best: 0, last: 0, n: 0, started: false }, shake: 0, garage: false, engine: settings.ignition === false ? 'on' : 'off', engT: 9, startCam: null }; // engine: off, acc (dash awake), crank, on
  let phys, audio, body, cabin, world, sky, post, fx, renderer, ui, scene, cam, garage = null, probe = null, built = '', q, auto = settings.quality === 'auto', qName = auto ? guess() : settings.quality, dyn = 1;

  // the panels come first so there is something to look at while the rest is built
  const trackStub = { length: 1, mini: new Float32Array(0) };
  ui = createUI(host, { spec, settings, custom, track: trackStub, canvas, starter: state.engine === 'on' ? '' : startKind(spec), onSettings: setSettings, onCustom: setCustom, onAction: action, onLook: dx => { if (!xr) return false; xo += dx * .008; return true; } });
  const touch = navigator.maxTouchPoints > 0, tuned = n => touch && QUALITY[n].msaa > 2 ? { ...QUALITY[n], msaa: 2 } : QUALITY[n]; // phone screens are too fine to need four samples a pixel
  const say = async (f, t) => { ui.setLoading?.(f, t); await tick(); if (dead) throw { code: 'cancelled' }; };
  async function boot() {
    await say(.02, 'Starting the engine room');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false }); crispTextures(renderer.getContext());
    renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.shadowMap.enabled = settings.shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.info.autoReset = false;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (!dead) { pause(true); ui.error?.('Your phone ran short of graphics memory. Try again on a lower quality.', () => action('exit')); } });
    scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(settings.fov, 2, .06, 9000); scene.add(cam);
    q = tuned(qName);
    await say(.06, 'Painting the sky'); sky = createSky(renderer, scene, { quality: qName }); sky.set({ time: settings.time, weather: settings.weather }, true);
    await say(.16, 'Laying the road'); world = await createWorld(renderer, scene, { map: settings.map, seed: 'kerbside-' + settings.map, quality: qName, makeTrafficCar: createTrafficCar });
    aimSun(); await say(.5, 'Shaping the bodywork'); body = null;
    if (glb) try { body = await bodyFromGLB(glb, spec, custom); } catch (e) { console.error(e); ui.toast?.("That 3D model couldn't be used, so this is the built one."); }
    body ??= await createBody(withCustom(spec, custom), custom, { quality: qName }); built = structKey(custom); scene.add(body.root);
    await say(.64, 'Fitting the interior'); cabin = createCabin(withCustom(spec, custom), custom, { quality: qName }); (body.fromGLB ? body.root : body.sprung).add(cabin.root);
    await say(.74, 'Tuning to the real figures'); phys = createPhysics(spec, custom); phys.assists = settings.assists;
    fx = createFX(scene, { count: Math.round(900 * q.particles) }); fx.setLevel(q.particles); fx.setDustColor(DUST[settings.map]);
    post = createPost(renderer); post.setQuality(q); probe = createProbe(renderer, scene); probe.setQuality(qName); post.set(settings);
    await say(.8, 'Recording the engine'); audio = createAudio(spec, custom); audio.set(settings); if (state.engine === 'off') audio.hold();
    place(); setCam(state.camera); world.traffic?.setDensity(settings.traffic); ui.setTrack?.(world.track); ui.setWorld?.(world);
    await say(.88, 'Warming up'); sky.update(.016, cam, body.root.position); moveCam(1, true); world.update(.016, cam, carInfo());
    resize(); try { await renderer.compileAsync(scene, cam); } catch { /* compiles on first draw instead */ }
    frame(.016); await say(.95, 'Matching your phone'); await warmUp(); if (dead) return; await say(.99, 'Ready'); frame(.016); if (dead) return;
    ui.setLoading?.(1, ''); bars(); state.garage = true; orbit.a = phys.s.yaw - .8; dress(false); ui.show(start);
  }
  function guess() { const s = Math.min(screen.width, screen.height) * (devicePixelRatio || 1), touch = navigator.maxTouchPoints > 0; return !touch ? 'high' : s >= 1100 ? 'high' : s >= 720 ? 'medium' : 'low'; }

  // Turn the sun's path so evening light rakes along the opening straight instead of hiding behind the buildings.
  function aimSun() { sky.setHeading(0); sky.set({ time: 17.2, weather: settings.weather }, true); sky.update(.001, cam, cam.position); const d = U.uSunDir.value, a = Math.atan2(d.x, d.z); sky.setHeading(world.start.yaw + 1.25 - a); sky.set({ time: settings.time, weather: settings.weather }, true); }
  const barEls = [0, 1].map(i => { const b = document.createElement('div'); b.style.cssText = `position:absolute;left:0;right:0;${i ? 'bottom' : 'top'}:0;height:9%;background:#000;pointer-events:none;display:none`; return b; });
  function bars() { for (const b of barEls) { if (!b.parentNode) canvas.after(b); b.style.display = settings.bars ? 'block' : 'none'; } }
  // ---------- state helpers ----------
  function place(s) { const p = world.start; phys.reset(p.x, p.z, p.yaw, world.open ? world.height : undefined); state.lap.time = 0; state.lap.started = false; sync(0); }
  function teleport(p) { const n = world.track.near(p.x, p.z), nx = p.x - n.tz * n.d, nz = p.z + n.tx * n.d, k = (world.track.half || 4) * .45; phys.reset(nx + n.tz * k, nz - n.tx * k, Math.atan2(n.tx, n.tz), world.height); sync(0); first = true; post?.cut?.(); }
  function backOnTrack() { if (world.open) return teleport(phys.s); const n = world.track.near(phys.s.x, phys.s.z), a = world.track.at(n.s); phys.reset(a.x - a.tz * world.track.half * .35 * -1, a.z - a.tx * world.track.half * .35, Math.atan2(a.tx, a.tz)); }
  const info = { x: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0, halfL: spec.dims.length / 2, halfW: spec.dims.width / 2, head: 0, brake: 0 };
  function carInfo() { const s = phys.s; info.x = s.x; info.z = s.z; info.yaw = s.yaw; info.speed = s.speed; info.vx = s.vx; info.vz = s.vz; return info; }
  let xr = null; const xrOff = () => { xr?.dispose(); xr = null; };
  function xray(on = !xr) { // the car in glass with its springs, loads and tyre forces
    if (!body || body.fromGLB && on) { if (on) ui.toast?.("X-ray works on built cars, not on your own 3D models."); return; }
    if (on) { if (state.camera === 'cockpit' || state.camera === 'hood') { state.xcam = state.camera; setCam('chase'); } xrOff(); xr = createXray(body, cabin, withCustom(spec, custom)); post.set({ ...settings, ev: .42 }); ui.toast?.('X-ray: springs, loads and grip'); }
    else { xrOff(); post.set({ ...settings, ev: 1 }); if (state.xcam) { setCam(state.xcam); state.xcam = null; } }
  }
  function setCam(c) { state.camera = c; dress(c === 'cockpit'); first = true; post?.cut?.(); }
  // From outside, the cabin shrinks a touch so its trim stays behind the body's swept-back glass. A user's own model keeps its own interior outside and lends us ours inside.
  function dress(inside) {
    body.setCockpit(inside); cabin.setCockpit?.(inside);
    if (body.fromGLB) { for (const o of body.root.children) if (o !== cabin.root) o.visible = !inside; cabin.setVisible(inside); return; }
    const c = cabin.root; if (inside) { c.scale.set(1, 1, 1); c.position.set(0, 0, 0); } else { c.scale.set(.87, .95, .94); c.position.set(0, L.floorY * .05, (L.cowl.z + L.roofRear.z) / 2 * .06); }
  }
  function setSettings(p) {
    Object.assign(settings, p); onSettings?.(settings);
    if ('map' in p) { reloadMap(); return; }
    if ('weather' in p || 'time' in p) sky?.set({ time: settings.time, weather: settings.weather }, 'time' in p || paused);
    if ('traffic' in p) world?.traffic?.setDensity(settings.traffic);
    if ('assists' in p && phys) phys.assists = settings.assists;
    if ('camera' in p && body) { state.startCam = null; setCam(settings.camera); }
    if ('quality' in p) { auto = settings.quality === 'auto'; qName = auto ? guess() : settings.quality; dyn = 1; applyQuality(); }
    if ('shadows' in p && renderer) { renderer.shadowMap.enabled = settings.shadows; scene.traverse(o => { for (const m of [].concat(o.material || [])) m.needsUpdate = true; }); }
    post?.set(settings); audio?.set(settings); if (p.theme) garage?.setTheme(p.theme); if ('bars' in p) bars(); if ('scale' in p) resize();
  }
  function applyQuality() { q = tuned(qName); if (!post) return; probe?.setQuality(qName); post.setQuality(q); sky.setQuality?.(qName); world.setQuality?.(qName); fx.setLevel(q.particles); resize(); }
  async function reloadMap() { if (state.loading) return; state.loading = true; pause(true); try { await say(.1, 'Building the new map'); probe?.reset(); world.dispose(); await tick(); world = await createWorld(renderer, scene, { map: settings.map, seed: 'kerbside-' + settings.map, quality: qName, makeTrafficCar: createTrafficCar }); aimSun(); fx.setDustColor(DUST[settings.map]); world.traffic?.setDensity(settings.traffic); ui.setTrack?.(world.track); ui.setWorld?.(world); state.lap = { time: 0, best: 0, last: 0, n: 0, started: false }; place(); first = true; moveCam(1, true); world.update(.016, cam, carInfo()); try { await renderer.compileAsync(scene, cam); } catch { } frame(.016); ui.setLoading?.(1, ''); } catch (e) { if (e?.code !== 'cancelled') { console.error(e); ui.error?.("That map didn't load.", reloadMap); } } state.loading = false; }
  let rebuildT = 0;
  async function rebuild() {
    const k = structKey(custom); if (k === built || dead || body.fromGLB) return; built = k; const sp = withCustom(spec, custom), nb = await createBody(sp, custom, { quality: qName }); if (dead || k !== structKey(custom)) { nb.dispose(); return rebuild(); }
    const wasX = !!xr; xrOff(); const old = body, oc = cabin; oc.root.removeFromParent(); oc.dispose(); const par = old.root.parent; cabin = createCabin(sp, custom, { quality: qName }); body = nb; body.sprung.add(cabin.root);
    if (state.garage === 'room') { garage.setCar(body.root, spec); dress(false); } else { par?.add(body.root); setCam(state.camera); sync(0); } old.root.removeFromParent(); old.dispose(); post.cut?.(); if (wasX && state.garage !== 'room') xr = createXray(body, cabin, sp);
  }
  function setCustom(p) { Object.assign(custom, p); onCustom?.(custom); clearTimeout(rebuildT); rebuildT = setTimeout(() => rebuild().catch(e => console.error(e)), 180); body?.setCustom(custom); cabin?.setCustom(custom); phys?.setCustom(custom); }
  function pause(v) { paused = v; if (v) audio?.stop?.call && audio.pause?.(true); else audio?.pause?.(false); }
  const gview = { orbit: 0, zoom: 1, focus: 'hero', shiftX: 0, shiftY: .06 };
  async function openGarage() {
    if (xr) xray(false); pause(true); state.opening = true; if (!garage) { ui.setLoading?.(.4, 'Rolling into the workshop'); await tick(); garage = await createGarage(renderer, { quality: qName, theme: settings.theme }); ui.setLoading?.(1, ''); }
    if (!state.opening || dead) return; state.opening = false; state.garage = 'room'; dress(false); cam.clearViewOffset(); state.off = 0; garage.enter(); garage.camera.aspect = cam.aspect; garage.setCar(body.root, spec); garage.reveal(); gview.focus = 'hero'; post.set({ ...settings, motionBlur: 0, ev: .56 }); post.cut?.(); ui.show('garage');
  }
  function closeGarage() { if (state.garage !== 'room') return; garage.leave(); body.root.removeFromParent(); scene.add(body.root); state.garage = false; post.set({ ...settings, dof: { on: false }, ev: 1 }); sync(0); setCam(state.camera); first = true; post.cut?.(); }
  // ---------- starting the car ----------
  function ignition(n) {
    if (state.engine === 'crank' || state.engine === 'on') return;
    if (n === 'click') audio?.click(); else if (n === 'off') { state.engine = 'off'; audio?.click(.8); }
    else if (n === 'acc') { if (state.engine === 'off') { state.engine = 'acc'; audio?.click(); audio?.prime(); } }
    else if (n === 'start') { state.engine = 'crank'; state.engT = -Math.max(.3, audio?.ignite() ?? .7); }
  }
  function starting(dt) {
    if (state.engT > 4) return; state.engT += dt; if (state.engine === 'crank') state.shake = Math.max(state.shake, .16);
    if (state.engine === 'crank' && state.engT >= 0) { state.engine = 'on'; state.shake = Math.max(state.shake, spec.engine.type === 'ev' ? 0 : .5); }
    if (state.startCam && state.engT > 1.7) { const c = state.startCam; state.startCam = null; setCam(c); }
  }
  function action(n, arg) {
    if (n === 'start' || n === 'resume' || n === 'garage-close') state.opening = false;
    if (n.startsWith('focus-')) { gview.focus = n.slice(6); return; }
    if (n === 'teleport') { teleport(arg); return; }
    if (n === 'start' || n === 'resume') { if (state.garage === 'room') closeGarage(); else if (state.garage) { state.garage = false; setCam(state.camera); } audio?.start(); audio?.pause?.(false); paused = false; if (n === 'start' && state.engine !== 'on' && !state.startCam && state.camera !== 'cockpit' && !body.fromGLB) { state.startCam = state.camera; setCam('cockpit'); } ui.show('drive'); }
    else if (n.startsWith('ign-')) ignition(n.slice(4));
    else if (n === 'pause') { pause(true); ui.show('pause'); }
    else if (n === 'settings') { pause(true); ui.show('settings'); }
    else if (n === 'garage') openGarage().catch(e => { console.error(e); ui.setLoading?.(1, ''); state.garage = false; ui.show('pause'); });
    else if (n === 'garage-close' || n === 'panel-close') { if (state.garage === 'room') closeGarage(); else { state.garage = false; setCam(state.camera); } ui.show('pause'); }
    else if (n === 'xray') { if (state.startCam) { setCam(state.startCam); state.startCam = null; } xray(); }
    else if (n === 'camera') { state.startCam = null; if (xr) xray(false); setCam(CAMERAS[(CAMERAS.indexOf(state.camera) + 1) % CAMERAS.length]); settings.camera = state.camera; onSettings?.(settings); }
    else if (n === 'reset') backOnTrack();
    else if (n === 'restart') { place(); action('resume'); }
    else if (n === 'horn-on') audio?.horn(true); else if (n === 'horn-off') audio?.horn(false);
    else if (n === 'exit') exit();
    else onAction?.(n);
  }

  // ---------- cameras ----------
  var first = true; const cp = new THREE.Vector3(), look = new THREE.Vector3(), v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), eu = new THREE.Euler(0, 0, 0, 'YXZ'), qt = new THREE.Quaternion(), orbit = { a: .7, h: .2, d: 0 };
  let xa = 0, xo = .72, camY = 0, camYaw = 0, headYaw = 0, gx = 0, gy = 0, fovNow = settings.fov;
  const lk = { y: 0, p: 0, z: 1 };
  function lookAround(dt, sp) { // eases after the finger, and swings back to the road once you're moving and have let go
    const K = ui.look; if (!K) return; K.idle += dt; const near = state.camera === 'cockpit' || state.camera === 'hood'; if (near) K.yaw = clamp(K.yaw, -2.35, 2.35); K.pitch = clamp(K.pitch, near ? -.6 : -.45, near ? .85 : 1.05);
    if (K.home || first) { K.yaw = Math.atan2(Math.sin(K.yaw), Math.cos(K.yaw)); if (K.home) K.back = true; K.home = false; if (first) { K.yaw = K.pitch = lk.y = lk.p = 0; } } if (K.held && K.moved > 8) K.back = false;
    if (!K.held && settings.lookBack && sp > 2.5 && K.idle > 1.6 && (K.yaw || K.pitch)) { if (!K.back) K.yaw = Math.atan2(Math.sin(K.yaw), Math.cos(K.yaw)); K.back = true; }
    if (K.back) { const w = Math.round((lk.y - K.yaw) / (2 * Math.PI)) * 2 * Math.PI; lk.y -= w; K.yaw = damp(K.yaw, 0, 5, dt); K.pitch = damp(K.pitch, 0, 5, dt); if (Math.abs(K.yaw) + Math.abs(K.pitch) < .004) { K.yaw = K.pitch = 0; K.back = false; } }
    lk.y = damp(lk.y, K.yaw, 26, dt); lk.p = damp(lk.p, K.pitch, 26, dt); lk.z = damp(lk.z, K.zoom, 12, dt);
  }
  function moveCam(dt, snap) {
    const s = phys.s, root = body.root, inside = state.camera === 'cockpit', sp = Math.abs(s.speed), asp = cam.aspect; if (!state.garage) lookAround(dt, sp);
    let fov = settings.fov * (inside ? 1 : .8) + clamp(sp / 90, 0, 1) * (inside ? 5 : 10) + (s.nitroOn ? 11 : 0); if ((inside || state.camera === 'hood') && !state.garage) fov = clamp(fov * lerp(1, lk.z, .55), 32, 100);
    if (state.garage) { fov = 34; if (!orbit.hold) { orbit.t = (orbit.t || 0) + dt; orbit.a = damp(orbit.a, s.yaw + - (.95 + Math.sin(orbit.t * .22) * .55), .9, dt); } const d = spec.dims.length * 1.75 * Math.max(1, 1.5 / asp) + 1.2; cp.set(s.x + Math.sin(orbit.a) * d * Math.cos(orbit.h), (s.y || 0) + .35 + Math.sin(orbit.h) * d * .75, s.z + Math.cos(orbit.a) * d * Math.cos(orbit.h)); look.set(s.x, (s.y || 0) + spec.dims.height * .42, s.z); cam.position.copy(cp); cam.up.set(0, 1, 0); cam.lookAt(look); }
    else if (inside || state.camera === 'hood') {
      gx = damp(gx, clamp(s.ax, -12, 12), 7, dt); gy = damp(gy, clamp(s.ay, -12, 12), 7, dt); const m = settings.shake;
      if (inside) v0.copy(cabin.eye).add(v1.set(clamp(gy * .0035, -.035, .035) * -m, 0, clamp(-gx * .004, -.04, .04) * m)); else v0.set(0, L.cowl.y + .16, L.cowl.z + .12);
      const rough = (state.rough || 0) * m * clamp(sp / 25, 0, 1.3), t = U.uTime.value; v0.y += (Math.sin(t * 61) + Math.sin(t * 87.3)) * .0011 * rough + state.shake * Math.sin(t * 95) * .012 * m; v0.x += state.shake * Math.sin(t * 73) * .01 * m;
      root.updateWorldMatrix(true, false); cabin.root.updateWorldMatrix(true, false); cam.position.copy(v0).applyMatrix4(cabin.root.matrixWorld);
      const n = settings.headLook && inside ? clamp(s.steerAngle * 1.1 + s.yawRate * .22, -.5, .5) * clamp(sp / 6, 0, 1) : 0; headYaw = damp(headYaw, n, 4, dt);
      eu.set(-.075 + (inside ? 0 : .02), Math.PI + headYaw, 0); qt.setFromEuler(eu); cam.quaternion.copy(root.quaternion).multiply(qt);
      eu.setFromQuaternion(cam.quaternion); eu.z *= world.open ? .7 : .35; eu.x = clamp(lerp(eu.x, (cabin.view.drive ?? -.075) - (s.slope || 0), .5) - lk.p, -1.2, 1.2); eu.y -= lk.y; cam.quaternion.setFromEuler(eu);
    } else {
      const far = state.camera === 'far', d = spec.dims.length * (far ? 1.55 : 1.08) + 1.5 + clamp(sp / 80, 0, 1) * .9, h = spec.dims.height * (far ? 1.5 : 1.02) + .45, travel = sp > 3 && s.speed > 0 ? Math.atan2(s.vx, s.vz) : s.yaw;
      let dy = Math.atan2(Math.sin(lerpA(s.yaw, travel, .55) - camYaw), Math.cos(lerpA(s.yaw, travel, .55) - camYaw)); if (snap || first) { camYaw = s.yaw; dy = 0; } camYaw += dy * (1 - Math.exp(-dt * 6.5));
      camY = first || snap ? (s.y || 0) : damp(camY, s.y || 0, 9, dt); xa = damp(xa, xr ? xo : 0, 5, dt); const ca = camYaw + xa - lk.y, d0 = d * (xr ? .92 : 1) * lk.z, h0 = h * (xr ? .92 : 1), ly = spec.dims.height * .62, R = Math.hypot(d0, (h0 - ly) * lk.z), el = clamp(Math.atan2((h0 - ly) * lk.z, d0) + lk.p, -.12, 1.35), dd = Math.cos(el) * R, hh = Math.max(.28, ly + Math.sin(el) * R); cp.set(s.x - Math.sin(ca) * dd, camY + hh, s.z - Math.cos(ca) * dd); if (world.open) cp.y = Math.max(cp.y, world.height(cp.x, cp.z) + .5); if (first || snap) cam.position.copy(cp); else { cam.position.copy(cp); }
      const t = U.uTime.value, k = settings.shake * (state.shake * .06 + clamp((sp - 45) / 60, 0, 1) * .012 + (s.nitroOn ? .012 : 0)); cam.position.x += Math.sin(t * 47) * k; cam.position.y += Math.sin(t * 59) * k;
      { const f = xr ? .4 : lerp(5, .1, Math.min(1, Math.abs(Math.atan2(Math.sin(lk.y), Math.cos(lk.y))) * 1.1 + Math.max(0, lk.p) * 1.2)); look.set(s.x + Math.sin(camYaw) * f, (s.y || 0) + spec.dims.height * (xr ? .42 : .62), s.z + Math.cos(camYaw) * f); } cam.up.set(0, 1, 0); cam.lookAt(look);
    }
    fovNow = first || snap ? fov : damp(fovNow, fov, 5, dt); const v = inside && !state.garage ? fovNow : fovNow * (asp < 1.2 ? 1.25 : 1); if (Math.abs(cam.fov - v) > .01) { cam.fov = v; cam.updateProjectionMatrix(); } first = false;
    const sh = ui.sheet?.width || 0, off = paused && sh ? ui.sheet.side * sh / 2 : 0; if (off !== state.off) { state.off = off; if (off) cam.setViewOffset(ui.width, ui.height, off, 0, ui.width, ui.height); else cam.clearViewOffset(); post?.cut?.(); }
    cam.updateMatrixWorld();
  }
  function lerpA(a, b, t) { return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t; }

  // ---------- the car on the road ----------
  const wp = Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, type: 'road', rough: 0 })), bodyIn = { steer: 0, spin: null, susp: null, brake: 0, throttle: 0, head: 0, reverse: false, nitro: 0, indicator: 0, rain: 0, speed: 0 }, cabIn = { wheelAngle: 0, rpm: 0, redline: spec.engine.redline, speed: 0, units: 'kmh', gear: 'N', throttle: 0, brake: 0, clutch: 0, nitro: 1, indicator: 0, head: 0, night: 0, rain: 0, time: 0, odo: 0, boost: 0 }, audIn = { cockpit: true, rain: 0, wind: 0, surfaceType: 'road', traffic: null };
  let head = 0, odo = 0; const nav = {};
  // coins: one for every 65 metres really covered, and a bonus for every 4 km without a knock. Only real movement counts, never spinning wheels or jumping back to the road.
  if (onCoins) ui.coins(coins);
  const purse = { x: 0, z: 0, on: false, m: 0, clean: 0 };
  function earn(s, knock) { const dx = s.x - purse.x, dz = s.z - purse.z, d = Math.sqrt(dx * dx + dz * dz), ok = purse.on; purse.x = s.x; purse.z = s.z; purse.on = true; if (knock) purse.clean = 0; if (!ok || d > 9) return; purse.m += d; purse.clean += d; let n = 0, bonus = false; if (purse.m >= 65) { purse.m -= 65; n = 1; } if (purse.clean >= 4000) { purse.clean = 0; n += 20; bonus = true; } if (n) { coins += n; ui.coins(coins, bonus ? '+20 clean driving' : ''); onCoins(n); } }
  function sync(dt) {
    const s = phys.s, r = body.root; if (state.garage && garage) { bodyIn.throttle = bodyIn.brake = bodyIn.nitro = 0; bodyIn.speed = 0; bodyIn.steer = -.3; bodyIn.head = .5; body.update(dt || .016, bodyIn); return; } r.position.set(s.x, (s.y || 0) + (s.heave || 0), s.z); eu.set(s.pitch || 0, s.yaw, s.roll || 0); r.quaternion.setFromEuler(eu); r.updateMatrixWorld();
    const want = state.engine === 'off' && !state.garage ? 0 : Math.max(U.uNight.value > .25 ? 1 : 0, sky.state.rain > .3 || sky.state.fog > .5 || world.track.tunnel?.(s.x, s.z) ? .8 : 0); head = damp(head, want, 4, dt); U.uHead.value = head; const nat = settings.map === 'city' || (world.open && world.urban?.(s.x, s.z) > .5); U.uStreet.value.set(state.garage && garage ? 0 : damp(U.uStreet.value.x, nat ? .95 : .7, 2, dt || 1), odo % 1e4, damp(U.uStreet.value.z, nat ? 13 : 16, 2, dt || 1), damp(U.uStreet.value.w, nat ? 1 : .35, 2, dt || 1)); U.uNeon.value = nat ? 1 : .2;
    U.uCarPos.value.set(s.x, (s.y || 0) + L.sillY + .35, s.z); U.uCarFwd.value.set(Math.sin(s.yaw), 0, Math.cos(s.yaw)); odo += Math.abs(s.speed) * dt;
    bodyIn.steer = s.steerAngle; bodyIn.spin = s.spin; bodyIn.susp = s.susp; bodyIn.brake = s.brake ?? ui.input.brake; bodyIn.throttle = ui.input.throttle; bodyIn.head = head; bodyIn.reverse = s.gear === 'R' || s.gear < 0; bodyIn.nitro = s.nitroOn ? 1 : 0; bodyIn.rain = sky.state.rain; bodyIn.speed = s.speed; body.update(dt, bodyIn); xr?.update(dt || .001, s);
    cabIn.wheelAngle = s.wheelAngle; cabIn.rpm = s.rpm; cabIn.power = state.engine !== 'off'; cabIn.speed = Math.abs(s.speed); cabIn.units = settings.units; cabIn.gear = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : s.gear; cabIn.throttle = ui.input.throttle; cabIn.brake = ui.input.brake; cabIn.clutch = s.shifting ? 1 : 0; cabIn.nitro = s.nitro; cabIn.head = head; cabIn.night = U.uNight.value; cabIn.rain = sky.state.rain; cabIn.time = settings.time; cabIn.odo = odo; cabIn.boost = s.boost; cabIn.clock = settings.time; cabIn.hand = ui.input.hand ? 1 : 0; cabIn.gearUp = ui.input.gearUp; cabIn.gearDown = ui.input.gearDown; cabIn.slip = Math.max(...s.slip) > 1.05 && Math.abs(s.speed) > 3; nav.pts = world.track.mini; nav.x = s.x; nav.z = s.z; nav.yaw = s.yaw; cabIn.nav = nav; cabin.update(dt, cabIn);
    const fx0 = Math.sin(s.yaw), fz0 = Math.cos(s.yaw); for (let i = 0; i < 4; i++) { const X = (i % 2 ? -1 : 1) * L.halfTrack, Z = i < 2 ? L.frontAxle : L.rearAxle; wp[i].x = s.x + fz0 * X + fx0 * Z; wp[i].z = s.z - fx0 * X + fz0 * Z; const f = world.surface(wp[i].x, wp[i].z); wp[i].type = f.type; wp[i].rough = f.rough; wp[i].y = world.open ? world.height(wp[i].x, wp[i].z) : 0; }
  }
  let lastS = null, hint = 0;
  function laps(dt) { const T = world.track, n = T.near(phys.s.x, phys.s.z, hint), l = state.lap; hint = n.s; if (lastS != null) { const d = n.s - lastS; if (d < -T.length / 2) { if (l.started && l.time > 15) { l.last = l.time; if (!l.best || l.time < l.best) { l.best = l.time; ui.toast?.('Best lap'); } l.n++; } l.started = true; l.time = 0; } else if (d > T.length / 2) l.started = false; } lastS = n.s; if (l.started) l.time += dt; return n; }
  const uiIn = { s: null, near: null, lap: state.lap, camera: '', engine: '', weather: '', time: 0, fps: 60, traffic: null, quality: '' };
  function step(dt) {
    U.uTime.value = (U.uTime.value + dt) % 3600;
    if (settings.timeFlow && !paused) { settings.time = (settings.time + dt * settings.timeFlow / 60) % 24; state.skyT = (state.skyT || 0) + dt; if (state.skyT > .5) { state.skyT = 0; sky.set({ time: settings.time, weather: settings.weather }); } }
    if (!paused) {
      const inp = ui.input; inp.auto = settings.gears === 'auto'; if (!settings.nitro) inp.nitro = 0; starting(dt);
      if (state.engine === 'on') { phys.step(dt, inp, world.surface, world.open ? world.height : undefined); const f = state.engT, P = spec.engine; if (f < 2 && P.type !== 'ev') phys.s.rpm = Math.max(phys.s.rpm, (P.idle || 800) * (1 + 1.1 * Math.min(1, f / .16) * Math.exp(-Math.max(0, f - .16) * 2.6))); } // it fires, flares and settles
      else { const s = phys.s; s.rpm = state.engine === 'crank' && spec.engine.type !== 'ev' ? 230 + 60 * Math.sin(U.uTime.value * 40) : 0; s.load = s.throttle = s.boost = 0; s.brake = inp.brake; } // parked: nothing turns until the driver starts it
      const c = phys.collide?.(world.track, world.traffic, world); if (c?.strength > .02) { state.shake = Math.min(1, state.shake + c.strength); if (c.strength > .08) audio.hit(c.strength); fx.sparks(c.x ?? phys.s.x, (phys.s.y || 0) + .5, c.z ?? phys.s.z, phys.s.vx, phys.s.vz, Math.min(14, Math.ceil(c.strength * 30))); }
      if (world.open) hint = world.track.near(phys.s.x, phys.s.z, hint).s; else laps(dt);
      if (onCoins) earn(phys.s, c?.strength > .12);
    }
    state.shake = damp(state.shake, 0, 5, dt); state.rough = wp[0].rough + wp[1].rough; sync(paused ? 0 : dt); if (!paused) fx.update(dt, phys.s, wp, L.tyreW);
  }
  const hideRefl = [], probeHide = [], pinfo = { dt: 0, car: { speed: 0, nitro: 0, cockpit: false }, sky: null };
  function frame(dt) {
    renderer.info.reset();
    if (state.garage === 'room') { gview.orbit = orbit.g || 0; U.uStreet.value.x = 0; U.uCubeK.value.x = 0; garage.update(dt, gview); pinfo.dt = dt; pinfo.car.speed = pinfo.car.nitro = 0; pinfo.car.cockpit = false; pinfo.car.mat = body.root.matrixWorld; pinfo.sky = garage.sky; post.render(garage.scene, garage.camera, pinfo); uiIn.s = phys.s; ui.update(dt, uiIn); return; } moveCam(dt); sky.update(dt, cam, body.root.position); world.update(paused ? 0 : dt, cam, carInfo());
    const inside = state.camera === 'cockpit' && !state.garage; if (probe && !state.garage && settings.reflections) { probeHide.length = 0; probeHide.push(body.root, cabin.root, fx.mesh, fx.skids); probe.update(body.root.position, probeHide, world.probeLite || [], qName === 'ultra' ? 1 : (state.pf = !state.pf) ? 0 : 1); } else U.uCubeK.value.x = 0; if (settings.reflections) { hideRefl.length = 0; hideRefl.push(cabin.root, fx.mesh, fx.skids); world.beforeRender(cam, hideRefl); } else U.uReflOn.value = 0;
    if (inside) cabin.renderMirror?.(renderer, scene, body.root);
    pinfo.dt = dt; pinfo.car.speed = phys.s.speed; pinfo.car.nitro = phys.s.nitroOn ? 1 : 0; pinfo.car.cockpit = inside; pinfo.car.mat = body.root.matrixWorld; pinfo.sky = sky; post.render(scene, cam, pinfo); fx.clearRanges();
    if (sky.flash.id !== state.bolt) { state.bolt = sky.flash.id; if (!paused && state.bolt) audio.thunder(sky.flash.delay, sky.flash.strength); }
    const cover = uiIn.near && world.track.cover ? world.track.cover(uiIn.near.s) : 0; scene.environmentIntensity = 1 - .75 * cover; audIn.cockpit = inside; audIn.rain = sky.state.rain * (1 - cover); audIn.wind = U.uWind.value.length(); audIn.surfaceType = wp[2].type; audIn.night = sky.state.night; audIn.place = settings.map === 'roam' ? (world.urban?.(phys.s.x, phys.s.z) > .5 ? 'city' : 'nature') : settings.map === 'city' || settings.map === 'coast' ? settings.map : 'nature'; audIn.traffic = world.traffic?.list; if (!paused && !state.mute) try { audio.update(dt, phys.s, audIn); } catch (e) { state.mute = true; console.error(e); } // a sound fault must never take the controls with it
    uiIn.s = phys.s; uiIn.near = world.track.near(phys.s.x, phys.s.z, hint); uiIn.camera = state.camera; uiIn.engine = state.engine; uiIn.weather = settings.weather; uiIn.time = settings.time; uiIn.fps = state.fps; uiIn.traffic = world.traffic?.list; uiIn.quality = qName; uiIn.gpu = state.gpu; uiIn.worst = state.worst; uiIn.res = dyn; if (!(pxN++ % 30)) { const p = post.info(); uiIn.px = `${p.width} × ${p.height}`; uiIn.out = `${p.outWidth} × ${p.outHeight}`; } uiIn.boost = phys.s.boost; ui.update(dt, uiIn);
  }
  function resize() { if (!post) return; const w = ui.width || host.clientWidth || innerWidth, h = ui.height || host.clientHeight || innerHeight; if (!w || !h) return; const d = Math.min(devicePixelRatio || 1, q.dpr) * dyn; cam.aspect = w / h; cam.updateProjectionMatrix(); if (garage) { garage.camera.aspect = w / h; garage.camera.updateProjectionMatrix(); } post.setSize(w, h, d, Math.min(devicePixelRatio || 1, q.out)); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; }
  // ---------- frame rate ----------
  // Before the drive: draw everything once from both seats, so nothing has to be prepared mid-corner, then time real frames and pick the
  // sharpest picture this phone can hold. During it, only small steps down, and rarely one back up.
  const px = new Uint8Array(4), flushGPU = () => { const gl = renderer.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  // a phone runs its graphics chip slowly until there is work for it, so it gets a moment of full load before the clock starts, and the quick frames count
  const cost = async warm => { const a = [], t0 = performance.now(); do { frame(.016); flushGPU(); await tick(); } while (warm && performance.now() - t0 < 420 && !dead); for (let i = 0; i < 6; i++) { const t = performance.now(); frame(.016); flushGPU(); a.push(performance.now() - t); if (a[0] > 400) break; } return a.sort((x, y) => x - y)[Math.min(1, a.length - 1)]; };
  async function warmUp() {
    const was = state.camera, off = []; scene.traverse(o => { if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; off.push(o); } }); try { for (const c of was === 'cockpit' ? ['chase', 'cockpit'] : ['cockpit', was]) { setCam(c); frame(.016); flushGPU(); await tick(); if (dead) return; } } finally { for (const o of off) o.frustumCulled = true; }
    if (!auto) { state.gpu = 0; return; } const beats = await new Promise(r => { const a = []; let p = 0; const f = t => { if (p) a.push(t - p); p = t; if (a.length < 9 && !dead) requestAnimationFrame(f); else r(a.sort((x, y) => x - y)[a.length >> 1]); }; requestAnimationFrame(f); setTimeout(() => r(16.7), 900); });
    base = clamp(beats || 16.7, 8, 34); const budget = Math.max(base, 16.6) * .92, L = ['low', 'medium', 'high', 'ultra'];
    for (let i = 0; i < 7 && !dead; i++) {
      const c = state.gpu = await cost(!i), k = L.indexOf(qName); if (c > 400) { qName = 'low'; dyn = least(); applyQuality(); break; }
      if (c <= budget) { if (i) break; if (k === 2 && c < budget * .36) { qName = 'ultra'; dyn = 1; applyQuality(); await tick(); continue; } if (c < budget * .7) { dyn = clamp(Math.sqrt(budget * .85 / c), 1, TOP); resize(); await tick(); } break; }
      if (dyn > least() + .02) dyn = Math.max(least(), dyn * clamp(Math.sqrt(budget / c), .72, .94)); else { if (c < budget * 1.35 || k < 1) break; qName = L[k - 1]; dyn = 1; } // features go before sharpness does
      applyQuality(); await tick();
    }
  }
  // The picture never drops below this many dots, however hard the phone is working: a soft picture is worse than a few frames lost.
  const LEAST = 1.45, least = () => Math.min(1, Math.min(devicePixelRatio || 1, LEAST) / Math.min(devicePixelRatio || 1, QUALITY[qName].dpr));
  const TOP = 1.5; let tried = null, rest = 0; let pxN = 0, slow = 0, fast = 0, ema = 16, base = 16.7, calm = 0, worstT = 0, hold = 5000, climbed = 1e9;
  function pace(ms) {
    ema = ema * .94 + ms * .06; state.fps = 1000 / ema; state.worst = Math.max(state.worst || 0, ms); if ((worstT += ms) > 4000) { worstT = 0; state.worst = ms; } if (paused) { calm = 0; slow = fast = 0; ema = base; return; } if ((calm += ms) < 1500 || !auto) return; // the first moments after a pause don't count
    if (ema > Math.max(base * 1.22, 18.8)) { slow += ms; fast = 0; } else { slow = Math.max(0, slow - ms * 2); fast += ms; }
    climbed += ms;
    // did the last cut actually buy any speed? If not, the phone is holding itself back (Low Power Mode, heat) or the screen is the limit, so the sharp picture comes straight back and that pace becomes the normal one
    if (tried && (tried.t += ms) > 2200) { const gain = tried.ema / ema; if (gain < 1.07) { dyn = tried.dyn; if (tried.q !== qName) { qName = tried.q; applyQuality(); } else resize(); base = Math.min(40, ema); rest = 45000; calm = 0; slow = 0; } tried = null; }
    rest = Math.max(0, rest - ms);
    if (slow > 900 && !tried && !rest) { slow = 0; calm = 600; if (climbed < 5000) hold = Math.min(90000, hold * 2.5); const o = ['low', 'medium', 'high', 'ultra'], i = o.indexOf(qName), was = { t: 0, ema, dyn, q: qName }; if (dyn > least() + .02) { dyn = Math.max(least(), dyn - (ema > Math.max(base, 16.7) * 1.6 ? .2 : .1)); resize(); tried = was; } else if (i > 0) { qName = o[i - 1]; dyn = 1; applyQuality(); tried = was; } else { base = Math.min(40, ema); rest = 60000; } }
    if (ema < 19 && base > 19) base = 16.7;
    if (fast > hold && !tried && ema < 19.5 && dyn < TOP - .02) { fast = climbed = 0; calm = 800; dyn = Math.min(TOP, dyn + .1); resize(); } // keeps sharpening while the phone holds its pace; a step that was too much is undone and the next try waits longer
  }
  let lastT = 0;
  function loop(t) { if (dead) return; raf = requestAnimationFrame(loop); const ms = Math.min(100, t - lastT || 16); lastT = t; if (state.loading) return; const dt = Math.min(.05, ms / 1000); step(dt); frame(dt); pace(ms); }
  function exit() { if (dead === true) return; dead = true; cancelAnimationFrame(raf); for (const f of stops) f(); audio?.stop(); if (garage) { try { closeGarage(); garage.dispose(); } catch (e) { console.warn(e); } } ui.dispose(); cabin?.dispose(); body?.dispose(); fx?.dispose(); probe?.dispose(); world?.dispose(); post?.dispose(); sky?.dispose(); if (scene) disposeTree(scene); renderer?.dispose(); renderer?.forceContextLoss(); onExit?.(); }
  const on = (o, e, f) => { o.addEventListener(e, f); stops.push(() => o.removeEventListener(e, f)); };
  const ro = new ResizeObserver(() => { ui.layout?.(); resize(); }); ro.observe(host); stops.push(() => ro.disconnect());
  on(document, 'visibilitychange', () => { if (document.hidden && !paused) action('pause'); });
  { let px = 0, py = 0, id = null; on(canvas, 'pointerdown', e => { if (!state.garage && !xr) return; id = e.pointerId; px = e.clientX; py = e.clientY; orbit.hold = true; }); on(canvas, 'pointermove', e => { if (e.pointerId !== id) return; const a = ui.toLocal(px, py), b = ui.toLocal(e.clientX, e.clientY), r = [b[0] - a[0], b[1] - a[1]]; xo += r[0] * .008; orbit.a -= r[0] * .008; orbit.g = (orbit.g || 0) - r[0] * .008; orbit.h = clamp(orbit.h + r[1] * .005, .02, 1.1); px = e.clientX; py = e.clientY; }); on(window, 'pointerup', e => { if (e.pointerId === id) { id = null; orbit.hold = false; } }); }
  await boot(); if (dead) return null;
  raf = requestAnimationFrame(t => { lastT = t; loop(t); });
  const api = { exit, action, get stats() { return { fps: state.fps, quality: qName, dyn, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, ...phys.s }; }, _: { get phys() { return phys; }, get post() { return post; }, get world() { return world; }, get sky() { return sky; }, get body() { return body; }, get cabin() { return cabin; }, get probe() { return probe; }, get q() { return qName; }, ui, cam, scene, renderer, setSettings, setCustom, setCam, step, frame, state, stopLoop() { cancelAnimationFrame(raf); dead = 'held'; }, resize, post } };
  return api;
}
export { EXAMPLES, cleanSpec, defaultCustom, defaultSettings };
