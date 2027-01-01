// The ground: height field, road ribbon, terrain tiles, water, and the barriers that run beside the road.
import { relief, shadeLand, heightTexture } from './world-relief.js';
import * as THREE from 'three';
import { clamp, lerp, smooth, U } from './shared.js';
import { worldMat, W, WEATHER } from './world-mat.js';

// ---------- plain JS noise for the height field ----------
const h2 = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
export const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return lerp(lerp(h2(i, j), h2(i + 1, j), u), lerp(h2(i, j + 1), h2(i + 1, j + 1), u), v); };
export const fbm = (x, y, o = 4) => { let a = .5, s = 0, w = 0; for (let i = 0; i < o; i++) { s += a * noise(x, y); w += a; a *= .5; const t = x * 1.6 + y * 1.2; y = -1.2 * x + 1.6 * y + 5.3; x = t; } return s / w; };
export const ridge = (x, y, o) => { let a = .5, s = 0, w = 0, p = 1; for (let i = 0; i < o; i++) { const r = 1 - Math.abs(noise(x, y) * 2 - 1), q = r * r * p; s += a * q; w += a; p = Math.min(1, q * 1.6); a *= .5; const t = x * 1.6 + y * 1.2; y = -1.2 * x + 1.6 * y + 9.1; x = t; } return s / w; };

// Height of the land at a point whose nearest lap position is (s, d). Everything inside the barriers is exactly 0.
export function makeHeight(map, track, def) {
  const wall = def.wall, inR = (s, a, b) => s > a && s < b;
  if (map === 'city') {
    const [wa, wb] = def.shore;
    const f = (x, z, s, d) => { if (d < -11 && inR(s, wa, wb)) return z < -930 + 40 * noise(x / 180, 3) ? .1 : -7; return .1; };
    f.wet = (x, z, s, d) => d < 0 && inR(s, wa, wb) && z > -960; return f;
  }
  if (map === 'coast') return (x, z, s, d) => {
    const n = fbm(x / 210 + 7, z / 210), r = fbm(x / 23, z / 23, 3) - .5, r2 = fbm(x / 7, z / 7, 2) - .5;
    if (d > 0) { const a = d - wall - 2.2; if (a <= 0) return 0; const beach = smooth(.5, .58, n), w = lerp(13, 78, beach); let y = -9 * Math.pow(smooth(0, w, a * (1 - .3 * r)), lerp(.75, 1.25, beach)); y += (r * 4.5 + r2 * 2.2) * smooth(0, 6, a) * (1 - beach) * (1 - smooth(20, 60, a)); return Math.min(y - smooth(40, 400, a) * 14, .1 + r * .5); }
    const b = -d - wall - 2.6; if (b <= 0) return 0; const cl = smooth(.47, .56, fbm(x / 150 + 31, z / 150 + 4)), hill = smooth(12, 260, b) * (34 + 66 * fbm(x / 260, z / 260 + 9));
    const cliff = (13 + 16 * n) * smooth(0, 9 + 5 * r, b + r * 5) * (.86 + .28 * Math.floor(noise(x / 40, z / 40) * 4) / 4) + r2 * 1.6 * smooth(0, 3, b), slope = Math.min(b, 60) * .13 + r * 2.4 * smooth(2, 14, b);
    return Math.max(0, lerp(slope, cliff, cl)) + hill;
  };
  if (map === 'alpine') {
    const L = def.lake;
    const f = (x, z, s, d) => {
      const e = Math.abs(d) - wall - 2.4; if (e <= 0) return 0;
      const n = fbm(x / 130, z / 130), m = fbm(x / 34 + 3, z / 34) - .5; let y = smooth(0, 26, e) * (m * 3.2 + .5) + smooth(8, 90, e) * n * 13 + smooth(60, 300, e) * n * 22;
      if (d > 0 && relief) y += Math.max(0, relief.at(x, z)) + smooth(120, 420, e) * 14 * n; else if (d > 0) { const E = smooth(130, 1150, e); if (E > 0) y += E * (60 + 640 * Math.pow(ridge(x / 720 + 2.2, z / 720 + 5, 8), 1.2) + 60 * (fbm(x / 90, z / 90, 4) - .5)) + smooth(120, 420, e) * 34 * n; }
      const u = Math.hypot((x - L[0]) / L[2], (z - L[1]) / L[3]) + (n - .5) * .5, k = (1 - smooth(.8, 1.12, u)) * smooth(4, 20, e); return lerp(y, -6, k) ;
    };
    return f;
  }
  return (x, z, s, d) => { // desert: low swells near the road, badland ridges on the horizon
    const e = Math.abs(d) - wall - 2.4; if (e <= 0) return 0; const n = fbm(x / 170, z / 170), m = fbm(x / 26, z / 26, 3) - .5;
    return smooth(0, 30, e) * (m * 1.7 + n * 1.4 - .25) + smooth(40, 260, e) * (n * 9 - 2) + (d > 0 ? relief ? Math.max(0, relief.at(x, z)) : smooth(420, 1500, e) * 230 * Math.pow(ridge(x / 640, z / 640 + 4, 5), 1.6) : 0);
  };
}

