// Shared by every drive module: global uniforms, shader patching, helpers.
import * as THREE from 'three';
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t,
  damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt)), smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
export const rng = seed => { let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ h >>> 15, h | 1); h ^= h + Math.imul(h ^ h >>> 7, h | 61); return ((h ^ h >>> 14) >>> 0) / 4294967296; }; };
// One object of uniforms, shared by reference. sky.js writes the weather ones, world.js the reflection ones.
const darkCube = () => { const t = new THREE.CubeTexture([0, 1, 2, 3, 4, 5].map(() => { const d = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); d.needsUpdate = true; return d; })); t.needsUpdate = true; return t; };
export const U = {
  uTime: { value: 0 },
  uWet: { value: 0 },        // 0 dry .. 1 soaked: darkens and smooths ground, fills puddles
  uRain: { value: 0 },       // falling rain now, 0..1
  uSnow: { value: 0 },       // snow lying on up-facing surfaces, 0..1
  uNight: { value: 0 },      // 0 day .. 1 night: windows, lamps
  uWind: { value: new THREE.Vector2(1, .3) },
  uSunDir: { value: new THREE.Vector3(.4, .7, .3) },   // unit, towards sun or moon
  uSunColor: { value: new THREE.Color(1, 1, 1) },       // linear, includes intensity
  uAmbient: { value: new THREE.Color(.3, .35, .45) },   // linear average sky light
  uFogColor: { value: new THREE.Color(.6, .7, .8) }, uFogDensity: { value: .0006 },
  uRefl: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uReflOn: { value: 0 }, // planar reflection of plane y=0
  uCarPos: { value: new THREE.Vector3() }, uCarFwd: { value: new THREE.Vector3(0, 0, 1) }, uHead: { value: 0 },
  uStreet: { value: new THREE.Vector4(0, 0, 13, 1) }, // what slides across the paint: strength, metres driven, distance to the frontage, height scale (1 city, .35 trees)
  uCubeA: { value: darkCube() }, uCubeB: { value: darkCube() }, uCubePA: { value: new THREE.Vector3() }, uCubePB: { value: new THREE.Vector3() }, uCubeK: { value: new THREE.Vector4(0, 0, 0, 0) }, // live surroundings: on, fade between the two, sharpest usable level, road height
  uNeon: { value: 0 }, // coloured signs in those reflections, 0..1 // player car, headlamps 0..1
};
// Chain several shader patches on one material. fn(shader) edits shader.vertexShader / fragmentShader / uniforms.
export function patch(mat, key, fn) {
  const list = mat.userData.patches ??= [];
  list.push([key, fn]);
  mat.onBeforeCompile = (s, r) => { for (const [, f] of list) f(s, r); };
  mat.customProgramCacheKey = () => list.map(p => p[0]).join('|');
  mat.needsUpdate = true; return mat;
}
// Player-car materials write alpha 0 into the HDR target, so motion blur leaves the car sharp.
export const markCar = m => patch(m, 'car', s => { s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + (m.transparent ? '' : 'gl_FragColor.a = 0.0;')); });
export const NOISE = /* glsl */`
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec2 h22(vec2 p){float n=h21(p);return vec2(n,h21(p+n+17.1));}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vnoise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
`;
// Reflections of the street a car is in: frontages, lit windows, signs and lamp heads that stream over paint and glass as it moves. rgb = light, a = cover.
export const STREET = /* glsl */`
uniform vec4 uStreet; uniform float uNight,uNeon; uniform vec3 uCarPos,uCarFwd,uAmbient,uSunColor,uSunDir;
vec4 kbStreet(vec3 P, vec3 R){ if(uStreet.x<.01) return vec4(0.); vec3 F=uCarFwd,S=vec3(F.z,0.,-F.x),q=P-uCarPos; float rs=dot(R,S),sd=rs<0.?-1.:1.,a=0.; vec3 c=vec3(0.);
 float t=(uStreet.z-sd*dot(q,S))/max(abs(rs),.02),al=uStreet.y+dot(q,F)+t*dot(R,F),y=P.y+t*R.y,fa=fwidth(al),fy=fwidth(y);
 if(t<320.&&y>-.4){ float cell=floor(al/15.),r=h21(vec2(mod(cell,997.),sd*3.+9.)),r2=h21(vec2(mod(cell,997.)+31.,sd+5.)); float H=mix(5.,34.,r*r)*uStreet.w; if(uStreet.w<.6)H*=.55+.9*vnoise(vec2(al*.7,sd*5.));
  a=1.-smoothstep(H-.5-fy,H+.5+fy,y); float gx=abs(fract(al/15.)-.5); a*=mix(1.,1.-smoothstep(.46,.49,gx),step(fa,4.)*.8);
  vec3 base=mix(vec3(.16,.15,.15),vec3(.34,.27,.22),r2); if(uStreet.w<.6) base=vec3(.05,.085,.035); float day=max(dot(vec3(-S.x*sd,0.,-S.z*sd),uSunDir),0.); c=base*(uAmbient*.75+uSunColor*(.06+.32*day));
  if(uStreet.w>.6){ vec2 w=vec2(al/1.9,y/3.1),wi=floor(w),wf=fract(w); float win=smoothstep(.14,.2,wf.x)*smoothstep(.86,.8,wf.x)*smoothstep(.2,.28,wf.y)*smoothstep(.86,.78,wf.y)*step(3.6,y),lit=step(.58,h21(mod(wi,vec2(731.,97.))+sd*3.)),k=1.-smoothstep(.5,1.6,max(fa/1.9,fy/3.1));
   vec3 wl=mix(vec3(.05,.07,.09)*(uAmbient+.05),vec3(1.,.72,.42)*.55*lit,uNight); c=mix(c,wl,mix(.35,win,k)*(1.-.25*(1.-k))); float sh=smoothstep(.6,.9,y)*smoothstep(4.,3.4,y); vec3 hue=.5+.5*cos(6.283*(r2+vec3(0.,.33,.67))); c+=sh*uNight*mix(vec3(1.,.8,.55)*.8,hue*hue*2.6,step(.45,r)*uNeon); }
  a*=smoothstep(320.,110.,t)*smoothstep(-.4,.1,y); }
 if(R.y>.1){ float u=(8.4-P.y)/R.y; vec2 g=vec2((fract((uStreet.y+dot(q,F)+u*dot(R,F))/29.)-.5)*29.,abs(dot(q,S)+u*rs)-uStreet.z*.55); g.x*=.55; float l=exp(-dot(g,g)*2.2)*uNight; c=mix(c,vec3(1.,.74,.44)*16.,l*step(.6,uStreet.w)); a=max(a,l*step(.6,uStreet.w)); }
 return vec4(c,a*uStreet.x); }
`;
// The live surroundings. The cube was taken at one point, so a ray is first followed to the road or the frontages and looked up from there: reflections then slide past as they should.
export const PROBE = /* glsl */`
uniform samplerCube uCubeA,uCubeB; uniform vec3 uCubePA,uCubePB; uniform vec4 uCubeK;
vec3 kbProbe(vec3 P,vec3 R,float rough){ vec3 F=uCarFwd,S=vec3(F.z,0.,-F.x),q=P-uCarPos; float rs=dot(R,S),t=140.,w=max(uStreet.z,9.); float qs=dot(q,S); if(abs(rs)>.002){ float ts=((rs<0.?-w:w)-qs)/rs; if(ts>0.) t=min(t,ts); } if(R.y<-.01) t=min(t,max((uCubeK.w-P.y)/R.y,0.)); vec3 H=P+R*t;
 float l=clamp(sqrt(rough)*uCubeK.z*.92-.55,0.,uCubeK.z); vec3 b=textureLod(uCubeB,H-uCubePB,l).rgb,a=textureLod(uCubeA,H-uCubePA,l).rgb; return min(mix(b,a,uCubeK.y),vec3(9.)); }
`;
export const probeU = s => Object.assign(s.uniforms, { uCubeA: U.uCubeA, uCubeB: U.uCubeB, uCubePA: U.uCubePA, uCubePB: U.uCubePB, uCubeK: U.uCubeK });
// Give a plain standard material the live surroundings in place of the blurred sky
export const probed = s => { probeU(s); streetU(s); const have = s.fragmentShader, pars = (STREET.match(/uniform[^;]*;/g) || []).join('\n').split(';').map(x => x.trim()).filter(Boolean).flatMap(l => { const [, ty, names] = l.match(/uniform (\w+) (.*)/); return names.split(',').filter(n => !new RegExp('uniform[^;]*\\b' + n.trim() + '\\b').test(have)).map(n => `uniform ${ty} ${n.trim()};`); }).join('\n');
  s.fragmentShader = s.fragmentShader.replace('void main() {', pars + PROBE + '\nvoid main() {').replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#ifdef USE_ENVMAP
if(uCubeK.x>.01){ vec3 kP=cameraPosition+(vec4(-vViewPosition,0.)*viewMatrix).xyz,kR=inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix); radiance=mix(radiance,kbProbe(kP,kR,material.roughness),uCubeK.x*(1.-smoothstep(.38,.72,material.roughness))); }
#endif`); };
export const streetU = s => Object.assign(s.uniforms, { uStreet: U.uStreet, uNight: U.uNight, uNeon: U.uNeon, uCarPos: U.uCarPos, uCarFwd: U.uCarFwd, uAmbient: U.uAmbient, uSunColor: U.uSunColor, uSunDir: U.uSunDir });
export function disposeTree(o) { o.traverse(n => { n.geometry?.dispose?.(); for (const m of [].concat(n.material || [])) { for (const k in m) m[k]?.isTexture && m[k].dispose(); m.dispose?.(); } }); }
