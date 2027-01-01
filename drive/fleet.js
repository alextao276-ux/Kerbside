// The cars in the street: eighteen different ones, each made by the scanner's own builder and baked into art/fleet.bin (see dev/bake_fleet.mjs).
// One program draws them all: clear-coated paint with shut lines, glass you can see seats and drivers through, working lamps, spinning wheels.
import * as THREE from 'three';
import { U, STREET, PROBE, probeU, patch, rng } from './shared.js';
import { worldMat, WEATHER } from './world-mat.js';
import { plateTexture } from './body-mats.js';
const C = (h, m = 0) => { const c = new THREE.Color(h); return new THREE.Vector4(c.r, c.g, c.b, m); };
// what people really buy: mostly white, black, grey and silver, with the odd colour; w = how metallic
const PAL = [
  [C('#eceded'), C('#e4e5e4', .3), C('#0b0c0e', .4), C('#15171a', .8), C('#8d9296', 1), C('#b4b8bb', 1), C('#4c5156', .9), C('#2b3036', .9), C('#1a3a6e', .8), C('#8c1218', .5), C('#1d3d33', .7), C('#5d6b78', .9)],
  [C('#f0f0ee'), C('#101114', .5), C('#b01419', .3), C('#d8431f', .3), C('#1f5fae', .7), C('#c9a51c', .3), C('#a7abae', 1), C('#55595d', 0), C('#0f4a52', .8), C('#e6e7e6', .2), C('#7fa3b5', .6), C('#30363c', .9)],
  [C('#e9e9e6'), C('#b9b7ad'), C('#59604a', .2), C('#7b6f5c', .3), C('#16181a', .5), C('#7e8489', 1), C('#33475c', .8), C('#a89a82', .2), C('#93341f', .5), C('#4a4f53', .8), C('#d9dad8', .2), C('#2f3a30', .5)],
  [C('#7d1016'), C('#e9e2cd'), C('#274b6d'), C('#1f4231'), C('#111214'), C('#c5cdd0', .6), C('#b9762a'), C('#5c1a22', .5), C('#8fb0b8'), C('#d8d4c6'), C('#3a3d42', .4), C('#a02a1c')],
  [C('#f1f1ef'), C('#eeeeec'), C('#e8e9e8'), C('#f1f1ef'), C('#c5c8ca', .9), C('#8b9095', .9), C('#20242a', .5), C('#1f4a80'), C('#f1f1ef'), C('#ecebe6'), C('#a3201d'), C('#5b6064', .8)],
  [C('#e9b115'), C('#e9b115'), C('#f0f0ee'), C('#e9b115'), C('#f0f0ee'), C('#b9bdc0', .9), C('#e9b115'), C('#f0f0ee'), C('#e9b115'), C('#b9bdc0', .9), C('#e9b115'), C('#f0f0ee')],
];
const KIND = { paint: 1, indL: 9, indR: 10 };
let ready = null, fleet = null, plates = null;

