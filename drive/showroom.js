// The collection's 3D stage: the chosen car on the turntable in the workshop, drawn with the same engine as the drive.
import * as THREE from 'three';
import { U, clamp } from './shared.js';
import { cleanSpec, defaultCustom, withCustom, structKey } from './specs.js';
import { QUALITY } from './settings.js';
import { createPost } from './post.js';
import { createBody, bodyFromGLB } from './body.js';
import { createCabin } from './cabin.js';
import { createGarage } from './garage.js';
export async function createShowroom(host, { theme = 'workshop', onError, canvas: own, size: dims } = {}) {
  const canvas = own || document.createElement('canvas'); if (!own) { host.append(canvas); canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:pan-x pinch-zoom'; }
  const s = Math.min(screen.width, screen.height) * (devicePixelRatio || 1), qn = s >= 1100 || !navigator.maxTouchPoints ? 'high' : s >= 720 ? 'medium' : 'low', q = QUALITY[qn];
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false }); renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.info.autoReset = false;
  const garage = await createGarage(renderer, { quality: qn, theme }), post = createPost(renderer); post.setQuality(q); post.set({ grade: 'cinema', bloom: true, ao: q.ao, motionBlur: 0, volumetric: true, grain: .2, ev: .56 });
  garage.enter(); U.uStreet.value.x = 0;
  let car = null, re = 0, token = 0, dead = false, live = true, raf = 0, last = 0, dyn = 1, slow = 0, vis = true; const view = { orbit: 0, zoom: 1, focus: 'hero', shiftX: 0, shiftY: undefined }, drag = { id: null, x: 0, v: 0 };
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (!dead) onError?.(); });
  const size = () => { const [w, h] = dims ? dims() : [host.clientWidth, host.clientHeight]; if (!w || !h) return; if (own) { canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; } garage.camera.aspect = w / h; garage.camera.updateProjectionMatrix(); post.setSize(w, h, Math.min(devicePixelRatio || 1, q.dpr) * dyn, Math.min(devicePixelRatio || 1, q.out)); };
  const drop = c => { if (!c) return; c.cabin.root.removeFromParent(); c.cabin.dispose(); c.body.root.removeFromParent(); c.body.dispose(); };
  async function show(raw, custom, glb) {
    const me = ++token, spec = cleanSpec(raw), cu = { ...defaultCustom(spec), ...custom }; let body = null;
    if (glb) try { body = await bodyFromGLB(glb, spec, cu); } catch { }
    const sp = withCustom(spec, cu); body ??= await createBody(sp, cu, { quality: qn }); if (me !== token || dead) { body.dispose(); return false; }
    const cabin = createCabin(sp, cu, { quality: 'low' }); cabin.setCockpit?.(false); cabin.setHands?.(false); if (!body.fromGLB) { cabin.root.scale.set(.87, .95, .94); body.sprung.add(cabin.root); }
    body.update(.016, { steer: -.32, spin: [0, 0, 0, 0], susp: [0, 0, 0, 0], brake: 0, throttle: 0, head: .55, reverse: false, nitro: 0, indicator: 0, rain: 0, speed: 0 });
    const again = car && car.raw === raw; drop(car); car = { body, cabin, spec, raw, glb, key: structKey(cu) }; garage.setCar(body.root, spec); if (view.focus === 'cabin') cabin.setHands?.(false); if (!again) garage.reveal(); post.cut?.(); return true;
  }
  const info = { dt: 0, car: { speed: 0, nitro: 0, cockpit: false }, sky: garage.sky };
  function frame(t) {
    if (dead) return; raf = requestAnimationFrame(frame); if (!live || !vis) { last = t; return; } const ms = Math.min(100, t - last || 16), dt = Math.min(.05, ms / 1000); last = t; U.uTime.value = (U.uTime.value + dt) % 3600;
    if (drag.id == null) { view.orbit += drag.v * dt; drag.v *= Math.exp(-dt * 2.4); } renderer.info.reset(); garage.update(dt, view); info.dt = dt; info.sky = garage.sky; post.render(garage.scene, garage.camera, info);
    if (ms > 24) { if (++slow > 50 && dyn > .6) { slow = 0; dyn -= .12; size(); } } else slow = Math.max(0, slow - 1);
  }
  canvas.addEventListener('pointerdown', e => { drag.id = e.pointerId; drag.x = e.clientX; drag.v = 0; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (e.pointerId !== drag.id) return; const d = (e.clientX - drag.x) * .009; drag.x = e.clientX; view.orbit -= d; drag.v = clamp(-d * 45, -5, 5); });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { drag.id = null; });
  const ro = new ResizeObserver(size); ro.observe(host); const io = new IntersectionObserver(e => { vis = e[0].isIntersecting; }); io.observe(host); const hid = () => { vis = !document.hidden; }; document.addEventListener('visibilitychange', hid); size(); raf = requestAnimationFrame(frame);
  return { show, view, setCustom(c) { car?.body.setCustom(c); car?.cabin.setCustom(c); const k = car; if (k && !k.glb && structKey(c) !== k.key) { clearTimeout(re); re = setTimeout(() => show(k.raw, c).catch(e => console.error(e)), 160); } }, setTheme(t) { garage.setTheme(t); }, pause(v) { live = !v; }, get stats() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, q: qn, dyn }; }, step(n, dt = .033) { for (let i = 0; i < n; i++) { U.uTime.value += dt; garage.update(dt, view); } info.dt = dt; for (let i = 0; i < 3; i++) post.render(garage.scene, garage.camera, info); },
    dispose() { if (dead) return; dead = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', hid); drop(car); garage.leave(); garage.dispose(); post.dispose(); renderer.dispose(); renderer.forceContextLoss(); if (!own) canvas.remove(); } };
}
