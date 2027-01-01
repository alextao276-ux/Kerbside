// Procedural textures (made on the GPU once) and the lighting every world material shares:
// street lamps, headlamps, planar reflection, wetness, snow. Materials stay MeshStandardMaterial, so sun shadows, sky light and fog come for free.
import * as THREE from 'three';
import { U, patch, NOISE } from './shared.js';

const PNOISE = /* glsl */`precision highp float; varying vec2 vUv;
float H(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);} vec2 H2(vec2 p){float n=H(p);return vec2(n,H(p+n+17.1));}
float gn(vec2 p,float per){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);
 #define G(o) dot(normalize(H2(mod(i+o,per))-.5+1e-4),f-o)
 return .5+.72*mix(mix(G(vec2(0,0)),G(vec2(1,0)),u.x),mix(G(vec2(0,1)),G(vec2(1,1)),u.x),u.y);}
float pf(vec2 u,float per,int oct){float a=.5,s=0.,w=0.;for(int i=0;i<8;i++){if(i>=oct)break;s+=a*gn(u*per+float(i)*7.,per);w+=a;a*=.52;per*=2.;}return s/w;}
vec4 wo(vec2 u,float per){vec2 p=u*per,i=floor(p),f=p-i;float a=9.,b=9.;vec2 id=vec2(0);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),c=mod(i+g,per),o=H2(c)*.86+.07;float d=length(g+o-f);if(d<a){b=a;a=d;id=c;}else if(d<b)b=d;}return vec4(a,b,H(id+3.7),H(id+9.1));}
`;
const norm = (k, extra) => `${PNOISE}${extra}
void main(){float e=1./${k.n.toFixed(1)};vec4 c=S(vUv);float hx=S(vUv+vec2(e,0)).x-S(vUv-vec2(e,0)).x,hy=S(vUv+vec2(0,e)).x-S(vUv-vec2(0,e)).x;vec3 n=normalize(vec3(-hx,-hy,${k.z}));gl_FragColor=vec4(n.xy*.5+.5,c.x,c.y);}`;
const SHADERS = {
  noise: [512, `${PNOISE} void main(){vec2 u=vUv;vec2 w=vec2(pf(u,8.,3),pf(u+.37,8.,3))-.5;vec4 e=wo(u+w*.09,9.);gl_FragColor=vec4(clamp((pf(u,6.,6)-.5)*1.7+.5,0.,1.),clamp((pf(u+.5,28.,4)-.5)*1.6+.5,0.,1.),clamp((e.y-e.x)*1.6,0.,1.),pf(u,90.,2));}`],
  // 2.4 m of asphalt: packed 8 to 14 mm stones of mixed height in dark binder
  asphalt: [1024, norm({ n: 1024, z: '.95' }, `vec4 S(vec2 u){vec4 a=wo(u,150.),b=wo(u+.31,236.);float s1=smoothstep(.62,.12,a.x)*(.45+.55*a.z),s2=smoothstep(.6,.1,b.x)*(.3+.5*b.z);float h=max(s1,s2*.8)*.8+pf(u,40.,3)*.25;return vec4(clamp(h,0.,1.),s1>s2*.8?a.w:b.w,0,0);}`)],
  // 3 m of turf or scrubby soil: short overlapping strokes
  turf: [1024, norm({ n: 1024, z: '.42' }, `vec4 S(vec2 u){float h=0.,t=0.;for(int i=0;i<5;i++){float f=float(i),per=34.+f*9.;vec2 w=vec2(pf(u+f*.17,9.,2),pf(u+f*.31+.5,9.,2))-.5;vec2 q=u+w*.05+f*.137;vec2 p=q*vec2(per*2.,per*.5);if(i==1||i==3)p=q.yx*vec2(per*2.,per*.5);p=floor(vec2(per*2.,per*.5))/vec2(per*2.,per*.5)*p;vec2 c=floor(p),g=p-c;vec2 m=mod(c,floor(vec2(per*2.,per*.5)));float r=H(m+f*5.);float k=(1.-abs(g.x-.5)*2.)*smoothstep(0.,.3,g.y)*smoothstep(1.,.5,g.y)*r;if(k>h){h=k;t=H(m+f+11.);}}return vec4(clamp(h*.8+pf(u,12.,4)*.25,0.,1.),t,0,0);}`)],
  // 9 m of weathered rock: fractured blocks with bedding
  rock: [1024, norm({ n: 1024, z: '.05' }, `vec4 S(vec2 u){vec2 w=vec2(pf(u,4.,5),pf(u+.4,4.,5))-.5;vec2 q=u+w*.30;vec4 a=wo(q,6.),b=wo(q*1.+w*.1+.2,17.);float r=1.-abs(pf(u+w*.12,7.,7)*2.-1.),bd=pf(vec2(u.x,u.y)+w*.05,1.,1)*0.+abs(fract(u.y*11.+(w.x+w.y)*.9+pf(u,14.,4)*.7)-.5)*2.;float h=.40*r+.17*smoothstep(0.,.10,a.y-a.x)*(.5+.5*a.z)+.09*smoothstep(0.,.16,b.y-b.x)*b.z+.08*smoothstep(.1,.6,bd)+.30*pf(u,30.,6);return vec4(clamp(h*1.05-.04,0.,1.),pf(u+.2,11.,6),0,0);}`)],
  // light focused by moving water: thin bright webs
  caus: [512, `precision highp float;varying vec2 vUv;void main(){vec2 p=mod(vUv*6.2831853,6.2831853)-250.,i=p;float c=1.,t=3.7;for(int n=0;n<5;n++){float k=t*(1.-3.5/float(n+1));i=p+vec2(cos(k-i.x)+sin(k+i.y),sin(k-i.y)+cos(k+i.x));c+=1./length(vec2(p.x/(sin(i.x+k)/.005),p.y/(cos(i.y+k)/.005)));}c=1.17-pow(c/5.,1.4);gl_FragColor=vec4(clamp(pow(abs(c),8.),0.,1.));}`],
  // 1.92 x 1.376 m of brickwork, 8 x 16 stretcher bond. b = 1 on brick, a = tint
  brick: [512, `${PNOISE} vec4 S(vec2 u){vec2 p=u*vec2(8.,16.);p.x+=mod(floor(p.y),2.)*.5;vec2 i=floor(p),f=p-i;vec2 m=vec2(mod(i.x,8.),i.y);vec2 e=min(f,1.-f)*vec2(.24,.086);float d=min(e.x,e.y)+(pf(u,40.,3)-.5)*.004;float k=smoothstep(.003,.0085,d);return vec4(k*(.75+.25*H(m))+pf(u,64.,3)*.12,H(m+5.),k,0);}
void main(){float e=1./512.;vec4 c=S(vUv);float hx=S(vUv+vec2(e,0)).x-S(vUv-vec2(e,0)).x,hy=S(vUv+vec2(0,e)).x-S(vUv-vec2(0,e)).x;vec3 n=normalize(vec3(-hx,-hy,1.));gl_FragColor=vec4(n.xy*.5+.5,c.z,c.y);}`],
  water: [512, norm({ n: 512, z: '.10' }, `vec4 S(vec2 u){vec2 w=vec2(pf(u,4.,3),pf(u+.5,4.,3))-.5;float a=1.-abs(pf(u+w*.06,7.,5)*2.-1.),b=pf(u*1.+w*.1+.3,13.,4);vec4 c=wo(u+w*.1,16.);return vec4(clamp(a*.55+b*.45,0.,1.),smoothstep(.16,.0,c.y-c.x)*.7+pf(u,30.,3)*.4,0,0);}`)],
};
export function makeTextures(renderer) {
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), rts = [], T = {}; scene.add(quad); quad.frustumCulled = false;
  const keep = renderer.getRenderTarget(), an = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  for (const k in SHADERS) {
    const [n, fs] = SHADERS[k], rt = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: k === 'noise' ? 4 : an });
    const m = new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: fs, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    quad.material = m; renderer.setRenderTarget(rt); renderer.render(scene, cam); m.dispose(); rts.push(rt); T[k] = rt.texture;
  }
  renderer.setRenderTarget(keep); quad.geometry.dispose();
  T.dispose = () => rts.forEach(r => r.dispose()); return T;
}

