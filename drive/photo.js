// Card pictures for pack cars: the real 3D car, photographed once from the front corner, then kept as one small picture. Nothing here runs unless a picture is missing.
import * as T from 'three';
import { createBody } from './body.js';
import { cleanSpec, defaultCustom } from './specs.js';
let st = null, idle = 0, line = Promise.resolve();
const W = 640, H = 340;
function studio() {
  const cv = document.createElement('canvas'), r = new T.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' }); r.setPixelRatio(1); r.setSize(W, H, false); r.setClearColor(0, 0); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.12; r.shadowMap.enabled = false;
  const es = new T.Scene(), hue = (a, b, c) => new T.Color(a, b, c), add = (x, y, z, w, h, rx, ry, c) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: c, side: T.DoubleSide })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); es.add(m); };
  // open sky above, dark road below, a low bright horizon: the paint picks up a real-looking day
  const g = new T.SphereGeometry(40, 32, 20), p = g.attributes.position, col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 40, k = Math.max(0, y), q = y < 0 ? [.07, .068, .066] : [.95 - .72 * k ** .5, .98 - .62 * k ** .5, 1.05 - .42 * k ** .5]; col.set(q, i * 3); } g.setAttribute('color', new T.BufferAttribute(col, 3)); es.add(new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide })));
  add(3, 9, 2, 9, 2.2, Math.PI / 2, 0, hue(7, 6.6, 6)); add(-6, 8, 0, 2, 12, Math.PI / 2, 0, hue(2.4, 2.6, 3)); add(14, 1.4, 6, 16, 2.4, 0, -Math.PI / 2, hue(.10, .10, .11)); add(0, 1.2, 15, 18, 2, 0, Math.PI, hue(.14, .13, .12));
  const pm = new T.PMREMGenerator(r), env = pm.fromScene(es, .012); pm.dispose(); es.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); });
  const sc = new T.Scene(); sc.environment = env.texture; sc.environmentIntensity = .95; const sun = new T.DirectionalLight(0xfff0dc, 2.1); sun.position.set(4, 7, 5); sc.add(sun); const fill = new T.DirectionalLight(0xbfd4ff, .35); fill.position.set(-5, 3, 2); sc.add(fill);
  return { cv, r, sc, env, cam: new T.PerspectiveCamera(20, W / H, .1, 90), close() { env.dispose(); r.dispose(); r.forceContextLoss(); } };
}
const close = () => { if (st) { st.close(); st = null; } };
async function shoot(spec, wait, from = [.80, .20, .92]) {
  await wait?.(); clearTimeout(idle); st ??= studio(); const s = cleanSpec(spec), body = await createBody(s, defaultCustom(s), { quality: 'medium' });
  try {
    st.sc.add(body.root); for (let i = 0; i < 4; i++) body.update(.05, { steer: .28, spin: [0, 0, 0, 0], susp: [0, 0, 0, 0], head: .25 });
    const d = s.dims, c = st.cam, v = new T.Vector3(), dir = new T.Vector3(...from).normalize(), mid = new T.Vector3(0, d.height * .46, 0), R = d.length * 2.9; c.position.copy(dir).multiplyScalar(R).add(mid); c.lookAt(mid); c.fov = 20; c.clearViewOffset(); c.updateProjectionMatrix(); c.updateMatrixWorld();
    // fit the car to the frame exactly, whatever its size
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9; const z0 = (d.length - d.wheelbase) / 2; for (const X of [-1, 1]) for (const Y of [0, .55, 1]) for (const Z of [-1, 1]) { v.set(X * d.width / 2 * (Y === 1 ? .72 : 1), Y * d.height, Z * d.length / 2 * (Y === 1 ? .55 : 1)).project(c); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    const k = Math.max((x1 - x0) / 1.9, (y1 - y0) / 1.9), w = W * k, h = H * k; c.setViewOffset(W, H, W / 2 * (1 + (x0 + x1) / 2) - w / 2, H / 2 * (1 - (y0 + y1) / 2) - h / 2, w, h);
    for (const m of body.root.children) if (m.renderOrder === 1) m.visible = false; // the card paints its own shadow
    // once on black and once on white: the difference between the two is exactly how see-through each dot is
    const o = document.createElement('canvas'); o.width = W; o.height = H; const q = o.getContext('2d', { willReadFrequently: true }), gl = st.r.getContext(), take = g => { st.r.setClearColor(g, 1); st.r.render(st.sc, c); const p = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; }; // straight from the screen buffer: the paint keeps a mask where a canvas expects see-through
    const P0 = take(0x000000), P1 = take(0xffffff), B = q.createImageData(W, H), A = new Uint8Array(P1.length), a = B.data; for (let y = 0; y < H; y++) { const u = (H - 1 - y) * W * 4, v = y * W * 4; a.set(P0.subarray(u, u + W * 4), v); A.set(P1.subarray(u, u + W * 4), v); } let l = W, t = H, rr = 0, b = 0; for (let i = 0, n = 0; i < a.length; i += 4, n++) { const al = Math.max(0, Math.min(255, 255 - Math.min(A[i] - a[i], A[i + 1] - a[i + 1], A[i + 2] - a[i + 2]))); if (al > 0) for (let k2 = 0; k2 < 3; k2++) a[i + k2] = Math.min(255, a[i + k2] * 255 / al); a[i + 3] = al; if (al > 60) { const X = n % W, Y = n / W | 0; if (X < l) l = X; if (X > rr) rr = X; if (Y < t) t = Y; if (Y > b) b = Y; } } q.putImageData(B, 0, 0);
    if (rr <= l) return null; const z = document.createElement('canvas'); z.width = rr - l + 1; z.height = b - t + 1; z.getContext('2d').drawImage(o, -l, -t); return z;
  } finally { st.sc.remove(body.root); body.dispose(); idle = setTimeout(close, 2500); }
}
// one at a time, with a breath between cars so the screen never stutters
export const photo = (spec, wait, from) => line = line.catch(() => {}).then(() => new Promise(r => setTimeout(r, 30))).then(() => shoot(spec, wait, from));
