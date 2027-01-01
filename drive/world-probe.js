// What the cars mirror: the real street, photographed all round from the player's car, one direction a frame, into a small cube of light.
// Three cubes take turns: two are on show and cross-fade, the third is being painted, so nothing ever pops and no cube reads itself.
import * as THREE from 'three';
import { U } from './shared.js';
const SIZE = { low: 0, medium: 192, high: 320, ultra: 448 };
export function createProbe(renderer, scene) {
  let rts = [], size = 0, face = 0, k = 0, fill = 0, rig = null; const at = [0, 1, 2].map(() => new THREE.Vector3()), blank = U.uCubeA.value, hid = [], off = o => { if (o && o.visible) { o.visible = false; hid.push(o); } };
  const free = () => { for (const r of rts) r.dispose(); rts = []; U.uCubeA.value = U.uCubeB.value = blank; U.uCubeK.value.set(0, 0, 0, 0); face = fill = 0; };
  function setQuality(n) { const s = SIZE[n] ?? 320; if (s === size) return; free(); size = s; if (!s) return; rts = [0, 1, 2].map(() => new THREE.WebGLCubeRenderTarget(s, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter })); rig = new THREE.CubeCamera(.4, 900, rts[0]); rig.coordinateSystem = renderer.coordinateSystem; rig.updateCoordinateSystem(); k = 0; }
  // pos: the car; hide: things that must not see themselves; lite: scenery too small to matter in a reflection
  function update(pos, hide, lite, faces = 1) {
    if (!size) return; const keep = renderer.getRenderTarget(), kf = renderer.getActiveCubeFace(), sm = renderer.shadowMap, au = sm.autoUpdate, nu = sm.needsUpdate, on = U.uReflOn.value, env = scene.environmentIntensity; hid.length = 0; for (const o of hide) off(o); for (const o of lite) off(o); for (const o of scene.children) if (o.userData.noReflect) off(o);
    sm.autoUpdate = false; sm.needsUpdate = false; U.uReflOn.value = 0; const n = fill < 2 ? 6 : faces;
    for (let i = 0; i < n; i++) {
      const rt = rts[k]; if (!face) { at[k].set(pos.x, pos.y + .95, pos.z); rig.position.copy(at[k]); rig.updateMatrixWorld(true); }
      rt.texture.generateMipmaps = face === 5; renderer.setRenderTarget(rt, face, 0); if (!renderer.autoClear) renderer.clear(); renderer.render(scene, rig.children[face]);
      if (++face > 5) { face = 0; fill = Math.min(2, fill + 1); U.uCubeB.value = fill > 1 ? U.uCubeA.value : rt.texture; U.uCubePB.value.copy(fill > 1 ? U.uCubePA.value : at[k]); U.uCubeA.value = rt.texture; U.uCubePA.value.copy(at[k]); k = (k + 1) % 3; }
    }
    renderer.setRenderTarget(keep, kf); sm.autoUpdate = au; sm.needsUpdate = nu; U.uReflOn.value = on; scene.environmentIntensity = env; for (const o of hid) o.visible = true;
    U.uCubeK.value.set(1, fill > 1 ? (face + 1) / 6 : 1, Math.log2(size) - 1, pos.y);
  }
  return { update, setQuality, reset() { fill = face = 0; }, dispose: free };
}