// Uniforms owned by the world, shared by reference between all its materials.
const blankArray = () => { const t = new THREE.DataArrayTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, 1); t.needsUpdate = true; return t; };
let photos = null;
export function loadPhotos() {
  return photos ??= (async () => {
    const get = async (n, s, srgb) => { let r = await fetch(new URL('../art/' + n, import.meta.url)).catch(() => null); if (!r?.ok) r = await fetch('art/' + n); if (!r.ok) throw Error(n); const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }), c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, b.width, b.height).data, t = new THREE.DataArrayTexture(new Uint8Array(d.buffer), s, s, 4); t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
    const [c, n] = await Promise.all([get('ground-c.webp', 1024, true), get('ground-n.webp', 512, false)]); W.tPh.value = c; W.tPn.value = n; W.uPh.value = 1;
  })().catch(e => { console.warn('ground photos unavailable', e); photos = null; });
}
export const W = {
  uT: { value: 0 }, tNoise: { value: null }, tAsph: { value: null }, tTurf: { value: null }, tRock: { value: null }, tBrick: { value: null }, tWater: { value: null }, tCaus: { value: null }, uLampG: { value: new THREE.Vector4(0, 0, 0, 0) }, tSigns: { value: null }, tAtlas: { value: null }, uRockT: { value: 0 }, tPh: { value: blankArray() }, tPn: { value: blankArray() }, uPh: { value: 0 }, uSeaX: { value: 1e9 }, // ripple light only reaches this far inland
  uLampTex: { value: null }, uLamp: { value: new THREE.Vector4(1, 30, 0, 1000) }, // count, spacing, brightness now, lap length
  uLampCol: { value: new THREE.Color(1, .72, .42) },
  uTraf: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, -999, 0, 1)) }, // nearest traffic: x, z, heading
};
export const LIGHT_PARS = /* glsl */`
uniform sampler2D uLampTex,tCaus; uniform vec4 uLamp,uLampG; uniform vec3 uLampCol; uniform float uNight,uHead,uWet,uRain,uSnow,uT; uniform vec3 uCarPos,uCarFwd,uSunColor,uAmbient,uSunDir; uniform vec2 uWind; uniform float uSeaX;
${NOISE}
// Two webs drifting through each other, warped: only where both are bright does light gather, as under real ripples.
float gCaus=0.;
float caustic(vec2 p){float t=uT;vec2 w=vec2(sin(p.y*1.7+t*.9),cos(p.x*1.5-t*.8))*.05;float a=texture2D(tCaus,(p+w)*.42+vec2(t*.036,t*.021)).r,b=texture2D(tCaus,mat2(.6,.8,-.8,.6)*(p-w)*.35-vec2(t*.028,t*.039)).r,c=max(a-.16,0.)*(.35+1.5*b)+max(b-.22,0.)*(.2+1.1*a);return min(c*c*1.6+c*.9,2.4);}
// Street lamps stand at a regular spacing along the lap, so the four that matter follow from s. l.w > 0 is a lamp, > 1 stays on by day.
void lampLight(vec3 p,vec3 n,vec3 v,float s,float rough,inout vec3 dif,inout vec3 spc){
  float k0=floor(s/uLamp.y-.5),a2=max(rough*rough,.004),rg=uLampG.w>.5?1000.:2400.;a2*=a2;ivec2 gc=ivec2(floor((p.xz-uLampG.xy)*uLampG.z));
  for(int i=-1;i<8;i++){if(uLampG.w<.5&&i>2)break;ivec2 tc=uLampG.w>.5?clamp(gc+ivec2((i+1)%3-1,(i+1)/3-1),ivec2(0),ivec2(int(uLampG.w)-1)):ivec2(int(mod(k0+float(i),uLamp.x)+.5),0);vec4 l=texelFetch(uLampTex,tc,0);if(l.w<=0.)continue;
    vec3 L=l.xyz-p;float d2=dot(L,L);if(d2>rg)continue;L*=inversesqrt(d2);float w=1.-d2/rg;
    float e=l.w*w*w*(smoothstep(.05,.42,L.y)+.035)*(1.45-.45*L.y)*135./(d2+3.),nl=max(dot(n,L),0.);
    dif+=uLampCol*(e*(nl*.92+.08));
    vec3 h=normalize(L+v);float nh=max(dot(n,h),0.),q=nh*nh*(a2-1.)+1.;spc+=uLampCol*(e*nl*min(a2/(12.57*q*q)*.9,60.));}
  dif*=uLamp.z;spc*=uLamp.z;}
// The player's dipped headlamps: two beams with a sharp cut-off, a hot spot and a wide spill. retro lets paint and signs throw light back.
vec3 headLight(vec3 p,vec3 n,float retro){
  if(uHead<.01)return vec3(0);vec3 o=p-uCarPos;float f=dot(o,uCarFwd);if(f<1.6||f>170.)return vec3(0);vec3 lf=vec3(uCarFwd.z,0.,-uCarFwd.x);float x=dot(o,lf),s=0.;
  for(int i=0;i<2;i++){float dx=x-(i==0?.62:-.62),z=max(f-1.7,.05),h=p.y-uCarPos.y-.66-f*uCarFwd.y,d2=z*z+dx*dx+h*h,az=dx/z,el=h/z;
    float cut=smoothstep(.020+.5*max(-az-.03,0.)*.12,-.012,el),I=exp(-az*az*9.)*exp(-(el+.018)*(el+.018)*900.)*2.3+exp(-az*az*3.2)*exp(-(el+.06)*(el+.06)*60.)*.75+exp(-az*az*1.1)*.10;I=I*cut+.010*exp(-az*az*2.);
    vec3 L=normalize(vec3(uCarPos.x,uCarPos.y+.66,uCarPos.z)+lf*(i==0?.62:-.62)+uCarFwd*1.7-p);
    s+=I/(d2*.55+16.)*(max(dot(n,L),0.)*(1.-.6*n.y)+.24*n.y+retro*2.);}
  return vec3(1.,.95,.86)*(s*uHead*200.*smoothstep(1.7,3.4,f)*(1.-smoothstep(95.,170.,f)));}
`;
const GROUND_PARS = /* glsl */`
uniform vec4 uTraf[6];
vec3 trafLight(vec3 p){vec3 c=vec3(0);if(uNight<.05)return c;for(int i=0;i<6;i++){vec4 t=uTraf[i];vec2 o=p.xz-t.xy;float f=dot(o,t.zw),x=dot(o,vec2(t.w,-t.z));
  if(f>1.5&&f<60.){float z=f-1.6,a=x/(z*.36+.9);c+=vec3(1.,.93,.82)*(exp(-a*a)*smoothstep(0.,3.,z)/(1.+z*z*.016)*.5);}
  else if(f<-1.8&&f>-9.){float z=-1.8-f;c+=vec3(1.,.03,.015)*(exp(-x*x*.35)*exp(-z*.7)*.12);}}return c*uNight;}
`;
const REFL_PARS = /* glsl */`
uniform sampler2D uRefl; uniform mat4 uReflMat; uniform float uReflOn;
// Mirror image of the plane y=0. Rough wet ground smears it towards the viewer, so take taps along the screen's vertical.
vec3 planar(vec3 p,vec3 n,float rough,float wob,float stretch){vec4 c=uReflMat*vec4(p.x+n.x*wob,-p.y,p.z+n.z*wob,1.);vec2 u=c.xy/c.w;float l=clamp(rough*9.,0.,5.);vec3 s=textureLod(uRefl,clamp(u,.002,.998),l).rgb*.34;float k=stretch*rough;
  s+=min(textureLod(uRefl,clamp(u+vec2(0,k*.5),.002,.998),l+.4).rgb,24.)*.22;s+=min(textureLod(uRefl,clamp(u-vec2(0,k*.5),.002,.998),l+.4).rgb,24.)*.22;s+=min(textureLod(uRefl,clamp(u+vec2(0,k*1.3),.002,.998),l+.9).rgb,24.)*.11;s+=min(textureLod(uRefl,clamp(u-vec2(0,k*1.3),.002,.998),l+.9).rgb,24.)*.11;return s;}
// Rings from raindrops. Returns a slope.
vec2 ringL(vec2 p,float t,float sc){p*=sc;vec2 i=floor(p),f=p-i-.5,r=h22(i);float a=fract(t+r.x),d=length(f-(r-.5)*.4)*2.6,w=d-a*1.1;float k=sin(w*34.)*smoothstep(.16,.0,abs(w))*(1.-a)*(1.-a);return (f-(r-.5)*.4)*k*3.;}
vec2 ripples(vec2 p){float t=uT;return ringL(p,t*1.15,3.1)+ringL(p+.37,t*1.35+.4,4.3)+ringL(p+vec2(.7,.13),t*.95+.7,2.3);}
`;
const LFB = THREE.ShaderChunk.lights_fragment_begin.replace('( NUM_POINT_LIGHTS > 0 )', '( 0 > 1 )').replace('( NUM_SPOT_LIGHTS > 0 )', '( 0 > 1 )');
const SHARE = { uNight: U.uNight, uHead: U.uHead, uWet: U.uWet, uRain: U.uRain, uSnow: U.uSnow, uCarPos: U.uCarPos, uCarFwd: U.uCarFwd, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uSunDir: U.uSunDir, uWind: U.uWind, ...W };

