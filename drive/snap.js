// A small photo studio: builds a car out of sight and returns one JPEG sheet with four views, so its shape can be compared with a real photo.
import * as T from 'three';
import { createBody } from './body.js';
import { cleanSpec, defaultCustom } from './specs.js';
export async function snap(spec, testOnly = false) {
  const s = cleanSpec(spec), body = await createBody(s, defaultCustom(s), { quality: 'medium' });
  if (testOnly) { body.dispose(); return true; }
  const r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }), W = 700, H = 460; r.setPixelRatio(1); r.setSize(W, H); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = .75;
  try {
    const es = new T.Scene(); es.background = new T.Color(.10, .11, .12); const add = (x, y, z, w, h, rx, ry, i) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(i, i, i), side: T.DoubleSide })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); es.add(m); };
    for (const x of [-5, -1.7, 1.7, 5]) add(x, 5, 0, .7, 14, Math.PI / 2, 0, 7); add(9, 2.5, 2, 9, 4, 0, -Math.PI / 2, 1.3); add(0, 2.4, 10, 9, 3.4, 0, Math.PI, 1.1);
    const pm = new T.PMREMGenerator(r), env = pm.fromScene(es, .02), sc = new T.Scene(); sc.background = new T.Color(0xc9ccd0); sc.environment = env.texture; sc.add(body.root);
    const sun = new T.DirectionalLight(0xffffff, 1.4); sun.position.set(3, 8, 4); sc.add(sun);
    for (let i = 0; i < 12; i++) body.update(.04, { steer: 0, spin: [0, 0, 0, 0], susp: [0, 0, 0, 0], head: .2 });
    const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2; const x = c.getContext('2d'), k = Math.max(1, s.dims.length / 4.8, s.dims.height / 1.6), y = s.dims.height * .43;
    [[[5.1, 1.35, 4.8], 28], [[9.5, 1.0, 0], 31], [[0, .85, 8.6], 18], [[4.7, 1.5, -5.2], 28]].forEach(([p, f], i) => { const cam = new T.PerspectiveCamera(f, W / H, .05, 60); cam.position.set(p[0] * k, p[1] * k, p[2] * k); cam.lookAt(0, y, 0); r.render(sc, cam); x.drawImage(r.domElement, i % 2 * W, (i >> 1) * H); });
    env.dispose(); pm.dispose(); return await new Promise(ok => c.toBlob(ok, 'image/jpeg', .88));
  } finally { body.dispose(); r.dispose(); r.forceContextLoss(); }
}
