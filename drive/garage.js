// The showroom: a modern workshop with the car on a motorised turntable. Everything static is merged into a few meshes that share one
// layered PBR material, lit by exact area-light integrals per vertex and neon lines per pixel, so the whole room is about 20 draw calls.
// Usage: g.enter(); g.setCar(body.root, spec); each frame g.update(dt, {focus, orbit, zoom, shiftX, shiftY}); post.render(g.scene, g.camera, {dt, sky: g.sky}); g.leave().
import * as THREE from 'three';
import { U, NOISE, patch, clamp, lerp, damp, smooth, rng } from './shared.js';
import { QUALITY } from './settings.js';

const DECK = .14, CEIL = 5.6, BX = 11, BACK = -9, FRONT = 10.5, NR = 6, NL = 7, NA = 5, V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), C3 = (r, g = r, b = r) => new THREE.Color(r, g, b);
// light channels: every lamp belongs to one, so they can strike one after another
const CH = { ring: 1, inner: 2, outer: 3, hex: 4, sign: 5, red: 6, cove: 7, bay: 8, card: 9, cool: 10, studio: 11 };

/* ---------- geometry: one growing buffer, weighted-normal bevels ---------- */
class Mesher {
  constructor() { this.p = []; this.n = []; this.c = []; this.m = []; this.a = []; this.ix = []; this.grime = true; }
  v(x, y, z, nx, ny, nz, s, ao = 1) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(...s.c); this.m.push(s.r ?? .5, s.m ?? 0, s.ch || 0, s.e || 0); if (s.pat !== 6 && this.grime) ao *= .45 + .55 * smooth(-.02, .4, y); this.a.push(s.pat || 0, ao); return this.p.length / 3 - 1; }
  tri(a, b, c) { const p = this.p, n = this.n; a *= 3; b *= 3; c *= 3; const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const d = (uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]); d < 0 ? this.ix.push(a / 3, c / 3, b / 3) : this.ix.push(a / 3, b / 3, c / 3); }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  // bevelled box: faces keep flat normals and the bevel blends between them, so every edge catches a highlight
  box(x, y, z, sx, sy, sz, b, s, M) {
    const h = [sx / 2, sy / 2, sz / 2]; b = Math.min(b, h[0] * .9, h[1] * .9, h[2] * .9); const base = this.p.length / 3, q = V3(), n = V3();
    for (let k = 0; k < 8; k++) { const g = [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1]; for (let a = 0; a < 3; a++) { q.set(...g.map((e, i) => e * (h[i] - (i === a ? 0 : b)))); n.set(+(a === 0) * g[0], +(a === 1) * g[1], +(a === 2) * g[2]); if (M) { q.applyMatrix4(M); n.transformDirection(M); } this.v(q.x + x, q.y + y, q.z + z, n.x, n.y, n.z, s); } }
    const id = (k, a) => base + k * 3 + a;
    for (let a = 0; a < 3; a++) { const u = 1 << (a + 1) % 3, w = 1 << (a + 2) % 3; for (const f of [0, 1 << a]) this.quad(id(f, a), id(f | u, a), id(f | u | w, a), id(f | w, a)); const a2 = (a + 1) % 3, e = 1 << (a + 2) % 3; for (const i of [0, 1 << a]) for (const j of [0, 1 << a2]) this.quad(id(i | j, a), id(i | j | e, a), id(i | j | e, a2), id(i | j, a2)); }
    for (let k = 0; k < 8; k++) this.tri(id(k, 0), id(k, 1), id(k, 2)); return this;
  }
  // turned part: profile of [radius, height]; corners sharper than ~38 degrees stay crisp. s may be a function of the segment
  lathe(pr, seg, M, s, arc = Math.PI * 2) {
    const N = pr.length - 1, nn = [], q = V3(), n = V3(); for (let i = 0; i < N; i++) { const dx = pr[i + 1][0] - pr[i][0], dy = pr[i + 1][1] - pr[i][1], l = Math.hypot(dx, dy) || 1; nn.push([dy / l, -dx / l]); }
    const mix = (i, j) => { if (j < 0 || j >= N) return nn[i]; const a = nn[i], b = nn[j]; if (a[0] * b[0] + a[1] * b[1] < .79) return a; const l = Math.hypot(a[0] + b[0], a[1] + b[1]); return [(a[0] + b[0]) / l, (a[1] + b[1]) / l]; };
    for (let i = 0; i < N; i++) { const st = typeof s === 'function' ? s(i) : s, n0 = mix(i, i - 1), n1 = mix(i, i + 1), b = this.p.length / 3; for (let k = 0; k <= seg; k++) { const a = k / seg * arc, c = Math.cos(a), w = Math.sin(a); for (const [r, m] of [[pr[i], n0], [pr[i + 1], n1]]) { q.set(r[0] * c, r[1], r[0] * w); n.set(m[0] * c, m[1], m[0] * w); if (M) { q.applyMatrix4(M); n.transformDirection(M); } this.v(q.x, q.y, q.z, n.x, n.y, n.z, st); } if (k) { const j = b + k * 2; this.quad(j - 2, j - 1, j + 1, j); } } } return this;
  }
  tube(pts, r, seg, s, up = V3(0, 0, 1)) { // round-ended tube along a polyline
    const L = pts.length, T = V3(), N = V3(), B = V3(), rings = []; for (let i = 0; i < L; i++) { T.subVectors(pts[Math.min(i + 1, L - 1)], pts[Math.max(i - 1, 0)]).normalize(); N.crossVectors(T, up); if (N.lengthSq() < 1e-4) N.crossVectors(T, V3(1, 0, 0)); N.normalize(); B.crossVectors(T, N); const put = (o, k, nt) => { const b = this.p.length / 3; for (let j = 0; j <= seg; j++) { const a = j / seg * Math.PI * 2, c = Math.cos(a), w = Math.sin(a), nx = N.x * c + B.x * w, ny = N.y * c + B.y * w, nz = N.z * c + B.z * w, q = Math.sqrt(1 - nt * nt); this.v(pts[i].x + T.x * o + nx * r * k, pts[i].y + T.y * o + ny * r * k, pts[i].z + T.z * o + nz * r * k, nx * q + T.x * nt, ny * q + T.y * nt, nz * q + T.z * nt, s); } rings.push(b); };
      if (!i) { put(-r, .05, -1); put(-r * .7, .7, -.7); } put(0, 1, 0); if (i === L - 1) { put(r * .7, .7, .7); put(r, .05, 1); } }
    for (let i = 1; i < rings.length; i++) for (let j = 0; j < seg; j++) this.quad(rings[i - 1] + j, rings[i - 1] + j + 1, rings[i] + j + 1, rings[i] + j); return this;
  }
  // light panel: bright in the middle, falling off to the frame like a real diffuser
  soft(c, u, w, hu, hw, s, inset = .22, edge = .3) { const n = V3().crossVectors(u, w).normalize(), k = Math.min(hu, hw) * inset * 2, xs = [-hu, -hu + k, hu - k, hu], ys = [-hw, -hw + k, hw - k, hw], b = this.p.length / 3; s = { ...s, pat: 6 }; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) this.v(c.x + u.x * xs[i] + w.x * ys[j], c.y + u.y * xs[i] + w.y * ys[j], c.z + u.z * xs[i] + w.z * ys[j], n.x, n.y, n.z, s, (i % 3 && j % 3) ? 1 : edge); for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const q = b + j * 4 + i; this.quad(q, q + 1, q + 5, q + 4); } return this; }
  build() { const g = new THREE.BufferGeometry(), f = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); f('position', this.p, 3); f('normal', this.n, 3); f('color', this.c, 3); f('aMat', this.m, 4); f('aPat', this.a, 2); g.setIndex(this.ix); return g; }
}
const mtx = (x, y, z, rx = 0, ry = 0, rz = 0, k = 1) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V3(k, k, k));
function fillet(pts, r, n = 5) { const o = [pts[0].clone()]; for (let i = 1; i < pts.length - 1; i++) { const a = pts[i - 1], b = pts[i], c = pts[i + 1], q = Math.min(r, a.distanceTo(b) * .49, b.distanceTo(c) * .49), p0 = b.clone().add(a.clone().sub(b).setLength(q)), p1 = b.clone().add(c.clone().sub(b).setLength(q)); for (let k = 0; k <= n; k++) { const t = k / n; o.push(p0.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(b, 2 * t * (1 - t)).addScaledVector(p1, t * t)); } } o.push(pts.at(-1).clone()); return o; }

/* ---------- finishes ---------- */
const S = {
  concrete: { c: [.135, .136, .14], r: .78, pat: 1 }, concreteD: { c: [.085, .087, .092], r: .7, pat: 1 }, black: { c: [.013, .014, .016], r: .38, m: .1 }, graphite: { c: [.032, .034, .039], r: .32, m: .35 }, ceil: { c: [.02, .021, .024], r: .85, pat: 1 },
  steel: { c: [.55, .56, .58], r: .26, m: 1, pat: 2 }, polish: { c: [.74, .75, .77], r: .11, m: 1 }, alu: { c: [.40, .41, .43], r: .34, m: 1, pat: 2 }, wood: { c: [.115, .062, .034], r: .5, pat: 3 }, rubber: { c: [.016, .016, .017], r: .74, pat: 4 }, red: { c: [.40, .012, .024], r: .27, m: .12 }, white: { c: [.7, .71, .72], r: .3 }, perf: { c: [.028, .03, .034], r: .5, m: .5, pat: 5 }, cloth: { c: [.24, .235, .23], r: .82, pat: 4 }, brass: { c: [.6, .42, .19], r: .24, m: 1 },
};
const lamp = (ch, e, r = 1, g = 1, b = 1) => ({ c: [r, g, b], r: .4, m: 0, ch, e });

