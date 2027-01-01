// Materials for the car: layered paint, one attribute-driven material for every trim part (so all of it is a single draw), glass, tyre, blur disc, contact shadow, glow, flames.
import * as THREE from 'three';
import { U, NOISE, STREET, PROBE, streetU, probeU, probed, patch, markCar, rng } from './shared.js';

const col = h => new THREE.Color(h);
const BUMP = /* glsl */`
vec3 kbBump(vec3 vp, vec3 n, vec2 dH){ vec3 sx=dFdx(vp), sy=dFdy(vp), r1=cross(sy,n), r2=cross(n,sx); float det=dot(sx,r1); vec3 g=sign(det)*(dH.x*r1+dH.y*r2); return normalize(max(abs(det),1e-12)*n-g); }`;
let flakeTex, tyreTex;
// RG = random flake tilt, B = smooth orange-peel height, A = random
export function flakes() {
  if (flakeTex) return flakeTex; const N = 256, d = new Uint8Array(N * N * 4), r = rng('flake'), h = new Float32Array(N * N);
  for (let k = 0; k < 420; k++) { const cx = r() * N, cy = r() * N, w = 5 + r() * 7, a = r() - .5; for (let y = -20; y <= 20; y++) for (let x = -20; x <= 20; x++) h[((cy + y + N) % N | 0) * N + ((cx + x + N) % N | 0)] += a * Math.exp(-(x * x + y * y) / (w * w)); }
  for (let i = 0; i < N * N; i++) { const a = r() * 6.283, m = Math.pow(r(), 1.6) * 127; d[i * 4] = 128 + Math.cos(a) * m; d[i * 4 + 1] = 128 + Math.sin(a) * m; d[i * 4 + 2] = Math.max(0, Math.min(255, 128 + h[i] * 60)); d[i * 4 + 3] = r() * 255; }
  flakeTex = new THREE.DataTexture(d, N, N); flakeTex.wrapS = flakeTex.wrapT = THREE.RepeatWrapping; flakeTex.magFilter = THREE.LinearFilter; flakeTex.minFilter = THREE.LinearMipmapLinearFilter; flakeTex.generateMipmaps = true; flakeTex.anisotropy = 4; flakeTex.needsUpdate = true; return flakeTex;
}
const FINISH = {
  gloss:    { metalness: 0, roughness: .55, clearcoat: 1, clearcoatRoughness: .012, flake: 0, pearl: 0 },
  metallic: { metalness: .34, roughness: .46, clearcoat: 1, clearcoatRoughness: .014, flake: .8, pearl: 0 },
  pearl:    { metalness: .22, roughness: .42, clearcoat: 1, clearcoatRoughness: .013, flake: .45, pearl: 1 },
  matte:    { metalness: .10, roughness: .50, clearcoat: .45, clearcoatRoughness: .30, flake: .15, pearl: 0 },
  chrome:   { metalness: 1, roughness: .055, clearcoat: .3, clearcoatRoughness: .02, flake: 0, pearl: 0 },
};
export function paintMaterial(lines) {
  const m = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide }), u = m.userData.u = { uLines: { value: lines }, uSkinN: { value: null }, uSkinOn: { value: 0 }, uRoofX: { value: 9 }, uFlakeT: { value: flakes() }, uFlake: { value: 0 }, uPearl: { value: 0 }, uPeel: { value: 1 }, uStripe: { value: 0 }, uStripeC: { value: new THREE.Color(1, 1, 1) }, uSideY: { value: new THREE.Vector2(.3, .4) }, uSpeed: { value: 0 }, uCarT: { value: 0 }, uReg: { value: new THREE.Vector4(1, .8, 1.3, 4.5) }, uRoofC: { value: new THREE.Vector4() }, uHoodC: { value: new THREE.Vector4() }, uWrap: { value: 0 }, uWA: { value: new THREE.Color() }, uWB: { value: new THREE.Color() }, uWS: { value: 1 } };
  patch(m, 'kbpaint8', s => {
    streetU(s); probeU(s);
    Object.assign(s.uniforms, u, { uWet: U.uWet, uRain: U.uRain, uSnow: U.uSnow, uTime: U.uTime });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aLuv; attribute float aAo; varying vec2 vLuv; varying vec3 vObj; varying vec3 vON; varying float vAo;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLuv=aLuv; vObj=position; vON=normal; vAo=aAo;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vLuv; varying vec3 vObj; varying vec3 vON; varying float vAo;
uniform sampler2D uLines, uFlakeT, uSkinN; uniform float uSkinOn, uRoofX; uniform mat3 normalMatrix; uniform float uFlake,uPearl,uPeel,uStripe,uWet,uRain,uSnow,uTime,uSpeed; uniform vec3 uStripeC,uWA,uWB; uniform vec2 uSideY; uniform vec4 uReg,uRoofC,uHoodC; uniform float uWrap,uWS;
${NOISE}${BUMP}${STREET}${PROBE}
float kbN3(vec3 p){ return mix(vnoise(p.xy+floor(p.z)*7.3),vnoise(p.xy+(floor(p.z)+1.)*7.3),smoothstep(0.,1.,fract(p.z))); }
float kbLine, kbBack, kbBead, kbDirt; vec3 kbA; vec2 kbP;
vec2 kbDrops(vec2 p, float dens, out float cov){ vec2 i=floor(p), f=fract(p)-.5; vec2 r=h22(i); vec2 o=f-(r-.5)*.5; float rad=.12+.26*r.x*r.y; float d=length(o); cov=step(r.y,dens)*smoothstep(rad,rad*.72,d); return cov*o/rad; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
kbBack = gl_FrontFacing ? 0. : 1.;
float ax0 = abs(vObj.x); vec2 ln = texture2D(uLines, vLuv).rg; kbLine = vObj.x < 0. ? max(ln.r, ln.g) : ln.r; { vec2 tw = fwidth(vLuv)*vec2(textureSize(uLines,0)); kbLine = mix(smoothstep(.42,.80,kbLine), min(kbLine*1.15,1.), clamp(max(tw.x,tw.y)-.35,0.,1.)); }
kbA = abs(vON); kbP = kbA.y > max(kbA.x,kbA.z) ? vObj.xz : kbA.x > kbA.z ? vObj.zy : vObj.xy;
{ // panels in their own colour, then the printed wrap, then stripes
 float up = smoothstep(.50,.62,vON.y), hd = up*smoothstep(uReg.x-.06,uReg.x-.02,vObj.z)*step(vObj.y,uReg.z), rf = smoothstep(uReg.y,uReg.y+.03,vObj.y)*smoothstep(.25,.4,vON.y+smoothstep(uReg.y+.05,uReg.y+.2,vObj.y)*.5);
 diffuseColor.rgb = mix(diffuseColor.rgb,uRoofC.rgb,uRoofC.a*rf*(1.-smoothstep(uRoofX-fwidth(ax0),uRoofX+fwidth(ax0),ax0))); diffuseColor.rgb = mix(diffuseColor.rgb,uHoodC.rgb,uHoodC.a*hd*(1.-rf));
 if(uWrap>.5){ vec3 q=vObj*uWS; q.x=abs(q.x); vec3 c0=diffuseColor.rgb; float a=0.,b=0.,z01=clamp(vObj.z/uReg.w+.5,0.,1.);
  if(uWrap<1.5){ float n=kbN3(q*vec3(2.4,2.8,1.7)+3.)*.65+kbN3(q.zxy*vec3(5.,5.5,5.)+9.)*.35, w=fwidth(n)+.004; a=smoothstep(.52-w,.52+w,n); b=smoothstep(.62-w,.62+w,kbN3(q.yzx*vec3(3.1,2.2,2.6)+21.)*.7+n*.3); }
  else if(uWrap<2.5){ float t=1.-z01; a=smoothstep(.25,.8,t+(vnoise(vec2(q.z,q.y)*60.)-.5)*.10); b=smoothstep(.72,1.05,t)*.8; }
  else if(uWrap<3.5){ float t=vObj.z*1.1+vObj.y*1.5-ax0; t*=uWS*1.3; float f=fract(t*.55),w=fwidth(t*.55)+.002; a=smoothstep(.30-w,.30+w,f)*(1.-smoothstep(.62-w,.62+w,f)); b=smoothstep(.68-w,.68+w,f)*(1.-smoothstep(.75-w,.75+w,f)); }
  else if(uWrap<4.5){ vec2 g=(kbA.y>.7?q.xz:q.yz)*vec2(3.2,2.6); g.x+=g.y*.577; vec2 i=floor(g),f=g-i; float tr=step(1.,f.x+f.y),h=h21(mod(i,vec2(83.,79.))+tr*.37); float fade=smoothstep(.95,.15,z01); a=step(1.-.75*fade,h); b=step(1.-.32*fade,h21(mod(i,vec2(71.,67.))+tr*.71+5.)); }
  else if(uWrap<5.5){ vec2 g=(kbA.y>.7?q.xz:q.yz)*5.; float ck=mod(floor(g.x)+floor(g.y),2.); a=ck*smoothstep(.62,.30,z01+(h21(floor(g))-.5)*.22); }
  else if(uWrap<6.5){ vec2 g=kbP*150.*uWS; vec2 i=floor(g/2.); float tw=mod(i.x+i.y,2.),fd=clamp(1.-fwidth(g.x)*.7,0.,1.); a=1.; diffuseColor.rgb=mix(vec3(.022),vec3(.012+.045*tw),fd); c0=diffuseColor.rgb; }
  else if(uWrap<7.5){ float n=fbm(vec2(vObj.y*5.+ax0*3.,vObj.z*1.6)*uWS)*.9, t=(1.-z01)*1.5-n*.95+vObj.y*.25,w=fwidth(t)+.01; a=1.-smoothstep(.10-w,.10+w,t); b=(1.-smoothstep(.0-w,.0+w,t)); a=1.-smoothstep(.16-w,.16+w,t); }
  else { float s=0.,s2=0.; vec2 g=(kbA.y>.7?q.xz:q.yz)*2.6; for(int k=0;k<3;k++){ vec2 u=g*(1.+float(k)*1.3)+float(k)*5.1,i=floor(u),f=fract(u)-.5; vec2 r=h22(mod(i,vec2(89.,97.))); float d=length(f-(r-.5)*.5)+(vnoise(u*5.)-.5)*.16,R=.06+.24*r.x*r.x,w=fwidth(d)+.004; float m=1.-smoothstep(R-w,R+w,d); if(r.y>.5)s=max(s,m); else s2=max(s2,m); } a=s; b=s2; }
  if(uWrap<5.5||uWrap>6.5) diffuseColor.rgb=mix(mix(c0,uWA,a),uWB,b); }
}
float ax = abs(vObj.x), aw = fwidth(vObj.x)+1e-4, ay = fwidth(vObj.y)+1e-4, st = 0.;
if (uStripe > 2.5) st = smoothstep(uSideY.x-ay,uSideY.x+ay,vObj.y)*(1.-smoothstep(uSideY.y-ay,uSideY.y+ay,vObj.y))*smoothstep(.55,.62,kbA.x) + smoothstep(uSideY.x-.026-ay,uSideY.x-.026+ay,vObj.y)*(1.-smoothstep(uSideY.x-.014-ay,uSideY.x-.014+ay,vObj.y))*smoothstep(.55,.62,kbA.x);
else if (uStripe > 1.5) st = 1.-smoothstep(.19-aw,.19+aw,ax);
else if (uStripe > .5) st = smoothstep(.055-aw,.055+aw,ax)*(1.-smoothstep(.25-aw,.25+aw,ax)) + smoothstep(.268-aw,.268+aw,ax)*(1.-smoothstep(.282-aw,.282+aw,ax));
diffuseColor.rgb = mix(diffuseColor.rgb, uStripeC, clamp(st,0.,1.));
float low = 1.-smoothstep(.12,.75,vObj.y); float dn = fbm(kbP*3.1+7.)*.6+vnoise(kbP*23.)*.4;
kbDirt = clamp((.05+.30*uWet)*low*low*smoothstep(.25,.8,dn+low*.35),0.,.75);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.12,.095,.07), kbDirt);
float sn = uSnow*smoothstep(.55,.85,vON.y+(vnoise(kbP*9.)-.5)*.25)*.85*(1.-.5*uSpeed); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86,.89,.93), sn);
diffuseColor.rgb *= 1.-.93*kbLine; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), kbBack);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor,.9,max(kbDirt*.8,sn)), .85, max(kbBack,kbLine*.8));')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= (1.-kbBack)*(1.-kbDirt)*(1.-sn)*(1.-kbLine);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uSkinOn > .5 && vLuv.x >= 0.) { vec3 sN = texture2D(uSkinN, vLuv).xyz; if (dot(sN,sN) > .25) { sN.x *= vObj.x < 0. ? -1. : 1.; sN = normalize(normalMatrix*sN); normal = gl_FrontFacing ? sN : -sN; } }
vec3 kbGeoN = normal; vec4 fk = texture2D(uFlakeT, kbP*7.);
{ float hL = -kbLine*.0018; normal = kbBump(-vViewPosition, normal, vec2(dFdx(hL),dFdy(hL))); }
vec3 kbLN = normal;
if (uFlake > .001 && kbBack < .5) { vec3 tn = normalize(cross(normal, vec3(.13,.97,.21))), bn = cross(normal, tn); vec2 fp = kbP*19.; float ff = 1.-smoothstep(.25,1.1,max(length(dFdx(fp)),length(dFdy(fp)))*256.*.5); vec2 q = (texture2D(uFlakeT, fp).rg-.5); normal = normalize(normal + (tn*q.x+bn*q.y)*uFlake*.34*ff); }`)
      .replace('#include <clearcoat_normal_fragment_begin>', `#ifdef USE_CLEARCOAT