// ---------- shader: what lies beside the road, shared by ribbon and terrain ----------
const GROUND = /* glsl */`
uniform sampler2D tTurf,tRock,tAsph; uniform mediump sampler2DArray tPh,tPn; uniform float uPh; varying vec4 vG; float gUrb=0.,gFarm=0.,gLay=2.; vec3 gRk=vec3(1.);
vec3 unpackN(vec4 t,vec3 N,float k){vec2 n=(t.xy*2.-1.)*k;vec3 T=normalize(vec3(N.y,-N.x,0.)+1e-5),B=cross(N,T);return normalize(N+vec3(n.x,0.,n.y)*N.y+(T*n.x+B*n.y)*(1.-N.y)*.6);}
vec4 rockTri(vec3 p,vec3 N){vec3 w=abs(N);w=pow(w,vec3(4.));w/=w.x+w.y+w.z;
  if(uPh>.5){vec4 q=vec4(0);vec3 k=vec3(0);float s=0.;vec3 u=p/7.; // cliff strata on the steep sides, broken stone on top
   if(w.x>.05){q+=texture(tPn,vec3(u.z,-u.y,gLay))*w.x;k+=texture(tPh,vec3(u.z,-u.y,gLay)).rgb*w.x;s+=w.x;}if(w.z>.05){q+=texture(tPn,vec3(u.x,-u.y,gLay))*w.z;k+=texture(tPh,vec3(u.x,-u.y,gLay)).rgb*w.z;s+=w.z;}if(w.y>.05){q+=texture(tPn,vec3(u.xz,3.))*w.y;k+=texture(tPh,vec3(u.xz,3.)).rgb*w.y;s+=w.y;}
   q/=s;gRk=k/s*4.;return vec4(q.xy,.30+.5*q.z,.5);}
  vec4 a=vec4(0);if(w.x>.05)a+=texture2D(tRock,p.zy/9.)*w.x;if(w.y>.05)a+=texture2D(tRock,p.xz/9.)*w.y;if(w.z>.05)a+=texture2D(tRock,p.xy/9.)*w.z;return a/(step(.05,w.x)*w.x+step(.05,w.y)*w.y+step(.05,w.z)*w.z);}
// p world position, dl distance from the lane edge, m planting mask, out: colour, roughness, normal, height 0..1 for puddles
void landMat(vec3 p,float dl,float m,float dist,inout vec3 c,inout float r,inout vec3 N,inout float ht,inout float ao){
  vec4 big=texture2D(tNoise,p.xz/173.),mid=texture2D(tNoise,p.xz/37.+.31),fin=texture2D(tNoise,p.xz/7.3);vec3 Ng=N;float slope=1.-N.y;
  vec4 t1=texture2D(tTurf,p.xz/3.),t2=texture2D(tTurf,mat2(.8,.6,-.6,.8)*p.xz/4.3+.4);vec4 t=mix(t1,t2,smoothstep(.42,.58,mid.r));vec3 cG=vec3(1.),cF=vec3(1.);
  if(uPh>.5){float dk=smoothstep(.40,.60,mid.r);vec2 u1=p.xz/2.3,u2=mat2(.8,.6,-.6,.8)*p.xz/3.1+.4;t=mix(texture(tPn,vec3(u1,0.)),texture(tPn,vec3(u2,0.)),dk);cG=mix(texture(tPh,vec3(u1,0.)).rgb,texture(tPh,vec3(u2,0.)).rgb,dk)*4.;cG*=mix(vec3(1.),texture(tPh,vec3(mat2(.37,.93,-.93,.37)*p.xz/13.,0.)).rgb*4.,.22);
   if(m>.02){vec4 t3=texture(tPn,vec3(p.xz/2.9,1.));cF=texture(tPh,vec3(p.xz/2.9,1.)).rgb*4.;t=mix(t,t3,m*.8);}t=vec4(t.xy,.42+.2*t.z,.5);}
  float far=smoothstep(25.,160.,dist);
#if MAPID==0
  // city: paving slabs by the road, asphalt yards and lawns behind
  vec2 q=p.xz;vec4 a=texture2D(tAsph,q/2.6);float g=smoothstep(.55,.6,m);
  c=mix(vec3(.10,.10,.102),vec3(.135,.13,.122),big.r)*(.72+.35*mid.r)*(.86+.28*a.w*(1.-far));r=.88;N=unpackN(a,Ng,.5*(1.-far));
  vec3 gr=mix(vec3(.055,.095,.022),vec3(.10,.125,.036),mid.r)*(.55+.75*t.b)*(.8+.4*t.a)*cG;c=mix(c,gr,g);r=mix(r,.92,g);N=mix(N,unpackN(t,Ng,.9*(1.-far)),g);ht=.5+(mid.r-.5);
#elif MAPID==1
  // coast: dry grass and herb over warm limestone, sand at the waterline
  vec3 gr=mix(vec3(.085,.105,.03),vec3(.20,.165,.07),smoothstep(.3,.7,mid.r*.6+big.g*.4))*(.5+.8*t.b)*(.8+.4*t.a);gr*=.62+.75*fin.g;gr=mix(gr,vec3(.27,.215,.135)*(.7+.5*t.b),smoothstep(.55,.72,fin.r*.55+mid.g*.45)*.75);gr*=mix(cG,vec3(dot(cG,vec3(.33))),.3);
  vec4 rk=rockTri(p,Ng);if(slope>.1){vec3 g0=gRk;vec4 r2=rockTri(p*.23+1.7,Ng);rk=mix(rk,r2,.55);gRk=mix(g0,gRk,.6);}float bdc=texture2D(tNoise,vec2(p.y/23.+mid.r*.10,.13+(p.x+p.z)*.0011)).r;vec3 rc=(.62+.76*bdc)*mix(vec3(.30,.235,.165),vec3(.42,.36,.28),rk.a)*(.42+.8*rk.b)*(.85+.3*mid.g);rc=mix(rc,rc*vec3(.75,.8,.62),smoothstep(.55,.75,mid.b)*.5);rc*=gRk*1.05;
  float rs=smoothstep(.16,.34,slope+(rk.b-.5)*.3+(mid.g-.5)*.12);
  float sandK=smoothstep(-2.6,-3.6,p.y+(mid.r-.5)*1.6)*(1.-smoothstep(.10,.25,slope));vec3 sand=vec3(.52,.42,.28)*(.88+.18*fin.a+.1*mid.r);float wetS=smoothstep(-4.35,-4.9,p.y+(mid.g-.5)*.3);
  c=mix(gr,rc,rs);r=mix(.94,.82,rs);N=mix(unpackN(t,Ng,.95*(1.-far)),unpackN(rk,Ng,2.1*(1.-far*.3)),rs);ao=mix(ao,.55+.45*rk.b,rs);
  c=mix(c,sand,sandK);N=normalize(mix(N,unpackN(fin,Ng,.08),sandK));c*=mix(1.,.5,wetS);r=mix(r,.25,wetS);ht=.55+(mid.r-.5)*.8;
#elif MAPID==2
  // alpine: meadow, needle litter under the pines, granite, summer snow high up
  vec3 gr=mix(vec3(.050,.108,.018),vec3(.122,.158,.040),smoothstep(.28,.72,mid.r*.4+big.g*.3+fin.r*.3))*(.42+1.05*t.b)*(.75+.5*t.a)*(.70+.6*fin.g)*cG;
  vec3 fo=mix(vec3(.075,.05,.028),vec3(.05,.062,.02),fin.r)*(.5+.8*t.b)*cF;gr=mix(gr,fo,m*.8);
  float hi=max(smoothstep(45.,95.,p.y),.85*smoothstep(55.,190.,dist));vec4 rk=rockTri(p,Ng);if(hi>.01){vec3 g0=gRk;gLay=3.;vec4 r1=rockTri(p*.085,Ng);vec3 g1=gRk;vec4 r2=rockTri(p*.019+3.,Ng);rk=mix(rk,r1*.5+r2*.5,hi);gRk=mix(g0,sqrt(max(g1*gRk,0.)),hi);}vec3 rc=mix(vec3(.140,.136,.133),vec3(.245,.235,.222),rk.a)*(.4+.85*rk.b)*(.8+.4*mid.g)*gRk;
  float rs=smoothstep(.17,.33,slope+(rk.b-.5)*.22+smoothstep(130.,330.,p.y+(big.r-.5)*150.)*.35);
  float forest=smoothstep(40.,75.,p.y)*(1.-smoothstep(170.,250.,p.y+(big.g-.5)*120.));vec3 fc=vec3(.020,.036,.016)*(.6+.9*mid.g+.5*(fin.g-.5));
  c=mix(mix(gr,fc,forest*.92),rc,rs);r=mix(.94,.85,rs);N=mix(unpackN(t,Ng,.9*(1.-far)),unpackN(rk,Ng,1.2+1.2*hi),max(rs,hi*.8));ao=mix(ao,.4+.6*rk.b,max(rs,hi*.6));
  float sn=smoothstep(270.,390.,p.y+(big.r-.5)*120.-slope*330.+(rk.b-.5)*330.+(rk.x-.5)*120.);c=mix(c,vec3(.78,.83,.9),sn);r=mix(r,.7,sn);
  float shore=smoothstep(.1,-.9,p.y+(mid.r-.5)*.5);c=mix(c,vec3(.17,.155,.13)*(.6+.7*texture2D(tAsph,p.xz/9.).b),shore);ht=.55+(mid.r-.5)*.9;
#elif MAPID==4
  // the island: meadow, forest floor, field patchwork, beach, granite with snow on the tops, city paving
  float dry=smoothstep(.36,.68,big.g*.55+mid.r*.45);
  vec3 gr=mix(vec3(.050,.104,.019),vec3(.142,.158,.048),dry)*(.42+1.02*t.b)*(.75+.5*t.a)*(.68+.62*fin.g)*cG;
  vec3 fo=mix(vec3(.075,.05,.028),vec3(.048,.060,.02),fin.r)*(.5+.8*t.b)*cF;gr=mix(gr,fo,m*.8);r=.94;vec3 Nf=unpackN(t,Ng,.92*(1.-far));
  if(gFarm>.02){vec2 q=mat2(.92,.39,-.39,.92)*p.xz/vec2(176.,112.);q.x+=h21(vec2(floor(q.y),3.))*.9;vec2 id=floor(q),f=fract(q);float h=h21(id+2.);vec2 dr=h21(id+5.)<.5?vec2(.92,.39):vec2(-.39,.92);float rw=dot(p.xz,dr),nr=1.-smoothstep(30.,150.,dist);
    vec3 cr=h<.30?vec3(.37,.275,.105):h<.50?vec3(.070,.125,.024):h<.68?vec3(.165,.108,.066):h<.84?vec3(.235,.235,.070):gr/(.42+1.02*t.b);cr*=(.55+.75*t.b)*(.8+.4*mid.g);cr*=1.+.30*nr*sin(rw*(h<.3?9.:5.2)+fin.r*2.);cr*=1.-.35*smoothstep(.45,.2,abs(abs(mod(rw,21.)-10.5)-.9))*(1.-far*.5);
    vec2 e=min(f,1.-f)*vec2(176.,112.);float hd=smoothstep(2.6,1.2,min(e.x,e.y)+(fin.g-.5)*2.);cr=mix(cr,gr*.75,hd);float fk=smoothstep(.35,.6,gFarm)*smoothstep(3.,8.,dl);gr=mix(gr,cr,fk);}
  float cn=m*smoothstep(420.,1000.,dist);gr=mix(gr,vec3(.022,.040,.017)*(.55+1.*mid.g+.5*(fin.g-.5)),cn*.92);
  vec4 rk=rockTri(p,Ng);float hi=max(smoothstep(70.,150.,p.y),.85*smoothstep(55.,190.,dist));if(hi>.01){vec3 g0=gRk;gLay=3.;vec4 r1=rockTri(p*.085,Ng);vec3 g1=gRk;vec4 r2=rockTri(p*.019+3.,Ng);rk=mix(rk,r1*.5+r2*.5,hi*.85);gRk=mix(g0,sqrt(max(g1*gRk,0.)),hi*.85);}
  vec3 rc=mix(mix(vec3(.26,.215,.165),vec3(.40,.35,.28),rk.a),mix(vec3(.135,.131,.128),vec3(.235,.225,.212),rk.a),smoothstep(8.,60.,p.y))*(.42+.85*rk.b)*(.8+.4*mid.g)*gRk;
  float rs=smoothstep(.17,.33,slope+(rk.b-.5)*.24+(mid.g-.5)*.08+smoothstep(150.,340.,p.y+(big.r-.5)*140.)*.3);
  c=mix(gr,rc,rs);r=mix(r,.84,rs);N=mix(Nf,unpackN(rk,Ng,1.3+1.1*hi),max(rs,hi*.7));ao=mix(ao,.45+.55*rk.b,max(rs,hi*.5));
  float sn=smoothstep(255.,330.,p.y+(big.r-.5)*110.-slope*260.+(rk.b-.5)*240.);c=mix(c,vec3(.78,.83,.9),sn);r=mix(r,.7,sn);
  vec2 pk=abs(p.xz-vec2(-450.,-90.))-vec2(64.,114.);float inPk=step(max(pk.x,pk.y),0.);
  float sk=smoothstep(2.3,1.1,p.y+(mid.r-.5)*1.7+(fin.g-.5)*.5)*(1.-smoothstep(.08,.22,slope))*(1.-inPk);
  if(inPk>.5){ // the city park: a mown lawn with two gravel walks crossing it
   vec2 w=p.xz-vec2(-450.,-90.);float mw=sin((w.x*.8+w.y*.6)*1.05);vec3 lw=mix(vec3(.052,.098,.022),vec3(.088,.132,.034),mid.r*.6+fin.g*.4)*(.62+.7*t.b)*(.86+.28*t.a)*(1.+.10*smoothstep(-.3,.3,mw))*cG;c=mix(lw,lw*vec3(1.5,1.18,.8),smoothstep(.62,.80,fin.r*.5+mid.g*.5)*.6);r=.93;N=unpackN(t,Ng,.9*(1.-far));
   vec2 dn=vec2(114.,-64.)/130.7;float pd=min(abs(dot(w,dn)),abs(dot(w,vec2(dn.x,-dn.y))));pd=min(pd,abs(length(w)-22.))+(fin.r-.5)*.35;float wk=smoothstep(1.55,1.35,pd);vec4 ga=texture2D(tAsph,p.xz/1.4);c=mix(c,vec3(.33,.285,.215)*(.70+.5*ga.b)*(.85+.3*mid.r),wk);c*=1.-.35*smoothstep(.25,.0,abs(pd-1.5));N=mix(N,unpackN(ga,Ng,.5*(1.-far)),wk);}
  vec3 sand=vec3(.50,.405,.275)*(.86+.18*fin.a+.12*mid.r);float rp=sin(dot(p.xz,vec2(9.,4.))+fin.r*7.+mid.r*16.);sand*=1.+.05*rp*(1.-far);c=mix(c,sand,sk);N=normalize(mix(N,normalize(unpackN(fin,Ng,.10)+vec3(rp*.05,0.,rp*.02)*(1.-far)),sk));
  float ws=smoothstep(-.55,-1.05,p.y+(mid.g-.5)*.25);c*=mix(1.,.48,ws*max(sk,.4));r=mix(r,.22,ws*sk);if(p.y<.2&&dist<70.)gCaus+=caustic(p.xz)*smoothstep(-.35,-1.0,p.y)*.9*(1.-smoothstep(35.,70.,dist));
  ht=.55+(mid.r-.5)*.9;
  if(gUrb>.01){vec4 a=texture2D(tAsph,p.xz/2.6);float g=smoothstep(.55,.62,big.g*.5+mid.g*.5);vec3 u=mix(vec3(.10,.10,.102),vec3(.15,.145,.135),big.r)*(.72+.35*mid.r)*(.86+.28*a.w*(1.-far));vec3 lw=mix(vec3(.050,.092,.022),vec3(.10,.125,.036),mid.r)*(.55+.75*t.b)*(.8+.4*t.a)*cG;float uk=smoothstep(.3,.6,gUrb);c=mix(c,mix(u,lw,g),uk);r=mix(r,mix(.88,.92,g),uk);N=normalize(mix(N,mix(unpackN(a,Ng,.5*(1.-far)),Nf,g),uk));}
#else
  // desert: wind-rippled sand, desert pavement of small stones, banded sandstone on the slopes
  vec4 a=texture2D(tAsph,p.xz/7.);vec4 md2=texture2D(tNoise,p.xz/11.9+.7);float peb=smoothstep(.36,.66,mid.r*.3+md2.r*.35+fin.g*.35);
  vec3 sand=mix(vec3(.46,.285,.155),vec3(.56,.40,.25),big.r*.6+mid.g*.4)*(.86+.2*fin.a);float rp=sin(dot(p.xz,vec2(18.,6.))+fin.r*9.+mid.r*22.);sand*=1.+rp*.035*(1.-peb)*(1.-far);
  vec3 gv=mix(vec3(.27,.185,.12),vec3(.42,.31,.22),a.w)*(.5+.65*a.b);c=mix(sand,gv,peb*.85*(1.-far*.4))*(.80+.4*big.g);r=.93;
  N=mix(normalize(Ng+vec3(rp*.07,0.,rp*.025)*(1.-far)),unpackN(a,Ng,1.1*(1.-far)),peb);
  vec4 rk=rockTri(p,Ng);float bd=texture2D(tNoise,vec2(p.y/41.+mid.r*.05,.37)).r;vec3 rc=mix(vec3(.33,.13,.07),vec3(.55,.31,.18),smoothstep(.3,.7,bd))*(.5+.7*rk.b)*mix(vec3(1.),gRk,.85);float rs=smoothstep(.14,.32,slope+(rk.b-.5)*.2);
  c=mix(c,rc,rs);N=mix(N,unpackN(rk,Ng,1.2),rs);ao=mix(ao,.55+.45*rk.b,rs);ht=.62+(mid.r-.5)*.9;
#endif
}
// Wet and snow for anything level. pud 0..1 is how readily water stands here; tw = wheel track 0..1.
float gSnow=0.;
void groundWeather(vec3 p,float pud,float tw,float dist,inout vec3 c,inout float r,inout vec3 N,inout float m,inout float reflK,inout float reflR,inout float reflW,inout float reflS,vec3 Ng){
  
#if MAPID==4
  float flatK=smoothstep(.972,.993,Ng.y)*step(-.5,p.y),lowK=1.-smoothstep(.12,.30,p.y);
#else
  float flatK=smoothstep(.97,.995,Ng.y)*step(-.5,p.y)*step(p.y,.6),lowK=1.;
#endif

  if(uWet>.004){float w=smoothstep(0.,.6,uWet),pu=smoothstep(.0,.2,pud+uWet*.62-.62)*w*flatK;
    c*=mix(1.,.60,w);r=mix(r,.42,w*.92);
    c*=mix(1.,.70,pu);vec2 rp=vec2(0);
    if(uRain>.01&&dist<34.)rp=ripples(p.xz)*uRain*(1.-smoothstep(14.,34.,dist))*(.35+.65*pu);
    vec4 wv=texture2D(tNoise,p.xz*.7+uT*vec2(.05,.03));vec3 Np=normalize(vec3((wv.g-.5)*.012,1.,(wv.a-.5)*.012));
    N=normalize(mix(mix(N,Ng,.35*w),Np,pu)+vec3(rp.x,0.,rp.y)*.55);r=mix(r,.05,pu);reflK=max(w*.85,pu)*flatK*lowK;reflR=mix(.26,.02,pu);reflW=mix(1.1,.8,pu);reflS=mix(.42,.1,pu);
    // water in the puddle bends the light into webs on the damp ground round it
    if(dist<46.){float q=pud+uWet*.62-.62,rim=smoothstep(-.55,-.05,q)*(1.-smoothstep(.04,.24,q))+.32*pu;gCaus+=caustic(p.xz*1.35)*rim*w*flatK*(1.-smoothstep(24.,46.,dist));}}
  if(uSnow>.004){float n=texture2D(tNoise,p.xz/5.3).r*.6+texture2D(tNoise,p.xz/1.3).g*.4;float cv=uSnow*1.45-.35+(n-.5)*.9-tw*1.12;float k=smoothstep(-.12,.38,cv)*smoothstep(.55,.8,Ng.y+(n-.5)*.25),sl=smoothstep(.0,.25,uSnow)*tw*(1.-k);
    c=mix(c,vec3(.30,.31,.33),sl*.35);r=mix(r,.38,sl*.7);vec4 g=texture2D(tNoise,p.xz/.9);float f=1.-smoothstep(10.,60.,dist);vec3 Ns=normalize(Ng+vec3(g.g-.5,0.,g.a-.5)*.22*f+vec3(n-.5,0.,.5-n)*.25*f);
    c=mix(c,vec3(.80,.845,.91)*(.93+.1*g.g),k);r=mix(r,.78,k);N=normalize(mix(N,Ns,k));reflK*=1.-k;m*=1.-k;gSnow=k;
    float sp=step(.985,h21(floor(p.xz*90.)))*f;r=mix(r,.25,sp*k*.6);}
}
`;
const MAPID = { city: 0, coast: 1, alpine: 2, desert: 3, roam: 4 };
export { GROUND };
export const gu = () => ({ tTurf: W.tTurf, tRock: W.tRock, tAsph: W.tAsph, tPh: W.tPh, tPn: W.tPn, uPh: W.uPh });

