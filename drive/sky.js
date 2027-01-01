// Sky, sun, weather. The sky is a real little HDRI made in code: an atmosphere (Rayleigh, Mie, ozone) and ray-marched
// volumetric clouds are painted into a panorama a strip per frame, then blurred into the PMREM that lights every material.
// Three panoramas rotate (old, new, being painted) and cross-fade, so nothing ever pops or hitches.
import * as THREE from 'three';
import { U, clamp, lerp, damp, smooth, rng, NOISE } from './shared.js';

/* ---------- global shader chunks: must be patched before any material compiles, so at import ---------- */
// Fog that takes the sky's colour in the direction you look (warm towards the sun). Plain arrays survive UniformsUtils.clone
// by reference, so every built-in material shares these two uniforms. Left at zero they fall back to normal fog.
const FOGSUN = { uFogSun: { value: new Float32Array(4) }, uFogDir: { value: new Float32Array(4) } };
const C = THREE.ShaderChunk;
if (!C.fog_fragment.includes('uFogSun')) {
  C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;');
  C.fog_vertex = C.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogView = mvPosition.xyz;');
  C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;\n\tuniform vec4 uFogSun;\n\tuniform vec4 uFogDir;');
  C.fog_fragment = C.fog_fragment.replace('fogDensity * fogDensity * vFogDepth * vFogDepth', 'fogDensity * fogDensity * dot( vFogView, vFogView )').replace('gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );', /* glsl */`
	vec3 fogD = normalize( ( vec4( vFogView, 0.0 ) * viewMatrix ).xyz );
	float fogG = clamp( dot( fogD, uFogDir.xyz ) * 0.5 + 0.5, 0.0, 1.0 ); fogG *= fogG; fogG *= fogG;
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor + uFogSun.rgb * ( fogG * fogG * 0.65 + pow( fogG, 14.0 ) * uFogSun.w ), fogFactor );`);
  THREE.UniformsLib.fog.uFogSun = FOGSUN.uFogSun; THREE.UniformsLib.fog.uFogDir = FOGSUN.uFogDir;
  for (const k in THREE.ShaderLib) { const u = THREE.ShaderLib[k].uniforms; if (u && u.fogColor) { u.uFogSun = FOGSUN.uFogSun; u.uFogDir = FOGSUN.uFogDir; } }
  // Contact-hardening sun shadow (PCSS): sharp at the tyre, soft under a tree. shadowRadius carries metres-of-depth to uv.
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace('vec2 cubeToUV(', /* glsl */`
	vec2 sunDisk( int i, float n, float a ) { float r = sqrt( ( float( i ) + 0.5 ) / n ), t = float( i ) * 2.39996323 + a; return vec2( cos( t ), sin( t ) ) * r; }
	float sunShadow( sampler2D map, vec2 size, float strength, float bias, float k, vec4 co ) {
		vec3 s = co.xyz / co.w;
		vec3 dx = dFdx( s ), dy = dFdy( s );
		if ( strength <= 0.0 ) return 1.0;
		vec2 e = abs( s.xy - 0.5 ) * 2.0;
		float edge = 1.0 - smoothstep( 0.84, 1.0, max( e.x, e.y ) );
		if ( edge <= 0.0 || s.z >= 1.0 || s.z <= 0.0 ) return 1.0;
		float det = dx.x * dy.y - dx.y * dy.x;
		vec2 g = abs( det ) > 1e-14 ? vec2( dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z ) / det : vec2( 0.0 );
		g = clamp( g, -4.0, 4.0 );
		float a = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.2831853;
		float texel = 1.0 / size.x, find = 0.0045, sum = 0.0, cnt = 0.0, z = s.z + bias;
		for ( int i = 0; i < 7; i ++ ) {
			vec2 o = sunDisk( i, 7.0, a ) * find;
			float d = unpackRGBAToDepth( texture2D( map, s.xy + o ) ), r = z + clamp( dot( o, g ), -0.016, 0.016 ) - 0.00004;
			if ( d < r ) { sum += r - d; cnt += 1.0; }
		}
		if ( cnt < 0.5 ) return 1.0;
		float w = clamp( sum / cnt * k, texel * 1.4, 0.0085 ), lit = 0.0;
		for ( int i = 0; i < 14; i ++ ) {
			vec2 o = sunDisk( i, 14.0, a + 1.3 ) * w;
			lit += step( z + clamp( dot( o, g ), -0.016, 0.016 ), unpackRGBAToDepth( texture2D( map, s.xy + o ) ) );
		}
		return 1.0 - ( 1.0 - lit / 14.0 ) * strength * edge;
	}
	vec2 cubeToUV(`);
  for (const k of ['lights_fragment_begin', 'shadowmask_pars_fragment']) C[k] = C[k].replace('getShadow( directionalShadowMap', 'sunShadow( directionalShadowMap');
}