vec3 clearcoatNormal = kbLN;
{ float hp = texture2D(uFlakeT, kbP*1.3).b*.00016*uPeel; clearcoatNormal = kbBump(-vViewPosition, clearcoatNormal, vec2(dFdx(hp),dFdy(hp)));
kbBead = 0.; float wetN = max(uRain, uWet*.55);
if (wetN > .02 && kbBack < .5) { float fade = 1.-smoothstep(.006,.022,length(fwidth(kbP))); if (fade > .01) { vec2 pp = kbP; pp.y += kbA.y > .7 ? 0. : uTime*.012*uRain; float c1,c2; vec2 g = kbDrops(pp*46., .75*wetN, c1)+kbDrops(pp*83.+9., .6*wetN, c2); kbBead = max(c1,c2)*fade; vec3 tn = normalize(cross(clearcoatNormal, vec3(.13,.97,.21))), bn = cross(clearcoatNormal, tn); clearcoatNormal = normalize(clearcoatNormal + (tn*g.x+bn*g.y)*.75*fade); normal = normalize(mix(normal, clearcoatNormal, kbBead*.6)); } } }
#endif`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
float kbNV = saturate(dot(kbGeoN, normalize(vViewPosition)));
// flake paint goes deep at the edges and lights up face-on; every colour gets a little of it
{ float fl = clamp(uFlake*1.1+.10,0.,1.), ev = pow(1.-kbNV,1.5); vec3 dc = material.diffuseColor; // looking in at a slant means looking through more pigment: the colour deepens and grows richer, never greyer
 material.diffuseColor = mix(dc, dc*mix(vec3(1.16),pow(max(dc,vec3(1e-3))/max(max(dc.r,max(dc.g,dc.b)),1e-3),vec3(.6))*.52,ev), fl); material.specularColor *= mix(1., mix(1.10,.60,ev), fl*(1.-kbBack));
#ifdef USE_CLEARCOAT
 material.clearcoatF0 = vec3(.062);
#endif
}
if (uPearl > 0.) { float f = pow(1.-kbNV, 2.2); material.diffuseColor = mix(material.diffuseColor, material.diffuseColor.gbr*.55+vec3(.06,.05,.12), f*.55*uPearl); material.specularColor = mix(material.specularColor, vec3(.55,.42,.85), f*.35*uPearl); }
material.clearcoat *= (1.-kbBack)*(1.-kbLine)*(1.-kbDirt*.75)*(1.-sn);`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#ifdef USE_CLEARCOAT
{ vec3 wP = cameraPosition + (vec4(-vViewPosition,0.)*viewMatrix).xyz, wR = inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), viewMatrix); 
 if(uCubeK.x>.01){ vec3 wB = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix); clearcoatRadiance = mix(clearcoatRadiance, kbProbe(wP,wR,material.clearcoatRoughness), uCubeK.x*(1.-smoothstep(.38,.72,material.clearcoatRoughness))); radiance = mix(radiance, kbProbe(wP,wB,material.roughness), uCubeK.x*(1.-smoothstep(.5,.85,material.roughness))); }
 else { vec4 sr = kbStreet(wP, wR); clearcoatRadiance = mix(clearcoatRadiance, sr.rgb, sr.a); radiance = mix(radiance, sr.rgb, sr.a*.55); } }
#endif`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
if (uFlake > .02 && kbBack < .5) { // single flakes that catch the sun and the lamps
 vec2 sp = kbP*620.; vec2 si = floor(sp); float px = max(length(dFdx(sp)),length(dFdy(sp))), sf = 1.-smoothstep(.5,1.7,px); vec2 sr2 = h22(mod(si,vec2(911.,877.)))-.5; vec3 hN = normalize(normalize(vViewPosition)+normalize((viewMatrix*vec4(uSunDir,0.)).xyz)), t1 = normalize(cross(kbLN, vec3(.13,.97,.21))), t2 = cross(kbLN,t1);
 float gl = pow(max(dot(normalize(kbLN+(t1*sr2.x+t2*sr2.y)*1.1), hN),0.), 260.)*smoothstep(.55,.2,length(fract(sp)-.5)); reflectedLight.directSpecular += gl*sf*uFlake*7.*(reflectedLight.directDiffuse*2.+uSunColor*.12*dot(reflectedLight.directDiffuse,vec3(.4)))*(1.-kbLine); }
{ float a = vAo*(1.-.75*kbLine); reflectedLight.indirectDiffuse *= a; reflectedLight.indirectSpecular *= mix(a, 1., .25)*mix(1.,.25,kbBack);
#ifdef USE_CLEARCOAT
clearcoatSpecularIndirect *= mix(a*a, 1., .15);
#endif
}`);
  });
  return markCar(m);
}
export function setPaint(m, custom, sideY) {
  const f = FINISH[custom.finish] || FINISH.gloss, c = col(custom.paint), u = m.userData.u;
  if (custom.finish === 'chrome') c.lerp(new THREE.Color(.95, .95, .96), .8);
  m.color.copy(c); m.metalness = f.metalness; m.roughness = f.roughness; m.clearcoat = f.clearcoat; m.clearcoatRoughness = f.clearcoatRoughness;
  u.uFlake.value = f.flake; u.uPearl.value = f.pearl; u.uPeel.value = custom.finish === 'matte' ? 2.5 : 1; u.uStripe.value = ({ none: 0, twin: 1, single: 2, side: 3 })[custom.stripe] ?? 0; u.uStripeC.value.copy(col(custom.stripeColor)); if (sideY) u.uSideY.value.set(sideY[0], sideY[1]);
  for (const [k, v] of [['uRoofC', custom.roof], ['uHoodC', custom.hood]]) { const q = v ? col(v) : null; u[k].value.set(q?.r || 0, q?.g || 0, q?.b || 0, q ? 1 : 0); }
  u.uWrap.value = ['none', 'camo', 'fade', 'slash', 'shards', 'checker', 'carbon', 'flames', 'splatter'].indexOf(custom.wrap || 'none'); u.uWA.value.copy(col(custom.wrapA || '#101216')); u.uWB.value.copy(col(custom.wrapB || '#e0233b')); u.uWS.value = 1.9 - 1.3 * (custom.wrapSize ?? .5);
}
// Every non-paint part. aMat = roughness, metalness, light channel, emission; aPat = surface pattern; aAo.
export const CH = { none: 0, head: 1, drl: 2, tail: 3, brake: 4, reverse: 5, indL: 6, indR: 7, glow: 8, rim: 9, caliper: 10, paint: 11 };
export const PAT = { none: 0, slats: 1, hex: 2, bars: 3, carbon: 4, prism: 5, disc: 6, fine: 7, flute: 8 };
export function trimMaterial(shared) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, metalness: 1 });
  patch(m, 'kbtrim5', s => {
    Object.assign(s.uniforms, shared, { uWet: U.uWet, uSnow: U.uSnow, uSunDir: U.uSunDir, uSunColor: U.uSunColor });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMat; attribute vec2 aPat; uniform float uCh[12]; uniform vec3 uTintRim, uTintCal, uTintPaint; varying vec4 vMat; varying vec2 vPat; varying vec3 vObj; varying vec3 vON; varying float vEm;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nint ch=int(aMat.z+.5); vMat=aMat; vPat=aPat; vEm = ch>0&&ch<9 ? uCh[ch]*aMat.w : 0.; if(ch==9) vColor.rgb*=uTintRim; if(ch==10) vColor.rgb*=uTintCal; if(ch==11) vColor.rgb*=uTintPaint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj=position; vON=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec4 vMat; varying vec2 vPat; varying vec3 vObj; varying vec3 vON; varying float vEm; uniform float uWet,uSnow; uniform vec3 uSunDir,uSunColor,uLampC,uSmoke;
${NOISE}${BUMP}
float kbHole=0., kbH=0.;
float kbHex(vec2 p){ p=abs(p); return max(p.x*.8660254+p.y*.5,p.y); }
float kbBar(float v,float w){ float a=fwidth(v)+1e-5; float d=abs(fract(v)-.5); float k=smoothstep(w-a,w+a,d); return mix(k,1.-2.*w,clamp(a*1.6-.4,0.,1.)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{ float p=vPat.x; vec2 q = abs(vON.z) > abs(vON.x) ? vObj.xy : vObj.zy; if (abs(vON.y)>.8) q=vObj.xz;
if(p>.5&&p<1.5){ float v=q.y*24.; kbHole=kbBar(v,.24); kbH=cos((fract(v)-.5)*6.283)*.004; }
else if(p>1.5&&p<2.5){ vec2 g=q*vec2(38.,44.); vec2 r=vec2(1.,1.7320508), h=r*.5, a=mod(g,r)-h, b=mod(g-h,r)-h; vec2 e=dot(a,a)<dot(b,b)?a:b; float d=.5-kbHex(e.yx), w=fwidth(g.x)+1e-4; float hl=smoothstep(.085-w,.085+w,d); kbHole=mix(hl,.68,clamp(w*1.5-.35,0.,1.)); kbH=(1.-smoothstep(0.,.14,d))*.004; }
else if(p>2.5&&p<3.5){ float v=q.x*32.; kbHole=kbBar(v,.2); kbH=cos((fract(v)-.5)*6.283)*.004; }
else if(p>3.5&&p<4.5){ vec2 g=q*170.; float c=mod(floor(g.x)+floor(g.y),2.); diffuseColor.rgb*=mix(.55+.9*c,1.,clamp(fwidth(g.x)*1.2,0.,1.)); }
else if(p>4.5&&p<5.5){ vec2 g=q*120.; float w=clamp(1.-fwidth(g.x),0.,1.); kbH=(abs(fract(g.x)-.5)+abs(fract(g.y)-.5))*.0016*w; }
else if(p>6.5&&p<7.5){ vec2 g=q*90.; float w=fwidth(g.x); vec2 e=abs(fract(g)-.5); kbHole=mix(1.-smoothstep(.34-w,.34+w,max(e.x,e.y)),.5,clamp(w*1.4-.3,0.,1.)); }
else if(p>7.5&&p<8.5){ float g=q.x*70.; kbH=abs(fract(g)-.5)*.006*clamp(1.-fwidth(g)*1.5,0.,1.); }
else if(p>5.5&&p<6.5){ float r=length(vObj.yz), an=atan(vObj.z,vObj.y); float hs=0.; for(int i=0;i<3;i++){ float rr=vPat.y*(.62+.13*float(i)), a2=an*18./6.2831853+float(i)*.33; float dx=(fract(a2)-.5)*6.2831853/18.*rr, dy=r-rr; hs=max(hs,1.-smoothstep(.0035,.0045+fwidth(r),length(vec2(dx,dy)))); } kbHole=hs*step(.7,abs(vON.x)); diffuseColor.rgb*=.92+.16*vnoise(vec2(r*900.,1.)); }
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.0025), kbHole);
float sn=uSnow*smoothstep(.7,.95,vON.y)*.7*step(vPat.x,.5)*step(vMat.w,.001); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.89,.93),sn); }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(vMat.x,1.,kbHole);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=vMat.y*(1.-kbHole);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif(kbH!=0.) normal=kbBump(-vViewPosition,normal,vec2(dFdx(kbH),dFdy(kbH)));')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ float hl=step(.5,vMat.z)*step(vMat.z,2.5), tl=step(2.5,vMat.z)*step(vMat.z,4.5); totalEmissiveRadiance += mix(diffuseColor.rgb, uLampC*max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)), hl*step(min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b)),max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)))*(1.-step(.6,1.-min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b))/max(.001,max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b))))))*vEm*(1.-hl*uSmoke.x*.55)*(1.-tl*uSmoke.y*.6); }
if(vMat.z>2.5&&vMat.z<4.5){ vec3 sd=normalize((viewMatrix*vec4(uSunDir,0.)).xyz); float bk=pow(saturate(dot(normalize(vViewPosition),-sd)*.5+.5),3.)+.35*saturate(dot(normal,sd)*.6+.4); totalEmissiveRadiance += diffuseColor.rgb*diffuseColor.r*uSunColor*bk*.10; }`)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nif(vPat.x<5.5||vPat.x>6.5){ reflectedLight.indirectDiffuse*=vPat.y; reflectedLight.indirectSpecular*=vPat.y*(1.-kbHole); reflectedLight.directDiffuse*=mix(vPat.y,1.,.5); reflectedLight.directSpecular*=mix(vPat.y,1.,.4)*(1.-kbHole); }');
    probed(s);
  });
  return markCar(m);
}
// Window and lamp glass: the reflection keeps full strength while the tint only dims what is behind it.
export function glassMaterial(shared) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, roughness: .015, metalness: 0, depthWrite: false, envMapIntensity: 1 });
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  const u = m.userData.u = { uTint: { value: .35 }, uInside: { value: 0 } };
  patch(m, 'kbglass5', s => {
    Object.assign(s.uniforms, shared, u, { uRain: U.uRain, uWet: U.uWet, uTime: U.uTime });
    // aGl = kind (0 screen, 1 side/rear window, 2 clear lens, 3 red lens), distance to the edge, light channel, emission
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aGl; uniform float uCh[12]; varying vec4 vGl; varying vec3 vObj; varying vec3 vON; varying float vEm;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj=position; vON=normal; vGl=aGl; vEm=uCh[int(aGl.z+.5)]*aGl.w;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec4 vGl; varying vec3 vObj; varying vec3 vON; varying float vEm; uniform vec3 uSmoke,uLampC; uniform float uTint,uInside,uRain,uWet,uTime;
${NOISE}${BUMP}
vec3 kbDrop(vec2 p,float dens){ vec2 i=floor(p),f=fract(p)-.5; vec2 r=h22(i); vec2 o=f-(r-.5)*.5; float rad=.1+.24*r.x*r.x; float c=step(r.y,dens)*smoothstep(rad,rad*.7,length(o)); return vec3(c*o/rad,c); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
float kbWat=0.; { float w=max(uRain,uWet*.35)*step(vGl.x,1.5)*(1.-uInside); vec2 p=abs(vON.x)>.6?vObj.zy:vObj.xy*vec2(1.,1.3); float fd=1.-smoothstep(.006,.02,length(fwidth(p))); if(w>.02&&fd>.01){ p.y+=uTime*.01*uRain; vec3 a=kbDrop(p*52.,.7*w)+kbDrop(p*91.+5.,.5*w); kbWat=min(a.z,1.)*fd; vec3 tn=normalize(cross(normal,vec3(.13,.97,.21))),bn=cross(normal,tn); normal=normalize(normal+(tn*a.x+bn*a.y)*.8*fd); } }`)
      .replace('#include <opaque_fragment>', `{
float nv=abs(dot(normalize(normal),normalize(vViewPosition))), fr=.04+.96*pow(1.-nv,5.);
float k=vGl.x, a; vec3 body=vec3(0.);
float frit=1.-smoothstep(-.001,.001+fwidth(vGl.y),vGl.y-(k<.5?.022:.010)); float dots=0.;
if(k<1.5){ a=k<.5?mix(.05,.30,uTint):mix(.10,.88,uTint); a*=mix(1.,.45,uInside); body=vec3(.010,.016,.014)*a; a=mix(a,.985,frit); body=mix(body,vec3(.004),frit); }
else if(k<2.5){ a=mix(.05,.80,uSmoke.x); body=vec3(.006); }
else { a=mix(.48,.88,uSmoke.y); body=mix(1.,.16,uSmoke.y)*diffuseColor.rgb*(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)/max(diffuseColor.rgb,vec3(1e-3))*.55; }
vec3 spec=(reflectedLight.directSpecular+reflectedLight.indirectSpecular)*mix(1.,.22,uInside)*(1.-frit*.5);
a=clamp(a+fr*(1.-uInside*.8)*.9+kbWat*.12,0.,1.);
if(k>2.5){ gl_FragColor=vec4(body+spec+diffuseColor.rgb*vEm*(1.-uSmoke.y*.6), a); }
else gl_FragColor=vec4(body+spec+(k>1.5?uLampC*vEm*(1.-uSmoke.x*.55):vec3(0.)), a);
}`).replace('#include <premultiplied_alpha_fragment>', '');
    probed(s);
  });
  return m;
}
// Tyre: carcass normal map with tread blocks, sipes, sidewall ribs and raised lettering
export function tyreTexture() {
  if (tyreTex) return tyreTex; const W = 1024, Hh = 512, c = document.createElement('canvas'); c.width = W; c.height = Hh; const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#808080'; g.fillRect(0, 0, W, Hh);
  // v: 0-.27 outer sidewall, .27-.73 tread, .73-1 inner sidewall
  const sw = v => { for (const [y, w, s] of [[.035, 5, 150], [.075, 2, 165], [.205, 3, 158], [.235, 2, 165]]) { g.fillStyle = `rgb(${s},${s},${s})`; g.fillRect(0, (v ? 1 - y : y) * Hh, W, w); } for (let i = 0; i < 128; i++) { g.fillStyle = 'rgba(100,100,100,.8)'; g.fillRect(i * 8, (v ? .755 : .215) * Hh, 3, 14); } };
  sw(0); sw(1); g.fillStyle = '#b4b4b4'; g.font = 'italic 900 44px Arial, Helvetica, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center';
  for (const v of [.142, .858]) { g.save(); g.translate(W * .27, v * Hh); if (v > .5) g.scale(1, -1); g.fillText('K E R B S I D E', 0, 0); g.font = '700 22px Arial, Helvetica, sans-serif'; g.fillText('SPORT GT   TUBELESS RADIAL', W * .5, 0); g.restore(); g.font = 'italic 900 44px Arial, Helvetica, sans-serif'; }
  const y0 = .27 * Hh, th = .46 * Hh; g.fillStyle = '#a8a8a8'; g.fillRect(0, y0, W, th); g.fillStyle = '#3c3c3c';
  for (const q of [.2, .4, .6, .8]) g.fillRect(0, y0 + q * th - 5, W, 10);
  g.lineWidth = 4; g.strokeStyle = '#444'; for (let i = -2; i < 34; i++) { const x = i * 32; g.beginPath(); g.moveTo(x, y0); g.lineTo(x + 18, y0 + .2 * th - 6); g.moveTo(x + 10, y0 + .2 * th + 6); g.lineTo(x + 30, y0 + .33 * th); g.moveTo(x + 4, y0 + .67 * th); g.lineTo(x + 24, y0 + .8 * th - 6); g.moveTo(x + 14, y0 + .8 * th + 6); g.lineTo(x + 32, y0 + th); g.stroke(); }
  const d = g.getImageData(0, 0, W, Hh).data, out = new Uint8Array(W * Hh * 4), h = (x, y) => d[(Math.max(0, Math.min(Hh - 1, y)) * W + (x + W) % W) * 4];
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { const dx = (h(x - 1, y) - h(x + 1, y)) / 60, dy = (h(x, y - 1) - h(x, y + 1)) / 60, n = Math.hypot(dx, dy, 1), i = (y * W + x) * 4; out[i] = (dx / n * .5 + .5) * 255; out[i + 1] = (dy / n * .5 + .5) * 255; out[i + 2] = (1 / n * .5 + .5) * 255; out[i + 3] = h(x, y); }
  tyreTex = new THREE.DataTexture(out, W, Hh); tyreTex.wrapS = THREE.RepeatWrapping; tyreTex.magFilter = THREE.LinearFilter; tyreTex.minFilter = THREE.LinearMipmapLinearFilter; tyreTex.generateMipmaps = true; tyreTex.anisotropy = 4; tyreTex.needsUpdate = true; return tyreTex;
}
export function tyreMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: .82, metalness: 0, normalMap: tyreTexture() }); m.normalScale.set(1.1, 1.1);
  patch(m, 'kbtyre', s => { s.uniforms.uWet = U.uWet; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet;').replace('#include <color_fragment>', `#include <color_fragment>
{ float h=texture2D(normalMap,vNormalMapUv).a; diffuseColor.rgb*=.45+.95*h; float tr=smoothstep(.26,.3,vNormalMapUv.y)*(1.-smoothstep(.7,.74,vNormalMapUv.y)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.043,.041)*(.4+h),tr*.6*(1.-uWet)); }`).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.35,uWet*.8);'); });
  return markCar(m);
}
// Spinning-spoke blur: ring colours averaged round the wheel, faded in with speed
export function blurMaterial() {
  const m = new THREE.MeshStandardMaterial({ transparent: true, roughness: .45, metalness: .55, depthWrite: false, vertexColors: true }); m.userData.u = { uBlur: { value: 0 } };
  patch(m, 'kbblur', s => { Object.assign(s.uniforms, m.userData.u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCov; varying float vCov;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCov=aCov;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCov; uniform float uBlur;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a*=vCov*uBlur;'); });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; return m;
}
export function shadowMaterial(half, zc, wheels) { // soft contact darkening on the road
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: true, uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uH: { value: half }, uC: { value: zc }, uW: { value: wheels }, uK: { value: 1 } }]),
    vertexShader: `varying vec2 vP;\n#include <fog_pars_vertex>\nvoid main(){vP=position.xz;vec4 mvPosition=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
    fragmentShader: `varying vec2 vP;uniform vec2 uH;uniform float uC,uK;uniform vec4 uW;\n#include <common>\n#include <fog_pars_fragment>
float rb(vec2 p,vec2 h,float r){vec2 q=abs(p)-h+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){vec2 p=vec2(vP.x,vP.y-uC);float d=rb(p,uH,.3);float a=.86*pow(1.-smoothstep(-.45,.34,d),1.5);
vec2 w=vec2(abs(vP.x)-uW.x,min(abs(vP.y-uW.y),abs(vP.y-uW.z)));float e=rb(w,vec2(uW.w*.5,.10),.05);a=max(a,.94*(1.-smoothstep(-.03,.13,e)));
float f=1.;\n#ifdef USE_FOG\nf=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);\n#endif\ngl_FragColor=vec4(0.,0.,0.,a*uK*f);}` });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; return m;
}
export function glowMaterial(half, zc) {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, uniforms: { uH: { value: half }, uC: { value: zc }, uCol: { value: new THREE.Color(0x19b5ff) }, uK: { value: 0 }, uTime: U.uTime },
    vertexShader: 'varying vec2 vP;void main(){vP=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec2 vP;uniform vec2 uH;uniform float uC,uK,uTime;uniform vec3 uCol;float rb(vec2 p,vec2 h,float r){vec2 q=abs(p)-h+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){vec2 p=vec2(vP.x,vP.y-uC);float d=rb(p,uH-vec2(.1),.25);float e=exp(-max(d,0.)*3.6)*exp(-max(-d,0.)*1.6)*(1.-smoothstep(.7,1.1,d));float l=exp(-abs(d)*9.);gl_FragColor=vec4((uCol*(e*.9)+(uCol+.05)*l*.5)*uK,0.);}` });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; return m;
}
export function flameMaterial() { // aF = layer (0 sheath, 1 core), distance along 0..1, random phase
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: U.uTime, uN: { value: 0 }, uCol: { value: new THREE.Color(0x3aa0ff) } },
    vertexShader: `attribute vec3 aF; varying vec3 vF; varying vec3 vN2; varying vec3 vV; uniform float uTime,uN;
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(fract(sin(i*12.9)*43758.5),fract(sin((i+1.)*12.9)*43758.5),f);}
void main(){vF=aF;vec3 p=position;float t=aF.y,fl=n1(uTime*38.+aF.z*7.)*.35+n1(uTime*91.+aF.z*3.)*.2+.55;p.z-=t*t*(aF.x>.5?.34:.62)*(fl-.5)*uN;p.x+=(n1(uTime*47.+t*4.+aF.z)-.5)*.05*t*t;p.y+=(n1(uTime*53.+t*5.+aF.z*2.)-.45)*.06*t*t;p=mix(vec3(p.x,p.y,p.z),p,uN);vec4 mv=modelViewMatrix*vec4(p,1.);vN2=normalMatrix*normal;vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `varying vec3 vF;varying vec3 vN2;varying vec3 vV;uniform float uTime,uN;uniform vec3 uCol;
float h2(vec2 p){return fract(sin(dot(p,vec2(12.98,78.2)))*43758.5);}float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y);}
void main(){float t=vF.y,face=pow(abs(dot(normalize(vN2),normalize(vV))),1.4);float n=vn(vec2(t*7.-uTime*22.,vF.z*5.+uTime*3.));vec3 c;float a;
if(vF.x>.5){float ds=pow(.5+.5*cos(t*31.-.6),5.)*exp(-t*2.2);a=face*exp(-t*2.6)*(.6+.5*n)+ds*face*1.6;c=mix(vec3(1.,.95,.9),uCol,.25+t*.5)*(9.+10.*ds);}
else{a=face*pow(1.-t,1.5)*(.25+.75*n)*smoothstep(0.,.05,t);c=mix(uCol*3.2,vec3(1.,.38,.10)*2.6,smoothstep(.45,1.,t+n*.2-.05));}
gl_FragColor=vec4(c*a*uN*uN,0.);}` });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; return m;
}
export function plateTexture(text, white = true) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d'); g.fillStyle = white ? '#eceee9' : '#1b1c1e'; g.fillRect(0, 0, 512, 128); g.strokeStyle = white ? '#23262b' : '#ddd'; g.lineWidth = 5; g.beginPath(); g.roundRect(7, 7, 498, 114, 16); g.stroke();
  g.fillStyle = white ? '#15181d' : '#f2f2f2'; let z = 92; const t = String(text || '').toUpperCase().slice(0, 10); do { g.font = `700 ${z}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`; z -= 4; } while (g.measureText(t).width > 450 && z > 20); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 256, 69);
  const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 4; return x;
}