// ---------- shader: the road itself ----------
function roadMaterial(map, def) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.defines = { ...m.defines, MAPID: MAPID[map] };
  const city = map === 'city', f = x => x.toFixed(3);
  return worldMat(m, 'road-' + map, {
    ground: true, refl: true, uniforms: gu(),
    vPars: 'attribute vec4 aR; attribute vec4 aC; varying vec4 vG; varying vec4 vC;', vMain: 'vG=aR;vC=aC;vS=aR.x+aC.w;',
    pars: GROUND + /* glsl */`
    varying vec4 vC;
    #define HALF ${f(def.half)}
    #define LW ${f(def.laneW)}
    float line(float x,float c,float w){float fw=max(fwidth(x),1e-4);float a=clamp((w*.5-abs(x-c))/fw+.5,0.,1.);return a*min(1.,w/fw*1.2);}
    float box2(vec2 p,vec2 b){vec2 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,q.y),0.);}
    float aa(float sd,float w){return clamp(.5-sd/max(w,1e-4),0.,1.);}
    float dash(float s,float per,float on){float x=mod(s,per)-per*.5,fw=max(fwidth(s),1e-4);return fw>per*.6?on/per:clamp((on*.5-abs(x))/fw+.5,0.,1.);}
    `,
    surf: /* glsl */`
    float s=vG.x,d=vG.y,ad=abs(d),cr=vG.z,cover=vG.w; vec2 q=vec2(d,s); vec3 Ng=N; float px=length(vec2(fwidth(d),fwidth(s)));
    vec4 big=texture2D(tNoise,q/71.),mid=texture2D(tNoise,q/14.3+.3),fin=texture2D(tNoise,q/3.7);
    vec3 c;float r,ht=.6,tw=0.,far=smoothstep(18.,110.,dist);
    if(ad<HALF+.02){
      vec4 a1=texture2D(tAsph,q/2.4),a2=texture2D(tAsph,mat2(.6,.8,-.8,.6)*q/3.3+.37),as=mix(a1,a2,smoothstep(.40,.60,mid.r));
      float ln=${city ? 'min(floor(ad/LW),1.)' : '0.'},off=ad-(ln+.5)*LW;
      tw=exp(-pow((abs(off)-.80)/.34,2.))*(.8+.4*mid.g); float ol=exp(-off*off*5.);
      float age=big.r*.6+mid.r*.4;
      c=mix(vec3(.066,.066,.069),vec3(.142,.137,.128),age)*(.62+.55*as.b)*(.80+.42*as.w); ${map === 'desert' ? 'c*=vec3(1.32,1.2,1.08);' : ''}
      r=.93-.12*as.b;N=unpackN(as,Ng,mix(1.05,.62,min(tw,1.))*(1.-far));ao*=.82+.18*as.b;
      c*=1.-.24*tw;r-=.17*tw;
      // patches: rectangles of newer, finer asphalt with a tarred edge
      vec2 pc=vec2(floor((d+HALF)/LW),floor(s/19.));float ph=h21(pc+3.1);
      if(ph<.27){vec2 pp=vec2(mod(d+HALF,LW)-LW*.5,mod(s,19.)-9.5),pb=vec2(.55+h21(pc+7.)*1.0,1.2+h21(pc+9.)*5.5);float sd=box2(pp-vec2((h21(pc+1.)-.5)*.9,0.),pb)+(fin.g-.5)*.12;float in_=aa(sd,px);
        c=mix(c,vec3(.036,.037,.040)*(.7+.5*as.b)*(1.3+1.2*h21(pc+5.)),in_*.7);r=mix(r,.86,in_);float ed=aa(abs(sd)-.022,px)*(.35+.65*mid.g);c=mix(c,vec3(.016),ed*.7);r=mix(r,.42,ed);}
      // cracks, open and tar-sealed
      vec2 cq=q+vec2(fin.r-.5,mid.g-.5)*.5;float ck=texture2D(tNoise,cq/11.).b,cm=smoothstep(.52,.68,mid.r+(big.g-.5)*.5)*(1.-far);
      float cr1=smoothstep(.035,.008,ck)*cm;c*=1.-.5*cr1;ao*=1.-.35*cr1;
      float sk=texture2D(tNoise,q/29.+.63).b,sm=smoothstep(.50,.62,big.b*.5+mid.g*.5)*(1.-smoothstep(60.,160.,dist));float tar=smoothstep(.020,.012,sk)*sm;c=mix(c,vec3(.010),tar*.9);r=mix(r,.56,tar);N=normalize(mix(N,Ng,tar*.7));
      // oil drips down the middle of the lane, rubber laid where cars brake
      float oil=ol*smoothstep(.50,.80,fin.r*.5+mid.g*.5+vC.y*.12)*.55;c*=1.-oil;r-=.3*oil;
      float skid=(smoothstep(.35,.0,abs(abs(off)-.78))*smoothstep(.45,.75,texture2D(tNoise,vec2(d*.9,s/47.)).g+vC.y*.35-.12)*vC.y+vC.x*.5*tw)*.8;skid=clamp(skid,0.,.75);c=mix(c,vec3(.017),skid);r-=.14*skid;
      // paint: solid and broken lines, worn off the tops of the stones
      float pn=0.;
      ${city ? `pn=max(pn,max(line(ad,.13,.11),line(ad,HALF-.36,.12)));pn=max(pn,line(ad,LW,.11)*mix(dash(s,12.,3.),1.,smoothstep(40.,38.,abs(cr))*step(12.,abs(cr))));
      float ac=abs(cr);if(ac<46.){
        if(ac<9.)pn=0.;
        float zb=step(ad,HALF-.7)*aa(abs(ac-9.6)-1.45,px)*clamp((.26-abs(mod(d,1.04)-.52))/max(fwidth(d),1e-4)+.5,0.,1.);pn=max(pn,zb);
        if(cr*d<0.)pn=max(pn,aa(abs(ac-12.35)-.17,px)*step(.2,ad)*step(ad,HALF-.36));
        if(cr*d<0.){vec2 ap=vec2(d>0.?-off:off,ac-20.);ap.y=-ap.y;float turn=ln<.5?-1.:1.; // lane arrows, pointing at the junction
          float ar=min(box2(ap-vec2(0.,-.6),vec2(.075,1.5)),max(abs(ap.x)*1.7+(ap.y-1.9),.9-ap.y));if(ln>.5){vec2 bp=ap-vec2(0.,-.4);ar=min(ar,box2(bp-vec2(-.3,0.),vec2(.3,.09)));ar=min(ar,max(abs(bp.y)*1.5-(bp.x+1.05),bp.x+.55));}pn=max(pn,aa(ar,px));}}`
      : `float cv=smoothstep(.0052,.0075,vC.x);pn=max(line(d,0.,.11)*(1.-cv)*dash(s,12.,4.),max(line(ad,.12,.10)*cv,line(ad,LW,.12)));`}
      float wear=smoothstep(.16,.52,.62*fin.g+.5*mid.r-.26*tw-.22*as.b+.22-skid*.4+far*.12);pn*=wear;
      c=mix(c,vec3(.66,.655,.63)*(.80+.2*fin.r)*(.9+.1*as.b),pn*.93);r=mix(r,.62,pn);N=normalize(mix(N,Ng,pn*.45));retro=pn*.25;
      ${city ? `// manholes and gutter grates
      vec2 mc=vec2(floor(s/33.),sign(d));float mh=h21(mc+1.7);if(mh<.62){vec2 mp=vec2(ad-(mh<.3?1.75:5.6)-(mh-.3)*.8,mod(s,33.)-8.-mh*14.);float ml=length(mp),mk=aa(ml-.34,px);if(ml<.6){float rg=aa(abs(ml-.325)-.018,px);vec2 gp=abs(fract(mp*9.)-.5);float gr=smoothstep(.36,.30,max(gp.x,gp.y));
        c=mix(c,vec3(.12,.115,.11)*(.55+.6*gr)*(.7+.5*fin.g),mk);c=mix(c,vec3(.012),rg*.8);r=mix(r,.46,mk);metalnessFactor=mix(metalnessFactor,.75,mk*(1.-rg));vec2 gn=fract(mp*9.)-.5;N=normalize(mix(N,Ng+vec3(gn.x,0.,gn.y)*.5*smoothstep(.2,.4,max(gp.x,gp.y))*(1.-far),mk));c*=1.-.5*exp(-pow((ml-.40)/.06,2.));retro=0.;}}
      float gx=HALF-.30-ad;if(gx<.30){float cg=smoothstep(.0,.02,.30-gx);c=mix(c,vec3(.17,.165,.155)*(.72+.4*mid.r)*(.85+.25*fin.a),cg);r=mix(r,.86,cg);float jt=line(mod(s,2.4),1.2,.012);c*=1.-.5*jt*cg;
        vec2 gp=vec2(ad-(HALF-.16),mod(s,24.)-12.);float gd=aa(box2(gp,vec2(.14,.42)),px);float bars=smoothstep(.3,.5,abs(fract(gp.y*11.)-.5)*2.);c=mix(c,mix(vec3(.10),vec3(.004),bars),gd);}` : `// broken edge and grit blown on from the verge
      float ed=ad+(fin.r-.5)*.5+(mid.g-.5)*.7;float gt=smoothstep(HALF-.55,HALF+.05,ed);vec3 gc=vec3(0),gN=Ng;float gr=1.,gh=0.,ga=1.;landMat(vWp,ad,0.,dist,gc,gr,gN,gh,ga);
      gc=mix(gc,${map === 'desert' ? 'gc' : map === 'coast' ? 'vec3(.30,.26,.20)*(.55+.6*as.b)' : 'vec3(.155,.145,.13)*(.5+.7*as.b)'},.85);c=mix(c,gc,gt);r=mix(r,.95,gt);N=normalize(mix(N,unpackN(texture2D(tAsph,q/1.3),Ng,1.1*(1.-far)),gt));tw*=1.-gt;
      ${map === 'desert' ? 'float sd=smoothstep(.70,.95,mid.r*.45+texture2D(tNoise,vec2(d/7.,s/33.)).r*.35+smoothstep(2.6,5.,ad)*.42);c=mix(c,gc,sd*.8);r=mix(r,.95,sd);retro*=1.-sd;' : ''}`}
      float low=(.56-(big.r*.45+mid.r*.55))*2.4+tw*.10-as.b*.10+smoothstep(HALF-1.1,HALF-.3,ad)*${city ? '.42' : '.12'}-.04*pn;ht=low;
    }else{
      ${city ? `float kb=ad-HALF; c=vec3(.21,.205,.195);r=.84;vec4 co=texture2D(tAsph,q/1.9);
      if(kb<.46){c*=(.70+.4*mid.r)*(.88+.2*co.b);float jt=line(mod(s,1.2),.6,.010);c*=1.-.55*jt;c*=mix(.62,1.,smoothstep(.0,.14,kb));N=unpackN(co,Ng,.25*(1.-far));c=mix(c,vec3(.025),smoothstep(.55,.8,fin.g+vC.x*30.*.0)*.35);}
      else{ // footpath: running-bond slabs, some replaced, gum and stains
        vec2 sl=vec2(kb-.46,s)/vec2(.9,.6);sl.y+=mod(floor(sl.x),2.)*.5;vec2 si=floor(sl),sf=fract(sl);float sh=h21(si);vec2 ee=min(sf,1.-sf)*vec2(.9,.6);float j=min(ee.x,ee.y),jk=smoothstep(.0,.008+px*.6,j-.003);jk=mix(jk,.96,smoothstep(.05,.25,px));
        c=mix(vec3(.205,.195,.18),vec3(.27,.26,.24),sh)*(.74+.38*mid.r)*(.9+.18*co.b);c*=mix(.42,1.,jk);c*=1.-.35*smoothstep(.66,.8,fin.r)*step(sh,.8);c*=1.-.4*smoothstep(.05,.02,length(fract(q*1.7+h21(floor(q*1.7))*.5)-.5))*step(.55,h21(floor(q*1.7)+4.));
        N=normalize(unpackN(co,Ng,.22*(1.-far))+vec3((h21(si+2.)-.5)*.012,0.,(h21(si+5.)-.5)*.012));r=.80;}
      ht=(.42-(big.r*.4+mid.r*.6))*1.6;` : `c=vec3(.2);r=.9;landMat(vWp,ad,vC.z,dist,c,r,N,ht,ao);vec4 gv=texture2D(tAsph,q/1.5);float sk=1.-smoothstep(HALF+.7,HALF+2.1,ad+(fin.r-.5)*1.5+(mid.g-.5)*1.2);
      c=mix(c,${map === 'coast' ? 'vec3(.30,.26,.20)' : map === 'alpine' ? 'vec3(.155,.145,.13)' : 'c'}*(.5+.75*gv.b)*(.85+.3*gv.w),sk*.9);N=normalize(mix(N,unpackN(gv,Ng,1.1*(1.-far)),sk));ht=(.5-(big.r*.4+mid.r*.6))*2.;`}
    }
    diffuseColor.rgb=c;roughnessFactor=r;
    groundWeather(vWp,ht*(1.-cover),tw,dist,diffuseColor.rgb,roughnessFactor,N,metalnessFactor,reflK,reflR,reflW,reflS,Ng);
    ao=mix(ao,1.,gSnow*.8);if(cover>.001){diffuseColor.rgb=mix(diffuseColor.rgb,c,cover);roughnessFactor=mix(roughnessFactor,r,cover);reflK*=1.-cover;ao*=1.-.96*cover;extra+=vec3(1.,.80,.55)*cover*(.36+.12*cos(s*1.0472))*(.7+.3*smoothstep(8.,3.,ad));}
    ${city ? 'ao*=mix(.62,1.,smoothstep(26.,60.,ad)*0.+.55);' : ''}
    `,
  });
}
function landMaterial(map) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }); m.defines = { ...m.defines, MAPID: MAPID[map] };
  return worldMat(m, 'land-' + map, {
    ground: true, refl: true, clampFar: true, uniforms: gu(), vPars: 'attribute vec4 aT; varying vec4 vG;', vMain: 'vG=aT;vS=aT.z;', pars: GROUND,
    surf: `vec3 c=vec3(.2),Ng=N;float r=.9,ht=.5;landMat(vWp,abs(vG.x),vG.y,dist,c,r,N,ht,ao);diffuseColor.rgb=c;roughnessFactor=r;groundWeather(vWp,(.45-ht)*1.4,0.,dist,diffuseColor.rgb,roughnessFactor,N,metalnessFactor,reflK,reflR,reflW,reflS,Ng);${map === 'city' ? 'ao*=.8;' : ''}`,
  });
}