async function unpack(buf) {
  let b = new Uint8Array(buf); if (b[0] === 31 && b[1] === 139) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = new DataView(b.buffer).getUint32(0, true), meta = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), at = ([o, l]) => b.subarray(4 + n + o, 4 + n + o + l);
  const d8 = (s, k) => { const m = s.length / k, o = new Uint8Array(s.length); for (let c = 0; c < k; c++) { let q = 0, p = c * m; for (let i = 0; i < m; i++) { const z = s[p + i]; q = (q + ((z >> 1) ^ -(z & 1))) & 255; o[i * k + c] = q; } } return o; };
  const d16 = (s, k) => { const m = s.length / 2 / k, o = new Uint16Array(m * k); for (let c = 0; c < k; c++) { let q = 0, p = c * m * 2; for (let i = 0; i < m; i++) { const z = s[p + i] | s[p + m + i] << 8; q = (q + ((z >> 1) ^ -(z & 1))) & 65535; o[i * k + c] = q; } } return o; };
  return { meta, at, d8, d16 };
}
// one half of a car comes out of the file; the other is its mirror image
function model(m, at, d8, d16) {
  const n = m.nv, q = d16(at(m.pos), 3), uv = d16(at(m.uv), 2), b = d8(at(m.b), 8), oc = d16(at(m.n), 2), P = new Float32Array(n * 6), N = new Int16Array(n * 8), F = new Uint8Array(n * 8), G = new Uint8Array(n * 8), T = new Uint16Array(n * 4), B = m.box;
  for (let i = 0; i < n; i++) for (let s = 0; s < 2; s++) {
    const o = s * n + i; for (let c = 0; c < 3; c++) P[o * 3 + c] = B[c] + q[i * 3 + c] / 65535 * (B[3 + c] - B[c]); if (s) P[o * 3] *= -1;
    let a = oc[i * 2] / 32767.5 - 1, e = oc[i * 2 + 1] / 32767.5 - 1, z = 1 - Math.abs(a) - Math.abs(e); if (z < 0) { const t = (1 - Math.abs(e)) * (a >= 0 ? 1 : -1); e = (1 - Math.abs(a)) * (e >= 0 ? 1 : -1); a = t; } const l = 32767 / Math.hypot(a, e, z);
    N[o * 4] = (s ? -a : a) * l; N[o * 4 + 1] = e * l; N[o * 4 + 2] = z * l; for (let c = 0; c < 4; c++) { F[o * 4 + c] = b[i * 8 + c]; G[o * 4 + c] = b[i * 8 + 4 + c]; }
    const k = G[o * 4]; if (s && k === KIND.indL) G[o * 4] = KIND.indR; T[o * 2] = s && k === 13 ? 65535 - uv[i * 2] : uv[i * 2]; T[o * 2 + 1] = uv[i * 2 + 1];
  }
  const A = { position: new THREE.BufferAttribute(P, 3), normal: new THREE.BufferAttribute(N, 4, true), aF: new THREE.BufferAttribute(F, 4, true), aG: new THREE.BufferAttribute(G, 4, false), aU: new THREE.BufferAttribute(T, 2, true) }, W = Math.max(-B[0], B[3]), box = new THREE.Box3(new THREE.Vector3(-W, B[1], B[2]), new THREE.Vector3(W, B[4], B[5])), sph = box.getBoundingSphere(new THREE.Sphere());
  for (const k in A) A[k].onUpload(function () { }); const geo = m.ix.map(r => { const h = d16(at(r), 3), I = new (n * 2 > 65535 ? Uint32Array : Uint16Array)(h.length * 2); I.set(h); for (let i = 0; i < h.length; i += 3) { I[h.length + i] = h[i] + n; I[h.length + i + 1] = h[i + 2] + n; I[h.length + i + 2] = h[i + 1] + n; } const g = new THREE.BufferGeometry(); for (const k in A) g.setAttribute(k, A[k]); g.setIndex(new THREE.BufferAttribute(I, 1)); g.boundingBox = box; g.boundingSphere = sph; g.userData.share = true; return g; });
  const L = new THREE.DataTexture(at(m.tx).slice(), 1024, 512, THREE.RGFormat); L.minFilter = THREE.LinearMipmapLinearFilter; L.magFilter = THREE.LinearFilter; L.generateMipmaps = true; L.anisotropy = 8; L.needsUpdate = true;
  return { ...m, geo, L, mat: material(m, L) };
}
function plateAtlas() {
  if (plates) return plates; const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; const g = c.getContext('2d'), r = rng('plates'), ab = 'ABCDEFGHJKLMNPRSTUVWXYZ', l = () => ab[r() * ab.length | 0], d = () => r() * 10 | 0;
  for (let i = 0; i < 16; i++) { const t = plateTexture(`${l()}${l()}${l()} ${d()}${d()}${l()}`, i % 5 !== 3); g.drawImage(t.image, (i % 4) * 256, (i >> 2) * 256, 256, 256); t.dispose(); }
  plates = new THREE.CanvasTexture(c); plates.colorSpace = THREE.SRGBColorSpace; plates.anisotropy = 8; return plates;
}
function material(m, L) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide }), rim = new THREE.Color(m.rimc);
  worldMat(mat, 'fleet', {
    inst: true, uniforms: { uLines: { value: L }, uPal: { value: PAL[m.fam] }, uRimC: { value: rim }, uPlates: { value: plateAtlas() }, uWh: { value: new THREE.Vector3(m.R, m.sh[4], m.sh[5]) }, uCab: { value: new THREE.Vector4(m.cab[0], m.cab[1], m.belt, m.roof) }, uHw: { value: m.half[1] }, uStreet: U.uStreet, uNeon: U.uNeon },
    vPars: 'attribute vec4 aF,aG,aJ; attribute vec2 aU; varying vec4 vF; flat varying vec4 vK; varying vec2 vR; varying vec2 vUv2; varying vec3 vO,vOn; flat varying vec3 vEye; flat varying vec4 vJ; uniform vec3 uWh;',
    vMain: /* glsl */`vF=aF; vO=position; vOn=normal.xyz; vUv2=aU; vJ=aJ; vR=aG.yz/255.; { float wh=floor(aG.w/16.); vK=vec4(floor(aG.x+.5),aG.w-wh*16.,wh,0.);
      if(wh>.5&&aJ.w<.5){ vec2 o=vec2(uWh.x,wh<1.5?uWh.y:uWh.z); float cs=cos(aJ.x),sn=sin(aJ.x); vec2 q=transformed.yz-o; transformed.yz=o+vec2(q.x*cs-q.y*sn,q.x*sn+q.y*cs); q=objectNormal.yz; objectNormal.yz=vec2(q.x*cs-q.y*sn,q.x*sn+q.y*cs); } }
      { mat4 M=modelMatrix;
      #ifdef USE_INSTANCING
       M=M*instanceMatrix;
      #endif
       mat3 R3=mat3(M); vEye=(cameraPosition-M[3].xyz)*R3/max(dot(R3[0],R3[0]),1e-4); }`,
    pars: /* glsl */`varying vec4 vF; flat varying vec4 vK; varying vec2 vR; varying vec2 vUv2; varying vec3 vO,vOn; flat varying vec3 vEye; flat varying vec4 vJ; uniform sampler2D uLines,uPlates; uniform vec4 uPal[12]; uniform vec3 uRimC; uniform vec4 uCab; uniform float uHw,uNeon; uniform vec4 uStreet;
${WEATHER}${STREET.replace(/uniform[^;]*;/g, '')}${PROBE}
float gCoat=0.; vec3 gCR=vec3(0.);
float kbHex(vec2 p){ p=abs(p); return max(p.x*.8660254+p.y*.5,p.y); }
float kbBar(float v,float w){ float a=fwidth(v)+1e-5,d=abs(fract(v)-.5),k=smoothstep(w-a,w+a,d); return mix(k,1.-2.*w,clamp(a*1.6-.4,0.,1.)); }
float rbx(vec2 p,vec2 h,float r){ vec2 q=abs(p)-h+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
// the cabin behind the glass: dash, two rows of seats, whoever is driving, and the far windows
vec3 cabin(vec3 o,vec3 d,float h,float drive,out float open){
  float w=uHw-.14,bl=uCab.z,rf=uCab.w-.05,len=uCab.x-uCab.y; open=0.; vec3 lit=uAmbient*.55+uSunColor*.035, seat=h<.5?vec3(.022,.023,.026):h<.75?vec3(.20,.155,.11):vec3(.10,.10,.105); float aa=.012;
  float bt=1e3; vec3 c=vec3(0.); float tx=d.x>0.?(w-o.x)/d.x:(-w-o.x)/min(d.x,-1e-4),tz=d.z>0.?(uCab.x+.05-o.z)/max(d.z,1e-4):(uCab.y-.05-o.z)/min(d.z,-1e-4),ty=d.y>0.?(rf-o.y)/max(d.y,1e-4):(.32-o.y)/min(d.y,-1e-4); tx=tx<0.?1e3:tx; tz=tz<0.?1e3:tz; ty=ty<0.?1e3:ty;
  float te=min(tx,min(ty,tz)); vec3 e=o+d*te; if(te==ty) c=d.y>0.?vec3(.34,.33,.31)*lit*.8:vec3(.012)*lit; else { float win=smoothstep(bl-.02,bl+.01,e.y)*(1.-smoothstep(rf-.10,rf-.07,e.y)); if(te==tx){ float pz=abs(e.z-mix(uCab.x,uCab.y,.52)); win*=smoothstep(.05,.065,pz); } c=seat*lit*.7; open=win; }
  bt=te; for(int i=0;i<3;i++){ float z=i==0?uCab.x-len*.13:i==1?uCab.x-len*.47:uCab.x-len*.80; float t=(z-o.z)/(abs(d.z)<1e-4?1e-4:d.z); if(t<0.||t>bt) continue; vec3 p=o+d*t; float s=1e3; vec3 k=seat; 
    if(i==0){ s=p.y-(bl-.05)-.05*smoothstep(.25,.0,abs(p.x+.37)); k=vec3(.018); float rg=abs(length((p.xy-vec2(-.37,bl-.10))*vec2(1.,1.1))-.18)-.014; if(rg<s){ s=rg; k=vec3(.012); } }
    else { float x=i==1?abs(p.x)-.37:abs(abs(p.x)-.36); s=rbx(vec2(x,p.y-(bl-.20)),vec2(.235,.27),.10); s=min(s,rbx(vec2(x,p.y-(bl+.165)),vec2(.125,.075),.055)); 
      if(i==1&&drive>.5){ vec2 q=p.xy-vec2(-.37,bl); float hd=length((q-vec2(0.,.21))*vec2(1.18,1.))-.118,sh=rbx(q-vec2(0.,-.10),vec2(.225,.17),.13); if(min(hd,sh)<max(s,0.)){ s=min(hd,sh); k=hd<sh?(h<.35?vec3(.05,.03,.02):vec3(.30,.19,.13)):.5*vec3(fract(h*17.),fract(h*29.),fract(h*41.))*vec3(.5,.45,.5)+.02; if(hd<sh&&p.y>bl+.25) k*=.25; } } }
    float in1=1.-smoothstep(-aa,aa,s); if(in1>.01){ c=mix(c,k*lit*(.75+.5*smoothstep(bl-.3,bl+.3,p.y)),in1); open*=1.-in1; if(in1>.5) bt=t; } }
  return c; }`,
    surf: /* glsl */`float k=vK.x,pat=vK.y,h1=fract(vI.x*7.13+.07),h2=fract(vI.x*13.7+.31),on=1.-step(.5,vJ.w),dark=on*max(uNight,uRain*.7); vec3 c=vF.rgb*vF.rgb,em=vec3(0); float r=vR.x,m=vR.y,por=.1; ao*=vF.a; vec3 Ng=N; if(!gl_FrontFacing){ N=-N; Ng=N; }
    float hole=0.;
    if(k<.5||k>13.5&&k<14.5){ vec2 q=abs(vOn.z)>abs(vOn.x)?vO.xy:vO.zy; if(abs(vOn.y)>.8)q=vO.xz;
      if(pat>.5&&pat<1.5) hole=kbBar(q.y*24.,.24); else if(pat>1.5&&pat<2.5){ vec2 g=q*vec2(38.,44.),rr=vec2(1.,1.7320508),hh=rr*.5,a=mod(g,rr)-hh,b=mod(g-hh,rr)-hh,e=dot(a,a)<dot(b,b)?a:b; float d=.5-kbHex(e.yx),w=fwidth(g.x)+1e-4; hole=mix(smoothstep(.085-w,.085+w,d),.68,clamp(w*1.5-.35,0.,1.)); }
      else if(pat>2.5&&pat<3.5) hole=kbBar(q.x*32.,.2); else if(pat>6.5&&pat<7.5){ vec2 g=q*90.; float w=fwidth(g.x); vec2 e=abs(fract(g)-.5); hole=mix(1.-smoothstep(.34-w,.34+w,max(e.x,e.y)),.5,clamp(w*1.4-.3,0.,1.)); }
      c=mix(c,vec3(.0025),hole); if(k>13.){ gCoat=.6; retro=.25; em=vec3(1.,.02,.015)*c.r*(.9*dark+1.5*vJ.y*on); } }
    else if(k<1.5){ vec4 p=uPal[int(h1*12.)]; vec2 ln=texture2D(uLines,vUv2).rg; float li=vO.x<0.?max(ln.r,ln.g):ln.r; { vec2 tw=fwidth(vUv2)*vec2(1024.,512.); li=mix(smoothstep(.30,.72,li),min(li*1.2,1.),clamp(max(tw.x,tw.y)-.35,0.,1.)); } 
      float nv=clamp(dot(N,V),0.,1.); vec3 pc=p.rgb*mix(1.,mix(1.35,.38,pow(1.-nv,1.3)),p.w); c=pc; r=mix(.5,.44,p.w); m=p.w*.30; gCoat=1.; 
      { vec2 fp=(abs(vOn.y)>.7?vO.xz:abs(vOn.x)>abs(vOn.z)?vO.zy:vO.xy)*900.; float fw=max(length(dFdx(fp)),length(dFdy(fp))); vec2 fl=h22(mod(floor(fp),vec2(911.,877.))); c*=1.+(fl.x-.5)*.55*p.w*(1.-smoothstep(.5,1.6,fw)); }
      float low=1.-smoothstep(.14,.62,vO.y),dn=texture2D(tNoise,vO.zy*.9+h2).r*.6+texture2D(tNoise,vO.zy*4.+h1).g*.4,dt=clamp((.10+.5*h2*h2)*low*smoothstep(.35,.75,dn+low*.3)+.05*h2*smoothstep(.5,.8,dn),0.,.6); c=mix(c,vec3(.115,.095,.072),dt); r=mix(r,.75,dt); gCoat*=1.-dt;
      c*=1.-.94*li; r=mix(r,.8,li); m*=1.-li; gCoat*=1.-li; por=.04; }
    else if(k<3.5){ float e=vF.a*.255,fr=1.-smoothstep(-.001,.001+fwidth(e),e-(k<2.5?.010:.022)); ao=1.; vec3 dir=normalize(vO-vEye); float op=0.; vec3 cb=fr>.99?vec3(0.):cabin(vO,dir,h2,on,op); float tint=k>2.5&&vO.z>0.?.80:mix(.55,.16,step(.45,h1)*step(vO.z,uCab.x-(uCab.x-uCab.y)*.52+.02)); vec3 far=(uAmbient*1.15+uSunColor*.05)*mix(vec3(.55,.62,.72),vec3(.30,.30,.29),smoothstep(.12,-.10,dir.y)); em=mix(cb,far,op*.8)*tint*vec3(.86,.95,.92)*(1.-fr); c=vec3(.004); r=.03; m=0.; gCoat=1.; por=0.; }
    else if(k<4.5){ em=vec3(1.,.95,.86)*vR.y*(dark*9.); r=min(r,.10); m=.35; gCoat=.9; retro=.15; }
    else if(k<5.5){ em=vec3(1.,.97,.93)*vR.y*on*(1.6+2.6*dark); r=.10; gCoat=.9; }
    else if(k<7.5){ float b=vJ.y*on; em=vec3(1.,.022,.014)*max(vR.y,.25)*((k<6.5?.35*on+3.2*dark:0.)+5.5*b); r=.10; gCoat=.9; retro=.3; }
    else if(k<8.5){ r=.1; gCoat=.9; }
    else if(k<10.5){ c=vec3(.42,.13,.012); r=.10; gCoat=.9; }
    else if(k<11.5){ vec3 rc=h2<.22?vec3(.030,.031,.034):h2<.66?uRimC:vec3(.44,.45,.47); c*=rc; r=max(r,.24); m=min(m,.75); float du=(1.-smoothstep(.0,.9,vO.y))*.35*h2; c=mix(c,vec3(.10,.08,.06),du); }
    else if(k<12.5){ float v=vUv2.y,tr=smoothstep(.26,.30,v)*(1.-smoothstep(.70,.74,v)),u=vUv2.x; float g=max(max(1.-smoothstep(.006,.012,abs(v-.40)),1.-smoothstep(.006,.012,abs(v-.60))),1.-smoothstep(.006,.012,abs(v-.5))),sp=kbBar(u*64.+abs(v-.5)*6.,.34); c=mix(vec3(.017),vec3(.030,.029,.028),tr*.7)*(1.-.75*tr*max(g,sp*.7)); c=mix(c,vec3(.075,.066,.055),(1.-tr)*.35*h2); r=.84; m=0.; }
    else if(k<13.5){ float n=floor(fract(vI.x*31.7)*16.); vec2 q=vec2(vUv2.x,1.-vUv2.y); c=texture2D(uPlates,vec2((mod(n,4.)+q.x)/4.,1.-(floor(n/4.)+q.y)/4.)).rgb*.9; r=.35; m=0.; retro=.35; em=c*dark*.35*step(vO.z,0.); }
    else if(k<15.5){ c*=h1<.15?vec3(.45,.02,.02):vec3(.09); }
    else { vec2 q=vec2(abs(vO.x)/.30,vUv2.y); float ck=step(.5,fract(floor(q.x*9.)*.5+floor(q.y*2.)*.5))*step(.68,q.x); c=mix(vec3(.92,.80,.40),vec3(.015),ck); r=.3; em=c*(.25+on*1.1+1.1*dark); gCoat=.8; }
    ao*=mix(.42,1.,smoothstep(.02,.55,vO.y+max(Ng.y,0.)*.6)); if(Ng.y<-.3) ao*=.5;
    diffuseColor.rgb=c; roughnessFactor=r; metalnessFactor=m; totalEmissiveRadiance+=em; if(k<1.9||k>10.5) weather(diffuseColor.rgb,roughnessFactor,metalnessFactor,N,vWp,por);`,
  });
  patch(mat, 'fleetRefl2', s => { probeU(s); s.fragmentShader = s.fragmentShader.replace('wl=max(wl,sea)', 'wl=0.').replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#ifdef USE_ENVMAP
 { vec3 rr=reflect(-V,N); float ck=1.-smoothstep(70.,140.,dist)*.6; gCR=getIBLRadiance(geometryViewDir,geometryNormal,.03); if(uCubeK.x>.01){ if(gCoat>.01) gCR=mix(gCR,kbProbe(vWp,rr,.02),ck); radiance=mix(radiance,kbProbe(vWp,rr,roughnessFactor),(1.-smoothstep(.38,.72,roughnessFactor))*ck); } }
 if(uCubeK.x<.01&&gCoat>.01&&dist<90.){ vec4 sr=kbStreet(vWp,reflect(-V,N)); vec3 sc=min(mix(vec3(dot(sr.rgb,vec3(.33))),sr.rgb,mix(1.,.45,uNight))*mix(1.,.42,uNight),vec3(3.)); gCR=mix(gCR,sc,sr.a); radiance=mix(radiance,sc,sr.a*gCoat*.5); }
#endif`).replace('#include <opaque_fragment>', `{ // the lacquer over everything glossy: one sharp layer of sky and street on top
 if(gCoat>.01){ float nv=clamp(dot(N,V),0.,1.),f=(.062+.938*pow(1.-nv,5.))*gCoat; f*=.72; 
 #ifdef USE_ENVMAP
  outgoingLight=outgoingLight*(1.-f)+gCR*f*mix(.4,1.,ao);
  { float nl=max(dot(N,uSunDir),0.),nh=max(dot(N,normalize(V+uSunDir)),0.); vec3 w=vec3(.3,.6,.1); float sh=clamp(dot(reflectedLight.directDiffuse,w)/max(dot(diffuseColor.rgb*uSunColor,w)*.3*nl*(1.-metalnessFactor),1e-4),0.,1.)*step(.02,nl); outgoingLight+=uSunColor*sh*(pow(nh,2600.)*26.+pow(nh,220.)*.35)*f; }
 #endif
 } }
#include <opaque_fragment>`); });
  return mat;
}
// Soft contact darkening under every parked car, all in one draw: the plane is stretched to each car's own footprint.
function shade() {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: 'attribute vec4 aI; varying vec2 vP; flat varying vec2 vH; varying float vD; void main(){ vH=aI.zw; vP=position.xz*(vH*2.+1.2); mat4 M=modelMatrix*instanceMatrix; vec4 p=viewMatrix*(M*vec4(vP.x,0.,vP.y,1.)); vD=-p.z; gl_Position=projectionMatrix*p; }',
    fragmentShader: 'varying vec2 vP; flat varying vec2 vH; varying float vD; float rb(vec2 p,vec2 h,float r){vec2 q=abs(p)-h+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;} void main(){ float a=.88*pow(1.-smoothstep(-.45,.34,rb(vP,vH,.3)),1.5); gl_FragColor=vec4(0.,0.,0.,a*(1.-smoothstep(60.,90.,vD))); }' });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; return m;
}
const shallow = g => { const o = new THREE.BufferGeometry(); for (const k in g.attributes) o.setAttribute(k, g.attributes[k]); o.setIndex(g.index); o.boundingBox = g.boundingBox; o.boundingSphere = g.boundingSphere; o.userData = { ...g.userData }; return o; };

