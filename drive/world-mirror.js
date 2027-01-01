// Mirror image of the plane y = 0 for puddles, wet streets and water, drawn once per frame into U.uRefl.
import * as THREE from 'three';
import { U } from './shared.js';
export function createMirror(renderer, scene, { quality, need, hide: hideOwn }) {
  let rt = null; const mir = new THREE.PerspectiveCamera(), plane = new THREE.Plane(), clip = new THREE.Vector4(), q4 = new THREE.Vector4(), rotM = new THREE.Matrix4(), look = new THREE.Vector3(), up = new THREE.Vector3(), camW = new THREE.Vector3(), size = new THREE.Vector2(), hid = [], tmpM = new THREE.Matrix4();
  const freeRefl = () => { rt?.dispose(); rt = null; U.uRefl.value = null; }, blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true; U.uRefl.value = blank;
  const last = new Float64Array(8); let skip = false;
  function beforeRender(camera, hide = []) {
    const Q = quality(), wetOn = U.uWet.value > .02, want = Q.refl > 0 && need(wetOn); if (!want) { U.uReflOn.value = 0; return; }
    renderer.getDrawingBufferSize(size).multiplyScalar(renderer.kbRatio || 1); const sc = Q.refl * (wetOn ? 1 : .75), w = Math.max(64, Math.round(size.x * sc)), h = Math.max(64, Math.round(size.y * sc));
    if (!rt || rt.width !== w || rt.height !== h) { freeRefl(); rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, samples: 0 }); rt.texture.name = 'refl'; }
    // Drawn every other frame unless on ultra: the shader looks the picture up with the matrix it was drawn with, so it stays put. A jump, a turn or a new lens redraws at once.
    camera.updateMatrixWorld(); const m = camera.matrixWorld.elements, o = last; if (skip && Q.refl < .7 && U.uRefl.value === rt.texture && U.uReflOn.value === 1 && Math.hypot(m[12] - o[0], m[13] - o[1], m[14] - o[2]) < 2.2 && m[8] * o[3] + m[9] * o[4] + m[10] * o[5] > .9994 && camera.projectionMatrix.elements[0] === o[6] && camera.projectionMatrix.elements[8] === o[7]) { skip = false; return; }
    skip = true; o[0] = m[12]; o[1] = m[13]; o[2] = m[14]; o[3] = m[8]; o[4] = m[9]; o[5] = m[10]; o[6] = camera.projectionMatrix.elements[0]; o[7] = camera.projectionMatrix.elements[8];
    camW.setFromMatrixPosition(camera.matrixWorld); rotM.extractRotation(camera.matrixWorld); look.set(0, 0, -1).applyMatrix4(rotM).add(camW); mir.position.set(camW.x, -camW.y, camW.z); up.set(0, 1, 0).applyMatrix4(rotM); up.y = -up.y; mir.up.copy(up); look.y = -look.y; mir.lookAt(look); mir.far = camera.far; mir.near = camera.near; mir.updateMatrixWorld(); mir.projectionMatrix.copy(camera.projectionMatrix);
    // lookAt with a mirrored up vector gives a proper camera whose picture is flipped left to right; the texture matrix undoes that by itself
    U.uReflMat.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(mir.projectionMatrix).multiply(mir.matrixWorldInverse);
    plane.setComponents(0, 1, 0, .02).applyMatrix4(mir.matrixWorldInverse); clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); const e = mir.projectionMatrix.elements; q4.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); clip.multiplyScalar(2 / clip.dot(q4)); e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w; mir.projectionMatrixInverse.copy(mir.projectionMatrix).invert();
    hid.length = 0; const off = o => { if (o && o.visible) { o.visible = false; hid.push(o); } }; hideOwn(off); for (const o of hide) off(o); for (const o of scene.children) if (o.userData.noReflect) off(o);
    const keep = renderer.getRenderTarget(), au = renderer.shadowMap.autoUpdate, nu = renderer.shadowMap.needsUpdate, on = U.uReflOn.value; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false; U.uReflOn.value = 0; U.uRefl.value = blank;
    renderer.setRenderTarget(rt); if (!renderer.autoClear) renderer.clear(); renderer.render(scene, mir); renderer.setRenderTarget(keep); renderer.shadowMap.autoUpdate = au; renderer.shadowMap.needsUpdate = nu; for (const o of hid) o.visible = true;
    U.uRefl.value = rt.texture; U.uReflOn.value = 1;
  }
  return { render: beforeRender, free() { freeRefl(); U.uRefl.value = blank; U.uReflOn.value = 0; }, dispose() { freeRefl(); blank.dispose(); } };
}