// ---------- geometry ----------
const mesh = (pos, nor, idx, extra) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); for (const k in extra) g.setAttribute(k, new THREE.Float32BufferAttribute(extra[k][0], extra[k][1])); g.setIndex(idx); g.computeBoundingSphere(); return g; };

// Stations along the lap: every 5 m on the straights, down to 1.6 m in hairpins, always including the chunk ends.
export function stations(track, a, b, fine = 1) {
  const o = [a]; let s = a; while (s < b - .01) { let k = Math.max(Math.abs(track.at(s).curve), Math.abs(track.at(s + 3).curve)); let st = clamp(Math.sqrt(8 * .02 / Math.max(k, .0008)), 1.6, 5) * fine; s = b - s < st * 1.4 ? b : s + st; o.push(s); } return o;
}

export function buildRoad(map, def, track, H, group, info) {
  const mat = roadMaterial(map, def), chunk = 220, n = Math.round(track.length / chunk), out = [];
  const half = def.half, city = map === 'city', e = .02;
  // cross-section: lateral offset, height, normal tilt. Kerbs are rounded; outside the barrier the ribbon follows the land.
  const inner = city ? [[0, 0], [half - .5, 0], [half - .04, -.012], [half + .05, .02], [half + .09, .095], [half + .16, .128], [half + .30, .135], [half + 1.2, .135], [half + 5.6, .135]]
    : [[0, 0], [half * .5, 0], [half - .1, 0], [half + 1, 0], [def.wall + .4, 0], [def.wall + 1.4, 0]];
  const outer = map === 'coast' ? [2.6, 3.4, 4.3, 5.3, 6.5, 8, 9.8].map(v => def.wall + v).concat(20, 25.4) : [def.wall + 2.6, def.wall + 4.2, def.wall + 6.4, def.wall + 9, 20], fine = map === 'coast' ? .6 : 1;
  const lat = []; for (const sd of [-1, 1]) { const q = [...inner.map(p => [p[0] * sd, p[1], 0]), ...outer.map(o => [o * sd, city ? .135 : 0, 1]), [(map === 'coast' ? 25.8 : 20.4) * sd, -.7, 2]]; if (sd < 0) q.reverse().pop(); lat.push(...q); }
  for (let c = 0; c < n; c++) {
    const S = stations(track, c * track.length / n, (c + 1) * track.length / n, fine), pos = [], nor = [], idx = [], R = [], C = [], m = lat.length;
    for (const s of S) {
      const p = track.at(s), x = p.x, z = p.z, tx = p.tx, tz = p.tz, cv = p.curve; let br = 0; for (let k = 10; k < 110; k += 12) br = Math.max(br, Math.abs(track.at(s + k).curve)); br = clamp((br - Math.abs(cv)) * 60 - .3, 0, 1);
      const water = info.quay(s), lim = Math.abs(cv) > .02 ? .93 / Math.abs(cv) : 99, fold = o => o * cv > 0 && Math.abs(o) > lim ? Math.sign(o) * lim : o, ys = lat.map(([o0, y, k]) => { const o = fold(o0), lx = x + tz * o, lz = z - tx * o; if (water && o < -15.6) return k === 2 ? -4 : .135; return k ? (k === 2 ? H(lx, lz, s, o) - .8 : Math.max(H(lx, lz, s, o) + .035, city ? .135 : -99)) : y; });
      lat.forEach(([o0], i) => {
        const o = fold(o0), oo = water && o < -15.6 ? -15.6 : o; pos.push(x + tz * oo, ys[i], z - tx * oo);
        const a = Math.max(0, i - 1), b = Math.min(m - 1, i + 1); let dy = (ys[b] - ys[a]) / ((lat[b][0] - lat[a][0]) || 1); if (Math.abs(o) < half - .2 || (city && Math.abs(o) > half + .25) || lat[i][2] === 2) dy = lat[i][2] === 2 ? 0 : city ? 0 : dy; const l = 1 / Math.hypot(1, dy); nor.push(-dy * tz * l, l, dy * tx * l);
        R.push(s, o, info.cross(s), info.cover(s)); C.push(Math.abs(cv), br, info.mask(x + tz * o, z - tx * o), 0);
      });
    }
    for (let i = 0; i < S.length - 1; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + 1, c2 = a + m, d = c2 + 1; idx.push(a, c2, b, b, c2, d); }
    const g = mesh(pos, nor, idx, { aR: [R, 4], aC: [C, 4] }), o = new THREE.Mesh(g, mat); o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o); out.push(o);
  }
  return out;
}