/* ---------- shader pieces ---------- */
const VERT_PARS = /* glsl */`
attribute vec4 aMat; attribute vec2 aPat; varying vec4 vMat; varying vec2 vPat; varying vec3 vWP; varying vec3 vWN; varying vec3 vE; varying float vEm; varying vec2 vOP;
uniform float uCh[12]; uniform vec3 uRc[${NR}]; uniform vec2 uRs[${NR}]; uniform vec3 uRL[${NR}];
vec3 gEdge(vec3 a, vec3 b){ float x=dot(a,b), y=abs(x), v=(.8543985+(.4965155+.0145206*y)*y)/(3.4175940+(4.1616724+y)*y); return cross(a,b)*(x>0.?v:.5*inversesqrt(max(1.-x*x,1e-7))-v); }
vec3 gArea(vec3 p, vec3 n){ vec3 E=vec3(0.); for(int i=0;i<${NR};i++){ vec3 c=uRc[i]-p; if(c.y>.03){ vec2 h=uRs[i]; vec3 a=normalize(c+vec3(-h.x,0.,-h.y)), b=normalize(c+vec3(h.x,0.,-h.y)), d=normalize(c+vec3(h.x,0.,h.y)), e=normalize(c+vec3(-h.x,0.,h.y)); vec3 F=gEdge(a,b)+gEdge(b,d)+gEdge(d,e)+gEdge(e,a); if(dot(F,c)<0.) F=-F; float l=length(F); E+=uRL[i]*max((l*l+dot(F,n))/(l+1.),0.); } } return E; }`;
const FRAG_PARS = /* glsl */`
varying vec4 vMat; varying vec2 vPat; varying vec3 vWP; varying vec3 vWN; varying vec3 vE; varying float vEm; varying vec2 vOP;
uniform sampler2D tDet, tFA, tMir, tMirD, tNum; uniform mat4 uMirM; uniform vec4 uMirP; uniform vec3 uAmb, uBox0, uBox1, uRing, uFloorC, uHair; uniform vec4 uFloorP; uniform vec3 uLA[${NL}], uLB[${NL}], uLC[${NL}], uAirP[${NA}], uAirC[${NA}]; uniform float uR, uT, uAir; uniform vec4 uCarBox;
${NOISE}
float gRough=.5, gMetal=0.; vec3 gDN=vec3(0.);
float gIgn(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
vec4 gTex(vec2 uv, vec2 dx, vec2 dy){ return textureGrad(tDet, uv, dx, dy); }
// neon tubes and coves: irradiance from line segments
vec3 gLines(vec3 p, vec3 n){ vec3 E=vec3(0.); for(int i=0;i<${NL};i++){ vec3 a=uLA[i]-p, ab=uLB[i]-uLA[i]; float l2=dot(ab,ab); vec3 L=a+ab*clamp(-dot(a,ab)/l2,0.,1.); float d2=dot(L,L)+.003, d=sqrt(d2); E+=uLC[i]*max(dot(n,L)/d*.75+.25,0.)*sqrt(l2)/(d*sqrt(d2+l2*.25)+.02); } return E; }
// light scattered by the haze between the eye and this point (closed form, no marching)
vec3 gHaze(vec3 p){ vec3 o=cameraPosition, d=p-o; float T=length(d); d/=T; vec3 s=vec3(0.); for(int i=0;i<${NA};i++){ vec3 q=uAirP[i]-o; float b=dot(q,d), h=sqrt(max(dot(q,q)-b*b,.06)); s+=uAirC[i]*(atan((T-b)/h)+atan(b/h))/h; } return s*uAir; }
`;
const BOX_ENV = THREE.ShaderChunk.envmap_physical_pars_fragment.replace('vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );', `vec3 gP=clamp(vWP,uBox0+.05,uBox1-.05); vec3 gS=(mix(uBox0,uBox1,step(vec3(0.),reflectVec))-gP)/(sign(reflectVec)*max(abs(reflectVec),vec3(1e-4))); reflectVec=normalize(gP+reflectVec*min(gS.x,min(gS.y,gS.z))-vec3(0.,1.05,0.)); vec4 envMapColor = textureCubeUV( envMap, reflectVec, roughness );`);
const SOLID = /* glsl */`{ vec3 an=abs(vWN); vec2 uv=an.y>max(an.x,an.z)?vWP.xz:an.x>an.z?vWP.zy:vWP.xy; vec3 X=dFdx(vWP), Y=dFdy(vWP); vec2 dx=an.y>max(an.x,an.z)?X.xz:an.x>an.z?X.zy:X.xy, dy=an.y>max(an.x,an.z)?Y.xz:an.x>an.z?Y.zy:Y.xy; float p=vPat.x; gRough=vMat.x; gMetal=vMat.y; vec4 t; float k=0.;
 if(p<.5){ t=gTex(uv*1.7,dx*1.7,dy*1.7); gRough+=(t.b-.5)*.14; k=.02; }
 else if(p<1.5){ t=gTex(uv*.42,dx*.42,dy*.42); vec4 q=gTex(uv*.11+.3,dx*.11,dy*.11); diffuseColor.rgb*=(.62+.76*t.a)*(.86+.28*q.a); gRough+=(t.b-.5)*.35; k=.32; }
 else if(p<2.5){ vec2 s=vec2(.35,9.); t=gTex(uv*s,dx*s,dy*s); diffuseColor.rgb*=.86+.28*t.a; gRough+=(t.b-.5)*.22; k=.05; }
 else if(p<3.5){ vec2 s=vec2(5.,.16); t=gTex(uv*s,dx*s,dy*s); diffuseColor.rgb*=.35+1.3*t.a; gRough+=(t.b-.5)*.3; k=.14; }
 else if(p<4.5){ t=gTex(uv*3.,dx*3.,dy*3.); diffuseColor.rgb*=.75+.5*t.a; k=.2; }
 else if(p<5.5){ vec2 g=uv*26.; float w=length(fwidth(g)); float h=1.-smoothstep(.26-w,.26+w,length(fract(g)-.5)); h=mix(h,.2,clamp(w*1.3-.4,0.,1.)); diffuseColor.rgb*=1.-.93*h; gMetal*=1.-h; gRough=mix(gRough,1.,h); t=vec4(.5); }
 else t=vec4(.5);
 vec2 n=(t.rg-.5)*2.*k; gDN=an.y>max(an.x,an.z)?vec3(n.x,0.,n.y):an.x>an.z?vec3(0.,n.y,n.x):vec3(n.x,n.y,0.); }`;
const FLOOR = /* glsl */`{ vec2 p=vWP.xz; float r=length(p), an=atan(p.y,p.x); vec4 t=texture2D(tDet,p*.31), q=texture2D(tDet,p*.083+.2), f=texture2D(tDet,p*1.9);
 float a=(.55+.9*t.a)*(.6+.8*q.a); diffuseColor.rgb=uFloorC*mix(1.,a,uFloorP.w); gRough=uFloorP.x+((t.b-.5)*.16+(q.b-.5)*.15)*uFloorP.w; gMetal=0.; gDN=vec3(t.r-.5,0.,t.g-.5)*.035*uFloorP.w+vec3(f.r-.5,0.,f.g-.5)*.012*uFloorP.w;
 if(uFloorP.z>0.){ vec2 g=abs(fract(p/3.3+.5)-.5)*3.3, w=fwidth(p)+1e-4; vec2 jl=1.-smoothstep(vec2(.004),vec2(.004)+w,g); float j=max(jl.x*min(1.,.008/w.x),jl.y*min(1.,.008/w.y))*step(uR+.9,r); diffuseColor.rgb*=1.-.75*j; gRough=mix(gRough,.8,j);
  float fr=fwidth(r)+1e-4, k0=uR+.56, sg=an*floor(6.2831853*(k0+.045)/.8+.5)/6.2831853, e=abs(fract(sg)-.5), fe=fwidth(e)+1e-4; float band=smoothstep(k0-fr,k0+fr,r)*(1.-smoothstep(k0+.09-fr,k0+.09+fr,r)); float wear=smoothstep(.16,.5,t.a+f.a*.35); vec3 kc=mix(vec3(.26,.008,.015),vec3(.27,.27,.28),smoothstep(.25-fe,.25+fe,e)); diffuseColor.rgb=mix(diffuseColor.rgb,kc,band*wear*.92*uFloorP.z); gRough=mix(gRough,.34,band*wear);
  float ln=smoothstep(k0+.15-fr,k0+.15+fr,r)*(1.-smoothstep(k0+.162-fr,k0+.162+fr,r)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.24),ln*wear*.7*uFloorP.z); } }`;
const DISC = /* glsl */`{ vec2 p=vOP; float r=length(p), an=atan(p.y,p.x), fr=fwidth(r)+1e-4; vec4 t=texture2D(tDet,p*.9), q=texture2D(tDet,vec2(r*7.,an*.12)); vec3 rd=vec3(vWP.x,0.,vWP.z)/max(length(vWP.xz),.01);
 diffuseColor.rgb=uHair*(.8+.4*q.a); gRough=.24+(q.b-.5)*.20+(t.b-.5)*.10; gMetal=.35; gDN=rd*(q.r-.5)*.05*(1.-smoothstep(.004,.02,fr))+vec3(t.r-.5,0.,t.g-.5)*.012;
 float x=uR-r, seam=0.; vec2 c=abs(p); // plate joints: a cross and two rings
 float sm=min(min(abs(c.x),abs(c.y))+step(r,uR*.36)*9.,min(abs(r-uR*.36),abs(x-.40))); seam=1.-smoothstep(.0025,.0025+fr*1.2,sm); seam*=min(1.,.006/fr); diffuseColor.rgb*=1.-.85*seam; gRough=mix(gRough,.8,seam);
 float band=smoothstep(.40,.40+fr*1.5,x)*0.+(1.-smoothstep(.40-fr,.40,x)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.010),band); gRough=mix(gRough,.16,band); gMetal*=1.-band;
 float dg=an*57.29578, m5=abs(fract(dg/5.+.5)-.5)*5., m30=abs(fract(dg/30.+.5)-.5)*30., wd=fwidth(vOP.x)+fwidth(vOP.y), arc=.0174533*r; float mj=step(m30,2.); float tk=(1.-smoothstep(.004+mj*.003,.004+mj*.003+wd*.7,m5*arc))*smoothstep(.055,.055+fr,x)*(1.-smoothstep(.095+mj*.05,.095+mj*.05+fr,x));
 vec2 nu=vec2(fract(an/6.2831853),(x-.175)/.19); float num=nu.y>0.&&nu.y<1.?textureGrad(tNum,vec2(nu.x,nu.y),vec2(dFdx(p.x)*-p.y+dFdx(p.y)*p.x,dFdx(-r)/.19*r*r)/(r*r*6.2831853)*vec2(1.,6.2831853),vec2(dFdy(p.x)*-p.y+dFdy(p.y)*p.x,dFdy(-r)/.19*r*r)/(r*r*6.2831853)*vec2(1.,6.2831853)).r:0.;
 gMark=max(tk,num); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.36),gMark); }`;
const MIRROR = /* glsl */`
float gLin(float d){ return uMirP.z*uMirP.w/(uMirP.w-d*(uMirP.w-uMirP.z)); }
vec4 gMirror(vec3 P, vec3 dn, float rough, float lift, float nv){ vec3 C=cameraPosition, up=vec3(0.,lift,0.); vec4 c=uMirM*vec4(P+up,1.); float zp=max((uMirM*vec4(P,1.)).w,.05); float k=1.; vec3 Q=P;
 for(int i=0;i<2;i++){ float z=gLin(texture2D(tMirD,clamp(c.xy/c.w,.002,.998)).r); k=clamp(z/zp,1.,9.); Q=C+(P-C)*k; c=uMirM*vec4(Q+up,1.); }
 float ks=0.; { vec2 u0=c.xy/c.w, w=vec2(.013,.02); float a=gIgn(gl_FragCoord.xy+9.)*1.5708; vec2 r=vec2(cos(a),sin(a))*w, r2=vec2(-r.y,r.x); ks=gLin(texture2D(tMirD,clamp(u0+r,.002,.998)).r)+gLin(texture2D(tMirD,clamp(u0-r,.002,.998)).r)+gLin(texture2D(tMirD,clamp(u0+r2,.002,.998)).r)+gLin(texture2D(tMirD,clamp(u0-r2,.002,.998)).r); } float L=length(P-C), d=L*(mix(k,clamp(ks*.25/zp,1.,9.),.6)-1.), a=rough*rough*1.25+.0035, px=a*d/(L+d)*uMirP.y, st=clamp(.42/max(nv,.12),1.,3.); vec2 uv=c.xy/c.w+vec2(-dn.x,dn.z)*min(d,4.)/(L+d)*uMirP.y*.9/vec2(textureSize(tMir,0));
 vec2 sz=1./vec2(textureSize(tMir,0)); float lod=log2(max(px*.62,1.)), an=gIgn(gl_FragCoord.xy)*6.2831853; vec3 s=vec3(0.); for(int i=0;i<TAPS;i++){ float f=sqrt((float(i)+.5)/float(TAPS)), t=an+float(i)*2.39996; s+=min(textureLod(tMir,clamp(uv+vec2(cos(t),sin(t)*st)*f*px*sz,.002,.998),lod).rgb,vec3(9.)); } return vec4(s/float(TAPS),d); }`;
const SHADE = /* glsl */`
float gRB(vec2 p, vec2 h, float r){ vec2 q=abs(p)-h+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
float gShade(){ float s=1.;
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
 vec3 c=vDirectionalShadowCoord[0].xyz/vDirectionalShadowCoord[0].w; if(receiveShadow&&all(lessThan(abs(c.xy-.5),vec2(.49)))&&c.z<1.){ float a=gIgn(gl_FragCoord.xy+3.)*6.2831853; s=0.; for(int i=0;i<STAPS;i++){ float f=sqrt((float(i)+.5)/float(STAPS)), t=a+float(i)*2.39996; s+=step(c.z-.0012,unpackRGBAToDepth(texture2D(directionalShadowMap[0],c.xy+vec2(cos(t),sin(t))*f*.021))); } s/=float(STAPS); }
#endif
 vec2 p=vWP.xz; p=vec2(p.x*uCarBox.z-p.y*uCarBox.w,p.x*uCarBox.w+p.y*uCarBox.z); float d=gRB(p,uCarBox.xy,.4); return mix(.24,1.,s)*(1.-.62*exp(-max(d+.25,0.)*1.5)); }`;