/* worldMat: patch a MeshStandardMaterial.
   vPars/vMain: extra vertex code; vMain may move `transformed` and must set vS (lap distance for the lamps) unless inst gives it.
   pars/surf: extra fragment code; surf edits diffuseColor.rgb, roughnessFactor, metalnessFactor, totalEmissiveRadiance and the world-space variables
   N (normal), ao, retro, extra (added direct light), reflK (0..1 planar mirror weight), reflR, reflW, leaf (translucent colour), and reads vWp, V, dist. */
export function worldMat(mat, key, { vPars = '', vMain = '', vWorld = '', pars = '', surf = '', inst = false, refl = false, ground = false, leaf = false, clampFar = false, uniforms = {} } = {}) {
  return patch(mat, 'w:' + key, s => {
    Object.assign(s.uniforms, SHARE, refl ? { uRefl: U.uRefl, uReflMat: U.uReflMat, uReflOn: U.uReflOn } : null, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vWp,vNw; varying float vS,vH; uniform float uT,uNight; uniform vec2 uWind;
      ${inst ? 'attribute vec4 aI; flat varying vec4 vI;' : ''}\n${vPars}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${inst ? 'vI=aI;vS=aI.y;' : 'vS=0.;'}\n${vMain}`)
      .replace('#include <project_vertex>', `vec4 wP=vec4(transformed,1.);vec3 wN=objectNormal;
      #ifdef USE_INSTANCING
        wP=instanceMatrix*wP; mat3 iM=mat3(instanceMatrix); wN/=vec3(dot(iM[0],iM[0]),dot(iM[1],iM[1]),dot(iM[2],iM[2])); wN=iM*wN;
      #endif
      wP=modelMatrix*wP; wN=mat3(modelMatrix)*wN; ${vWorld}
      vWp=wP.xyz; vH=wP.y-${inst ? 'instanceMatrix[3].y' : 'vS*0.'}; vNw=normalize(wN); vec4 mvPosition=viewMatrix*wP; gl_Position=projectionMatrix*mvPosition;
      ${clampFar ? 'if(gl_Position.w>0.)gl_Position.z=min(gl_Position.z,gl_Position.w*.99999);' : ''}`)
      .replace('#include <worldpos_vertex>', '#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition=wP;\n#endif');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWp,vNw; varying float vS,vH; uniform sampler2D tNoise; ${inst ? 'flat varying vec4 vI;' : ''}
      ${LIGHT_PARS}${refl ? REFL_PARS : ''}${ground ? GROUND_PARS : ''}`)
      .replace('void main() {', `${pars}\nvoid main() {`)
      .replace('#include <emissivemap_fragment>', `
      vec3 V=cameraPosition-vWp; float dist=length(V); V/=dist; vec3 N=normalize(vNw), extra=vec3(0), leaf=vec3(0), mirror=vec3(0); float ao=1.,retro=0.,reflK=0.,reflR=0.,reflW=.5,reflS=.2;
      ${surf}
      normal=normalize((viewMatrix*vec4(N,0.)).xyz);`)
      .replace('#include <lights_fragment_begin>', LFB)
      .replace('#include <aomap_fragment>', `
      { ${ground ? 'reflectedLight.directSpecular=min(reflectedLight.directSpecular,vec3(mix(9.,.07,uNight)));' : ''} vec3 ld=vec3(0),ls=vec3(0); if(uLamp.z>.001)lampLight(vWp,N,V,vS,roughnessFactor,ld,ls);
        ld+=headLight(vWp,N,retro); ${ground ? 'ld+=trafLight(vWp);' : ''} ld+=extra;
        reflectedLight.directDiffuse+=ld*diffuseColor.rgb*(1.-metalnessFactor)+ld*leaf*.15;
        ${ground ? '' : `{float hw=vH;float wl=uWet*smoothstep(3.4,.15,hw)*step(-.2,hw)*smoothstep(.42,.62,texture2D(tNoise,vWp.xz/9.).r+.12),sea=smoothstep(1.6,-.5,vWp.y)*step(vWp.x,uSeaX);wl=max(wl,sea)*(1.-abs(N.y)*.85)*(1.-smoothstep(28.,60.,dist));if(wl>.01){vec2 cq=vec2(dot(vWp.xz,normalize(vec2(N.z,-N.x)+1e-4)),vWp.y*.8+dot(vWp.xz,vec2(.1)));gCaus=caustic(cq)*wl;}}`}
        if(gCaus>.002){vec3 cl=uAmbient*1.05+uSunColor*.22+min(ld,vec3(1.3))*1.2;${refl ? 'if(uReflOn>.5&&vWp.y<.3&&vWp.y>-.5){vec4 rc=uReflMat*vec4(vWp.x,-vWp.y,vWp.z,1.);cl+=min(textureLod(uRefl,clamp(rc.xy/rc.w,.02,.98),5.).rgb,3.)*1.1;}' : ''}reflectedLight.directDiffuse+=gCaus*cl*(diffuseColor.rgb*1.2+.075);}
        vec3 fs=mix(vec3(.04),diffuseColor.rgb,metalnessFactor);reflectedLight.directSpecular+=ls*fs*(${ground ? '1.' : '1.+0.'});
        reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=ao;
        ${refl ? 'if(reflK*uReflOn>.003){vec3 m=planar(vWp,N,reflR,reflW,reflS);float nv=max(dot(N,V),0.),f=.02+.98*pow(1.-nv,5.);f*=1.-.6*reflR;reflectedLight.indirectSpecular=mix(reflectedLight.indirectSpecular,m*f,reflK*uReflOn);}' : ''}
        ${leaf ? `reflectedLight.indirectDiffuse*=1.35; reflectedLight.indirectSpecular*=.16; reflectedLight.directSpecular*=.35; // leaves are waxy, not glass
        #if NUM_DIR_LIGHTS > 0
          vec3 Ls=normalize((vec4(directLight.direction,0.)*viewMatrix).xyz); float thru=pow(clamp(dot(-V,normalize(Ls+N*.25)),0.,1.),5.)*1.5+clamp(-dot(N,Ls)*.6+.35,0.,1.)*.55; // light coming through the leaf
          reflectedLight.directDiffuse+=directLight.color*leaf*thru*RECIPROCAL_PI*1.5;
        #endif
        reflectedLight.indirectDiffuse+=uAmbient*leaf*.25*ao;` : ''}
      }`);
    mat.userData.shader = s;
  });
}
// Weathering for things that are not ground: rain darkens and glosses, snow settles on what faces up.
export const WEATHER = /* glsl */`
void weather(inout vec3 c,inout float r,inout float m,inout vec3 N,vec3 p,float porous){
  c*=mix(1.,mix(.92,.62,porous),uWet);r=mix(r,min(r,.34),uWet*.8);
  if(uSnow>.01){float n=texture2D(tNoise,p.xz*.21).r*.5+texture2D(tNoise,p.xz*1.1+p.y*.3).g*.5;float k=smoothstep(.95-uSnow*.75,1.15-uSnow*.75,vNw.y*.9+(n-.5)*.7)*smoothstep(.02,.2,uSnow);c=mix(c,vec3(.80,.85,.92),k);r=mix(r,.82,k);m*=1.-k;N=normalize(mix(N,vNw+vec3(n-.5,0.,.5-n)*.3,k*.7));}}
`;