export function buildTerrain(map, def, track, H, group, info) {
  const mat = landMaterial(map), B = track.bounds; if (relief && (map === 'alpine' || map === 'desert')) shadeLand(mat, heightTexture(relief.h, relief.n), relief.x0, relief.z0, relief.cell * (relief.n - 1), relief.n); const cx = (B.minX + B.maxX) / 2, cz = (B.minZ + B.maxZ) / 2, L = track.length, list = [], water = [];
  const X = track.X, Z = track.Z, N = track.N, MIN = map === 'coast' ? 128 : 256, lowD = MIN > 128 ? 10.5 : 19, far = map === 'city' ? 2048 : 4096;
  const q = { s: 0, d: 0 }, find = (x, z) => { const p = track.near(x, z); q.s = p.s; q.d = p.d; return q; };
  const distTo = (x, z) => { let b = 1e18; for (let i = 0; i < N; i += 24) { const a = X[i] - x, c = Z[i] - z, e = a * a + c * c; if (e < b) b = e; } return Math.sqrt(b); };
  const ground = (x, z) => { const p = find(x, z), a = Math.abs(p.d); let y = H(x, z, p.s, p.d); if (a < lowD) y = Math.min(y, 0) - .75; else if (a < 19) y -= .12; return y; };
  const tile = (x0, z0, size) => {
    const n = map === 'city' && z0 > -420 && distTo(x0 + size / 2, z0 + size / 2) > size * .71 + 24 ? 4 : size <= MIN ? 32 : size >= 512 && relief && map !== 'roam' ? 84 : map === 'alpine' && size >= 512 ? 48 : 28, st = size / n, M = n + 3, ys = new Float32Array(M * M), ds = new Float32Array(M * M), ss = new Float32Array(M * M); let s0 = null, lowest = 1e9, highest = -1e9;
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const x = x0 + (i - 1) * st, z = z0 + (j - 1) * st, k = j * M + i; ys[k] = ground(x, z); let s = q.s; if (s0 === null) s0 = s; if (s - s0 > L / 2) s -= L; else if (s - s0 < -L / 2) s += L; ss[k] = s; ds[k] = q.d; lowest = Math.min(lowest, ys[k]); highest = Math.max(highest, ys[k]); }
    if (def.water != null && lowest < def.water + .3) water.push([x0, z0, size, n, ys, M]);
    if (highest < (def.water ?? -99) - 2.4) return;
    const pos = [], nor = [], T = [], idx = [], vid = (i, j) => j * (n + 1) + i;
    for (let j = 1; j <= n + 1; j++) for (let i = 1; i <= n + 1; i++) { const k = j * M + i, x = x0 + (i - 1) * st, z = z0 + (j - 1) * st; pos.push(x, ys[k], z); const nx = ys[k - 1] - ys[k + 1], nz = ys[k - M] - ys[k + M], ny = 2 * st, l = Math.hypot(nx, ny, nz); nor.push(nx / l, ny / l, nz / l); T.push(ds[k], info.mask(x, z), ss[k], 0); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = vid(i, j), b = a + 1, c = vid(i, j + 1), d = c + 1; if ((i + j) & 1) idx.push(a, c, b, b, c, d); else idx.push(a, d, b, a, c, d); }
    const edge = (f) => { const base = pos.length / 3; for (let i = 0; i <= n; i++) { const v = f(i); pos.push(pos[v * 3], pos[v * 3 + 1] - st * .35 - .5, pos[v * 3 + 2]); nor.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); T.push(T[v * 4], T[v * 4 + 1], T[v * 4 + 2], 0); } for (let i = 0; i < n; i++) { const a = f(i), b = f(i + 1), c = base + i, d = c + 1; idx.push(a, c, b, b, c, d, a, b, c, b, d, c); } };
    if (map !== 'city') { edge(i => vid(i, 0)); edge(i => vid(i, n)); edge(i => vid(0, i)); edge(i => vid(n, i)); }
    const o = new THREE.Mesh(mesh(pos, nor, idx, { aT: [T, 4] }), mat); o.receiveShadow = size <= MIN; o.matrixAutoUpdate = false; group.add(o); list.push(o);
  };
  const split = (x0, z0, size) => { const d = Math.max(0, distTo(x0 + size / 2, z0 + size / 2) - size * .7); if (size > MIN && d < size * (map === 'city' ? .02 : size > 512 ? .4 : .2)) { const h = size / 2; split(x0, z0, h); split(x0 + h, z0, h); split(x0, z0 + h, h); split(x0 + h, z0 + h, h); } else tile(x0, z0, size); };
  split(cx - far / 2 * 1, cz - far / 2, far); 
  return { list, water };
}