function roomMaterial(kind, R, q) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: kind === 'solid', roughness: 1, metalness: 1 }), ground = kind !== 'solid', mir = ground && q.refl > 0;
  m.defines = { ...m.defines, TAPS: q.refl >= .5 ? 9 : 6, STAPS: q.msaa >= 4 ? 14 : 8 }; if (mir) m.defines.MIR = 1; if (q.msaa) m.defines.HAZE = 1;
  return patch(m, 'gar-' + kind + (mir ? 'm' : '') + (q.msaa ? 'h' : ''), s => {
    Object.assign(s.uniforms, R);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>' + VERT_PARS).replace('#include <begin_vertex>', `#include <begin_vertex>
vMat=aMat; vPat=aPat; vEm=aMat.z>.5?uCh[int(aMat.z+.5)]*aMat.w:0.; vOP=position.xz; vec4 gw=modelMatrix*vec4(position,1.); vWP=gw.xyz; vWN=normalize(mat3(modelMatrix)*normal); vE=gArea(vWP,vWN);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_PARS + (ground ? 'float gMark=0.;' + (mir ? MIRROR : '') : '')).replace('#include <envmap_physical_pars_fragment>', BOX_ENV)
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n' + (ground ? SHADE : ''))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (kind === 'floor' ? FLOOR : kind === 'disc' ? DISC : SOLID))
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(gRough,.05,1.);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=gMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal=normalize(normal+(viewMatrix*vec4(gDN,0.)).xyz);')
      .replace('#include <emissivemap_fragment>', kind === 'solid' ? 'totalEmissiveRadiance+=vColor*vEm*(vPat.x>5.5?vPat.y*vPat.y:1.);' : kind === 'disc' ? 'totalEmissiveRadiance+=uRing*gMark*.10;' : '')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{ vec3 wn=normalize(vWN+gDN); vec3 E=vE+gLines(vWP,wn); vec3 A=uAmb*(.55+.45*wn.y);
${ground ? `vec2 fu=(vWP.xz+vec2(16.,20.))/32.; float fa=0.; if(all(lessThan(abs(fu-.5),vec2(.5)))) fa=textureLod(tFA,fu,2.).r*.35+textureLod(tFA,fu,4.).r*.65+textureLod(tFA,fu,5.5).r*.5; float ao=1.-clamp(fa,0.,.88)*uFloorP.z, sh=gShade(); E*=sh*ao; A*=ao*sh;
float gr=length(vWP.xz), gd=gr-uR; ${kind === 'floor' ? 'E+=uRing*.055*step(.1,gd)/(gd*gd*5.+.10)*exp(-gd*.8);' : ''}
reflectedLight.directDiffuse=vec3(0.); reflectedLight.directSpecular*=.0;
float nv=saturate(dot(normal,normalize(vViewPosition))), F=mix(uFloorP.y,.10,${kind === 'disc' ? '1.' : '0.'}); F+=(1.-F)*pow(1.-nv,5.)*(1.-gRough*.55);
#ifdef MIR
if(uMirP.x>.5){ F*=mix(1.,.10,smoothstep(uR+.6,uR+5.,vWP.z)*uFloorP.z); vec4 mr=gMirror(vWP,gDN,gRough,${kind === 'disc' ? '0.' : (2 * DECK).toFixed(3)},nv); reflectedLight.indirectSpecular=mr.rgb*F*mix(1.,ao,.5); } else
#endif
reflectedLight.indirectSpecular*=F/max(F,.045)*ao*mix(.35,1.,sh);
${kind === 'floor' ? `{ vec3 V=normalize(cameraPosition-vWP), rv=reflect(-V,wn); float a=dot(rv.xz,rv.xz), b=dot(vWP.xz,rv.xz), c=gr*gr-(uR+.075)*(uR+.075), dd=b*b-a*c; if(dd>0.&&b<0.&&c>0.){ float t=(-b-sqrt(dd))/a, y=rv.y*t, w=.004+gRough*gRough*t*.9; float k=smoothstep(.052-w,.052+w,y)*(1.-smoothstep(.084-w,.084+w,y)); reflectedLight.indirectSpecular=mix(reflectedLight.indirectSpecular,uRing*7.*k*F*min(1.,.02/w),1.-smoothstep(${DECK}-w,${DECK}+w,y)); } }` : ''}` : `float ao=vPat.x>5.5?1.:vPat.y; E*=mix(ao,1.,.25); A*=ao; reflectedLight.directDiffuse=reflectedLight.directSpecular=vec3(0.); reflectedLight.indirectSpecular*=ao*ao;`}
reflectedLight.indirectDiffuse=material.diffuseColor*(E+A); }`)
      .replace('#include <aomap_fragment>', '')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n#ifdef HAZE\ngl_FragColor.rgb+=gHaze(vWP);\n#endif');
  });
}

/* ---------- baked on the GPU once: surface detail, floor occlusion, night city ---------- */
const QV = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const DETAIL = /* glsl */`precision highp float;varying vec2 vUv;float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p,float P){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(mod(i,P)),h1(mod(i+vec2(1,0),P)),f.x),mix(h1(mod(i+vec2(0,1),P)),h1(mod(i+1.,P)),f.x),f.y);}
float F(vec2 u,float P,int o){float a=.5,s=0.,w=0.;for(int i=0;i<7;i++){if(i>=o)break;s+=a*n(u*P,P);w+=a;P*=2.;a*=.55;}return s/w;}
float pore(vec2 u,float P){vec2 g=u*P,i=floor(g),f=fract(g);float r=h1(mod(i,P)),q=h1(mod(i+7.3,P));vec2 c=vec2(r,q)*.6+.2;float R=.04+.16*fract(r*17.);return step(.8,fract(q*31.))*(1.-smoothstep(R*.5,R,length(f-c)));}
float H(vec2 u){return F(u+.03*F(u,5.,3),9.,7)*.9+F(u,96.,2)*.12-pore(u,34.)*.22-pore(u+.37,71.)*.14;}
void main(){float e=1./1024.,h=H(vUv);vec2 d=vec2(h-H(vUv+vec2(e,0.)),h-H(vUv+vec2(0.,e)))*26.;float s=F(vUv+.11,4.,5),t=F(vUv.yx+.5,13.,5);float sc=pow(1.-abs(n(vUv*vec2(3.,160.)+F(vUv,4.,3)*2.,480.)*2.-1.),14.)*.35;
gl_FragColor=vec4(clamp(d*.5+.5,0.,1.),clamp(.5+(s-.5)*1.4+(t-.5)*.7+sc*.4,0.,1.),clamp(.5+(h-.42)*1.1+(s-.5)*.7,0.,1.));}`;
const CITY = /* glsl */`precision highp float;varying vec2 vUv;${NOISE}
void main(){vec2 u=vec2(vUv.x*4.,vUv.y);vec3 c=mix(vec3(.20,.115,.13),vec3(.018,.03,.075),smoothstep(.12,.75,u.y))+vec3(.30,.13,.06)*exp(-u.y*7.);c*=.65+.7*fbm(u*vec2(1.6,5.)+3.);
 for(int L=0;L<4;L++){float l=float(L),s=mix(9.,3.6,l/3.);float x=u.x*s+l*13.7,i=floor(x),f=fract(x);float r=h21(vec2(i,l+1.)),r2=h21(vec2(i+31.,l));float w=.30+.19*r2,top=(.20+.50*r*r+.10*r2)*mix(1.05,.72,l/3.);if(r2>.86)top+=.10*(1.-smoothstep(.02,.03,abs(f-.5)));
  float m=step(abs(f-.5),w)*step(u.y,top);if(r>.6)m*=1.-step(top-.05,u.y)*step(w*.6,abs(f-.5));vec3 b=mix(vec3(.10,.075,.10),vec3(.008,.010,.018),(l+1.)/4.)*(.6+.8*(1.-u.y));
  vec2 g=vec2(f*floor(mix(9.,24.,l/3.)*(.7+r2*.6)),u.y*mix(150.,84.,l/3.)),gi=floor(g),gf=fract(g);float on=step(.80-.22*r,h21(gi+i*7.1+l*3.))*step(.18,gf.x)*step(gf.x,.84)*step(.25,gf.y)*step(gf.y,.78);float warm=h21(gi.yx+i);
  b+=on*mix(vec3(1.5,.92,.45),vec3(.65,.9,1.4),step(.7,warm))*pow(h21(gi+5.),2.5)*2.4*mix(.4,1.,l/3.);if(r>.8)b+=vec3(1.6,.06,.12)*step(abs(u.y-top+.012),.005);if(r2<.13)b+=vec3(.05,.7,1.5)*step(abs(abs(f-.5)-w+.02),.012);c=mix(c,b,m);}
 c+=vec3(.5,.24,.1)*exp(-u.y*22.)*.6;gl_FragColor=vec4(c,1.);}`;

/* ---------- the room ---------- */
const stroke = { // letters as neon strokes in a 0.72 x 1 cell
  K: [[[0, 0], [0, 1]], [[.68, 1], [.03, .43]], [[.24, .6], [.72, 0]]], E: [[[.66, 1], [0, 1], [0, 0], [.66, 0]], [[.02, .5], [.56, .5]]], R: [[[0, 0], [0, 1], [.66, 1], [.66, .46], [.02, .46]], [[.36, .46], [.7, 0]]], B: [[[.02, .52], [.6, .52], [.6, 1], [0, 1], [0, 0], [.68, 0], [.68, .52], [.5, .52]]],
  S: [[[.66, .9], [.6, 1], [0, 1], [0, .52], [.68, .52], [.68, 0], [.06, 0], [0, .1]]], I: [[[0, 0], [0, 1]]], D: [[[0, 0], [0, 1], [.7, 1], [.7, 0], [0, 0]]],
};
function buildRoom(hi) {
  let g = new Mesher(); const main = g, over = new Mesher(), r = rng('garage'), X = V3(1, 0, 0), Z = V3(0, 0, 1);
  // concrete: big cast panels with bevelled joints and tie holes
  const panels = (n0, n1, w, h, put, rows = 3) => { for (let i = n0; i < n1; i++) for (let j = 0; j < rows; j++) put((i + .5) * w, (j + .5) * h, w, h); };
  const wallZ = (x0, x1, z, s = S.concrete) => { const n = Math.round((x1 - x0) / 1.65), w = (x1 - x0) / n, h = CEIL / 3; panels(0, n, w, h, (x, y) => { const k = .9 + r() * .2; g.box(x0 + x, y, z - .1, w - .014, h - .014, .2, .012, { ...s, c: s.c.map(c => c * k) }); if (hi) for (const [a, b] of [[-.32, -.3], [.32, -.3], [-.32, .3], [.32, .3]]) g.lathe([[.016, -.03], [.016, 0], [.024, .003], [.03, .001]], 10, mtx(x0 + x + a * w, y + b * h, z, Math.PI / 2), { ...S.black, r: .9 }); }); };
  const wallX = (z0, z1, x, d, s = S.concrete) => { const n = Math.round((z1 - z0) / 1.95), w = (z1 - z0) / n, h = CEIL / 3; panels(0, n, w, h, (z, y) => { const k = .9 + r() * .2; g.box(x - d * .1, y, z0 + z, .2, h - .014, w - .014, .012, { ...s, c: s.c.map(c => c * k) }); }); };
  wallZ(-3.3, 3.3, BACK); wallX(BACK, FRONT, -BX, 1, S.concreteD); wallX(BACK, FRONT, BX, -1, S.concreteD); wallZ(-BX, -3.3, BACK - .25, S.concreteD); g.box(8.75, CEIL / 2, BACK - .12, .9, CEIL, .5, .03, S.concrete); g.box(10.1, CEIL / 2, BACK - .2, 1.8, CEIL, .2, .02, S.concreteD);
  for (const x of [-3.42, 3.42]) g.box(x, CEIL / 2, BACK + .02, .12, CEIL, .34, .015, S.graphite);
  g.box(0, CEIL / 2, BACK - .24, 6.9, CEIL, .06, .005, S.black); for (const s of [-1, 1]) g.box(s * (BX + .24), CEIL / 2, .75, .06, CEIL, 19.6, .005, S.black);
  // plinth and top channel with cove light
  g.box(0, .06, BACK + .03, 6.6, .12, .06, .01, S.black); g.box(-7.2, .06, BACK - .1, 7.4, .12, .3, .01, S.black); g.soft(V3(0, CEIL - .03, BACK + .2), X, Z, 3.2, .035, lamp(CH.cove, 7, 1, .93, .84));
  // slatted timber wall, lit from behind
  for (let i = 0; i < 50; i++) g.box(-10.85 + i * .15, CEIL / 2 + .05, BACK - .02, .046, CEIL - .12, .13, .008, S.wood, null);
  for (const y of [.16, CEIL - .16]) g.soft(V3(-7.15, y, BACK - .2), X, V3(0, 0, y < 1 ? -1 : 1), 3.7, .03, lamp(CH.cove, 6, 1, .82, .62));
  for (const y of [1.05, 3.7]) g.box(-7.15, y, BACK - .1, 7.4, .05, .06, .006, S.black);
  // ceiling slab, beams, services (a mesh of its own, so the view from above can lift it off)
  g = over;
  const cz = 12, ch = 56; g.box(0, CEIL + .12, cz, 28, .2, ch, .01, S.ceil); for (let z = -15; z <= 36; z += 3) g.box(0, CEIL - .06, z, 26, .22, .16, .02, S.black);
  for (const [x, rr] of [[-8.6, .2], [8.6, .2]]) { const pr = []; for (let k = 0; k < (hi ? 48 : 12); k++) { const y = k * (hi ? .36 : 1.44); pr.push([rr, y], [rr, y + .1], [rr + .012, y + .12], [rr + .012, y + .15], [rr, y + .17]); } g.lathe(pr, hi ? 20 : 12, mtx(x, CEIL - .42, -8.6, Math.PI / 2), S.alu); for (let z = -7; z < 8; z += 3) g.box(x, CEIL - .2, z, .03, .45, .03, .004, S.steel); }
  for (const [x, c] of [[-7.7, S.red], [-7.55, S.steel], [7.7, S.steel]]) g.tube([V3(x, CEIL - .3, -8.8), V3(x, CEIL - .3, 9)], .035, 8, c, V3(0, 1, 0));
  g.box(7.1, CEIL - .28, .4, .28, .04, 18, .006, S.graphite); for (const dx of [-.14, .14]) g.box(7.1 + dx, CEIL - .24, .4, .008, .09, 18, .002, S.graphite);
  // softboxes: long linear fixtures and a honeycomb of LED tubes
  for (const [x, c] of [[-2.95, CH.inner], [2.95, CH.inner], [-6.1, CH.outer], [6.1, CH.outer]]) for (const z of [-4.1, 3.9]) { g.box(x, 5.02, z, .5, .1, 7.7, .018, S.black); g.soft(V3(x, 4.965, z), X, Z, .215, 3.8, lamp(c, 8.5, .94, .97, 1)); for (const s of [-3.2, 3.2]) g.box(x, 5.32, z + s, .012, .52, .012, .002, S.steel); }
  const HR = .66, seen = new Set(), node = new Set(); for (let i = -2; i <= 2; i++) for (let j = -4; j <= 4; j++) { const cx = i * HR * 1.5, cy = (j + (i & 1) * .5) * HR * 1.732; if (Math.abs(cx) > 1.99 || Math.abs(cy) > 4.7) continue; for (let k = 0; k < 6; k++) { const P = a => [cx + HR * Math.cos(a * Math.PI / 3), cy + HR * Math.sin(a * Math.PI / 3)], a = P(k), b = P(k + 1), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, id = mx.toFixed(2) + '|' + mz.toFixed(2); if (seen.has(id)) continue; seen.add(id); const A = Math.atan2(b[1] - a[1], b[0] - a[0]); g.box(mx, 4.86, mz, HR - .09, .03, .04, .014, lamp(CH.hex, 13, .95, .98, 1), mtx(0, 0, 0, 0, -A)); g.box(mx, 4.886, mz, HR - .05, .03, .055, .006, S.black, mtx(0, 0, 0, 0, -A)); for (const q of [a, b]) { const n = q[0].toFixed(2) + '|' + q[1].toFixed(2); if (!node.has(n)) { node.add(n); g.lathe([[0, .03], [.05, .03], [.058, .02], [.058, -.022], [.05, -.03], [0, -.03]], 6, mtx(q[0], 4.872, q[1]), S.black); if ((node.size) % 5 === 0) g.box(q[0], 5.2, q[1], .008, .65, .008, .001, S.steel); } } } }
  g = main;
  // the sign
  { const h = .46, pitch = .60, word = 'KERBSIDE', z = BACK + .11, w = 7 * pitch + .33 - .33; let x = -w / 2 - .02; const y0 = 2.62; for (const L of word) { const off = L === 'I' ? .16 : 0; for (const p of stroke[L]) { const pts = fillet(p.map(([a, b]) => V3(x + off + a * h, y0 + b * h, z)), .075); g.tube(pts, .0195, hi ? 8 : 6, lamp(CH.sign, 4.6, 1, .95, .92)); if (hi) for (const e of [pts[0], pts.at(-1)]) g.tube([V3(e.x, e.y, z), V3(e.x, e.y, BACK)], .009, 5, S.black, V3(0, 1, 0)); } x += pitch; }
    for (let i = 0; i < 9; i++) g.box(-w / 2 + .11 + i * (w + .13) / 9 + .1, y0 - .2, BACK + .06, (w + .13) / 9 - .07, .05, .05, .016, i % 2 ? lamp(CH.sign, 3, 1, .95, .92) : lamp(CH.red, 6, 1, .035, .06), null); g.box(0.02, y0 - .2, BACK + .02, w + .5, .09, .05, .01, S.black); }
  // red and cool neon runs
  g.tube(fillet([V3(-BX + .1, 2.95, 8), V3(-BX + .1, 2.95, BACK + .28), V3(-9.4, 2.95, BACK + .28)], .5, 8), .02, 8, lamp(CH.red, 11, 1, .03, .055), V3(0, 1, 0)); g.box(-BX + .04, 2.95, -.4, .06, .1, 16.8, .01, S.black);
  for (let i = 0; i < 5; i++) { const z = -6.6 + i * 2.6; g.box(BX - .05, 2.6, z, .06, 3.2, .09, .012, S.black); g.tube([V3(BX - .11, 1.1, z), V3(BX - .11, 4.1, z)], .02, 8, lamp(CH.cool, 10, .62, .84, 1), X); }
  // tool wall: drawers, worktop, perforated board, tools
  for (let i = 0; i < 6; i++) { const x = -10.25 + i * .92, z = BACK + .52; g.box(x, .53, z, .9, .86, .58, .014, S.graphite); const n = i % 3 === 1 ? 2 : 5; let y = .14; for (let k = 0; k < n; k++) { const dh = n === 2 ? .39 : [.24, .18, .14, .12, .10][k]; g.box(x, y + dh / 2, z + .295, .85, dh - .012, .03, .009, i === 1 || i === 4 ? S.red : S.black); g.box(x, y + dh - .028, z + .318, .78, .014, .022, .005, S.polish); y += dh; } for (const dx of [-.36, .36]) g.lathe([[.0, 0], [.04, 0], [.045, .01], [.045, .07], [.04, .08], [0, .08]], 10, mtx(x + dx, .005, z + .1), S.rubber); }
  g.box(-7.95, .985, BACK + .53, 5.62, .05, .64, .012, S.steel); g.box(-7.95, 1.62, BACK + .16, 5.5, 1.1, .04, .01, S.perf); g.box(-7.95, 2.24, BACK + .30, 5.6, .06, .34, .012, S.graphite); g.soft(V3(-7.95, 2.205, BACK + .34), X, Z, 2.7, .03, lamp(CH.cove, 4.5, 1, .9, .78));
  for (let i = 0; i < 15; i++) { const x = -10.4 + i * .17, l = .34 - i * .012, y = 1.98; g.box(x, y - l / 2, BACK + .2, .018, l, .009, .003, S.polish); g.lathe([[.012, -.006], [.024, -.005], [.026, 0], [.024, .005], [.012, .006], [.012, -.006]], 10, mtx(x, y, BACK + .2, Math.PI / 2), S.polish); g.lathe([[.01, -.006], [.02, -.005], [.022, 0], [.02, .005], [.01, .006]], 6, mtx(x, y - l, BACK + .2, Math.PI / 2), S.polish); }
  for (let i = 0; i < 9; i++) { const x = -7.6 + i * .13; g.lathe([[0, -.11], [.014, -.11], [.018, -.1], [.018, -.02], [.012, 0], [.005, .004], [.005, .16], [.004, .17]], 8, mtx(x, 1.9, BACK + .21, Math.PI), i % 3 ? S.red : S.black); }
  for (let i = 0; i < 4; i++) g.lathe([[.05, 0], [.075, .004], [.08, .015], [.08, .1 - i * .01], [.07, .11 - i * .01], [0, .11 - i * .01]], 14, mtx(-5.95 + i * .19, 1.01, BACK + .5), i & 1 ? S.steel : S.red); // sockets and tins
  g.box(-9.6, 1.13, BACK + .48, .62, .24, .27, .03, S.red); g.box(-9.6, 1.265, BACK + .48, .5, .03, .05, .012, S.polish); g.box(-8.5, 1.05, BACK + .5, .34, .08, .2, .02, S.graphite); g.lathe([[0, 0], [.06, 0], [.062, .01], [.062, .26], [.05, .3], [.022, .31], [.022, .34], [0, .34]], 14, mtx(-7.7, 1.01, BACK + .46), S.steel);
  // tyre rack
  const tyre = [[.21, -.09], [.225, -.108], [.28, -.115], [.315, -.10], [.33, -.075], [.332, -.042], [.322, -.04], [.322, -.032], [.333, -.03], [.333, .03], [.322, .032], [.322, .04], [.332, .042], [.33, .075], [.315, .10], [.28, .115], [.225, .108], [.21, .09]], wheel = (M, st, n) => { g.lathe([[.215, -.1], [.2, -.085], [.19, 0], [.2, .085], [.216, .102], [.224, .098], [.222, .092]], hi ? 28 : 16, M, st); const Q = new THREE.Matrix4(); for (let i = 0; i < n; i++) { Q.copy(M).multiply(mtx(0, 0, 0, 0, i / n * Math.PI * 2)).multiply(mtx(.118, .072, 0, 0, 0, .16)); g.box(0, 0, 0, .185, .02, n > 7 ? .018 : .036, .007, st, Q); } g.lathe([[0, .07], [.026, .07], [.05, .062], [.056, .045], [.056, .02]], 14, M, st); };
  for (const y of [.36, 1.14, 1.92, 2.70]) { for (const dz of [-.18, .18]) g.box(10.05, y - .1, BACK + .42 + dz, 1.72, .045, .045, .008, S.steel); for (let i = 0; i < 7; i++) { const M = mtx(9.36 + i * .232, y + .235, BACK + .42, 0, 0, Math.PI / 2 + (r() - .5) * .03); g.lathe(tyre, hi ? 30 : 14, M, S.rubber); } } for (const x of [9.18, 10.92]) for (const dz of [-.2, .2]) g.box(x, 1.7, BACK + .42 + dz, .055, 3.4, .055, .01, S.graphite);
  // wheels hung as wall art on the slats
  [[S.polish, 10], [S.graphite, 5], [{ ...S.brass }, 7]].forEach(([st, n], i) => { const x = -4.35, y = 1.05 + i * .95; const M = mtx(x, y, BACK + .2, Math.PI / 2, 0, 0, 1.35); g.lathe([[.0, -.06], [.3, -.06], [.305, -.05], [.305, -.03]], 24, M, S.black); wheel(M, st, n); g.lathe([[.312, -.045], [.322, -.045], [.322, -.03], [.312, -.03]], hi ? 40 : 20, M, lamp(CH.cove, 5, 1, .86, .7)); });
  // glazed partition: slim steel mullions, a door
  const gz = BACK - .05; for (const x of [3.5, 5.05, 6.6, 8.28]) g.box(x, CEIL / 2, gz, .055, CEIL, .09, .008, S.black); for (const y of [.05, 2.55, CEIL - .1]) g.box(5.9, y, gz, 4.8, .06, .085, .008, S.black); g.box(6.42, 1.15, gz + .09, .025, .9, .03, .01, S.polish);
  // second bay: lift, covered car, screens, windows
  for (const x of [4.05, 8.05]) { g.box(x, 1.95, -12.6, .30, 3.9, .34, .03, S.red); g.box(x + (x < 6 ? .165 : -.165), 1.95, -12.6, .04, 3.8, .16, .006, S.graphite); g.box(x, .03, -12.6, .62, .06, .8, .015, S.graphite); const s = x < 6 ? 1 : -1; g.box(x + s * .2, 1.85, -12.6, .22, .5, .3, .02, S.graphite); for (const k of [-1, 1]) { g.box(x + s * .62, 1.72, -12.6 + k * .5, 1.0, .09, .12, .015, S.graphite, mtx(0, 0, 0, 0, -s * k * .85)); g.lathe([[0, 0], [.07, 0], [.075, .015], [.06, .05], [0, .055]], 12, mtx(x + s * .95, 1.77, -12.6 + k * .88), S.rubber); } g.tube(fillet([V3(x, 3.85, -12.75), V3(x, 4.05, -12.75), V3(6.05, 4.05, -12.75)], .15), .025, 6, S.rubber, V3(0, 0, 1)); g.box(x, 1.3, -12.41, .16, .3, .05, .015, S.black); g.soft(V3(x, 1.36, -12.38), X, V3(0, 1, 0), .05, .035, lamp(CH.bay, 3, .3, .9, 1)); } g.box(6.05, 4.02, -12.6, 4.2, .12, .3, .02, S.red);
  { const N = hi ? 56 : 28, W = hi ? 40 : 20, L = 4.5, prof = t => { const k = [[0, .30], [.02, .62], [.06, .70], [.28, .82], [.40, 1.20], [.50, 1.30], [.62, 1.28], [.78, 1.0], [.95, .93], [.985, .84], [1, .34]]; let i = 0; while (i < 9 && t > k[i + 1][0]) i++; const f = smooth(0, 1, (t - k[i][0]) / (k[i + 1][0] - k[i][0])); return lerp(k[i][1], k[i + 1][1], lerp((t - k[i][0]) / (k[i + 1][0] - k[i][0]), f, .5)); }, P = (u, w) => { const t = u, a = (w * 2 - 1), hh = prof(t), wd = .93 * Math.pow(Math.sin(Math.PI * clamp(t * .94 + .03, .02, .98)), .16), s = Math.sign(a) * Math.pow(Math.abs(a), .85), sd = Math.max(0, Math.abs(a) - .62) / .38, y = Math.max(.02, hh * (1 - Math.pow(sd, 1.5) * .97)), f = Math.sin(t * 74 + a * 3) * .5 + Math.sin(t * 131 + 1) * .3; return V3(6.05 + (t - .5) * L, y + .010 * f * (1 - sd), -11.0 + s * wd * (.80 + .22 * sd) + f * .022 * sd * Math.sign(a)); }, b = g.p.length / 3; const a = V3(), c = V3(), e = V3(); for (let i = 0; i <= N; i++) for (let j = 0; j <= W; j++) { const u = i / N, w = j / W, q = P(u, w); a.copy(P(Math.min(1, u + .004), w)).sub(P(Math.max(0, u - .004), w)); c.copy(P(u, Math.min(1, w + .006))).sub(P(u, Math.max(0, w - .006))); e.crossVectors(c, a).normalize(); if (e.y < 0) e.negate(); g.v(q.x, q.y, q.z, e.x, e.y, e.z, S.cloth); if (i && j) { const k = b + i * (W + 1) + j; g.quad(k, k - 1, k - W - 2, k - W - 1); } } }
  wallX(-16.2, BACK - .3, 2.4, 1, S.concreteD); g.box(6.05, 4.72, -12.6, 2.9, .09, 1.6, .02, S.black); g.soft(V3(6.05, 4.67, -12.6), X, Z, 1.38, .72, lamp(CH.bay, 6, .72, .86, 1));
  for (let x = 3; x <= 15; x += 2) g.box(x, CEIL / 2, -16.1, .07, CEIL, .12, .01, S.black); for (const y of [.25, 3.6]) g.box(9, y, -16.1, 13, y < 1 ? .5 : .06, .12, .01, S.black);
  // floor kit: trolley, jack, coiled hose, hanging cables
  { const x = 8.75, z = -6.2, R = mtx(0, 0, 0, 0, -.5); g.box(x, .5, z, .72, .72, .46, .02, S.red, R); g.box(x, .885, z, .76, .035, .5, .012, S.rubber, R); for (let k = 0; k < 5; k++) { const o = V3(0, .22 + k * .135, .24).applyMatrix4(R); g.box(x + o.x, o.y, z + o.z, .66, .12, .02, .006, S.black, R); g.box(x + o.x, o.y + .035, z + o.z + .015, .6, .012, .02, .004, S.polish, R); } for (const [a, b] of [[-.28, -.17], [.28, -.17], [-.28, .17], [.28, .17]]) { const o = V3(a, .07, b).applyMatrix4(R); g.lathe([[0, -.02], [.055, -.02], [.065, -.012], [.065, .012], [.055, .02], [0, .02]], 14, mtx(x + o.x, .068, z + o.z, 0, 0, Math.PI / 2), S.rubber); } }
  for (let k = 0; k < 5; k++) { const pts = []; for (let i = 0; i <= 28; i++) { const a = i / 28 * 6.283; pts.push(V3(-10.55 + Math.sin(k) * .01, 1.75 + Math.sin(a) * (.26 - k * .006), -5.4 + Math.cos(a) * (.26 - k * .006)).add(V3(k * .035, 0, 0))); } g.tube(pts, .016, 6, S.red, X); } g.lathe([[0, 0], [.14, 0], [.15, .02], [.15, .2], [.14, .22], [0, .22]], 18, mtx(-10.8, 1.75, -5.4, 0, 0, -Math.PI / 2), S.graphite);
  for (const [x, z, d, l] of [[-5.1, -7.2, 2.4, 1.6], [7.3, -5.6, 2.2, .8]]) { const pts = []; for (let i = 0; i <= 18; i++) { const t = i / 18; pts.push(V3(x + t * l, CEIL - .3 - d * 4 * t * (1 - t) * .42, z)); } g.tube(pts, .012, 5, S.rubber, V3(0, 0, 1)); }
  g.tube([V3(-5.1, CEIL - .3, -7.2), V3(-5.1, 3.1, -7.2)], .008, 5, S.rubber, X); g.lathe([[.0, .2], [.03, .2], [.04, .17], [.045, .02], [.16, -.05], [.165, -.06]], 20, mtx(-5.1, 3, -7.2), S.red); g.lathe([[0, -.045], [.12, -.05]], 16, mtx(-5.1, 3, -7.2), lamp(CH.cove, 8, 1, .82, .6));
  // extinguisher, door kit on the back wall
  g.lathe([[0, 0], [.075, 0], [.08, .015], [.08, .42], [.06, .48], [.025, .5], [.025, .55], [0, .55]], 18, mtx(8.75, .32, BACK + .24), S.red); g.box(8.75, 1.45, BACK + .15, .16, .24, .03, .012, S.graphite); g.soft(V3(8.75, 1.49, BACK + .168), X, V3(0, 1, 0), .05, .05, lamp(CH.bay, 2.5, .35, .85, 1));
  return [main.build(), over.build()];
}
function buildCards() { // only the car's reflections see these: the strip lights and black flags a car photographer puts round the camera
  const g = new Mesher(); g.grime = false; g.box(0, CEIL / 2, FRONT + .4, 24, CEIL, .3, .02, S.black);
  g.soft(V3(0, 3.65, FRONT - .3), V3(-1, 0, 0), V3(0, 1, 0), 8.6, .36, lamp(CH.card, 6, .95, .98, 1), .4, .08); g.soft(V3(0, 1.72, FRONT - .3), V3(-1, 0, 0), V3(0, 1, 0), 9.4, .05, lamp(CH.card, 5, 1, .96, .9), .3, .5);
  g.soft(V3(-10.3, 2.3, 4.6), V3(0, 0, -1), V3(0, 1, 0), 3.4, .4, lamp(CH.card, 4, 1, .95, .9), .4, .1); g.soft(V3(10.3, 2.3, 3.4), V3(0, 0, 1), V3(0, 1, 0), 3.6, .3, lamp(CH.card, 4.5, .86, .94, 1), .4, .1);
  // overhead: one long softbox with feathered edges and a slim strip either side, under a black ceiling. The honeycomb and the workshop strips never reach the paint, where they read as cracks.
  const X = V3(1, 0, 0), Z = V3(0, 0, 1); g.box(0, CEIL + .1, 0, 26, .1, 26, .01, S.black); g.soft(V3(0, CEIL - .2, -.4), X, Z, 1.55, 5.2, lamp(CH.card, 3.6, 1, .99, .97), .8, .45); for (const x of [-4.5, 4.5]) g.soft(V3(x, CEIL - .5, -.4), X, Z, .26, 6.4, lamp(CH.card, 5, .95, .98, 1), .5, .5); return g.build();
}
function buildStudio(front) {
  const g = new Mesher(); g.grime = false; const RR = 13, co = 3.2, pr = [], w = { c: [.80, .805, .815], r: .85, pat: 6 }; for (let i = 0; i <= 14; i++) { const a = i / 14 * Math.PI / 2; pr.push([RR - co + Math.sin(a) * co, co - Math.cos(a) * co]); } for (let y = 3.7; y < 9.3; y += .5) pr.push([RR, y]); const m = new Mesher(); m.grime = false; const half = front ? .75 : 1.25; m.lathe(pr, 56, mtx(0, 0, 0, 0, Math.PI * (front ? -.5 : .5) + half * Math.PI / 2), w, half * Math.PI);
  for (let i = 0; i < m.n.length; i++) m.n[i] = -m.n[i]; const ix = []; for (let i = 0; i < m.ix.length; i += 3) ix.push(m.ix[i], m.ix[i + 2], m.ix[i + 1]); m.ix = ix; g.p = m.p; g.n = m.n; g.c = m.c; g.m = m.m; g.a = m.a; g.ix = m.ix;
  if (front) { g.box(0, .62, 11, 17, 1.24, .1, .02, S.black); g.box(-11, 1.6, 2, .1, 3.2, 3, .02, S.black); g.box(11, 1.6, 2, .1, 3.2, 3, .02, S.black); return g.build(); } // black flags draw a crisp line along pale cars
  const X = V3(1, 0, 0), Z = V3(0, 0, 1); g.box(0, 9.2, 0, 27, .1, 27, .01, { c: [.5, .5, .51], r: .9 });
  // overhead: one huge softbox, ringed with slim lines
  g.soft(V3(0, 5.7, -.6), X, Z, 2.3, 4.6, lamp(CH.studio, 5.2, 1, .99, .97), .3, .28); g.box(0, 5.8, -.6, 4.9, .14, 9.5, .05, { ...S.white, c: [.3, .3, .31] });
  for (const x of [-4.6, 4.6]) { g.soft(V3(x, 5.2, -.6), X, Z, .16, 5, lamp(CH.studio, 8, .97, .985, 1), .3, .5); g.box(x, 5.27, -.6, .42, .1, 10.2, .03, { ...S.white, c: [.3, .3, .31] }); } return g.build();
}
const LINES = [ // neon and coves as light: from, to, colour, channel
  [[-2.1, 2.85, BACK + .42], [2.2, 2.85, BACK + .42], [.085, .078, .074], CH.sign], [[-2.1, 2.42, BACK + .36], [2.2, 2.42, BACK + .36], [.17, .006, .011], CH.red], [[-BX + .3, 2.95, 8], [-BX + .3, 2.95, BACK + .5], [.75, .02, .04], CH.red],
  [[-10.8, 5.3, BACK + .15], [-3.5, 5.3, BACK + .15], [.42, .30, .2], CH.cove], [[-10.6, 2.15, BACK + .5], [-5.3, 2.15, BACK + .5], [.24, .2, .155], CH.cove], [[-3.1, 5.45, BACK + .35], [3.1, 5.45, BACK + .35], [.26, .225, .195], CH.cove], [[BX - .35, 2.6, -6.6], [BX - .35, 2.6, 3.8], [.24, .34, .46], CH.cool]];
const RECTS = [ // area lights: centre, half size, radiance, channel
  [[-2.95, 4.96, -.1], [.21, 7.8], [8, 8.25, 8.5], CH.inner], [[2.95, 4.96, -.1], [.21, 7.8], [8, 8.25, 8.5], CH.inner], [[-6.1, 4.96, -.1], [.21, 7.8], [8, 8.25, 8.5], CH.outer], [[6.1, 4.96, -.1], [.21, 7.8], [8, 8.25, 8.5], CH.outer], [[0, 4.85, 0], [2, 4.6], [1.0, 1.03, 1.06], CH.hex], [[6.05, 4.6, -12.6], [1.4, .72], [6, 7, 8.2], CH.bay]];
const S_RECTS = [[[0, 5.7, -.6], [2.3, 4.6], [4.6, 4.55, 4.45], CH.studio], [[-4.6, 5.2, -.6], [.16, 5], [7, 7.1, 7.2], CH.studio], [[4.6, 5.2, -.6], [.16, 5], [7, 7.1, 7.2], CH.studio], [[0, 9, -6], [12, 6], [.9, .9, .93], CH.studio], [[0, 9, 6], [12, 6], [.9, .9, .93], CH.studio], [[0, -5, 0], [1, 1], [0, 0, 0], CH.studio]];
const THEMES = {
  workshop: { ch: { ring: 1, inner: 1, outer: .62, hex: 1, sign: 1, red: 1, cove: 1, bay: .9, card: 1, cool: .8, studio: 0 }, amb: [.075, .08, .092], floor: [.030, .032, .036], fp: [.20, .06, 1, 1], ring: [.9, .96, 1.08], disc: .040, air: 1, env: .92, sun: 1.0, sunC: [1, .985, .96], beams: 1, dust: 1, city: 1, haze: .012 },
  studio: { ch: { ring: .55, inner: 0, outer: 0, hex: 0, sign: 0, red: 0, cove: 0, bay: 0, card: 0, cool: 0, studio: 1 }, amb: [.52, .525, .54], floor: [.66, .665, .675], fp: [.24, .05, 0, .12], ring: [1, 1, 1], disc: .32, air: .0, env: 1, sun: .9, sunC: [1, .99, .98], beams: 0, dust: .15, city: 0, haze: .001 },
  night: { ch: { ring: 1.5, inner: .15, outer: .04, hex: .22, sign: .9, red: 1.4, cove: .35, bay: .5, card: .62, cool: 1.5, studio: 0 }, amb: [.012, .017, .034], floor: [.018, .020, .026], fp: [.11, .075, 1, .8], ring: [.30, .62, 1.15], disc: .022, air: 1.5, env: 1.15, sun: .16, sunC: [.6, .75, 1], beams: .5, dust: .7, city: 1.7, haze: .016 },
};
const AIR = [[[0, 2.6, BACK + .3], [.010, .0015, .002], CH.red], [[-7.2, 5.1, BACK + .3], [.009, .0066, .0045], CH.cove], [[-2.95, 4.8, -4], [.007, .0073, .0078], CH.inner], [[2.95, 4.8, -4], [.007, .0073, .0078], CH.inner], [[6, 3.4, -13], [.006, .009, .014], CH.bay]];
const STRIKE = { [CH.ring]: 0, [CH.red]: .12, [CH.cool]: .22, [CH.sign]: .32, [CH.cove]: .46, [CH.bay]: .58, [CH.outer]: .72, [CH.inner]: .92, [CH.hex]: 1.12, [CH.card]: .9, [CH.studio]: .35 };
const strike = t => t <= 0 ? 0 : t < .07 ? .55 : t < .13 ? .08 : t < .18 ? .8 : t < .23 ? .3 : .3 + .7 * smooth(.23, .5, t); // a tube catching

export function createGarage(renderer, { quality = 'high', theme = 'workshop' } = {}) {
  let q = typeof quality === 'object' && quality ? quality : QUALITY[quality] || QUALITY.high, hi = (q.msaa || 0) > 0, T = THEMES[theme] || THEMES.workshop, themeName = THEMES[theme] ? theme : 'workshop';
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 16 / 9, .12, 140); scene.fog = new THREE.FogExp2(0x05060a, .001);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false; const trash = [quad.geometry];
  const keep = o => (trash.push(o), o);
  function bake(fs, w, h, opt) { const rt = keep(new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, ...opt })), m = new THREE.ShaderMaterial({ vertexShader: QV, fragmentShader: fs, depthTest: false, depthWrite: false }); rt.texture.anisotropy = 8; quad.material = m; const o = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(quad, flat); renderer.setRenderTarget(o); m.dispose(); return rt.texture; }
  const wrap = { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping };
  // degree numerals round the turntable
  const nc = document.createElement('canvas'); nc.width = hi ? 4096 : 2048; nc.height = 48; { const c = nc.getContext('2d'), W = nc.width; c.fillStyle = '#000'; c.fillRect(0, 0, W, 48); c.fillStyle = '#fff'; c.font = '600 42px "Helvetica Neue", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; for (let d = 0; d < 360; d += 30) { const x = ((d + 1e-3) / 360) * W, t = String(d).padStart(3, '0'); for (const o of [0, W]) { c.save(); c.translate(x + o, 26); c.scale(-W / 4096 * .92, 1); c.fillText(t, 0, 0); c.restore(); } } }
  const num = keep(new THREE.CanvasTexture(nc)); num.wrapS = THREE.RepeatWrapping; num.anisotropy = 8;

  const arr = (n, f) => Array.from({ length: n }, f), black = keep(new THREE.DataTexture(new Uint8Array(4), 1, 1)); black.needsUpdate = true;
  const R = { uCh: { value: new Float32Array(12) }, uRc: { value: arr(NR, () => V3()) }, uRs: { value: arr(NR, () => new THREE.Vector2()) }, uRL: { value: arr(NR, () => V3()) }, tDet: { value: bake(DETAIL, 1024, 1024, wrap) }, tFA: { value: black }, tMir: { value: black }, tMirD: { value: black }, tNum: { value: num }, uMirM: { value: new THREE.Matrix4() }, uMirP: { value: new THREE.Vector4(0, 1, .1, 100) },
    uAmb: { value: V3() }, uBox0: { value: V3(-BX, 0, BACK) }, uBox1: { value: V3(BX, CEIL, FRONT) }, uRing: { value: V3() }, uFloorC: { value: V3() }, uFloorP: { value: new THREE.Vector4() }, uHair: { value: V3() }, uLA: { value: LINES.map(l => V3(...l[0])) }, uLB: { value: LINES.map(l => V3(...l[1])) }, uLC: { value: LINES.map(() => V3()) }, uAirP: { value: AIR.map(a => V3(...a[0])) }, uAirC: { value: AIR.map(() => V3()) }, uR: { value: 3 }, uT: { value: 0 }, uAir: { value: 1 }, uCarBox: { value: new THREE.Vector4(.9, 2.3, 1, 0) } };
  const mats = { solid: keep(roomMaterial('solid', R, q)), floor: keep(roomMaterial('floor', R, q)), disc: keep(roomMaterial('disc', R, q)) };
  const add = (g, m, parent = scene) => { const o = new THREE.Mesh(keep(g), m); o.matrixAutoUpdate = false; parent.add(o); return o; };
  const [roomG, overG] = buildRoom(hi), room = add(roomG, mats.solid), over = add(overG, mats.solid), cards = add(buildCards(), mats.solid), studio = add(buildStudio(), mats.solid), studioF = add(buildStudio(true), mats.solid); studioF.visible = false; cards.visible = false;
  const blank = g => { const n = g.attributes.position.count; g.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(n * 4), 4)); g.setAttribute('aPat', new THREE.BufferAttribute(new Float32Array(n * 2).fill(1), 2)); return g; };
  const floor = add(blank(new THREE.PlaneGeometry(64, 64, 64, 64).rotateX(-Math.PI / 2).translate(0, 0, 8)), mats.floor); floor.receiveShadow = true;
  // turntable: a turning disc in a fixed, bevelled ring
  const table = new THREE.Group(); scene.add(table); const disc = new THREE.Mesh(blank(new THREE.RingGeometry(.001, 1, 96, 6).rotateX(-Math.PI / 2)), mats.disc); keep(disc.geometry); disc.position.y = DECK; disc.receiveShadow = true; table.add(disc); const seat = new THREE.Group(); seat.position.y = DECK + .002; table.add(seat);
  let ring = null, rad = 0;
  function setRadius(r) { if (Math.abs(r - rad) < .01) return; rad = r; R.uR.value = r; const n = disc.geometry.attributes.position, g = new THREE.RingGeometry(.001, r - .012, 96, 6).rotateX(-Math.PI / 2); n.copyArray(g.attributes.position.array); n.needsUpdate = true; g.dispose(); disc.geometry.computeBoundingSphere();
    const m = new Mesher(), D = DECK, pr = [[r - .012, D], [r - .006, D - .003], [r - .004, D - .02], [r + .004, D - .02], [r + .006, D - .004], [r + .014, D + .002], [r + .052, D + .002], [r + .066, D - .006], [r + .072, D - .02], [r + .072, .092], [r + .05, .088], [r + .05, .050], [r + .078, .046], [r + .098, .040], [r + .15, .012], [r + .156, 0]]; m.grime = false;
    const st = [S.graphite, S.graphite, S.black, S.black, S.polish, S.steel, S.polish, S.polish, S.steel, S.black, lamp(CH.ring, 6), S.black, S.graphite, S.graphite, S.graphite]; m.lathe(pr, hi ? 128 : 72, null, i => st[i]);
    for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; m.lathe([[.009, .0035], [.0065, .0045], [.0, .001]], 8, mtx(Math.cos(a) * (r + .033), D + .001, Math.sin(a) * (r + .033)), S.black); } m.box(0, D + .004, r + .033, .012, .006, .04, .002, S.red); // fixed pointer at the front
    if (ring) { ring.geometry.dispose(); ring.geometry = m.build(); } else { ring = new THREE.Mesh(m.build(), mats.solid); ring.matrixAutoUpdate = false; scene.add(ring); } haloGeo(); }

  // glass with a real sky behind it
  const cityTex = bake(CITY, hi ? 2048 : 1024, hi ? 512 : 256, { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping }), cityU = { tC: { value: cityTex }, uK: { value: 1 }, uFog: { value: 0 } };
  const city = add(new THREE.CylinderGeometry(26, 26, 17, 40, 1, true, Math.PI - .9, 1.8).translate(6, 5.6, -6), keep(new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: cityU, vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec2 vUv;uniform sampler2D tC;uniform float uK;void main(){vec3 c=textureLod(tC,vec2(1.-vUv.x,vUv.y),1.1).rgb;gl_FragColor=vec4(c*uK,1.);}' })));
  const glassM = keep(patch(new THREE.MeshStandardMaterial({ color: 0x0a1012, roughness: .06, metalness: 0, transparent: true, opacity: .13, depthWrite: false }), 'gar-glass', s => { Object.assign(s.uniforms, R); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(position,1.)).xyz;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; uniform vec3 uBox0,uBox1;').replace('#include <envmap_physical_pars_fragment>', BOX_ENV).replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular=vec3(0.);').replace('#include <opaque_fragment>', '#include <opaque_fragment>\n{ float f=.05+.95*pow(1.-abs(dot(normalize(vViewPosition),normal)),5.); gl_FragColor=vec4(outgoingLight*1.2/max(.1+f,.1),.1+f); }'); }));
  const glass = add(new THREE.PlaneGeometry(4.8, CEIL).translate(5.9, CEIL / 2, BACK - .05), glassM); glass.renderOrder = 3;

  /* haze: soft shafts under the fixtures, a curtain of light round the turntable, dust */
  const beamU = { uK: { value: 1 }, uT: R.uT, uCh: R.uCh }, addMat = (vs, fs, u, o) => keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: u, vertexShader: vs, fragmentShader: fs, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, side: THREE.DoubleSide, ...o }));
  const bg = { p: [], n: [], t: [], ix: [] }; { const seg = 26, cone = (x, z, r0, r1, y0, y1, k, tx = 0, tz = 0) => { const b = bg.p.length / 3; for (let j = 0; j <= 1; j++) for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, r = j ? r1 : r0; bg.p.push(x + Math.cos(a) * r + tx * j, j ? y1 : y0, z + Math.sin(a) * r + tz * j); bg.n.push(Math.cos(a), (r1 - r0) / (y0 - y1), Math.sin(a)); bg.t.push(j, k); if (j && i) bg.ix.push(b + i, b + i - 1, b + seg + i, b + seg + i, b + seg + i + 1, b + i); } }; for (let i = 0; i < 4; i++) cone([-2.4, -.85, .85, 2.4][i], BACK + .75, .05, .85, CEIL - .1, 0, .55); for (const s of [-1, 1]) { cone(s * 4.6, -5.4, .08, 1.5, 4.9, 0, .8, s * -.8, 1.2); cone(s * 6.1, -1.2, .08, 1.35, 4.9, 0, .42, s * -.7, .3); } }
  const beamG = new THREE.BufferGeometry(); beamG.setAttribute('position', new THREE.Float32BufferAttribute(bg.p, 3)); beamG.setAttribute('normal', new THREE.Float32BufferAttribute(bg.n, 3)); beamG.setAttribute('aT', new THREE.Float32BufferAttribute(bg.t, 2)); beamG.setIndex(bg.ix);
  const beams = add(beamG, addMat('attribute vec2 aT;varying vec2 vT;varying vec3 vN,vV,vP;void main(){vT=aT;vP=position;vec4 m=modelViewMatrix*vec4(position,1.);vV=-m.xyz;vN=normalMatrix*normal;gl_Position=projectionMatrix*m;}', `varying vec2 vT;varying vec3 vN,vV,vP;uniform float uK,uT;${NOISE}void main(){float e=abs(dot(normalize(vN),normalize(vV)));e=e*e*e;float n=.55+.9*vnoise(vec2(vP.x*1.3+vP.z+uT*.05,vP.y*1.1-uT*.09))*vnoise(vP.xy*2.7+uT*.07)*1.6;gl_FragColor=vec4(vec3(1.,.97,.92)*(uK*vT.y*.031*e*n*pow(1.-vT.x,1.35)*smoothstep(0.,.05,vT.x+.03)),0.);}`, beamU)); beams.renderOrder = 7; beams.frustumCulled = false;
  const haloU = { uC: R.uRing, uK: { value: 1 } }, halo = new THREE.Mesh(new THREE.BufferGeometry(), addMat('varying float vY;varying vec3 vN,vV;void main(){vY=uv.y;vec4 m=modelViewMatrix*vec4(position,1.);vV=-m.xyz;vN=normalMatrix*normal;gl_Position=projectionMatrix*m;}', 'varying float vY;varying vec3 vN,vV;uniform vec3 uC;uniform float uK;void main(){float f=abs(dot(normalize(vN),normalize(vV)));gl_FragColor=vec4(uC*uK*.085*pow(1.-vY,3.)*smoothstep(0.,.35,f),0.);}', haloU)); halo.renderOrder = 6; scene.add(halo);
  function haloGeo() { halo.geometry.dispose(); halo.geometry = new THREE.CylinderGeometry(rad + .34, rad + .1, .5, 72, 1, true).translate(0, .25, 0); }
  const nd = Math.round(520 * (q.particles || .4)), dp = new Float32Array(nd * 3), ds = new Float32Array(nd), dr = rng('dust'); for (let i = 0; i < nd; i++) { dp[i * 3] = dr() * 14 - 7; dp[i * 3 + 1] = dr() * 4.4; dp[i * 3 + 2] = dr() * 14 - 7.5; ds[i] = dr(); } const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('aS', new THREE.BufferAttribute(ds, 1));
  const dustU = { uT: R.uT, uK: { value: 1 }, uPx: { value: 500 } }, dust = new THREE.Points(keep(dg), addMat('attribute float aS;uniform float uT,uPx;varying float vA;void main(){vec3 p=position;float t=uT*(.4+aS);p+=vec3(sin(t*.21+aS*40.),sin(t*.17+aS*71.)*.5,cos(t*.19+aS*53.))*.45;p.y=mod(p.y-uT*.012*(aS+.3),4.4);vec4 m=modelViewMatrix*vec4(p,1.);float z=-m.z;gl_Position=projectionMatrix*m;float s=uPx*(.0026+.0065*aS*aS)/max(z,.2);gl_PointSize=clamp(s,1.5,26.);vA=min(1.,s*s/2.25)*(.35+.65*sin(uT*(.5+aS)+aS*90.)*sin(uT*.31+aS*20.))*smoothstep(.4,1.6,z)*smoothstep(4.4,3.4,p.y)*(.25+.75*smoothstep(7.,2.,abs(p.x)));}', 'varying float vA;uniform float uK;void main(){float d=length(gl_PointCoord-.5)*2.;float a=exp(-d*d*3.)*(1.-smoothstep(.8,1.,d));gl_FragColor=vec4(vec3(1.,.95,.88)*(max(vA,0.)*a*uK*.42),0.);}', dustU)); dust.frustumCulled = false; dust.renderOrder = 8; scene.add(dust);

  const sun = new THREE.DirectionalLight(0xffffff, 1); sun.castShadow = true; sun.position.set(-1.6, 9, 2.3); sun.shadow.mapSize.setScalar(Math.max(512, (q.shadow || 1024) / 2)); sun.shadow.bias = -.0006; sun.shadow.normalBias = .02; Object.assign(sun.shadow.camera, { near: 3, far: 11 }); scene.add(sun, sun.target); const sunDir = sun.position.clone().normalize();
  const sky = { sun, state: { wet: 0, rain: 0, snow: 0, fog: 0, night: 0, wind: 0, lightning: 0, sunVisible: 0 }, flash: 0 };

  /* ---------- lights ---------- */
  const lvl = new Float32Array(12), names = Object.keys(CH); let rv = 9, rvK = 1, dimAll = 1;
  function lights() {
    const u = R.uCh.value; for (const n of names) { const c = CH[n]; lvl[c] = strike((rv - STRIKE[c]) * 1) * T.ch[n]; u[c] = lvl[c]; } const st = themeName === 'studio', rc = st ? S_RECTS : RECTS;
    for (let i = 0; i < NR; i++) { const r = rc[i], k = lvl[r[3]]; R.uRc.value[i].set(...r[0]); R.uRs.value[i].set(...r[1]); R.uRL.value[i].set(r[2][0] * k, r[2][1] * k, r[2][2] * k); }
    LINES.forEach((l, i) => { const k = lvl[l[3]]; R.uLC.value[i].set(l[2][0] * k, l[2][1] * k, l[2][2] * k); }); AIR.forEach((l, i) => { const k = lvl[l[2]] * T.air; R.uAirC.value[i].set(l[1][0] * k, l[1][1] * k, l[1][2] * k); });
    const main = st ? lvl[CH.studio] : (lvl[CH.inner] * 1.2 + lvl[CH.outer] * .6 + lvl[CH.hex] * 1.2 + lvl[CH.red] * .25) / (T.ch.inner * 1.2 + T.ch.outer * .6 + T.ch.hex * 1.2 + T.ch.red * .25); dimAll = main;
    R.uAmb.value.set(...T.amb).multiplyScalar(.12 + .88 * main); R.uRing.value.set(...T.ring).multiplyScalar(lvl[CH.ring] / Math.max(T.ch.ring, .01) * Math.min(T.ch.ring, 1.2)); scene.environmentIntensity = T.env * (.05 + .95 * main); sun.intensity = Math.max(.03, T.sun * main); beamU.uK.value = T.beams * main; haloU.uK.value = lvl[CH.ring] * (st ? .3 : 1); dustU.uK.value = T.dust * (.15 + .85 * main); cityU.uK.value = T.city * .6;
  }
  /* ---------- environment: the room itself, so paint reflects its softboxes ---------- */
  const pm = new THREE.PMREMGenerator(renderer); let env = null, envFor = '';
  function capture() {
    over.visible = false; const hold = [seat, halo, beams, dust, glass, over].map(o => [o, o.visible]); for (const [o] of hold) o.visible = false; const mir = R.uMirP.value.x, rv0 = rv, size = q.refl >= .5 ? 512 : 256, air = R.uAir.value; R.uMirP.value.x = 0; R.uAir.value = 0; rv = 9; lights(); const li = sun.intensity; sun.intensity = 0; const auto = renderer.shadowMap.autoUpdate, need = renderer.shadowMap.needsUpdate; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
    cards.visible = themeName !== 'studio'; studioF.visible = !cards.visible; const first = !env; if (first) { room.visible = over.visible = studio.visible = floor.visible = table.visible = false; if (ring) ring.visible = false; const old = scene.environment; scene.environment = null; const bm = new THREE.MeshBasicMaterial({ color: 0x20242a, side: THREE.BackSide }), b = new THREE.Mesh(new THREE.BoxGeometry(20, 5, 18).translate(0, 2.5, 0), bm); const mm = cards.material; cards.visible = false; scene.add(b); env = pm.fromScene(scene, 0, .1, 60, { size, position: V3(0, 1.05, 0) }); scene.remove(b); bm.dispose(); b.geometry.dispose(); cards.material = mm; scene.environment = env.texture; dress(); floor.visible = table.visible = true; if (ring) ring.visible = true; cards.visible = themeName !== 'studio'; }
    over.visible = false; const next = pm.fromScene(scene, 0, .1, 60, { size, position: V3(0, 1.05, 0) }); scene.environment = next.texture; env.dispose(); env = next; envFor = themeName; cards.visible = studioF.visible = false; for (const [o, v] of hold) o.visible = v; over.visible = themeName !== 'studio'; R.uMirP.value.x = mir; R.uAir.value = air; rv = rv0; sun.intensity = li; lights(); renderer.shadowMap.autoUpdate = auto; renderer.shadowMap.needsUpdate = need;
  }
  function dress() { const st = themeName === 'studio'; room.visible = over.visible = city.visible = glass.visible = !st; studio.visible = st; beams.visible = T.beams > 0 && hi; R.uFloorC.value.set(...T.floor); R.uFloorP.value.set(...T.fp); R.uHair.value.setScalar(T.disc); sun.color.setRGB(...T.sunC);  if (st) { R.uBox0.value.set(-12, 0, -12); R.uBox1.value.set(12, 6, 12); } else { R.uBox0.value.set(-BX, 0, BACK); R.uBox1.value.set(BX, CEIL, FRONT); } shared(); }
  { // what stands on the floor darkens it: seen from below, blurred through mip levels
    const rt = keep(new THREE.WebGLRenderTarget(512, 512, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })), m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: 'varying float y;void main(){y=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float y;void main(){gl_FragColor=vec4(vec3(exp(-max(y,0.)*2.6)*step(y,1.6)),1.);}' }), c = new THREE.OrthographicCamera(-16, 16, 12, -20, 0, 8), mm = room.material, cc = new THREE.Color(), ca = renderer.getClearAlpha(); // camera below, looking up: image x = world x, image y = world z
    c.matrixAutoUpdate = false; c.matrix.makeBasis(V3(1, 0, 0), V3(0, 0, 1), V3(0, -1, 0)); c.matrix.setPosition(0, -1, 0); c.matrixWorldNeedsUpdate = true; const s = new THREE.Scene(); s.add(room); room.material = m; const o = renderer.getRenderTarget(), ac = renderer.autoClear; renderer.getClearColor(cc); renderer.autoClear = true; renderer.setClearColor(0, 1); renderer.setRenderTarget(rt); renderer.render(s, c); renderer.setRenderTarget(o); renderer.setClearColor(cc, ca); renderer.autoClear = ac; room.material = mm; scene.add(room); m.dispose(); R.tFA.value = rt.texture;
  }

  /* ---------- mirror: the room seen from under the turntable, blurred by roughness and distance in the floor shader ---------- */
  const mcam = new THREE.PerspectiveCamera(); mcam.matrixAutoUpdate = false; mcam.matrixWorldAutoUpdate = false; let mrt = null; const flipX = new THREE.Matrix4().makeScale(-1, 1, 1), refl = new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 2 * DECK, 0, 0, 1, 0, 0, 0, 0, 1), size = new THREE.Vector2(), cc = new THREE.Color();
  function mirror() {
    if (!(q.refl > 0)) { R.uMirP.value.x = 0; return; } renderer.getDrawingBufferSize(size).multiplyScalar(renderer.kbRatio || 1); const w = Math.max(64, Math.round(size.x * q.refl)), h = Math.max(64, Math.round(size.y * q.refl));
    if (!mrt) { mrt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); mrt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); } else if (mrt.width !== w || mrt.height !== h) mrt.setSize(w, h); R.tMir.value = black; R.tMirD.value = black;
    mcam.matrixWorld.multiplyMatrices(refl, camera.matrixWorld).multiply(flipX); mcam.matrixWorldInverse.copy(mcam.matrixWorld).invert(); mcam.projectionMatrix.copy(camera.projectionMatrix); mcam.projectionMatrix.elements[8] *= -1; mcam.projectionMatrixInverse.copy(mcam.projectionMatrix).invert(); mcam.near = camera.near; mcam.far = camera.far;
    const vis = [floor, disc, ring, halo, beams, dust].map(o => o.visible); [floor, disc, ring, halo, beams, dust].forEach(o => { o.visible = false; }); const old = renderer.getRenderTarget(), ac = renderer.autoClear, au = renderer.shadowMap.autoUpdate, nu = renderer.shadowMap.needsUpdate, ca = renderer.getClearAlpha(); renderer.getClearColor(cc); renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false; renderer.autoClear = true; renderer.setClearColor(0, 1);
    renderer.setRenderTarget(mrt); renderer.render(scene, mcam); renderer.setRenderTarget(old); renderer.setClearColor(cc, ca); renderer.autoClear = ac; renderer.shadowMap.autoUpdate = au; renderer.shadowMap.needsUpdate = nu; [floor, disc, ring, halo, beams, dust].forEach((o, i) => { o.visible = vis[i]; });
    R.tMir.value = mrt.texture; R.tMirD.value = mrt.depthTexture; R.uMirP.value.set(1, h * .5 * camera.projectionMatrix.elements[5], camera.near, camera.far); R.uMirM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(vm.multiplyMatrices(mcam.projectionMatrix, mcam.matrixWorldInverse).multiply(refl));
  }
  const vm = new THREE.Matrix4();

  /* ---------- car, turntable, camera ---------- */
  let car = null, home = null, spec = null, D = { L: 4.6, W: 1.85, H: 1.44, wb: 2.8, fo: .86, ty: .67, tr: 1.6 }, inside = false, saved = null;
  function take() { if (!car || car.parent === seat) return; home = { parent: car.parent, p: car.position.clone(), q: car.quaternion.clone(), v: car.visible }; seat.add(car); car.visible = true; car.position.set(0, 0, -((D.fo + D.wb / 2) - D.L / 2)); car.quaternion.identity(); }
  function giveBack() { if (!car || car.parent !== seat) return; seat.remove(car); if (home?.parent && home.parent !== seat) home.parent.add(car); car.position.copy(home.p); car.quaternion.copy(home.q); car.visible = home.v; home = null; }
  function setCar(root, sp) {
    if (car && car !== root) giveBack(); car = root || null; spec = sp || spec; const d = spec?.dims; if (d) D = { L: d.length, W: d.width, H: d.height, wb: d.wheelbase, fo: d.frontOverhang, ty: d.tyre, tr: d.track || d.width * .86 }; else if (root) { const b = new THREE.Box3().setFromObject(root), s = b.getSize(V3()); D = { L: s.z, W: s.x, H: s.y, wb: s.z * .6, fo: s.z * .2, ty: s.y * .4, tr: s.x * .86 }; }
    setRadius(Math.max(2.35, Math.hypot(D.L / 2, D.W / 2) * .985 + .42)); const e = sun.shadow.camera, k = Math.hypot(D.L, D.W) / 2 + .5; e.left = e.bottom = -k; e.right = e.top = k; e.updateProjectionMatrix(); R.uCarBox.value.x = D.W / 2; R.uCarBox.value.y = D.L / 2; if (inside) take(); cut = true;
  }
  let turn = .62, base = .62, orb0 = 0, orbLast = 0, idle = 9, focus = 'hero', cut = true, time = 0, aim = null, tv = 0; const cur = { x: 0, y: .7, z: 0, d: 9, h: .5, a: 0, f: 30, sx: 0, sy: 0, fit: 2 }, vel = {}, want = { ...cur };
  const spring = (k, to, tm, dt) => { const w = 2 / tm, x = w * dt, e = 1 / (1 + x + .48 * x * x + .235 * x * x * x), c = cur[k] - to, t = ((vel[k] || 0) + w * c) * dt; vel[k] = ((vel[k] || 0) - w * t) * e; cur[k] = to + (c + t) * e; }, near = (a, b) => a + Math.PI * 2 * Math.round((b - a) / (Math.PI * 2));
  const PRESET = { hero: .62, front: .12, side: -Math.PI / 2 + .1, rear: Math.PI - .66, wheel: -Math.PI / 2 + .52, cabin: -Math.PI / 2 - .32, top: .72 };
  function update(dt, o = {}) {
    dt = clamp(dt || 0, 0, .1); time += dt; R.uT.value = time % 600; rv += dt * rvK; lights();
    const f = PRESET[o.focus] === undefined ? 'hero' : o.focus, orbit = o.orbit || 0, zoom = clamp(o.zoom || 1, .5, 2.4), pr = o.pr; if (Math.abs(orbit - orbLast) > 1e-4) idle = 0; else idle += dt; const dO = orbit - orbLast; orbLast = orbit;
    renderer.getSize(size); const asp = o.aspect || size.x / Math.max(size.y, 1) || 1.7, port = asp < 1;
    if (f !== focus || cut) { focus = f; orb0 = orbit; aim = near(PRESET[f] * (port && f === 'hero' ? .8 : 1) * (f === 'cabin' && spec?.cabin?.side === 'R' ? 1 : 1), turn); if (f === 'cabin' && spec?.cabin?.side === 'R') aim = near(Math.PI / 2 + .32, turn); if (cut) turn = aim; }
    // the platform eases to the preset, then the hero view keeps turning slowly
    if (aim !== null) { const e = aim - turn, w = 2.6; tv += (e * w * w - tv * 2 * w) * dt; tv = clamp(tv, -2.4, 2.4); turn += tv * dt; if (Math.abs(e) < .004 && Math.abs(tv) < .02) aim = null; if (Math.abs(dO) > 1e-4 && !cut) aim = null; } else tv = damp(tv, focus === 'hero' ? (o.spin ?? .085) * smooth(1.6, 4, idle) : 0, 1.5, dt), turn += tv * dt;
    if (!cut) turn += dO; table.rotation.y = turn; const c = Math.cos(turn), s = Math.sin(turn); R.uCarBox.value.z = c; R.uCarBox.value.w = s;
    // framing: measured from the car's own size and angle, so a kei car and a bus both fill the frame
    const sup = /super|openwheel/.test(spec?.style), fv = { hero: (port ? 44 : 34) + (sup ? 7 : 0), front: port ? 42 : 27, side: port ? 46 : 26, rear: port ? 44 : 34, wheel: port ? 34 : 26, cabin: port ? 44 : 34, top: port ? 48 : 36 }[f], tV = Math.tan(fv * Math.PI / 360), tH = tV * asp, hl = D.L / 2, hw = D.W / 2; let px = Math.abs(s) * hl + Math.abs(c) * hw, pz = Math.abs(c) * hl + Math.abs(s) * hw; if (f === 'hero') px = lerp(px, Math.hypot(hl, hw) * .9, .45); if (cut) cur.fit = px; else cur.fit = damp(cur.fit, px, 2.2, dt);
    const at = (x, y, z) => { want.x = x * c + z * s; want.y = y + DECK; want.z = -x * s + z * c; }, fitX = cur.fit / (tH * (port ? .90 : .66)), fitY = D.H * .5 / (tV * (port ? .30 : .52)); want.f = fv; want.a = f === 'hero' ? sup ? -.16 : -.10 : f === 'rear' ? .1 : 0; want.d = Math.max(fitX, fitY) + pz * .62; if (sup && f === 'hero') want.d *= .9; at(0, D.H * .43 + (port ? 0 : .34), 0); want.h = f === 'hero' && sup ? (port ? .040 : .015) : f === 'front' ? .035 : f === 'side' ? .03 : port ? .075 : .035;
    if (f === 'wheel' || f === 'cabin') { const sd = f === 'cabin' && spec?.cabin?.side === 'R' ? -1 : 1; if (f === 'wheel') { at(D.tr / 2 + .05, D.ty * .56, D.L / 2 - D.fo + car0()); want.d = D.ty * (port ? 1.12 : .92) / Math.min(tV, tH * (port ? 1 : .8)) + .35; want.h = .02; } else { at(sd * hw * .4, D.H * .70, D.L * -.02); want.d = hw + D.H * .50 / Math.min(tV * 1.25, tH) + .3; want.h = .24; } }
    if (f === 'top') { want.h = port ? .62 : .60; want.d = Math.max(fitX, (pz * .62 + D.H * .4) / (tV * (port ? .4 : .66))) + pz * .35; want.y = D.H * .3 + DECK; }
    want.d /= zoom; want.h += clamp(o.tilt || 0, -.05, .6); want.sx = o.shiftX || 0; want.sy = o.shiftY ?? (port ? .17 : 0);
    for (const k of ['x', 'y', 'z', 'd', 'h', 'a', 'f', 'sx', 'sy']) if (cut) { cur[k] = want[k]; vel[k] = 0; } else spring(k, want[k], k === 'sx' || k === 'sy' ? .35 : .62, dt); cut = false;
    const az = cur.a + Math.sin(time * .13) * .035, el = cur.h + Math.sin(time * .17 + 1) * .006, d = cur.d * (1 + Math.sin(time * .11) * .008); camera.position.set(cur.x + Math.sin(az) * Math.cos(el) * d, Math.max(.22, cur.y + Math.sin(el) * d), cur.z + Math.cos(az) * Math.cos(el) * d); camera.up.set(0, 1, 0); camera.lookAt(cur.x, cur.y, cur.z); camera.fov = cur.f; camera.aspect = asp; camera.view ??= { enabled: true, fullWidth: 1, fullHeight: 1, offsetX: 0, offsetY: 0, width: 1, height: 1 }; camera.view.enabled = true; camera.view.offsetX = -cur.sx; camera.view.offsetY = cur.sy; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    // from above, or outside the walls in portrait, nothing hides the car: walls are one-sided and the ceiling steps away
    over.visible = themeName !== 'studio' && camera.position.y < 4.75; R.uAir.value = 1; dustU.uPx.value = renderer.getDrawingBufferSize(size).y * (renderer.kbRatio || 1) * .5 / Math.tan(cur.f * Math.PI / 360) * (o.renderScale || 1);
    if (inside) shared(o); mirror();
  }
  const car0 = () => -((D.fo + D.wb / 2) - D.L / 2);
  function shared(o = {}) { if (!inside) return; U.uWet.value = U.uRain.value = U.uSnow.value = U.uReflOn.value = 0; U.uNight.value = themeName === 'studio' ? 0 : 1; U.uWind.value.set(0, 0); U.uSunDir.value.copy(sunDir); U.uSunColor.value.setRGB(...T.sunC).multiplyScalar(.5 * dimAll * (themeName === 'studio' ? 0 : 1)); U.uAmbient.value.setRGB(...T.amb); U.uFogColor.value.setRGB(.004, .005, .008); U.uFogDensity.value = T.haze; U.uCarPos.value.set(0, DECK + .45, 0); U.uCarFwd.value.set(Math.sin(turn), 0, Math.cos(turn)); U.uHead.value = o.head || 0; }
  function enter() { if (inside) return; saved = { auto: renderer.shadowMap.autoUpdate }; for (const k in U) { const v = U[k].value; saved[k] = v && !v.isTexture && v.clone ? v.clone() : v; } inside = true; renderer.shadowMap.autoUpdate = false; take(); shared(); if (envFor !== themeName) capture(); cut = true; }
  function leave() { if (!inside) return; inside = false; giveBack(); for (const k in U) { const v = saved[k]; if (v && !v.isTexture && v.clone) U[k].value.copy(v); else U[k].value = v; } renderer.shadowMap.autoUpdate = saved.auto; saved = null; }
  setCar(null, null); dress(); lights(); sun.updateMatrixWorld();
  return {
    scene, camera, sky, enter, leave, setCar, update, get turn() { return turn; }, set turn(v) { turn = v; aim = null; }, get theme() { return themeName; }, themes: Object.keys(THEMES),
    setTheme(n) { if (!THEMES[n] || n === themeName) return; themeName = n; T = THEMES[n]; dress(); if (inside) capture(); rv = 0; rvK = 2.2; lights(); }, reveal() { rv = 0; rvK = 1; lights(); }, cut() { cut = true; },
    stats() { let t = 0, d = 0; scene.traverseVisible(o => { if ((o.isMesh || o.isPoints) && !seat.getObjectById(o.id)) { d++; if (o.isMesh) t += (o.geometry.index?.count || o.geometry.attributes.position.count) / 3; } }); return { triangles: t | 0, draws: d }; },
    dispose() { leave(); for (const o of trash) o.dispose(); ring?.geometry.dispose(); halo.geometry.dispose(); mrt?.depthTexture?.dispose(); mrt?.dispose(); env?.dispose(); pm.dispose(); sun.shadow.map?.dispose(); scene.environment = null; scene.clear(); },
  };
}
