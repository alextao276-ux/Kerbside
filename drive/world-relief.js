// Mountains worn down by rain, worked out ahead of time (dev/bake_relief.mjs) and kept as small height files: the land follows them, and the light does too.
import * as THREE from 'three';
import { U, patch } from './shared.js';
const had = new Map(); export let relief = null;
export async function loadRelief(map) {
  relief = null; if (!['alpine', 'desert', 'roam'].includes(map)) return; if (had.has(map)) { relief = had.get(map); return; }
  try {
    const n0 = `relief-${map}.bin`; let r = await fetch(new URL('../art/' + n0, import.meta.url)).catch(() => null); if (!r?.ok) r = await fetch('art/' + n0); if (!r.ok) throw Error(n0);
    let b = new Uint8Array(await r.arrayBuffer()); if (b[0] === 31 && b[1] === 139) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const v = new DataView(b.buffer), n = v.getInt32(0, true), [x0, z0, cell, step, lo] = [4, 8, 12, 16, 20].map(o => v.getFloat32(o, true)), q = new Int32Array(n * n), h = new Float32Array(n * n), N = n * n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i, z = b[28 + k] | b[28 + N + k] << 8, A = i ? q[k - 1] : 0, B = j ? q[k - n] : 0; q[k] = (i && j ? A + B - q[k - n - 1] : i ? A : B) + ((z >> 1) ^ -(z & 1)); h[k] = lo + q[k] * step; }
    const at = (x, z) => { let u = (x - x0) / cell, w = (z - z0) / cell; if (u < 1 || w < 1 || u > n - 3 || w > n - 3) { u = Math.min(n - 3, Math.max(1, u)); w = Math.min(n - 3, Math.max(1, w)); } const i = u | 0, j = w | 0, f = u - i, g = w - j, c = (a, b, c, d, t) => b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))), R = k => c(h[k - 1], h[k], h[k + 1], h[k + 2], f), o = j * n + i; return c(R(o - n), R(o), R(o + n), R(o + 2 * n), g); };
    relief = { n, x0, z0, cell, h, at }; had.clear(); had.set(map, relief);
  } catch (e) { console.warn('relief unavailable, using the plain hills', e); }
}
export function heightTexture(h, n) { const d = new Uint16Array(n * n); for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(h[i]); const t = new THREE.DataTexture(d, n, n, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }
// Sunlight and sky for land seen from afar. Each vertex looks towards the sun across the height map: a ridge in the way puts it in shade. It also looks round for how much sky it sees.
export function shadeLand(mat, tex, x0, z0, size, n) {
  const u = { tHg: { value: tex }, uHg: { value: new THREE.Vector4(x0, z0, 1 / size, size / n) }, uSunDir: U.uSunDir }; mat.userData.own = [...(mat.userData.own || []), tex];
  return patch(mat, 'relief', s => { Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec2 vSh; uniform highp sampler2D tHg; uniform vec4 uHg; uniform vec3 uSunDir; float hgV(vec2 p){ return textureLod(tHg,(p-uHg.xy)*uHg.z,0.).r; }`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
      { vec2 L=uSunDir.xz; float l=max(length(L),.02),t=uHg.w*2.2,oc=0.,hi=0.; L/=l; float sl=uSunDir.y/l,y0=hgV(wP.xz);
        for(int i=0;i<13;i++){ float y=hgV(wP.xz+L*t); oc=max(oc,(y-y0-1.5-sl*t)/(3.+t*.045)); t*=1.42; }
        for(int i=0;i<8;i++){ float a=float(i)*.7854+.3; vec2 d=vec2(cos(a),sin(a)); hi+=max(0.,max((hgV(wP.xz+d*34.)-y0)/34.,(hgV(wP.xz+d*120.)-y0)/120.)); }
        vSh=vec2(1.-smoothstep(0.,1.,oc),1.-.62*smoothstep(.02,.95,hi/8.)); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vSh; uniform highp sampler2D tHg; uniform vec4 uHg; float hgF(vec2 p){ return texture2D(tHg,(p-uHg.xy)*uHg.z).r; }`)
      .replace('vec3 c=vec3(.2),Ng=N;', `{ float k=smoothstep(45.,150.,dist),e=uHg.w; if(k>.01){ vec3 q=vec3(hgF(vWp.xz-vec2(e,0.))-hgF(vWp.xz+vec2(e,0.)),2.*e,hgF(vWp.xz-vec2(0.,e))-hgF(vWp.xz+vec2(0.,e))); q=normalize(q); N=normalize(mix(N,q,k*smoothstep(.0,.06,1.-q.y))); } ao*=vSh.y; }\n vec3 c=vec3(.2),Ng=N;`)
      .replace('#include <lights_fragment_maps>', 'reflectedLight.directDiffuse*=vSh.x; reflectedLight.directSpecular*=vSh.x;\n#include <lights_fragment_maps>'); });
}