export function buildWater(map, def, water, group, cx, cz) {
  if (!water.length) return null;
  const mat = new THREE.MeshStandardMaterial({ roughness: .06, metalness: 0 }), coast = map === 'coast';
  worldMat(mat, 'water-' + map, {
    refl: true, clampFar: true, ground: true, uniforms: { tWater: W.tWater }, vPars: 'attribute float aD; varying float vD;', vMain: `vD=aD;${coast ? 'float sw=smoothstep(.5,5.,aD);transformed.y+=(sin(position.x*.11+position.z*.05+uT*1.1)*.22+sin(position.x*.04-position.z*.13+uT*.8)*.26)*sw;' : ''}`,
    pars: 'uniform sampler2D tWater; varying float vD;',
    surf: /* glsl */`
    vec2 p=vWp.xz;float k=${coast ? '1.' : map === 'alpine' ? '.34' : '.5'};vec2 wd=normalize(uWind+1e-3);float t=uT,fd=smoothstep(30.,700.,dist);
    vec4 a=texture2D(tWater,p/${coast ? '19.' : '11.'}+wd*t*.021),b=texture2D(tWater,mat2(.8,.6,-.6,.8)*p/${coast ? '47.' : '27.'}-wd.yx*t*.013),e=texture2D(tWater,p/5.1+wd.yx*t*.05),f=texture2D(tWater,p/211.+wd*t*.003);
    vec2 n=((a.xy-.5)*.9+(b.xy-.5)*1.1+(e.xy-.5)*.6*(1.-fd)+(f.xy-.5)*.9)*k;n*=mix(1.,.5,fd);if(uRain>.01&&dist<30.)n+=ripples(p)*uRain*.35;
    N=normalize(vec3(n.x,1.,n.y));
    vec3 deep=${coast ? 'vec3(.004,.030,.046)' : map === 'alpine' ? 'vec3(.004,.030,.032)' : 'vec3(.006,.020,.024)'},shal=${coast ? 'vec3(.035,.20,.19)' : 'vec3(.05,.085,.06)'};float dp=max(vD,0.);
    diffuseColor.rgb=mix(shal,deep,1.-exp(-dp*${coast ? '.42' : '.8'}));float sc=max(a.z+b.z-1.05,0.);diffuseColor.rgb+=shal*sc*.5*k;
    float foam=0.;${coast ? `float wv=sin(dp*2.6-t*1.0+b.z*3.)*.5+.5;foam=smoothstep(1.5,.0,dp)*smoothstep(.35,.75,a.w*.6+wv*.6)+smoothstep(.42,.0,dp)*.8;foam+=smoothstep(.80,.94,b.z*.6+f.z*.55)*smoothstep(.35,.7,a.w)*.7*(1.-fd*.6);foam=clamp(foam,0.,1.);` : 'foam=smoothstep(.35,.0,dp)*.35*a.w;'}
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.83,.85),foam);roughnessFactor=mix(.05+.10*fd,.9,foam);reflK=(1.-foam)*.95;reflR=.05+.06*fd;reflW=${coast ? '9.' : '5.'}*min(1.,dist/60.);reflS=.6;`,
  });
  const pos = [], nor = [], D = [], idx = [];
  for (const [x0, z0, size, n, ys, M] of water) { const base = pos.length / 3, st = size / n, k = n < 8 ? 1 : size >= 512 ? 4 : 1, m = n / k; for (let j = 0; j <= m; j++) for (let i = 0; i <= m; i++) { const y = ys[(j * k + 1) * M + i * k + 1]; pos.push(x0 + i * k * st, def.water, z0 + j * k * st); nor.push(0, 1, 0); D.push(def.water - y); } for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const a = base + j * (m + 1) + i, b = a + 1, c = a + m + 1, d = c + 1; idx.push(a, c, b, b, c, d); } }
  if (coast || map === 'city') { // carry on to the horizon
    const R0 = map === 'city' ? 1024 : 2048, r1 = coast ? 14000 : 0; if (r1) { const base = pos.length / 3; for (const r of [R0, r1]) for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(cx + x * r, def.water, cz + z * r); nor.push(0, 1, 0); D.push(20); } for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; idx.push(base + i, base + j, base + 4 + i, base + j, base + 4 + j, base + 4 + i, base + i, base + 4 + i, base + j, base + j, base + 4 + i, base + 4 + j); } }
  }
  const o = new THREE.Mesh(mesh(pos, nor, idx, { aD: [D, 1] }), mat); o.frustumCulled = false; o.receiveShadow = false; o.matrixAutoUpdate = false; group.add(o); return o;
}