/* ---------- atmosphere, once on the CPU (light, fog and ambient colours) and once in GLSL (the picture) ---------- */
const RP = 6360, RA = 6440, BR = [.0058, .01356, .0331], BO = [.00065, .00188, .000085], E0 = [4.15, 4.02, 3.85];
const dens = (h, hz) => [Math.exp(-h / 8), Math.exp(-h / 1.2) * hz, Math.max(0, 1 - Math.abs(h - 25) / 15)];
function toSun(h, mu, hz, out) { // transmittance from altitude h (km) towards elevation sine mu
  const r = RP + h, b = r * mu, g = b * b - (r * r - RP * RP); if (mu < 0 && g > 0) { const m = Math.exp(-Math.sqrt(g) * .03); out[0] = out[1] = out[2] = m * .0; return out; }
  const L = -b + Math.sqrt(b * b - (r * r - RA * RA)); let o = [0, 0, 0], p = 0;
  for (let i = 0; i < 12; i++) { const q = ((i + 1) / 12) ** 2 * L, t = (p + q) / 2, d = dens(Math.sqrt(r * r + t * t + 2 * r * t * mu) - RP, hz); for (let j = 0; j < 3; j++)o[j] += d[j] * (q - p); p = q; }
  for (let j = 0; j < 3; j++)out[j] = Math.exp(-(BR[j] * o[0] + .0044 * o[1] + BO[j] * o[2])); return out;
}
const T3 = [0, 0, 0];
function radiance(el, daz, S, hz, out) { // clear-sky radiance, view elevation el, azimuth from the sun daz, sun sine S
  const mu = Math.sin(el), c = Math.cos(el) * Math.sqrt(1 - S * S) * Math.cos(daz) + mu * S, r = RP + .2, L = -r * mu + Math.sqrt(r * r * mu * mu - r * r + RA * RA);
  const pr = .0597 * (1 + c * c), pm = mie(c); let o = [0, 0, 0], p = 0; out[0] = out[1] = out[2] = 0;
  for (let i = 0; i < 14; i++) {
    const q = ((i + 1) / 14) ** 2 * L, t = (p + q) / 2, dt = q - p, R = Math.sqrt(r * r + t * t + 2 * r * t * mu), d = dens(R - RP, hz), ms = clamp((r * S + t * c) / R, -1, 1);
    for (let j = 0; j < 3; j++)o[j] += d[j] * dt; toSun(R - RP, ms, hz, T3); const m = multi(ms);
    for (let j = 0; j < 3; j++) { const v = Math.exp(-(BR[j] * o[0] + .0044 * o[1] + BO[j] * o[2])); out[j] += v * dt * E0[j] * (T3[j] * (BR[j] * d[0] * pr + .004 * d[1] * pm) + m * MT[j] * (BR[j] * d[0] + .004 * d[1])); } p = q;
  } return out;
}
const MT = [.95, .94, 1.16], mie = c => { const g = .76, a = .0796 * (1 - g * g) / Math.pow(1 + g * g - 2 * g * c, 1.5); return a * .85 + .012; };
const multi = m => .1 * smooth(-.2, .4, m);
const ATM = /* glsl */`
#define PI 3.14159265
const float RP=6360.,RA=6440.;const vec3 BR=vec3(.0058,.01356,.0331),BO=vec3(.00065,.00188,.000085);
vec3 dens(float h,float hz){return vec3(exp(-h/8.),exp(-h/1.2)*hz,max(0.,1.-abs(h-25.)/15.));}
vec3 toSun(float h,float mu,float hz){float r=RP+h,g=r*r*mu*mu-h*(2.*RP+h);if(mu<0.&&g>0.)return vec3(0);
 float L=-r*mu+sqrt(r*r*mu*mu+(RA-r)*(RA+r)),p=0.;vec3 o=vec3(0);
 for(int i=0;i<8;i++){float q=float(i+1)/8.;q=q*q*L;float t=(p+q)*.5;o+=dens(sqrt(r*r+t*t+2.*r*t*mu)-RP,hz)*(q-p);p=q;}
 return exp(-(BR*o.x+.0044*o.y+BO*o.z));}
float mie(float c){float g=.76;return .0796*(1.-g*g)/pow(1.+g*g-2.*g*c,1.5)*.85+.012;}
vec3 atmosphere(vec3 d,vec3 s,float hz,vec3 E){float mu=max(d.y,0.),c=dot(d,s),r=RP+.2,L=-r*mu+sqrt(r*r*mu*mu+(RA-r)*(RA+r)),p=0.;
 float pr=.0597*(1.+c*c),pm=mie(c);vec3 o=vec3(0),L0=vec3(0);
 for(int i=0;i<22;i++){float q=float(i+1)/22.;q=q*q*L;float t=(p+q)*.5,dt=q-p,R=sqrt(r*r+t*t+2.*r*t*mu),ms=clamp((r*s.y+t*c)/R,-1.,1.);vec3 n=dens(R-RP,hz);
  o+=n*dt;vec3 v=exp(-(BR*o.x+.0044*o.y+BO*o.z));float m=.1*smoothstep(-.2,.4,ms);
  L0+=v*dt*(toSun(R-RP,ms,hz)*(BR*n.x*pr+.004*n.y*pm)+m*vec3(.95,.94,1.16)*(BR*n.x+.004*n.y));p=q;}
 return L0*E;}
`;
// Panorama mapping: longitude across, elevation up with extra resolution towards the horizon.
const MAPUV = /* glsl */`
vec2 panoUV(vec3 d){return vec2(atan(d.x,d.z)*.15915494+.5,pow(clamp(asin(clamp(d.y,0.,1.))*.63661977,0.,1.),.6));}
vec3 panoDir(vec2 u){float e=pow(u.y,1.6666667)*1.5707963,a=(u.x-.5)*6.2831853;return vec3(sin(a)*cos(e),sin(e),cos(a)*cos(e));}
`;
const TRI = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const pass = (fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({ vertexShader: TRI, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...extra });

// Tiling 3D noise, painted on the GPU slice by slice: r = Perlin-Worley, g = fine Worley, b = soft fbm, a = mid Worley.
const NOISE3 = /* glsl */`precision highp float;precision highp int;varying vec2 vUv;uniform float uZ;
uvec3 pcg(uvec3 v){v=v*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return v;}
vec3 h3(vec3 p,float n){p=mod(p+n*4.,n);return vec3(pcg(uvec3(p)+uvec3(7u,n,3u))&0xffffffu)/16777215.;}
float gr(vec3 p,float n){vec3 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);float r=0.;
 for(int k=0;k<8;k++){vec3 o=vec3(k&1,(k>>1)&1,(k>>2)&1);vec3 g=normalize(h3(i+o,n)*2.-1.+1e-4);vec3 w=mix(1.-u,u,o);r+=w.x*w.y*w.z*dot(g,f-o);}return r;}
float pf(vec3 p,float n){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*gr(p*n,n);n*=2.;a*=.5;}return clamp(s*1.35+.5,0.,1.);}
float wo(vec3 p,float n){p*=n;vec3 i=floor(p),f=p-i;float m=9.;for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int z=-1;z<2;z++){vec3 o=vec3(x,y,z),d=o+h3(i+o,n)-f;m=min(m,dot(d,d));}return clamp(1.-sqrt(m),0.,1.);}
void main(){vec3 p=vec3(vUv,uZ);float w=wo(p,5.)*.625+wo(p,10.)*.25+wo(p,20.)*.125,e=pf(p,4.);
 float r=clamp((e-(w-1.)*.0+w-.62)/.62,0.,1.);gl_FragColor=vec4(clamp(mix(r,e*w*2.2,.35),0.,1.),wo(p,6.)*.5+wo(p,12.)*.3+wo(p,24.)*.2,pf(p+.37,3.),wo(p+.2,9.));}`;

const CLOUDS = /* glsl */`precision highp float;precision highp sampler3D;varying vec2 vUv;
uniform sampler3D tN;uniform sampler2D tAtm;uniform vec3 uL,uE,uEc,uTop,uBot,uFar,uFarSun;uniform vec4 uC,uK;uniform vec2 uOff;uniform float uJit,uTurb;
${MAPUV}
float den(vec3 p,float h,float lo){vec3 q=vec3(p.x+uOff.x,p.y,p.z+uOff.y);
 float n=texture(tN,q*vec3(.13,.2,.13)).r,cov=clamp(uC.x+(lo-.5)*1.5*uC.y*(1.2-uC.x),0.,1.);
 float flat_=smoothstep(0.,.12,h)*smoothstep(1.,.6,h),cum=smoothstep(0.,.07,h)*(1.-h*h*.55);
 float d=n*mix(1.,.95,uC.y)*mix(flat_,cum,uC.y)-(1.-cov)*mix(1.,.72+.5*h,uC.y);if(d<=0.)return 0.;
 vec4 t=texture(tN,q*.62+vec3(0,uOff.x*.03,0));
 d-=(1.-t.g)*.24*(1.-clamp(d*1.6,0.,1.));if(d<=0.)return 0.;
 vec4 t2=texture(tN,q*2.3+vec3(.3,uOff.y*.05,.1));d-=(1.-mix(t2.g,t2.a,.5))*.17*(1.-clamp(d*2.2,0.,1.)); // frayed, cauliflower edges
 return clamp(d*3.1,0.,1.)*uC.z;}
float hg(float c,float g){return .0796*(1.-g*g)/pow(1.+g*g-2.*g*c,1.5);}
float shell(float mu,float H){return -6360.*mu+sqrt(6360.*6360.*mu*mu+12720.*H+H*H);}
void main(){vec3 d=panoDir(vUv);vec3 sky=texture2D(tAtm,vUv).rgb;float c=dot(d,uL),mu=max(d.y,.004);
 vec3 far=uFar*(1.+.5*max(uTurb-1.,0.))+uFarSun*pow(clamp(c*.5+.5,0.,1.),8.);
 float a=shell(mu,uK.x),b=shell(mu,uK.x+uK.y),T=1.;vec3 S=vec3(0);float zw=0.,zs=0.;
 // thin ice cloud, high up, combed by the wind
 float hc=shell(mu,9.);if(uK.z>0.&&hc<140.){vec2 q=(d.xz*hc+uOff*2.4);vec4 n1=texture(tN,vec3(q.x*.012+q.y*.009,q.y*.05-q.x*.03,.3)),n2=texture(tN,vec3(q*.11,.7));
  float w=smoothstep(.42,.86,n1.b*.75+n2.b*.25+n1.g*.12)*uK.z*exp(-hc*.016);w*=.55+.45*n2.g;
  S+=w*uEc*(min(hg(c,.72),.6)*1.5+.09);S+=w*uTop*.8;T*=1.-w*.55;sky=sky*T;T=1.;}
 if(a<90.&&uC.x>0.){float lo=0.,L=min(b-a,14.),dt=0.,t=a,jt=fract(52.9829189*fract(dot(gl_FragCoord.xy+uJit*5.588238,vec2(.06711056,.00583715))));
  vec3 pb=d*a;vec2 qb=pb.xz+uOff;float bil=texture(tN,vec3(qb*.17,.35)).r*.6+texture(tN,vec3(qb*.47+.3,.6)).a*.4;bil=clamp((bil-.3)*2.2,0.,1.);
  float ph0=min(mix(hg(c,.8),hg(c,-.25),.42)+hg(c,.95)*.03,.85),ph1=mix(hg(c,.45),hg(c,-.15),.4),ph2=.0796;
  for(int i=0;i<30;i++){if(T<.02)break;float q0=float(i)/30.,q1=float(i+1)/30.;q0=q0*(.35+.65*q0)*L;q1=q1*(.35+.65*q1)*L;dt=q1-q0;t=a+q0+dt*jt;vec3 p=d*t;float al=length(vec2(length(p.xz),p.y+6360.))-6360.,h=(al-uK.x)/uK.y;p.y=al;
   lo=texture(tN,vec3((p.xz+uOff)*.021,.11)).b;float n=den(p,h,lo);
   if(n>.002){float od=0.,s=.07;vec3 l=p;for(int j=0;j<5;j++){l+=uL*s;float hh=(l.y-uK.x)/uK.y;if(hh>1.||hh<0.)break;od+=den(l,hh,lo)*s;s*=1.75;}od*=33.;
    float lt=ph0*exp(-od)+ph1*.55*exp(-od*.3)+ph2*.42*exp(-od*.085);lt*=mix(1.,1.-exp(-n*5.-od*1.5),.55);
    float sh=mix(.50,1.,smoothstep(0.,.42,h))*(1.-uC.w*.45*n);
    vec3 src=uE*lt*3.0+mix(uBot*sh*(1.+uTurb*((lo-.5)*.8+(bil-.5)*.95+.25*(1.-n))),uTop,smoothstep(.1,.95,h)*(1.-uC.w));
    float x=exp(-n*24.*dt);S+=T*(1.-x)*src;zw+=T*(1.-x)*t;zs+=T*(1.-x);T*=x;}}
  if(T<.02)T=0.;
 }
 float z=zs>0.?zw/zs:0.,hz=exp(-pow(z*uK.w,1.3));vec3 under=mix(sky,far,uC.w>.0?clamp(uC.x*1.1-.1,0.,1.):0.);
 S=mix(under*(1.-T),S,hz);
 gl_FragColor=vec4(max(sky*T+S,0.),T);}`;

/* ---------- weather table ---------- */
// cover, type (0 sheet, 1 heaped), density, dark | base and depth km, cirrus, distance haze | sun, sky trans(mission), grey(ness), air (Mie), fog, fogSun | rain snow wind lamps turb
const mk = (cover, type, den, dark, base, deep, cirrus, far, sun, trans, grey, air, fog, fogSun, rain, snow, wind, lamps, turb) => ({ cover, type, den, dark, base, deep, cirrus, far, sun, trans, grey, air, fog, fogSun, rain, snow, wind, lamps, turb });
const W = {
  clear: mk(.31, 1, 1, 0, 1.7, 1.1, .4, .03, 1, .5, 0, 1, .00033, 0, 0, 0, 2.4, 0, .4),
  cloudy: mk(.64, .9, 1, .12, 1.5, 1.9, .5, .026, .82, .5, .3, 1.5, .0008, 0, 0, 0, 3.2, 0, .7),
  overcast: mk(.9, .35, .9, .55, 1.1, 1.0, 0, .034, .06, .54, 1, 2, .0019, .03, 0, 0, 3, 0, 1),
  rain: mk(.97, .3, 1, .75, .8, 1.1, 0, .06, .025, .25, 1, 3, .0056, .02, .62, 0, 5.5, .3, .9),
  storm: mk(.95, .7, 1, .95, .7, 2.2, 0, .045, .012, .13, 1, 3, .0062, 0, 1, 0, 12, .62, 1.7),
  fog: mk(.95, .2, .7, .4, .5, .7, 0, .2, .12, .5, 1, 8, .021, .45, 0, 0, .7, .4, .5),
  snow: mk(.97, .2, .8, .35, .8, .8, 0, .09, .05, .42, 1, 3, .0085, .05, 0, 1, 2.2, .15, .7),
};
const PANO = { low: [1024, 256, 128], medium: [1536, 384, 128], high: [3072, 960, 256], ultra: [4096, 1152, 256] };

export function createSky(renderer, scene, { quality = 'high', panorama, heading = 0 } = {}) {
  const qName = q => typeof q === 'string' ? q : q?.shadow >= 3000 ? 'ultra' : q?.shadow >= 2000 ? 'high' : q?.shadow >= 1500 ? 'medium' : 'low';
  const SH = { low: 1024, medium: 2048, high: 3072, ultra: 4096 }, PT = { low: .4, medium: .7, high: 1, ultra: 1.4 };
  let q = qName(quality), [PW, PH, ES] = panorama || PANO[q];
  const root = new THREE.Group(); root.name = 'sky'; scene.add(root);
  scene.background = null; scene.fog = new THREE.FogExp2(0x9ab, .0005); scene.fog.color = U.uFogColor.value;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  // post.js asks for one shadow render per frame, for the main view only; the mirror view reuses it. Without post, update() asks.
  const quad = new THREE.Mesh(new THREE.BufferGeometry(), null); quad.frustumCulled = false;
  quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); quad.geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), HDR = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  const draw = (mat, rt, layer) => { const a = renderer.autoClear, t = renderer.getRenderTarget(); renderer.autoClear = false; quad.material = mat; renderer.setRenderTarget(rt, layer); renderer.render(quad, flat); renderer.setRenderTarget(t); renderer.autoClear = a; };

  const N = 64, noise = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  noise.texture.wrapS = noise.texture.wrapT = noise.texture.wrapR = THREE.RepeatWrapping;
  { const m = pass(NOISE3, { uZ: { value: 0 } }); for (let i = 0; i < N; i++) { m.uniforms.uZ.value = (i + .5) / N; draw(m, noise, i); } m.dispose(); }

  const atm = new THREE.WebGLRenderTarget(256, 128, HDR); atm.texture.wrapS = THREE.RepeatWrapping;
  const V3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) }), V4 = () => ({ value: new THREE.Vector4() });
  const matAtm = pass(`precision highp float;varying vec2 vUv;uniform vec3 uS,uE,uNightC,uGlow;uniform float uHz;${ATM}${MAPUV}
   void main(){vec3 d=panoDir(vUv);float e=max(d.y,0.);gl_FragColor=vec4(atmosphere(d,uS,uHz,uE)+uNightC*(.75+.6*exp(-e*5.))+uGlow*(exp(-e*9.)+.18*exp(-e*2.5)),1.);}`, { uS: V3(), uE: V3(), uNightC: V3(), uGlow: V3(), uHz: { value: 1 } });
  const matClouds = pass(CLOUDS, { tN: { value: noise.texture }, tAtm: { value: atm.texture }, uL: V3(), uE: V3(), uEc: V3(), uTop: V3(), uBot: V3(), uFar: V3(), uFarSun: V3(), uC: V4(), uK: V4(), uOff: { value: new THREE.Vector2() }, uJit: { value: 0 }, uTurb: { value: 1 } });
  let pano = [];
  const makePano = () => { for (const p of pano) p.dispose(); pano = [0, 1, 2].map(() => { const r = new THREE.WebGLRenderTarget(PW, PH, HDR); r.texture.wrapS = THREE.RepeatWrapping; return r; }); };
  makePano();

  /* the visible dome */
  const D = { tA: { value: pano[0].texture }, tB: { value: pano[1].texture }, uF: { value: 1 }, uWarp: { value: 1 }, tN: { value: noise.texture }, uSun: V3(0, 1, 0), uMoon: V3(0, 1, 0), uDisc: V3(), uMoonC: { value: 0 }, uStars: { value: 0 }, uFogC: U.uFogColor, uFogSun: FOGSUN.uFogSun, uFogDir: FOGSUN.uFogDir,
    uHaze: { value: .02 }, uFlash: { value: 0 }, uBolt: V4(), uGround: V3(), uClut: { value: 1 }, uNight: U.uNight, uDrift: { value: new THREE.Vector2() }, uSpin: { value: 0 }, uTime: U.uTime };
  const SKY = /* glsl */`uniform sampler2D tA,tB;uniform sampler3D tN;uniform float uWarp,uF,uHaze,uFlash,uStars,uMoonC,uNight,uClut,uSpin,uTime;uniform vec3 uSun,uMoon,uDisc,uFogC,uGround;uniform vec4 uFogSun,uFogDir,uBolt;uniform vec2 uDrift;
${NOISE}${MAPUV}
vec3 fogAt(vec3 d){float g=clamp(dot(d,uFogDir.xyz)*.5+.5,0.,1.);g*=g;g*=g;return uFogC+uFogSun.rgb*(g*g*.65+pow(g,14.)*uFogSun.w);}
vec4 skyAt(vec3 d,float warp){vec2 u=panoUV(d);
 if(warp>0.){vec2 q=d.xz/(d.y+.12)*2.;vec4 n=texture(tN,vec3(q*.55+uDrift,.4)),m=texture(tN,vec3(q*1.7+uDrift*3.,.8));u+=(vec2(n.g,m.g)-.45)*vec2(.0075,.011)*warp*smoothstep(0.,.12,d.y)+(vec2(m.a,n.a)-.4)*vec2(.0022,.004)*warp*smoothstep(0.,.1,d.y);}
 u.y=clamp(u.y,.004,.996);return mix(texture2D(tA,u),texture2D(tB,u),uF);}
float bolt(vec3 d,float seed,float az0,float top,float bot){float az=atan(d.x,d.z)-az0;az-=6.2831853*floor(az*.15915494+.5);float y=d.y;if(y<bot||y>top||abs(az)>.4)return 0.;
 float x=(vnoise(vec2(y*22.,seed))-.5)*.11+(vnoise(vec2(y*75.,seed+7.))-.5)*.034+(vnoise(vec2(y*230.,seed+3.))-.5)*.011;return .0009/(abs(az-x)+.0004);}
`;
  const domeMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: D, vertexShader: 'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}', fragmentShader: `precision highp float;precision highp sampler3D;varying vec3 vD;${SKY}
void main(){vec3 d=normalize(vD),dw=d;if(d.y>.005){vec3 q=vec3(d.x,0.,d.z)/(d.y+.16);vec4 n1=texture(tN,vec3(q.xz*.42+uDrift*.6,.21)),n2=texture(tN,vec3(q.xz*1.35+uDrift*1.4,.63));dw=normalize(d+((n1.gra-vec3(.45,.4,.45))*.010+(n2.gra-vec3(.45,.4,.45))*.0052)*smoothstep(.005,.12,d.y));}vec4 s=skyAt(dw,uWarp); // the painted clouds get their fine fraying here, at full screen sharpness
vec3 col=s.rgb;float T=s.a;
 float c=dot(d,uSun),far=1.-c;
 if(uDisc.r>0.&&c>.95){float r=far/.000058;float disc=smoothstep(1.12,.88,r);col+=uDisc*T*(disc*(1.-.45*clamp(r,0.,1.))+.0045*exp(-far*900.)+.0011*exp(-far*130.));}
 if(uStars>0.&&d.y>0.){float a=uSpin;vec3 q=vec3(d.x,d.y*cos(.8)-d.z*sin(.8),d.y*sin(.8)+d.z*cos(.8));q=vec3(q.x*cos(a)+q.z*sin(a),q.y,-q.x*sin(a)+q.z*cos(a));
  float st=0.;vec3 tint=vec3(0);for(int k=0;k<2;k++){float S=k==0?72.:150.;vec3 g=floor(q*S),h=vec3(h21(g.xy+g.z*17.3),h21(g.yz+g.x*7.7+3.),h21(g.zx+g.y*11.1+9.));vec3 p=normalize(g+.5+(h-.5)*.55);
   float m=pow(h21(h.xy*91.+h.z),22.)*(k==0?1.4:.5)*step(h.z,.75);float tw=.75+.25*sin(uTime*(3.+h.x*7.)+h.y*40.);tint+=m*tw*exp(-(1.-dot(q,p))*(k==0?1.4e6:2.6e6))*mix(vec3(1.,.8,.62),vec3(.7,.84,1.25),h.x);}
  float mw=exp(-pow(dot(q,normalize(vec3(.5,.35,.6)))*4.2,2.));vec3 mq=q*2.2;float mn=texture(tN,mq*.5).b*texture(tN,mq*1.3+.3).b;
  col+=T*uStars*smoothstep(0.02,.35,d.y)*(tint*2.6+mw*mn*vec3(.03,.028,.036)*.8);}
 if(uMoonC>0.){float m=dot(d,uMoon);if(m>.98){vec3 rx=normalize(cross(vec3(0,1,0),uMoon)),ry=cross(uMoon,rx);vec2 p=vec2(dot(d,rx),dot(d,ry))/.0135;float r=length(p);
   float e=smoothstep(1.03,.97,r);vec3 n=vec3(p,sqrt(max(0.,1.-r*r)));float l=smoothstep(-.05,.35,dot(n,normalize(vec3(-.62,.2,.75))));float al=.62+.55*texture(tN,vec3(p*.23+.1,.2)).b-.5*smoothstep(.5,.72,texture(tN,vec3(p*.12+.4,.6)).b);
   col=mix(col,col*.4+vec3(1.,.95,.86)*uMoonC*.62*l*al,e*T);col+=T*uMoonC*vec3(.6,.72,.95)*(.05*exp(-(1.-m)*2600.)+.016*exp(-(1.-m)*300.))*(1.-e);}}
 if(uFlash>0.){float near=exp(-(1.-dot(d,uBolt.xyz))*3.);col+=uFlash*vec3(.62,.72,1.)*(1.-T*.7)*(.1+1.1*near)*(.35+1.3*smoothstep(.02,.5,s.g*4.));
  float az=atan(uBolt.x,uBolt.z),b=bolt(d,uBolt.w,az,.36,0.)+.45*bolt(d,uBolt.w+31.,az+.05,.21,.05)+.35*bolt(d,uBolt.w+57.,az-.06,.15,.02);col+=vec3(.75,.82,1.)*b*uFlash*22.;}
 float hz=exp(-max(d.y,0.)/uHaze);if(d.y<0.)hz=1.;col=mix(col,fogAt(d)*(1.+uFlash*.35),hz);
 gl_FragColor=vec4(clamp(col,0.,900.),1.);}` });
  const dome = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), domeMat); dome.frustumCulled = false; dome.renderOrder = 900; dome.name = 'skydome'; dome.matrixAutoUpdate = false; root.add(dome);

  /* image-based light: same panorama, plus lit ground and a soft skyline so paint has something to reflect */
  const gen = new THREE.PMREMGenerator(renderer); let envWork, envShown, envStep = 1e9, envFresh = true;
  const envMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: D, vertexShader: `attribute float faceIndex;varying vec3 vO;
   void main(){vec2 u=2.*uv-1.;vec3 d=vec3(u,1.);if(faceIndex<.5)d=d.zyx;else if(faceIndex<1.5){d=d.xzy;d.xz*=-1.;}else if(faceIndex<2.5)d.x*=-1.;else if(faceIndex<3.5){d=d.zyx;d.xz*=-1.;}else if(faceIndex<4.5){d=d.xzy;d.xy*=-1.;}else d.z*=-1.;vO=d;gl_Position=vec4(position,1.);}`,
    fragmentShader: `precision highp float;precision highp sampler3D;varying vec3 vO;${SKY}
void main(){vec3 d=normalize(vO);vec3 up=vec3(d.x,max(d.y,0.),d.z);vec3 col=texture2D(tB,panoUV(normalize(up+vec3(0,.002,0)))).rgb;col/=1.+.9*max(dot(col,vec3(.2126,.7152,.0722))-.45,0.);vec3 f=fogAt(d);
 float a=atan(d.x,d.z)*6.;float sky=.035+.075*vnoise(vec2(a*1.5,3.))+.05*step(.55,h21(vec2(floor(a*2.),9.)))*h21(vec2(floor(a*2.),2.));
 float band=smoothstep(sky+.012,sky-.012,d.y)*uClut;vec3 wall=mix(uGround*1.1,f,.35);
 if(uNight>.01){vec2 g=vec2(a*9.,d.y*70.);float w=step(.72,h21(floor(g)))*step(d.y,sky)*step(0.,d.y);wall+=uNight*w*vec3(1.,.72,.42)*.5;float lp=exp(-pow((d.y-.05)*70.,2.))*exp(-pow((fract(a*1.2)-.5)*16.,2.));col+=uNight*uClut*lp*vec3(1.,.66,.34)*5.;}
 col=mix(col,wall,band);col=mix(col,uGround*(1.+.25*exp(d.y*5.))*(1.-.6*smoothstep(.15,.95,-d.y)),smoothstep(.0,-.035,d.y));
 if(uDisc.r>0.){float q=1.-dot(d,uSun);col+=min(uDisc*.02,vec3(9.))*exp(-q*1500.)*texture2D(tB,panoUV(up)).a*step(sky*uClut,d.y);}
 gl_FragColor=vec4(clamp(col,0.,30.),1.);}` });
  const mixMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, vertexShader: TRI, uniforms: { t: { value: null }, k: { value: 1 } }, fragmentShader: 'precision highp float;varying vec2 vUv;uniform sampler2D t;uniform float k;void main(){gl_FragColor=vec4(texture2D(t,vUv).rgb,k);}' });
  const makeEnv = () => { envWork?.dispose(); envShown?.dispose(); gen._setSize(ES); envWork = gen._allocateTargets(); envShown = gen._allocateTargets(); envShown.scissorTest = false; scene.environment = envShown.texture; envFresh = true; };
  makeEnv();
  const vp = (t, x, y, w, h) => { t.viewport.set(x, y, w, h); t.scissor.set(x, y, w, h); }, envMesh = new THREE.Mesh(gen._lodPlanes[0], envMat); envMesh.frustumCulled = false;
  const axes = [[-1.618, .618, 0], [1.618, .618, 0], [-.618, 0, 1.618], [.618, 0, 1.618], [0, 1.618, -.618], [0, 1.618, .618], [-1, 1, -1], [1, 1, -1], [-1, 1, 1], [1, 1, 1]].map(a => new THREE.Vector3(...a));
  function envRun(i) { // i 0 = cube faces, then one blur level per step; returns true when finished
    const n = gen._lodPlanes.length; if (i >= n) return true;
    const a = renderer.autoClear, t = renderer.getRenderTarget(); renderer.autoClear = false;
    if (i === 0) { vp(envWork, 0, 0, 3 * ES, 2 * ES); envMesh.geometry = gen._lodPlanes[0]; renderer.setRenderTarget(envWork); renderer.render(envMesh, flat); }
    else gen._blur(envWork, i - 1, i, Math.sqrt(gen._sigmas[i] ** 2 - gen._sigmas[i - 1] ** 2), axes[(n - i - 1) % 10]);
    renderer.setRenderTarget(t); renderer.autoClear = a; return i === n - 1;
  }

  /* the light */
  const sun = new THREE.DirectionalLight(0xffffff, 3.5), SPAN = 76, DEEP = 420; sun.castShadow = true; sun.name = 'sun';
  Object.assign(sun.shadow.camera, { left: -SPAN / 2, right: SPAN / 2, top: SPAN / 2, bottom: -SPAN / 2, near: 1, far: DEEP }); sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00006; sun.shadow.normalBias = .035; sun.shadow.mapSize.setScalar(SH[q]);
  sun.shadow.radius = DEEP * .024 / SPAN; // penumbra half-width per metre between caster and receiver: about 2.5 times the real sun, which reads better
  root.add(sun, sun.target);

  /* state */
  const state = { wet: 0, rain: 0, snow: 0, fog: 0, night: 0, wind: 0, lightning: 0, sunVisible: 1, haze: 0, weather: 'clear', time: 12, moon: 0, elevation: 0 };
  const cur = { ...W.clear }, sunDir = new THREE.Vector3(), moonDir = new THREE.Vector3(), lightDir = new THREE.Vector3(), windOff = new THREE.Vector2(12.3, 4.1), windDir = new THREE.Vector2(.93, .37);
  let time = 12, goal = W.clear, snowLie = 0, dirty = true, stormT = 6, settle = 0, gust = 0, warm = 4;
  const UP = new THREE.Vector3(0, 1, 0), horiz = (h, lat, dec, off, out) => { const H = (h - 12.2 - off) / 12 * Math.PI, sl = Math.sin(lat), cl = Math.cos(lat), sd = Math.sin(dec), cd = Math.cos(dec); // east +X, noon sun towards -Z
    return out.set(-Math.sin(H) * cd, sl * sd + cl * cd * Math.cos(H), cl * sd - sl * cd * Math.cos(H)).normalize().applyAxisAngle(UP, heading); };
  const tmp = [0, 0, 0], tmp2 = [0, 0, 0], tS = [0, 0, 0], side = [0, 0, 0], tow = [0, 0, 0], amb = [0, 0, 0], light = { E: [0, 0, 0], Ec: [0, 0, 0], grey: [0, 0, 0], clear: [0, 0, 0] };
  const lum = a => a[0] * .2126 + a[1] * .7152 + a[2] * .0722;

  const base = { i: 3.5, c: new THREE.Color() };
  function solve(paint) { // every colour that follows from time and weather
    const w = cur; horiz(time, .873, .12, 0, sunDir); horiz(time, .8, .1, 12.9, moonDir);
    const S = sunDir.y, el = Math.asin(S) * 57.2958, hz = w.air, night = smooth(2.5, -6.5, el), deep = smooth(-5, -13, el), tw = Math.pow(10, smooth(6, -9, el) * 1.45);
    state.elevation = el; state.night = night; U.uNight.value = Math.max(night, w.lamps * (1 - night));
    toSun(.05, Math.max(S, -.004), hz, tS); const up = smooth(-1, 1.2, el);
    // low sun: keep some green and blue in the direct light, the eye (and any camera grade) does the same
    const gl = smooth(16, 0, el) * .34, L = Math.max(...tS, .001);
    for (let i = 0; i < 3; i++) light.E[i] = E0[i] * up * lerp(tS[i], L * [.92, .6, .33][i], gl) * .93;
    toSun(2.2, Math.max(S, -.03), hz * .6, tmp); const upc = smooth(-3.6, .5, el); for (let i = 0; i < 3; i++)light.Ec[i] = E0[i] * upc * lerp(1, [1.12, .9, .62][i], smooth(22, 2, el) * .8) * tmp[i];
    // clear-sky samples: overhead, sides, horizon
    const add = (a, k) => { for (let i = 0; i < 3; i++)amb[i] += a[i] * k; }; amb.fill(0);
    for (const [e, z, k] of [[1.2, 0, .3], [.7, .6, .2], [.7, 2.2, .25], [.3, 1.5, .12], [.3, 3.1, .13]]) add(radiance(e, z, S, hz, tmp), k * tw);
    radiance(.035, 1.7, S, hz, side); radiance(.05, .12, S, hz, tow); for (let i = 0; i < 3; i++) { side[i] *= tw; tow[i] *= tw; }
    const nb = [.0062, .0092, .0175], glow = [.034, .0225, .0135], g = deep * (1 + w.grey * .5) + (night - deep) * .3;
    for (let i = 0; i < 3; i++) { light.clear[i] = amb[i] + nb[i] * night; }
    // light that makes it through a cloud sheet, as a grey glow with a hint of blue
    const down = lum(light.E) * Math.max(S, 0) / Math.PI + lum(amb), gt = [.965, 1, 1.055]; for (let i = 0; i < 3; i++) light.grey[i] = down * w.trans * gt[i] * lerp(1, amb[i] / Math.max(lum(amb), 1e-4), .12) + night * nb[i] * 1.1 + g * glow[i] * .5 * (.4 + w.grey * .5);
    const A = U.uAmbient.value, ck = (Math.max(S, 0) + .05) / Math.PI * w.cover * .62; A.r = lerp(light.clear[0] + light.Ec[0] * ck, light.grey[0], w.grey); A.g = lerp(light.clear[1] + light.Ec[1] * ck, light.grey[1], w.grey); A.b = lerp(light.clear[2] + light.Ec[2] * ck, light.grey[2], w.grey);
    // fog: the horizon's own colour, or the grey glow
    const F = U.uFogColor.value, fk = clamp(w.grey, 0, 1), ng = [nb[0] * night * 1.3 + glow[0] * g * .62, nb[1] * night * 1.3 + glow[1] * g * .62, nb[2] * night * 1.3 + glow[2] * g * .62], fb = w.fog > .012 ? 1.25 : 1.02;
    F.r = lerp(side[0] + ng[0], light.grey[0] * fb + ng[0] * .35, fk); F.g = lerp(side[1] + ng[1], light.grey[1] * fb + ng[1] * .35, fk); F.b = lerp(side[2] + ng[2], light.grey[2] * fb + ng[2] * .35, fk);
    const fs = FOGSUN.uFogSun.value, fd = FOGSUN.uFogDir.value; for (let i = 0; i < 3; i++)fs[i] = Math.max(0, tow[i] - side[i]) * (1 - fk) * .9 + light.E[i] * w.fogSun * .5; fs[3] = .55; fd[0] = sunDir.x; fd[1] = sunDir.y; fd[2] = sunDir.z;
    U.uFogDensity.value = scene.fog.density = w.fog * lerp(1, .8, night);
    // sun by day, a dim moon by night, both fade to nothing before the direction swaps
    const mk_ = smooth(-6, -10, el) * smooth(2, 12, Math.asin(moonDir.y) * 57.3), moonE = .2 * mk_ * lerp(1, .12, w.grey), isMoon = el < -4; state.moon = mk_;
    if (isMoon) { lightDir.copy(moonDir); base.c.setRGB(.62, .76, 1); base.i = moonE; }
    else { lightDir.copy(sunDir); const m = Math.max(...light.E, 1e-4); base.c.setRGB(light.E[0] / m, light.E[1] / m, light.E[2] / m); base.i = m * w.sun; }
    state.sunVisible = isMoon ? 0 : w.sun * up; state.fog = clamp(w.fog / .021, 0, 1); state.haze = w.fog;
    if (paint) { // painter inputs change only between repaints, so strips always match
    const a = matAtm.uniforms; a.uS.value.copy(sunDir); a.uHz.value = hz; a.uE.value.set(E0[0] * tw, E0[1] * tw, E0[2] * tw); a.uNightC.value.set(nb[0], nb[1], nb[2]).multiplyScalar(night); a.uGlow.value.set(glow[0], glow[1], glow[2]).multiplyScalar(g * 1.25);
    const c = matClouds.uniforms, E = isMoon ? [.3 * moonE, .36 * moonE, .46 * moonE] : light.Ec; c.uL.value.copy(isMoon ? moonDir : sunDir); if (!isMoon) c.uL.value.y = Math.max(c.uL.value.y, .015); c.uL.value.normalize();
    const cl = lerp(1, w.trans * .8, w.grey); c.uE.value.set(...E).multiplyScalar(cl); c.uEc.value.set(...E);
    const lit = lum(light.Ec) * Math.max(S, .02); for (let i = 0; i < 3; i++) { tmp[i] = lerp(light.clear[i] * 1.25 + light.Ec[i] * Math.max(S, 0) * .05, light.grey[i] * 1.5, w.grey); tmp2[i] = lerp(light.clear[i] * .85 + lit * .055 + g * glow[i] * .6, light.grey[i], w.grey); }
    c.uTop.value.set(...tmp); c.uBot.value.set(...tmp2); c.uFar.value.set(F.r, F.g, F.b); c.uFarSun.value.set(fs[0], fs[1], fs[2]).multiplyScalar(.6);
    c.uC.value.set(w.cover, w.type, w.den, w.dark); c.uK.value.set(w.base, w.deep, w.cirrus, w.far); c.uTurb.value = w.turb; }
    D.uSun.value.copy(sunDir); D.uMoon.value.copy(moonDir); toSun(.05, Math.max(S, -.002), hz, tS); const dv = smooth(-.7, .2, el) * (1 - w.grey * .75); D.uDisc.value.set(tS[0] * 700 * dv, lerp(tS[1], tS[0] * .5, gl) * 700 * dv, lerp(tS[2], tS[0] * .2, gl) * 700 * dv);
    D.uMoonC.value = mk_ * (1 - w.grey * .8); D.uStars.value = deep * (1 - w.grey); D.uSpin.value = time * .2618;
    D.uWarp.value = 1 - w.grey * .65; D.uHaze.value = clamp(.012 + w.fog * 9 + Math.max(0, w.fog - .012) * 50 + w.grey * .03, .01, .8);
    const Gd = (Math.max(sunDir.y, 0) * light.E[0] * w.sun / Math.PI), alb = lerp(.2, .75, U.uSnow.value) * lerp(1, .6, U.uWet.value); // the ground, seen in reflections from below
    D.uGround.value.set((Gd + A.r) * alb, (Gd * light.E[1] / Math.max(light.E[0], 1e-4) + A.g) * alb * .97, (Gd * light.E[2] / Math.max(light.E[0], 1e-4) + A.b) * alb * .9);
  }

  /* repaint cycle: 0 atmosphere, 1..STRIPS cloud strips, then the environment levels, then a rest */
  const STRIPS = 40; let step = 0, cyc = 0, back = 2; const REST = 24, total = () => 1 + STRIPS + 12 + (settle > 0 ? 0 : REST * 5);
  function paint(from, to) { const r = pano[back]; r.scissorTest = true; const y0 = Math.floor(PH * from), y1 = Math.floor(PH * to); r.scissor.set(0, y0, PW, y1 - y0); r.viewport.set(0, 0, PW, PH); draw(matClouds, r); r.scissorTest = false; }
  function flip() { const a = D.tA, b = D.tB; const old = pano.findIndex(p => p.texture === a.value); a.value = b.value; b.value = pano[back].texture; D.uF.value = 0; back = old; }
  function begin() { solve(true); matClouds.uniforms.uOff.value.copy(windOff); matClouds.uniforms.uJit.value = cyc++ % 16; draw(matAtm, atm); }
  let baked = false;
  function bakeNow() { baked = true; begin(); paint(0, 1); flip(); D.uF.value = 1; step = STRIPS + 1; for (let i = 0; !envRun(i); i++); vp(envWork, 0, 0, envWork.width, envWork.height); showEnv(1); envStep = 1e9; }
  function showEnv(k) { mixMat.uniforms.t.value = envWork.texture; mixMat.uniforms.k.value = envFresh ? 1 : k; envFresh = false; draw(mixMat, envShown); }
  let envMixing = 0;
  function cycle() {
    const n = total(); D.uF.value = Math.min(1, D.uF.value + 1 / (n - 2)); // one fade lasts exactly one cycle, so motion never stops
    if (envStep < 99) { if (envRun(envStep++)) { envStep = 1e9; envMixing = 40; vp(envWork, 0, 0, envWork.width, envWork.height); } }
    else if (envMixing > 0) { showEnv(1 - Math.pow(.02, 1 / 26)); envMixing--; }
    if (step === 0) begin();
    else if (step < STRIPS) paint((step - 1) / STRIPS, step / STRIPS);
    else if (step === STRIPS) { if (D.uF.value < 1) return; paint((step - 1) / STRIPS, 1); flip(); envStep = 0; }
    if (++step >= n) step = 0;
  }

  /* falling rain, splashes and snow: instanced quads in a box that wraps around the camera */
  const seeds = n => { const r = rng('rain'), a = new Float32Array(n * 4); for (let i = 0; i < a.length; i++)a[i] = r(); return new THREE.InstancedBufferAttribute(a, 4); };
  const RN = 9800, SN = 2100, FN = 9100; // room for ultra; the level sets how many are drawn
  const geo = (n, cards) => { const g = new THREE.InstancedBufferGeometry(), p = [], ix = []; for (let c = 0; c < cards; c++) { p.push(-1, 0, c, 1, 0, c, 1, 1, c, -1, 1, c); const o = c * 4; ix.push(o, o + 1, o + 2, o, o + 2, o + 3); } g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.setAttribute('aS', seeds(n)); g.instanceCount = n; return g; };
  const Pu = { uWrap: V3(), uWrapB: V3(), uWrapS: V3(), uBox: V3(22, 13, 22), uBoxB: V3(64, 26, 64), uRel: V3(), uCam: V3(), uAmt: { value: 0 }, uPx: { value: .001 }, uLit: V3(), uSunC: V3(), uL: V3(), uCarPos: U.uCarPos, uCarFwd: U.uCarFwd, uHead: U.uHead, uTime: U.uTime, uFlash: D.uFlash, uFogDensity: U.uFogDensity, uT: { value: 0 } };
  const PV = /* glsl */`precision highp float;attribute vec4 aS;uniform vec3 uWrap,uWrapB,uWrapS,uBox,uBoxB,uRel,uCam,uLit,uSunC,uL,uCarPos,uCarFwd;uniform float uAmt,uPx,uHead,uTime,uFlash,uFogDensity,uT;varying vec2 vQ;varying vec4 vC;varying float vK;
float inCar(vec3 w,float g){vec3 r=w-uCarPos;float f=dot(r,uCarFwd),s=dot(r,vec3(uCarFwd.z,0.,-uCarFwd.x));return step(abs(f),2.35+g)*step(abs(s),.98+g)*step(r.y,1.5+g);}
vec3 lamps(vec3 w){vec3 r=w-uCarPos-uCarFwd*1.6-vec3(0,.65,0);float l=length(r);float c=dot(r,uCarFwd)/l;return vec3(1.,.96,.88)*uHead*smoothstep(.8,.985,c)*26./(2.+l*l*.22);}
`;
  const partMat = (vs, fs) => new THREE.ShaderMaterial({ uniforms: Pu, vertexShader: PV + vs, fragmentShader: 'precision highp float;varying vec2 vQ;varying vec4 vC;varying float vK;' + fs, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }); // target alpha is left alone: it is the motion-blur mask
  const STREAK = (len, w, snow) => `void main(){bool B=aS.w>.7;vec3 bx=B?uBoxB:uBox;vec3 r=(fract(aS.xyz+(B?uWrapB:uWrap))-.5)*bx;float k=fract(aS.w*37.);
 ${snow ? 'r+=vec3(sin(uTime*(1.+k)+aS.x*40.),sin(uTime*1.7+aS.z*30.)*.5,cos(uTime*(.8+k)+aS.y*40.))*.35;' : ''}
 vec3 w=r+uCam;float dist=length(r);vec3 v=normalize(r+1e-4),ax=uRel*${len}*(.75+.5*k);float sp=length(ax);vec3 dir=ax/max(sp,1e-4);
 vec3 sd=cross(dir,v);float sl=length(sd);sd=sl>.02?sd/sl:vec3(1,0,0);float wd=${w}*(B?1.7:1.),px=uPx*dist,ww=max(wd,px*${snow ? '.9' : '.62'});
 ${snow ? 'float hl=ww+sp*.5;vec3 up=normalize(cross(v,sd));vec3 p=r+sd*position.x*ww+mix(up,dir,step(ww,sp))*(position.y*2.-1.)*hl;' : 'vec3 p=r+sd*position.x*ww-dir*(position.y)*max(sp,ww*4.);'}
 float on=step(fract(aS.w*91.7),uAmt)*(1.-inCar(w,.05))*step(.0,w.y);vec3 e=abs(r)/bx*2.;float fade=smoothstep(1.,.75,max(e.x,max(e.y,e.z)))*smoothstep(${snow ? '.35,1.2' : '.5,1.6'},dist)*exp(-pow(dist*uFogDensity,2.));
 float fs=pow(clamp(dot(v,uL)*.5+.5,0.,1.),${snow ? '6.' : '14.'});vec3 c=uLit*${snow ? '1.9' : '3.1'}+uSunC*(${snow ? '.12+' : ''}fs*.5)+lamps(w)*${snow ? '.6' : '.5'}+uFlash*vec3(.8,.9,1.)*.7;
 vC=vec4(c,on*fade*pow(wd/ww,.75)*${snow ? '.92' : '.95*(B?.8:1.)'});vQ=vec2(position.x,position.y*2.-1.);vK=k;gl_Position=on>0.?projectionMatrix*viewMatrix*vec4(p+uCam,1.):vec4(0,0,-2,1);}`;
  const rain = new THREE.Mesh(geo(RN, 1), partMat(STREAK('.019', '.0026', 0), 'void main(){float a=vC.a*(1.-vQ.x*vQ.x)*smoothstep(1.,.2,vQ.y)*smoothstep(-1.,-.8,vQ.y);if(a<.004)discard;gl_FragColor=vec4(vC.rgb,a);}'));
  const snow = new THREE.Mesh(geo(FN, 1), partMat(STREAK('.011', '(.0065+.011*k*k)', 1), 'void main(){float r=length(vQ);float a=vC.a*smoothstep(1.,.35,r);if(a<.004)discard;gl_FragColor=vec4(vC.rgb,a);}'));
  // splash: card 0 is a ring on the ground, card 1 a small crown of droplets
  const splash = new THREE.Mesh(geo(SN, 2), partMat(`void main(){float rt=2.6+aS.w*1.6,t=uTime*rt+aS.x*17.,cy=floor(t);t=fract(t);vec2 h=fract(aS.yz+fract(cy*vec2(.7549,.5698)));vec3 r=vec3((fract(h.x+uWrapS.x)-.5)*32.,0.,(fract(h.y+uWrapS.z)-.5)*32.);
 vec3 w=vec3(r.x+uCam.x,.012,r.z+uCam.z);r=w-uCam;float dist=length(r);float on=step(fract(aS.w*91.7),uAmt)*(1.-inCar(w,-.05));float sz=.022+.036*aS.w;vec3 p;
 if(position.z<.5){float R=sz*(.4+1.5*t);p=w+vec3(position.x,0.,position.y*2.-1.)*R;vQ=vec2(position.x,position.y*2.-1.);}else{vec3 s=normalize(vec3(-r.z,0.,r.x));float H=sz*1.5*sin(min(t*1.6,1.)*3.1416);p=w+s*position.x*sz*(.5+t)+vec3(0,position.y*H,0);vQ=vec2(position.x,position.y);}
 vec3 c=uLit*2.1+uSunC*.12+lamps(w+vec3(0,.3,0))*.8+uFlash*vec3(.8,.9,1.)*.5;vC=vec4(c,on*(1.-t)*smoothstep(17.,8.,dist)*(position.z<.5?.26:.3));vK=position.z+t*.5;gl_Position=on>0.?projectionMatrix*viewMatrix*vec4(p,1.):vec4(0,0,-2,1);}`,
    `void main(){float a;if(vK<.75){float r=length(vQ);a=smoothstep(.62,.82,r)*smoothstep(1.,.86,r);}else{float x=vQ.x,y=vQ.y;float lean=x/(.55+.45*y);a=smoothstep(1.,.75,abs(lean))*smoothstep(.25,.95,abs(lean))*(1.-y)*.8+.5*smoothstep(.5,.0,length(vec2(x*2.6,y-.3)))+smoothstep(.13,.03,length(vec2(x-.55,(y-.8)*.8)))+smoothstep(.11,.03,length(vec2(x+.4,(y-.9)*.8)));}a*=vC.a;if(a<.004)discard;gl_FragColor=vec4(vC.rgb,a);}`));
  for (const m of [rain, snow, splash]) { m.frustumCulled = false; m.visible = false; m.renderOrder = 950; m.userData.noReflect = true; scene.add(m); } // on the scene itself, where the mirror pass looks for noReflect

  const counts = () => { rain.geometry.instanceCount = Math.round(7000 * PT[q]); snow.geometry.instanceCount = Math.round(6500 * PT[q]); splash.geometry.instanceCount = Math.round(1500 * PT[q]); }; counts();

  /* lightning: call flash() yourself, or let a storm do it. flash.id changes on every strike, so audio can time the thunder */
  const pulses = []; const R = rng('storm');
  const flash = (strength = .6 + R() * .4) => { const a = R() * 6.283, el_ = .16 + R() * .12; flash.id++; flash.strength = strength; flash.distance = lerp(3200, 350, strength * strength) * (.7 + R() * .6); flash.delay = flash.distance / 343; flash.azimuth = a;
    D.uBolt.value.set(Math.sin(a) * Math.cos(el_), Math.sin(el_), Math.cos(a) * Math.cos(el_), R() * 90); pulses.length = 0; let t = 0; for (let i = 0, n = 2 + Math.floor(R() * 3); i < n; i++) { pulses.push([t, strength * (i ? .35 + R() * .6 : 1), .035 + R() * .07]); t += .05 + R() * .16; } flash.age = 0; };
  Object.assign(flash, { id: 0, strength: 0, delay: 0, distance: 0, azimuth: 0, age: 99 });

  const carP = new THREE.Vector3(), camP = new THREE.Vector3(), camV = new THREE.Vector3(), lastCam = new THREE.Vector3(1e9, 0, 0), fall = new THREE.Vector3(), offR = new THREE.Vector3(), rx = new THREE.Vector3(), ry = new THREE.Vector3(), fwd = new THREE.Vector3(), ctr = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  function placeSun(camera, carPos) {
    camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() < .01) fwd.set(0, 0, 1); fwd.normalize(); ctr.copy(carPos).addScaledVector(fwd, SPAN * .33); ctr.y = 0;
    const bolt_ = D.uFlash.value > .05 && state.sunVisible < .2, L = bolt_ ? D.uBolt.value : lightDir; rx.set(L.x, Math.max(L.y, .05), L.z).normalize(); if (bolt_) rx.y = Math.max(rx.y, .45), rx.normalize();
    fwd.copy(rx); rx.crossVectors(Y, fwd).normalize(); ry.crossVectors(fwd, rx); const tx = SPAN / SH[q], a = Math.round(ctr.dot(rx) / tx) * tx, b = Math.round(ctr.dot(ry) / tx) * tx, c = ctr.dot(fwd);
    ctr.set(0, 0, 0).addScaledVector(rx, a).addScaledVector(ry, b).addScaledVector(fwd, c); sun.target.position.copy(ctr); sun.position.copy(ctr).addScaledVector(fwd, DEEP * .62); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    U.uSunDir.value.copy(fwd);
  }
  const wrap = v => v - Math.floor(v);

  function update(dt, camera, carPos) {
    dt = Math.min(dt || 0, .1); U.uTime.value += dt; camera.updateMatrixWorld(); camP.setFromMatrixPosition(camera.matrixWorld); carP.copy(carPos || camP);
    // cross-fade the weather numbers, about 6 s
    let move = 0; for (const k in cur) { const g = goal[k], r = damp(cur[k], g, .75, dt); move = Math.max(move, Math.abs(g - r) / (Math.abs(g) + Math.abs(cur[k]) + 1e-3)); cur[k] = Math.abs(g - r) < 1e-5 ? g : r; }
    if (move > .004) { dirty = true; settle = 1.5; } else settle = Math.max(0, settle - dt);
    if (!baked) bakeNow();
    if (dirty) { solve(false); dirty = false; }
    state.rain = cur.rain < .01 ? 0 : cur.rain; state.snow = cur.snow < .01 ? 0 : cur.snow; gust = damp(gust, .75 + .5 * Math.sin(U.uTime.value * .31) * Math.sin(U.uTime.value * .83 + 1), .8, dt); state.wind = cur.wind;
    U.uWind.value.copy(windDir).multiplyScalar(cur.wind * (.6 + .5 * gust)); windOff.addScaledVector(windDir, dt * (.006 + cur.wind * .0022)); D.uDrift.value.copy(windOff).multiplyScalar(.02);
    const wetGoal = Math.max(state.rain > .05 ? clamp(.35 + state.rain, 0, 1) : 0, state.snow * .25); state.wet = wetGoal > state.wet ? Math.min(wetGoal, state.wet + dt / 15) : Math.max(wetGoal, state.wet - dt / 40);
    snowLie = state.snow > .05 ? Math.min(1, snowLie + dt / 25) : Math.max(0, snowLie - dt / 30 * (1 + state.rain * 2)); U.uWet.value = state.wet; U.uRain.value = state.rain; U.uSnow.value = snowLie;
    // lightning
    if (goal === W.storm && cur.lamps > .5 && (stormT -= dt) < 0) { flash(); stormT = 3 + R() * 9; }
    let fl = 0; if (flash.age < 3) { flash.age += dt; for (const [t, s, l] of pulses) if (flash.age > t) fl += s * Math.exp(-(flash.age - t) / l); } state.lightning = fl = fl < .004 ? 0 : Math.min(fl, 1.4); D.uFlash.value = fl;
    const dark = state.night > .5; scene.environmentIntensity = lerp(1.42, 1, smooth(0, .6, state.night)) + fl * (dark ? 9 : 3.2);
    if (fl > .05 && state.sunVisible < .2) { sun.intensity = fl * (dark ? 1.6 : 3.2); sun.color.setRGB(.72, .82, 1); } else { sun.intensity = base.i; sun.color.copy(base.c); }
    U.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
    placeSun(camera, carP); if (!sky.shadowsByPost) renderer.shadowMap.needsUpdate = true;
    cycle();
    // particles
    if (dt > 0) { fwd.subVectors(camP, lastCam).divideScalar(dt); if (fwd.lengthSq() > 160 * 160) fwd.set(0, 0, 0); camV.lerp(fwd, 1 - Math.exp(-dt * 14)); } lastCam.copy(camP);
    const s = state.snow > state.rain, wv = U.uWind.value; if (warm > 0) warm--; rain.visible = splash.visible = state.rain > .01 || warm > 0; snow.visible = state.snow > .01 || warm > 0; // drawn empty at first, so rain later needs no shader compile
    if (rain.visible || snow.visible) { fall.set(wv.x * (s ? .9 : .75), s ? -1.5 : -9.2, wv.y * (s ? .9 : .75)); offR.addScaledVector(fall, dt); const b = Pu.uBox.value, B = Pu.uBoxB.value;
      Pu.uWrap.value.set(wrap((offR.x - camP.x) / b.x), wrap((offR.y - camP.y) / b.y), wrap((offR.z - camP.z) / b.z)); Pu.uWrapB.value.set(wrap((offR.x - camP.x) / B.x), wrap((offR.y - camP.y) / B.y), wrap((offR.z - camP.z) / B.z));
      Pu.uRel.value.copy(fall).sub(camV); Pu.uCam.value.copy(camP); Pu.uAmt.value = Math.max(state.rain, state.snow); Pu.uPx.value = 2 * Math.tan((camera.fov || 60) * .00872665) / Math.max(320, renderer.domElement.height); const A = U.uAmbient.value; Pu.uLit.value.set(A.r, A.g, A.b); Pu.uSunC.value.set(U.uSunColor.value.r, U.uSunColor.value.g, U.uSunColor.value.b); Pu.uL.value.copy(U.uSunDir.value); Pu.uWrapS.value.set(wrap(-camP.x / 32), 0, wrap(-camP.z / 32)); }
  }
  function set({ time: t, weather } = {}, instant = false) {
    if (t != null && Math.abs(t - time) > 1e-6) { let d = Math.abs(t - time); d = Math.min(d, 24 - d); time = ((t % 24) + 24) % 24; state.time = time; dirty = true; settle = Math.max(settle, d > .002 ? 1.2 : .2); }
    if (weather && W[weather]) { state.weather = weather; goal = W[weather]; }
    if (instant) { Object.assign(cur, goal); state.wet = Math.max(cur.rain > .05 ? clamp(.35 + cur.rain, 0, 1) : 0, cur.snow * .25); snowLie = cur.snow > .05 ? 1 : 0; U.uWet.value = state.wet; U.uSnow.value = snowLie; U.uRain.value = state.rain = cur.rain; state.snow = cur.snow; state.wind = cur.wind; envFresh = true; flash.age = 99; D.uFlash.value = state.lightning = 0; bakeNow(); dirty = false; }
  }
  const sky = {
    sun, set, update, state, flash, weathers: Object.keys(W), shadowsByPost: false, dome, panorama: () => D.tB.value, _pano: () => pano.find(p => p.texture === D.tB.value),
    setHeading(h) { heading = h; }, setQuality(v) { const n = qName(v); if (n === q) return; q = n; const [w, h, e] = panorama || PANO[q]; counts();
      sun.shadow.mapSize.setScalar(SH[q]); sun.shadow.map?.dispose(); sun.shadow.map = null; if (w !== PW) { PW = w; PH = h; makePano(); D.tA.value = pano[0].texture; D.tB.value = pano[1].texture; back = 2; } if (e !== ES) { ES = e; makeEnv(); } envFresh = true; bakeNow(); },
    dispose() { scene.remove(root, rain, snow, splash); scene.environment = null; scene.fog = null; for (const p of pano) p.dispose(); for (const r of [noise, atm, envWork, envShown]) r.dispose(); gen.dispose(); for (const m of [matAtm, matClouds, domeMat, envMat, mixMat, rain.material, snow.material, splash.material]) m.dispose(); for (const g of [quad, dome, rain, snow, splash]) g.geometry.dispose(); sun.shadow.map?.dispose(); sun.dispose(); renderer.shadowMap.autoUpdate = true; },
  };
  return sky;
}