export function loadFleet() {
  return ready ??= (async () => {
    let r = await fetch(new URL('../art/fleet.bin', import.meta.url)).catch(() => null); if (!r?.ok) r = await fetch('art/fleet.bin'); if (!r.ok) throw Error('fleet ' + r.status); const { meta, at, d8, d16 } = await unpack(await r.arrayBuffer()), cars = []; for (const m of meta) { cars.push(model(m, at, d8, d16)); await new Promise(f => setTimeout(f)); }
    const by = Object.fromEntries(cars.map(c => ['fleet:' + c.id, c])), bag = (r, list) => { let q = []; return () => { if (!q.length) { q = list.flatMap(c => Array(c.w).fill(c)); for (let i = q.length - 1; i > 0; i--) { const j = r() * (i + 1) | 0; [q[i], q[j]] = [q[j], q[i]]; } } return q.pop(); }; };
    return fleet = { cars, by, 
      // hand every parked spot its own car: never the same one twice running
      park(items, seed) { const r = rng('park' + seed), next = bag(r, cars.filter(c => c.style !== 'boxtruck')); let last = null; for (const k of ['car0', 'car1', 'car2']) { for (const e of items[k] || []) { let c = next(); if (c === last) c = next(); last = c; (items['fleet:' + c.id] ??= []).push([e[0], e[1], e[2], e[3] , 1, 1, 1, [r(), e[7]?.[1] ?? 0, 0, 0], e[8]]); (items.fleetShade ??= []).push([e[0], e[1] + .004, e[2], e[3], 1, 1, 1, [0, 0, c.sh[0], c.sh[1]], e[8]]); } delete items[k]; } },
      lods: n => n === 'fleetShade' ? [{ geo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat: shade() }] : by[n].geo.map(g => ({ geo: g, mat: by[n].mat })),
      // a driving one: group with lod(distance²), spin, lights
      traffic(seed) { const r = rng('cars' + seed), next = bag(r, cars); let last = null; return shadow => { let c = next(); for (let i = 0; i < 4 && c === last; i++) c = next(); last = c; const root = new THREE.Group(), J = new THREE.InstancedBufferAttribute(new Float32Array(4), 4), I = new THREE.InstancedBufferAttribute(new Float32Array([r(), 0, 0, 0]), 4); J.setUsage(THREE.DynamicDrawUsage); const ls = c.geo.map((g, i) => { const q = shallow(g); q.setAttribute('aJ', J); q.setAttribute('aI', I); const o = new THREE.InstancedMesh(q, c.mat, 1); o.setMatrixAt(0, new THREE.Matrix4()); o.castShadow = i < 2; o.receiveShadow = i < 2; o.visible = i === 1; o.name = 'fleet' + i; root.add(o); return o; });
        const sh = new THREE.Mesh(new THREE.PlaneGeometry(c.sh[0] * 2 + 1.2, c.sh[1] * 2 + 1.2).rotateX(-Math.PI / 2).translate(0, 0, c.sh[2]), shadow(new THREE.Vector2(c.sh[0], c.sh[1]), c.sh[2], new THREE.Vector4(c.sh[3], c.sh[4], c.sh[5], c.sh[6]))); sh.position.y = .005; sh.renderOrder = 1; root.add(sh); const a = J.array;
        root.userData = { half: c.half, ownLights: true, car: c, spin(v) { a[0] = v * .33 / c.R % 6.28318; J.needsUpdate = true; }, setLights(d, b) { a[1] = b; }, at(s) { if (Math.abs(I.array[1] - s) > .5) { I.array[1] = s; I.needsUpdate = true; } }, lod(d2, k) { const l = d2 < 26 * 26 * k ? 0 : d2 < 85 * 85 * k ? 1 : 2; for (let i = 0; i < 3; i++) ls[i].visible = i === l; } }; return root; }; } };
  })().catch(e => { console.warn('street cars unavailable, using the plain ones', e); ready = null; return null; });
}
export { shallow };