// ---------- barriers: profiles swept along the lap ----------
// A profile is a list of [offset outwards, height]; smooth normals along it, so beams and copings read as rounded.
const arc = (cx, cy, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
const tube = (y, r, o = 0, n = 7) => arc(o, y, r, Math.PI, -Math.PI, n);
export const PROFILES = {
  jersey: { kind: 1, loops: [[[0, 0], [.0, .07], [.10, .30], [.16, .36], [.19, .74], [.205, .79], [.23, .81], [.31, .81], [.335, .79], [.35, .74], [.38, .36], [.44, .30], [.54, .07], [.54, 0]]] },
  armco: { kind: 2, loops: [[[.05, .43], [.02, .445], [.0, .47], [.0, .51], [.06, .55], [.075, .58], [.06, .61], [.0, .65], [.0, .69], [.02, .715], [.05, .73], [.056, .71], [.02, .68], [.02, .655], [.08, .61], [.095, .58], [.08, .55], [.02, .505], [.02, .48], [.056, .45], [.05, .43]]] },
  parapet: { kind: 3, loops: [[[.0, 0], [.02, .55], [.0, .60], [-.05, .62], [-.065, .66], [-.05, .72], [.02, .755], [.2, .765], [.42, .755], [.49, .72], [.505, .66], [.49, .62], [.44, .60], [.42, .55], [.44, -1.2]]] },
  pipe: { kind: 2, loops: [tube(.42, .035, .05), tube(.80, .042, .05)] },
  rail: { kind: 4, loops: [tube(1.02, .034, .06), tube(.24, .022, .06, 6)] },
  board: { kind: 5, loops: [[[0, .0], [.0, .92], [.02, .95], [.06, .95], [.08, .92], [.08, 0]]] },
};
export function barrierMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: .8, metalness: 0, side: THREE.DoubleSide });
  return worldMat(m, 'barrier', { vPars: 'attribute vec4 aB; attribute float aY; varying vec4 vB; varying float vBy;', vMain: 'vB=aB;vS=aB.x;vBy=aY;', uniforms: { tRock: W.tRock, tAsph: W.tAsph, tSigns: W.tSigns }, pars: 'varying vec4 vB; varying float vBy; uniform sampler2D tRock,tAsph,tSigns;\n#define uBore 28.6\n' + WEATHER,
    surf: /* glsl */`float bY=vWp.y-vBy;if(dot(N,V)<0.)N=-N;vec2 q=vec2(vB.x,vB.y);vec4 n1=texture2D(tNoise,q/vec2(9.,3.)),n2=texture2D(tNoise,q/2.1);vec3 c;float r=.8;float k=vB.z;
    if(k<1.5){vec4 a=texture2D(tAsph,q/2.);c=vec3(.33,.325,.31)*(.62+.5*n1.r)*(.9+.15*a.b);c*=1.-.45*smoothstep(.5,.9,n1.g)*smoothstep(.7,.1,bY);c*=mix(.45,1.,smoothstep(0.,.18,bY));float j=abs(mod(vB.x,4.)-2.);c*=1.-.75*smoothstep(.022,.010,j);c=mix(c,vec3(.02),smoothstep(.62,.72,n2.g)*smoothstep(.45,.25,abs(bY-.42))*.5);r=.86;if(vB.w>.5){float st=step(.5,fract(vB.x/2.4+bY*.35));c=mix(c,mix(vec3(.62,.60,.57),vec3(.50,.035,.025),st)*(.7+.4*n1.r),smoothstep(.32,.36,bY)*.92);retro=.12;}}
    else if(k<2.5){c=mix(vec3(.50,.52,.53),vec3(.36,.37,.37),n1.r)*(.85+.25*n2.g);metalnessFactor=.72;r=.42+.22*n2.r;float ru=smoothstep(.66,.80,n1.g*.6+n2.r*.45);c=mix(c,vec3(.16,.065,.028),ru*.75);metalnessFactor*=1.-ru;r=mix(r,.9,ru);float j=abs(mod(vB.x,4.)-2.);c*=1.-.6*smoothstep(.012,.004,j);retro=.05;}
    else if(k<3.5){vec2 b=vec2(vB.x/.62,bY/.21);float row=floor(b.y);b.x+=h21(vec2(row,3.))*7.;b.x+=sin(b.x*1.7)*.18;vec2 f=fract(b),id=floor(b);float e=min(min(f.x,1.-f.x)*.62,min(f.y,1.-f.y)*.21);vec4 a=texture2D(tRock,q/3.+h21(id));float cap=step(.605,bY);if(cap>.5){e=min(fract(vB.x/1.1),1.-fract(vB.x/1.1))*1.1;id=vec2(floor(vB.x/1.1),99.);}float jn=smoothstep(.004,.018,e+(n2.g-.5)*.012);
      c=mix(vec3(.34,.29,.22),vec3(.46,.42,.35),h21(id))*(.6+.55*a.b)*(.8+.3*n1.r);c*=mix(.5,1.,jn);N=normalize(N+vec3(0.,(a.y-.5),0.)*.4+cross(N,vec3(0,1,0))*(a.x-.5)*.4);r=.9;}
    else if(k<4.5){c=vec3(.045,.05,.055)*(.8+.4*n1.r);metalnessFactor=.6;r=.38;}
    else if(k>5.5&&k<6.5){vec2 t=vec2(vB.x/.6,bY/.3);vec2 f=abs(fract(t)-.5),id=floor(t);float tl=smoothstep(3.45,3.38,bY),j=smoothstep(.5,.47,f.x)*smoothstep(.5,.45,f.y);c=mix(vec3(.24,.235,.225)*(.6+.5*n1.r),mix(vec3(.55,.55,.52),vec3(.62,.61,.57),h21(id))*mix(.55,1.,j)*(.75+.35*n1.r),tl);c=mix(c,vec3(.05,.16,.20),step(1.0,bY)*step(bY,1.3)*.9);c*=1.-.5*smoothstep(.55,.85,n1.g)*smoothstep(3.4,.2,bY);r=mix(.9,.28,tl);
      float lat=abs(vB.y-uBore*.5);float lampS=smoothstep(.36,.33,abs(lat-3.1))*smoothstep(1.75,1.70,abs(mod(vB.x,6.)-3.))*step(5.,bY);totalEmissiveRadiance+=vec3(1.,.80,.52)*lampS*7.;extra+=vec3(1.,.80,.55)*(.30+.16*cos(vB.x*1.0472))*smoothstep(6.4,2.5,bY);}
    else if(k>6.5){vec4 a=texture2D(tAsph,q/2.);c=vec3(.36,.345,.32)*(.6+.5*n1.r)*(.9+.15*a.b);float rib=smoothstep(.42,.5,abs(fract((vB.x)/1.5)-.5))*step(bY,6.6);c*=1.-.45*rib;c*=1.-.4*smoothstep(.45,.85,texture2D(tNoise,vec2(vB.x/2.3,bY/21.)).g);if(N.y>.8)c=mix(vec3(.05,.085,.02),vec3(.10,.12,.035),n1.r)*(.6+.8*a.b);r=.9;}
    else{float pn=vB.x/6.;c=vec3(.05,.16,.32);vec2 u=vec2(fract(pn),clamp(bY/.95,0.,1.));float id=floor(mod(floor(pn)*5.,8.));c=texture2D(tSigns,vec2((mod(id,4.)+u.x)/4.,1.-(floor(id/4.)+1.-u.y)/8.)).rgb*.85;c*=.8+.25*n1.r;r=.55;retro=.1;}
    diffuseColor.rgb=c;roughnessFactor=r;weather(diffuseColor.rgb,roughnessFactor,metalnessFactor,N,vWp,.5);ao*=mix(.55,1.,smoothstep(0.,.5,bY));if(vB.w<-.5){extra+=vec3(1.,.8,.55)*.22;ao*=.06;}` });
}
export function sweep(track, prof, sd, d, S, out, flag = 0) { // sd: side sign; d: lateral distance of the profile's zero
  for (const lp of prof.loops) {
    const m = lp.length, base = out.pos.length / 3; let len = [0]; for (let i = 1; i < m; i++) len.push(len[i - 1] + Math.hypot(lp[i][0] - lp[i - 1][0], lp[i][1] - lp[i - 1][1]));
    const closed = Math.hypot(lp[0][0] - lp[m - 1][0], lp[0][1] - lp[m - 1][1]) < 1e-3, nn = lp.map((_, i) => { const a = lp[i === 0 ? (closed ? m - 2 : 0) : i - 1], b = lp[i === m - 1 ? (closed ? 1 : m - 1) : i + 1], ox = b[0] - a[0], oy = b[1] - a[1], l = Math.hypot(ox, oy) || 1; return [-oy / l, ox / l]; });
    for (const s of S) { const p = track.at(s); for (let i = 0; i < m; i++) { const o = (d + lp[i][0]) * sd, no = nn[i][0] * sd; out.pos.push(p.x + p.tz * o, lp[i][1] + (p.y || 0), p.z - p.tx * o); out.Y?.push(p.y || 0); out.nor.push(p.tz * no, nn[i][1], -p.tx * no); out.B.push(s, len[i], prof.kind, flag); } }
    for (let j = 0; j < S.length - 1; j++) for (let i = 0; i < m - 1; i++) { const a = base + j * m + i, b = a + 1, c = a + m, e = c + 1; sd > 0 ? out.idx.push(a, b, c, b, e, c) : out.idx.push(a, c, b, b, c, e); }
    if (m > 8 && prof.kind !== 2 && prof.kind < 6) for (const [j, f] of [[0, 1], [S.length - 1, -1]]) { const k = base + j * m, p = track.at(S[j]), b2 = out.pos.length / 3; for (let i = 0; i < m; i++) { out.pos.push(out.pos[(k + i) * 3], out.pos[(k + i) * 3 + 1], out.pos[(k + i) * 3 + 2]); out.nor.push(-p.tx * f, 0, -p.tz * f); out.B.push(S[j], len[i], prof.kind, flag); out.Y?.push(out.Y[k + i]); } for (let i = 1; i < m - 1; i++) out.idx.push(b2, b2 + i, b2 + i + 1); }
  }
}
export function finishSweep(out, mat, group) { if (!out.pos.length) return null; const o = new THREE.Mesh(mesh(out.pos, out.nor, out.idx, out.Y ? { aB: [out.B, 4], aY: [out.Y, 1] } : { aB: [out.B, 4] }), mat); o.castShadow = o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o); return o; }
export { mesh };
