// The camera: turns the linear HDR scene into the final picture. Two full-resolution passes only:
//   scene (HDR, MSAA, depth) -> [half res: occlusion + light shafts, 2 blurs] -> [bloom chain] -> [1 px exposure]
//   -> composite (motion blur, occlusion, shafts, bloom, exposure, grade, ACES) -> output (edge AA, sharpen, fringe, grain)
// A pass that is switched off is not drawn at all.
import * as THREE from 'three';
import { U, clamp } from './shared.js';

const VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const HEAD = 'precision highp float;precision highp sampler2D;varying vec2 vUv;float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}\n';

/* half resolution: r = ambient occlusion, g = view depth, b = sun shafts, a = headlamp beams in the haze */
const HALF = HEAD + /* glsl */`#include <packing>
uniform sampler2D tD,tH,tS;uniform vec2 uTan,uNF,uPx;uniform mat4 uInv,uSM;uniform vec3 uCam,uSunD,uCarPos,uCarFwd;uniform vec4 uSunS;uniform vec3 uVol;uniform float uHead,uJit,uHasS;
float vz(float d){return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x));}
vec3 vp(vec2 u){u=(floor(u/uPx+.25)+.5)*uPx;float z=vz(texture2D(tD,u).r);return vec3((u*2.-1.)*uTan*z,-z);}
float shade(vec2 u){return unpackRGBAToDepth(texture2D(tS,u));}
void main(){vec3 c=vp(vUv);float z=-c.z;float n0=ign(gl_FragCoord.xy+uJit*5.588);
 float ao=1.;
#ifdef AO
 if(z<90.){vec3 l=vp(vUv-vec2(uPx.x,0.)),r=vp(vUv+vec2(uPx.x,0.)),d=vp(vUv-vec2(0.,uPx.y)),u=vp(vUv+vec2(0.,uPx.y));
  vec3 dx=abs(l.z-c.z)<abs(r.z-c.z)?c-l:r-c,dy=abs(d.z-c.z)<abs(u.z-c.z)?c-d:u-c;vec3 n=normalize(cross(dx,dy));
  float R=clamp(z*.12,.22,1.1),sr=min(R/(z*2.*uTan.y),.16),occ=0.;float a=n0*6.2831853,asp=uTan.y/uTan.x;
  for(int i=0;i<11;i++){float f=(float(i)+.6)/11.;float t=a+float(i)*2.39996;vec2 o=vec2(cos(t)*asp,sin(t))*sr*f*sqrt(f)*1.05;vec3 v=vp(vUv+o)-c;float d2=dot(v,v),q=max(0.,1.-d2/(R*R));
   occ+=max(0.,dot(v,n)-.004-z*.0011)*q*q/(d2+.0025*R)*R;}
  ao=clamp(1.-occ*.235,0.,1.);ao=mix(ao*ao*.35+ao*.65,1.,smoothstep(45.,90.,z));}
#endif
 float sh=0.,hl=0.;
#ifdef VOL
 vec3 ray=vec3((vUv*2.-1.)*uTan,-1.);float rl=length(ray);vec3 rd=normalize((uInv*vec4(ray,0.)).xyz);float D=min(z*rl,58.);
 if(uVol.x>0.){float st=D/12.,t=st*n0,lit=0.,bm=0.,tr=1.;
  for(int i=0;i<12;i++){vec3 p=uCam+rd*t;float s=1.;
   if(uHasS>.5&&uVol.y>0.){vec4 q=uSM*vec4(p,1.);if(all(lessThan(abs(q.xyz-.5),vec3(.495))))s=step(q.z-.0004,shade(q.xy));}
   lit+=s*tr;if(uHead>0.){vec3 r=p-uCarPos-uCarFwd*2.-vec3(0.,.62,0.);float m=length(r),co=dot(r,uCarFwd)/max(m,.01);bm+=tr*smoothstep(.93,.995,co)/(1.2+m*m*.05);}
   tr*=exp(-st*uVol.x*.6);t+=st;}
  float c0=dot(rd,uSunD),g=.72,ph=(1.-g*g)/pow(1.+g*g-2.*g*c0,1.5);
  sh=lit*st*uVol.x*uVol.y*(ph*.16+.05);hl=bm*st*uVol.x*uHead;}
 if(uSunS.z>0.){vec2 q=uSunS.xy-vUv;float len=length(q*vec2(uTan.x/uTan.y,1.));vec2 s=q*min(1.,.85/max(len,.001))/15.;vec2 p=vUv+s*n0;float a=0.,w=1.,W=0.;
  for(int i=0;i<15;i++){vec2 k=step(vec2(0.),p)*step(p,vec2(1.));if(k.x*k.y>.5){float sk=step(.999995,texture2D(tD,p).r);a+=w*sk*min(lum(texture2D(tH,p).rgb),3.);}W+=w;w*=.93;p+=s;}
  sh+=a/W*exp(-len*1.9)*uSunS.z;}
#endif
 gl_FragColor=vec4(ao,min(z,6e4),min(sh,20.),min(hl,20.));}`;
const BLUR = HEAD + /* glsl */`uniform sampler2D tA;uniform vec2 uDir;void main(){vec4 c=texture2D(tA,vUv);vec3 s=c.rba*.22;float w=.22,zs=1./(.04+c.g*.02);vec2 wv=vec2(.22);vec2 sv=c.ba*.22;
 for(int i=1;i<4;i++){float f=i==1?.19:i==2?.13:.07;for(int k=0;k<2;k++){vec4 t=texture2D(tA,vUv+uDir*(float(i)*1.0)*(k==0?1.:-1.));float g=f*exp(-abs(t.g-c.g)*zs);s.x+=t.r*g;w+=g;float g2=f*mix(.35,1.,exp(-abs(t.g-c.g)*zs*.2));sv+=t.ba*g2;wv+=g2;}}
 gl_FragColor=vec4(s.x/w,c.g,sv/wv);}`;

/* bloom: 13-tap down, 9-tap tent up */
const DOWN = HEAD + /* glsl */`uniform sampler2D tA;uniform vec2 uPx;uniform float uFirst;varying float vE;
vec3 T(vec2 o){return clamp(texture2D(tA,vUv+o*uPx).rgb,vec3(0.),vec3(60.));}
vec3 knee(vec3 c){float l=max(c.r,max(c.g,c.b))*vE,k=.55,t=1.05,s=clamp(l-t+k,0.,2.*k);s=s*s/(4.*k+1e-4);return c*max(s,l-t)/max(l,1e-4);}
void main(){vec3 a=T(vec2(-2,-2)),b=T(vec2(0,-2)),c=T(vec2(2,-2)),d=T(vec2(-2,0)),e=T(vec2(0)),f=T(vec2(2,0)),g=T(vec2(-2,2)),h=T(vec2(0,2)),i=T(vec2(2,2)),j=T(vec2(-1,-1)),k=T(vec2(1,-1)),l=T(vec2(-1,1)),m=T(vec2(1,1));
 vec3 A=(j+k+l+m)*.25,B=(a+b+d+e)*.25,C=(b+c+e+f)*.25,D=(d+e+g+h)*.25,E=(e+f+h+i)*.25;vec3 o;
 if(uFirst>.5){vec4 w=vec4(.125);float q=1./(1.+lum(A)*vE*.5)*.5;w=w/(1.+vec4(lum(B),lum(C),lum(D),lum(E))*vE*.5);o=(A*q+B*w.x+C*w.y+D*w.z+E*w.w)/(q+w.x+w.y+w.z+w.w);o=knee(o);}
 else o=A*.5+(B+C+D+E)*.125;gl_FragColor=vec4(o,1.);}`;
const UPS = HEAD + /* glsl */`uniform sampler2D tA;uniform vec2 uPx;uniform float uK;void main(){vec3 s=texture2D(tA,vUv).rgb*4.;
 s+=2.*(texture2D(tA,vUv+vec2(uPx.x,0.)).rgb+texture2D(tA,vUv-vec2(uPx.x,0.)).rgb+texture2D(tA,vUv+vec2(0.,uPx.y)).rgb+texture2D(tA,vUv-vec2(0.,uPx.y)).rgb);
 s+=texture2D(tA,vUv+uPx).rgb+texture2D(tA,vUv-uPx).rgb+texture2D(tA,vUv+vec2(uPx.x,-uPx.y)).rgb+texture2D(tA,vUv+vec2(-uPx.x,uPx.y)).rgb;gl_FragColor=vec4(s*(uK/16.),1.);}`;

/* exposure: one pixel, 72 taps of the frame, centre-weighted, own car ignored, eased over time */
const EXPO = HEAD + /* glsl */`uniform sampler2D tH,tP;uniform float uDt,uJit;void main(){float s=0.,w=0.;for(int y=0;y<6;y++)for(int x=0;x<12;x++){vec2 u=(vec2(float(x),float(y))+vec2(fract(uJit*.754878),fract(uJit*.56984)))/vec2(12.,6.);vec4 c=texture2D(tH,u);
  float k=(.25+exp(-dot(u-vec2(.5,.45),u-vec2(.5,.45))*5.))*mix(.04,1.,clamp(c.a,0.,1.));s+=k*log2(clamp(lum(c.rgb),.0015,6.));w+=k;}
 float l=exp2(s/w),e=clamp(1.5*pow(.34/l,.56),.52,3.5),p=texture2D(tP,vec2(.5)).r;if(!(p>.01&&p<50.)||uDt<=0.)p=e;float k=1.-exp(-uDt*(e<p?2.6:1.1));gl_FragColor=vec4(mix(p,e,k),l,0.,1.);}`;

const COMP_VS = 'varying vec2 vUv;varying float vE;uniform sampler2D tE;uniform float uBias;void main(){vUv=uv;vE=clamp(texture2D(tE,vec2(.5)).r,.05,20.)*uBias;gl_Position=vec4(position.xy,0.,1.);}';
const COMP = HEAD + /* glsl */`varying float vE;uniform sampler2D tH,tD,tA,tB,tS;uniform mat4 uRe;uniform vec2 uPxH,uNF,uAsp;uniform float uShut,uBloom,uLens,uNitro,uTime,uVig,uSat,uCon;uniform vec3 uShaft,uBeam,uGain,uShad,uHigh;uniform float uMono,uStreak;
// Full ACES RRT + ODT (Stephen Hill's fit)
vec3 aces(vec3 c){c=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*c;vec3 a=c*(c+.0245786)-.000090537,b=c*(.983729*c+.4329510)+.238081;
 return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*(a/b),0.,1.);}
vec3 enc(vec3 c){return mix(c*12.92,1.055*pow(max(c,vec3(.0031308)),vec3(1./2.4))-.055,step(vec3(.0031308),c));}
float hh(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
// water on the lens: beads that sit and dry, and a few that run down
vec3 drops(vec2 u,float am){vec2 a=u*uAsp;vec3 r=vec3(0.);
 for(int k=0;k<2;k++){float s=k==0?6.:15.;vec2 g=a*s+float(k)*7.3,i=floor(g),f=fract(g)-.5;float n=hh(i),t=uTime*(.12+n*.16)+n*9.,cy=floor(t);t=fract(t);float m=hh(i+cy*3.1);
  if(m<am*(k==0?.11:.07)){vec2 c=(vec2(hh(i+cy),hh(i.yx+cy+4.))-.5)*.5;float R=(k==0?.2:.2)*(.45+.55*fract(m*177.))*smoothstep(1.,.7,t)*smoothstep(0.,.03,t);vec2 q=(f-c)*vec2(1.,.86);float x=length(q)/max(R,.005);if(x<1.){float e=1.-x*x;r+=vec3(-q/R*e*(k==0?.022:.013),e*.5);}}}
 vec2 g=a*vec2(5.,1.1);float col=floor(g.x),n=hh(vec2(col,3.));g.y+=uTime*(.3+n*.4)+n*20.;float m=hh(vec2(col,floor(g.y)));
 if(m<am*.3){vec2 f=fract(g)-vec2(.5,0.);f.x-=(m/.3-.5)*.5+sin(f.y*11.+m*50.)*.03;float y=f.y-.2;vec2 q=vec2(f.x,y*4.6);float R=.09+.05*n,x=length(q)/R;if(x<1.){float e=1.-x*x;r+=vec3(-q/R*e*.024,e*.5);}
  float tr=smoothstep(.035,.0,abs(f.x))*smoothstep(.02,.08,y)*smoothstep(.55,.1,y);r+=vec3(-f.x*tr*.2,0.,tr*.12);}
 return r;}
void main(){vec2 uv=vUv;float wet=0.;if(uLens>0.){vec3 d=drops(uv,uLens);uv=clamp(uv+d.xy,.001,.999);wet=min(d.z,1.);}
 vec4 h=texture2D(tH,uv);float dz=texture2D(tD,uv).r;vec3 col=clamp(h.rgb,vec3(0.),vec3(4e3));
#ifdef BLUR
 float keep=smoothstep(.45,.95,h.a);if(uShut>0.&&keep>0.){vec4 q=uRe*vec4(uv*2.-1.,dz*2.-1.,1.);vec2 v=q.w>0.?(uv-(q.xy/q.w*.5+.5))*uShut:vec2(0.);v+=(uv-vec2(.5,.52))*uNitro*.05*uShut;v*=keep;
  float px=length(v/uPxH);v*=min(1.,.065/max(length(v),1e-5));
  if(px>1.){float j=ign(gl_FragCoord.xy),w=1.;vec3 s=col;for(int i=0;i<BLUR;i++){vec4 t=texture2D(tH,clamp(uv+v*((float(i)+j)/float(BLUR)-.5),.001,.999));float k=smoothstep(.3,.8,t.a);s+=min(t.rgb,vec3(300.))*k;w+=k;}col=s/w;}}
#endif
#ifdef MIST
 {vec2 p=uv/(2.*uPxH)-.5,i=(floor(p)+.5)*2.*uPxH,o=2.*uPxH;float z=uNF.x*uNF.y/(uNF.y-dz*(uNF.y-uNF.x));vec2 f=fract(p);vec4 a=texture2D(tA,i),b=texture2D(tA,i+vec2(o.x,0.)),c=texture2D(tA,i+vec2(0.,o.y)),d=texture2D(tA,i+o);
  vec4 bw=vec4((1.-f.x)*(1.-f.y),f.x*(1.-f.y),(1.-f.x)*f.y,f.x*f.y),w=bw/(abs(vec4(a.g,b.g,c.g,d.g)-z)/(z*.05+.02)+.05);w/=w.x+w.y+w.z+w.w;
  float ao=dot(w,vec4(a.r,b.r,c.r,d.r));vec2 m=a.ba*bw.x+b.ba*bw.y+c.ba*bw.z+d.ba*bw.w;
  float L=lum(col)*vE;ao=mix(ao,1.,smoothstep(1.4,4.,L)*.85);col*=mix(vec3(ao),vec3(1.),.12*(1.-ao)*vec3(1.,.8,.6));
  col+=uShaft*m.x+uBeam*m.y;}
#endif
 if(uBloom>0.){vec3 b=texture2D(tB,uv).rgb;b=max(mix(vec3(lum(b)),b,1.4),0.);col+=b*uBloom*(1.+wet*.6);
#ifdef MIST
  // anamorphic streak on very bright lamps, and a warm halo in the highlights like film stock
  if(uStreak>.01){vec3 s=vec3(0.);float jt=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));for(int i=0;i<12;i++){float f=float(i)+jt,o=f*.0125;s+=(texture2D(tS,uv+vec2(o,0.)).rgb+texture2D(tS,uv-vec2(o,0.)).rgb)*exp(-f*.32);}s=max(s,0.)*.62;float k=lum(s)*vE;col+=mix(s,vec3(lum(s))*vec3(.45,.7,1.25),.6)*uStreak*smoothstep(1.2,9.,k);}
  col+=b*vec3(.9,.28,.08)*uBloom*.35*smoothstep(.6,3.,lum(b)*vE);
#endif
 }
 col*=vE;vec2 q=(vUv-.5)*vec2(1.,.82);float vg=dot(q,q);col*=mix(1.,1./pow(1.+vg*1.1,2.),uVig)*(1.-wet*.08);
 col*=uGain;col=aces(col);
 float l=lum(col);col=max(mix(vec3(l),col,uSat),0.);col+=uShad*(1.-l)*(1.-l)*(l+.012)+uHigh*l*l*(1.-l*.6);col=mix(col,vec3(lum(col)),uMono);
 vec3 s=enc(clamp(col,0.,1.));s=mix(s,s*s*(3.-2.*s),uCon);s+=(ign(gl_FragCoord.xy+7.)-.5)/255.;gl_FragColor=vec4(s,1.);}`;

/* output: edge smoothing, light sharpening, lens fringe, grain. Works in display space */
const OUT = HEAD + /* glsl */`uniform sampler2D tA;uniform vec2 uPx;uniform float uGrain,uFringe,uSharp,uT;float L(vec3 c){return dot(c,vec3(.299,.587,.114));}
void main(){vec3 m=texture2D(tA,vUv).rgb;vec3 a=texture2D(tA,vUv+uPx*vec2(-.5,-.5)).rgb,b=texture2D(tA,vUv+uPx*vec2(.5,-.5)).rgb,c=texture2D(tA,vUv+uPx*vec2(-.5,.5)).rgb,d=texture2D(tA,vUv+uPx*vec2(.5,.5)).rgb;
 float la=L(a),lb=L(b),lc=L(c),ld=L(d),lm=L(m),mn=min(lm,min(min(la,lb),min(lc,ld))),mx=max(lm,max(max(la,lb),max(lc,ld)));vec3 o=m;

#ifdef TAA
 // sharpen only as far as the neighbours allow, so edges stay clean
 vec3 n=texture2D(tA,vUv+vec2(0.,uPx.y)).rgb,e=texture2D(tA,vUv+vec2(uPx.x,0.)).rgb,s=texture2D(tA,vUv-vec2(0.,uPx.y)).rgb,w=texture2D(tA,vUv-vec2(uPx.x,0.)).rgb,lo=min(min(n,e),min(s,w)),hi=max(max(n,e),max(s,w));
 vec3 hl=min(lo,m)/(4.*hi+1e-3),hh=(1.-max(hi,m))/(4.*lo-4.-1e-3),lb3=max(-hl,hh);float kk=max(-.1875,min(max(lb3.r,max(lb3.g,lb3.b)),0.))*uSharp;o=(m+kk*(n+e+s+w))/(1.+4.*kk);
#else
 if(mx-mn>max(.035,mx*.1)){vec2 r=vec2(-((la+lb)-(lc+ld)),(la+lc)-(lb+ld));float k=1./(min(abs(r.x),abs(r.y))+max((la+lb+lc+ld)*.03125,.0078));r=clamp(r*k,-6.,6.)*uPx;
  vec3 A=.5*(texture2D(tA,vUv-r*.16667).rgb+texture2D(tA,vUv+r*.16667).rgb),B=A*.5+.25*(texture2D(tA,vUv-r*.5).rgb+texture2D(tA,vUv+r*.5).rgb);float lB=L(B);o=lB<mn||lB>mx?A:B;}
 else o=max(m+(m-(a+b+c+d)*.25)*uSharp,0.);
#endif
 if(uFringe>0.){vec2 f=(vUv-.5);f*=dot(f,f)*uFringe;o.r+=texture2D(tA,vUv+f).r-m.r;o.b+=texture2D(tA,vUv-f).b-m.b;}
 if(uGrain>0.){vec2 g=gl_FragCoord.xy;float n=fract(sin(dot(g+vec2(uT*37.,uT*17.),vec2(12.9898,78.233)))*43758.5453)+fract(sin(dot(g+vec2(uT*11.,uT*53.),vec2(39.3468,11.135)))*24634.6345)-1.;o+=n*uGrain*.055*(1.-.55*L(o));}
 gl_FragColor=vec4(clamp(o,0.,1.),1.);}`;

/* temporal upscaling: every frame is drawn a fraction of a pixel aside and added to what is already known, so the finished picture carries
   several times the detail that was drawn. History is followed through the world (and with the car, for the car), then held inside the range of
   what is really there now, so nothing trails. */
const TAA = HEAD + /* glsl */`uniform sampler2D tC,tD,tM,tP;uniform vec2 uIn,uOut,uJ,uR;uniform mat4 uRe,uReC;uniform float uNew;
vec3 Y(vec3 c){return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25)));}vec3 R(vec3 c){float t=c.x-c.z;return vec3(t+c.y,c.x+c.z,t-c.y);}
vec3 hist(vec2 u){vec2 p=u/uOut,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2,a=(c-1.)*uOut,b=(c+w2/w)*uOut,d=(c+2.)*uOut;
 vec4 s=vec4(texture2D(tP,vec2(b.x,a.y)).rgb,1.)*w.x*w0.y+vec4(texture2D(tP,vec2(a.x,b.y)).rgb,1.)*w0.x*w.y+vec4(texture2D(tP,b).rgb,1.)*w.x*w.y+vec4(texture2D(tP,vec2(d.x,b.y)).rgb,1.)*w3.x*w.y+vec4(texture2D(tP,vec2(b.x,d.y)).rgb,1.)*w.x*w3.y;return max(s.rgb/s.a,0.);}
// c = the one new sample nearest this dot, for building detail up over time; m = a smooth curve through the nine round it, for anything that has just moved. Limits come from the smooth curve too, so no square edges of the smaller picture can ever show.
void main(){vec2 s=(vUv-uJ)/uIn,t=floor(s)+.5,f=s-t;vec3 c=vec3(0.),m=vec3(0.),v=vec3(0.),lo,hi;float W=0.,near=1.;vec2 nu=t*uIn,b0=.5*(.5-f)*(.5-f),b1=.75-f*f,b2=.5*(.5+f)*(.5+f);
 for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 o=vec2(float(x),float(y)),p=(t+o)*uIn;vec3 k=Y(texture2D(tC,p).rgb);vec2 d=(o-f)*uR;float w=exp(-1.9*dot(d,d));c+=k*w;W+=w;float bw=(x<0?b0.x:x>0?b2.x:b1.x)*(y<0?b0.y:y>0?b2.y:b1.y);m+=k*bw;v+=k*k*bw;float z=texture2D(tD,p).r;if(z<near){near=z;nu=p;}}
 c/=max(W,1e-5);v=sqrt(max(v-m*m,0.));vec3 sm=mix(m,c,.22);bool own=texture2D(tM,nu).a<.5;vec4 q=(own?uReC:uRe)*vec4(vUv*2.-1.,near*2.-1.,1.);vec2 h=q.xy/q.w*.5+.5;
 if(uNew>.5||q.w<=0.||h.x<0.||h.y<0.||h.x>1.||h.y>1.){gl_FragColor=vec4(R(sm),1.);return;}
 float mv=length((h-vUv)/uOut),g=own?.9:mix(1.5,1.,min(1.,mv*.12));g=g*1.15;lo=m-v*g;hi=m+v*g;vec3 p=Y(hist(h)),e=m,x=v*g+.004,r=p-e,a=abs(r/x);float n=max(a.x,max(a.y,a.z));if(n>1.)p=e+r/n;float rej=smoothstep(1.15,2.6,n);c=mix(c,sm,max(rej,min(1.,mv*.05)));
 float k=exp(-1.9*dot(f*uR,f*uR)),al=mix(.055,.17,min(1.,mv*.06))*max(k,.18)*(own?2.2:1.25);al=mix(al,.34,rej);float wc=al/(1.+c.x),wp=(1.-al)/(1.+p.x);gl_FragColor=vec4(R((c*wc+p*wp)/(wc+wp)),1.);}`;

// gain (before the film curve), shadow tint, highlight tint, saturation, contrast, mono, exposure bias
const GRADES = {
  cinema: [[1.02, 1, .978], [-.010, .002, .010], [.018, .008, -.014], 1.16, .25, 0, 1.03],
  neon: [[.98, .97, 1.12], [.012, -.014, .075], [.05, -.012, .05], 1.3, .34, 0, 1.04],
  natural: [[1.005, 1, .995], [0, .001, .003], [.004, .002, -.004], 1.05, .14, 0, 1.08],
  film: [[1.03, 1, .95], [-.03, .035, .06], [.05, .02, -.05], .96, .3, 0, 1.03],
  cool: [[.93, 1, 1.11], [-.02, .01, .06], [-.02, .005, .03], .95, .18, 0, 1],
  warm: [[1.12, 1, .86], [.03, .006, -.02], [.06, .02, -.06], 1.1, .14, 0, 1],
  mono: [[1.05, 1, .92], [0, 0, 0], [.012, .004, -.012], 1, .38, 1, 1.05],
};

// Upscaled frames need textures as crisp as the final picture, not the smaller one being drawn: read one step finer everywhere.
export function crispTextures(gl, bias = -.7) {
  const src = gl.shaderSource.bind(gl); gl.shaderSource = (sh, s) => src(sh, s.includes('#define varying in\n') && s.includes('#define texture2D texture\n') && /precision highp sampler2D;/.test(s) ? s.replace('#define texture2D texture\n', '#define texture2D kbTex\n').replace(/(?:\s*precision highp \w+;){4,}/, m => `${m}\nvec4 kbTex(sampler2D t,vec2 u){return texture(t,u,${bias.toFixed(2)});}\nvec4 kbTex(sampler2D t,vec2 u,float b){return texture(t,u,b+(${bias.toFixed(2)}));}\n`) : s);
}
export function createPost(renderer) {
  const HF = THREE.HalfFloatType, LIN = THREE.LinearFilter, V2 = () => ({ value: new THREE.Vector2() }), V3 = () => ({ value: new THREE.Vector3() }), F = (v = 0) => ({ value: v }), M4 = () => ({ value: new THREE.Matrix4() });
  renderer.toneMapping = THREE.NoToneMapping; renderer.info.autoReset = false;
  const quad = new THREE.Mesh(new THREE.BufferGeometry(), null); quad.frustumCulled = false;
  quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); quad.geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), black = new THREE.DataTexture(new Uint8Array(4), 1, 1); black.needsUpdate = true;
  const mat = (fragmentShader, uniforms, vertexShader = VS, extra) => new THREE.ShaderMaterial({ fragmentShader, uniforms, vertexShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...extra });
  let passes = 0;
  const draw = (m, rt) => { quad.material = m; renderer.setRenderTarget(rt); renderer.render(quad, flat); passes++; };

  const px = V2(), pxH = V2(), nf = V2(), tan = V2(), tE = F(null), bias = F(1), tH = F(null), tD = F(null), tA = F(black);
  const half = mat(HALF,
    { tD, tH, tS: F(black), uTan: tan, uNF: nf, uPx: V2(), uInv: M4(), uSM: M4(), uCam: V3(), uSunD: V3(), uCarPos: U.uCarPos, uCarFwd: U.uCarFwd, uSunS: { value: new THREE.Vector4() }, uVol: V3(), uHead: U.uHead, uJit: F(), uHasS: F() });
  const blur = mat(BLUR, { tA: F(null), uDir: V2() });
  const down = mat(DOWN, { tA: F(null), uPx: V2(), uFirst: F(), tE, uBias: bias }, COMP_VS);
  const ups = mat(UPS, { tA: F(null), uPx: V2(), uK: F(1) }, VS, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
  const expo = mat(EXPO, { tH, tP: F(null), uDt: F(), uJit: F() });
  const comp = mat(COMP, { tH, tD, tA, tB: F(black), tS: F(black), tE, uBias: bias, uRe: M4(), uPxH: pxH, uNF: nf, uAsp: V2(), uShut: F(), uBloom: F(), uLens: F(), uNitro: F(), uTime: F(), uVig: F(.42), uSat: F(1), uCon: F(0), uMono: F(0), uStreak: F(0), uShaft: V3(), uBeam: V3(), uGain: V3(), uShad: V3(), uHigh: V3() }, COMP_VS);
  const out = mat(OUT, { tA: F(null), uPx: px, uGrain: F(), uFringe: F(), uSharp: F(.35), uT: F() });

  const taa = mat(TAA, { tC: F(null), tD, tM: tH, tP: F(null), uIn: px, uOut: V2(), uJ: V2(), uR: V2(), uRe: M4(), uReC: M4(), uNew: F(1) }), pxO = V2(); let hs = [], hsI = 0, OW = 0, OH = 0, fresh = true, outD = 0;
  const HAL = Array.from({ length: 16 }, (_, i) => [2, 3].map(b => { let f = 1, r = 0, k = i + 1; while (k > 0) { f /= b; r += f * (k % b); k = Math.floor(k / b); } return r - .5; }));
  const useT = () => !!(q.taa && set_.taa !== false);
  let W = 0, H = 0, dpr = 1, q = { msaa: 4, ao: true, blurTaps: 9, dpr: 1.75 }, set_ = { scale: 1, shadows: true, ao: true, bloom: true, motionBlur: .5, volumetric: true, grain: .25, grade: 'natural' };
  let hdr, ldr, a1, a2, bl = [], ex = [], exI = 0, w = 0, h = 0, dirty = true, reset = true, warm = 0;
  const rt = (x, y, o) => new THREE.WebGLRenderTarget(Math.max(1, Math.round(x)), Math.max(1, Math.round(y)), { type: HF, depthBuffer: false, generateMipmaps: false, minFilter: LIN, magFilter: LIN, ...o });
  const drop = () => { hdr?.depthTexture?.dispose(); for (const t of [hdr, ldr, a1, a2, ...bl]) t?.dispose(); hdr = ldr = a1 = a2 = null; bl = []; tA.value = black; comp.uniforms.tB.value = black; };
  const def = (m, k, v) => { const on = v !== false && v != null; if (on ? m.defines[k] !== v : k in m.defines) { if (on) m.defines[k] = v; else delete m.defines[k]; m.needsUpdate = true; } };
  comp.defines = {}; half.defines = {}; out.defines = {};
  const useAO = () => !!(q.ao && set_.ao), useVol = () => !!set_.volumetric;

  function build() {
    dirty = false; drop(); if (!W) { const s = renderer.getSize(new THREE.Vector2()); W = s.x; H = s.y; dpr = renderer.getPixelRatio(); }
    const T = useT(), pr = Math.min(dpr, T ? Math.max(q.dpr || 2, outD) : q.dpr || 2), po = T ? Math.max(pr, outD || pr) : pr; if (renderer.getPixelRatio() !== po) renderer.setPixelRatio(po); { const z = renderer.getSize(new THREE.Vector2()); if (z.x !== W || z.y !== H) renderer.setSize(W, H, false); }
    w = Math.max(2, Math.round(W * pr * clamp(set_.scale || 1, .4, 1.5) / 2) * 2); h = Math.max(2, Math.round(H * pr * clamp(set_.scale || 1, .4, 1.5) / 2) * 2);
    hdr = rt(w, h, { depthBuffer: true, samples: T ? 0 : Math.min(q.msaa || 0, renderer.capabilities.maxSamples) }); hdr.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); hdr.texture.name = 'hdr';
    ldr = rt(w, h, { type: THREE.UnsignedByteType }); tH.value = hdr.texture; tD.value = hdr.depthTexture;
    { const x = T ? Math.round(W * po) : 0, y = T ? Math.round(H * po) : 0; if (x !== OW || y !== OH) { for (const t of hs) t.dispose(); hs = x ? [0, 1].map(() => rt(x, y)) : []; OW = x; OH = y; fresh = true; } taa.uniforms.uOut.value.set(1 / (x || 1), 1 / (y || 1)); taa.uniforms.uR.value.set((x || w) / w, (y || h) / h); pxO.value.set(1 / (x || w), 1 / (y || h)); out.uniforms.uPx.value = T ? pxO.value : px.value; out.uniforms.uSharp.value = T ? .6 : .35; def(out, 'TAA', T ? 1 : false); }
    if (useAO() || useVol()) { a1 = rt(w / 2, h / 2); a2 = rt(w / 2, h / 2); }
    if (set_.bloom) for (let i = 1; i <= 6; i++) { const x = w >> i, y = h >> i; if (Math.min(x, y) < 3) break; bl.push(rt(x, y)); }
    if (!ex.length) ex = [0, 1].map(() => rt(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
    px.value.set(1 / w, 1 / h); pxH.value.copy(px.value); half.uniforms.uPx.value.copy(px.value); comp.uniforms.uAsp.value.set(w / h, 1);
    renderer.kbRatio = w / (W * po); // scene pixels for each canvas pixel
    def(half, 'AO', useAO() ? 1 : false); def(half, 'VOL', useVol() ? 1 : false); def(comp, 'MIST', useAO() || useVol() ? 1 : false); def(comp, 'BLUR', set_.motionBlur > 0 ? Math.round(clamp(q.blurTaps || 9, 3, 16)) : false);
    const g = GRADES[set_.grade] || GRADES.natural, u = comp.uniforms; u.uGain.value.set(...g[0]); u.uShad.value.set(...g[1]); u.uHigh.value.set(...g[2]); u.uSat.value = g[3]; u.uCon.value = g[4]; u.uMono.value = g[5]; bias.value = g[6] * (set_.ev || 1);
    out.uniforms.uGrain.value = clamp(set_.grain || 0, 0, 1); warm = 0;
  }

  const VP = new THREE.Matrix4(), PV = new THREE.Matrix4(), inv = new THREE.Matrix4(), v = new THREE.Vector3(), camP = new THREE.Vector3(), lastP = new THREE.Vector3(1e9, 0, 0), dir = new THREE.Vector3(), v4 = new THREE.Vector4(); const slide = new THREE.Matrix4(); let carWas = null, lastFov = 0, frame = 0, lens = 0, fringe = 0, calls = 0, tris = 0;

  function render(scene, camera, { dt = 1 / 60, car = {}, sky } = {}) {
    if (dirty) build(); const autoClear = renderer.autoClear, old = renderer.getRenderTarget(); passes = 0; frame++; dt = Math.min(Math.max(dt, 0), .25);
    // one shadow-map render per frame, for the main view
    if (sky?.sun) { sky.shadowsByPost = true; const on = set_.shadows !== false; if (sky.sun.shadow.intensity !== +on) sky.sun.shadow.intensity = +on; renderer.shadowMap.needsUpdate = on && sky.sun.intensity > .002; }
    const n0 = renderer.info.render.calls, n1 = renderer.info.render.triangles; renderer.autoClear = true; renderer.setRenderTarget(hdr); renderer.setClearColor(U.uFogColor.value, 1); const T = useT(), e = camera.projectionMatrix.elements, e8 = e[8], e9 = e[9]; if (T) { const j = HAL[frame & 15]; e[8] += j[0] * 2 / w; e[9] += j[1] * 2 / h; taa.uniforms.uJ.value.set(j[0] / w, j[1] / h); } renderer.render(scene, camera); e[8] = e8; e[9] = e9; calls = renderer.info.render.calls - n0; tris = renderer.info.render.triangles - n1;
    camP.setFromMatrixPosition(camera.matrixWorld); inv.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse); VP.copy(inv);
    // a camera cut, a teleport or a zoom must not smear
    const jump = camP.distanceTo(lastP) > Math.abs(car.speed || 0) * dt * 2.5 + 1.2 + dt * 12 || Math.abs((camera.fov || 0) - lastFov) > 6; if (reset || jump) { PV.copy(VP); fresh = true; } const moved = v4.set(camP.x - lastP.x, camP.y - lastP.y, camP.z - lastP.z, reset || jump ? 0 : 1); lastP.copy(camP); lastFov = camera.fov || 0;
    nf.value.set(camera.near, camera.far); tan.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);

    // exposure
    const ei = expo.uniforms; ei.tP.value = ex[exI].texture; ei.uDt.value = reset || warm < 2 ? 0 : Math.max(dt, .001); ei.uJit.value = warm < 2 ? 0 : frame % 64; exI ^= 1; draw(expo, ex[exI]); tE.value = ex[exI].texture; warm++;

    const cu = comp.uniforms, st = sky?.state || {}, fogD = U.uFogDensity.value;
    if (a1) {
      const u = half.uniforms, s = sky?.sun; u.uInv.value.copy(camera.matrixWorld); u.uCam.value.copy(camP); u.uJit.value = T ? frame & 15 : 0; dir.copy(U.uSunDir.value); u.uSunD.value.copy(dir);
      const air = .0013 + fogD * .55 + (st.rain || 0) * .0016, sunI = s ? s.intensity : 0; u.uVol.value.set(useVol() && (sunI > .02 || U.uHead.value > .01) ? air : 0, sunI > .02 ? 1 : 0, 0);
      const map = s?.shadow?.map; u.uHasS.value = map && s.shadow.intensity > 0 ? 1 : 0; u.tS.value = map ? map.texture : black; if (map) u.uSM.value.copy(s.shadow.matrix);
      v.copy(camP).addScaledVector(dir, 1000).applyMatrix4(camera.matrixWorldInverse); const ahead = -v.z / 1000; v.applyMatrix4(camera.projectionMatrix); const vis = (st.sunVisible || 0) * clamp(ahead * 3 - .3, 0, 1);
      u.uSunS.value.set(v.x * .5 + .5, v.y * .5 + .5, vis > .01 ? vis * (.085 + Math.min(fogD * 15, .24)) : 0, 0);
      const c = U.uSunColor.value; { const k = .42 + .58 * clamp((st.fog || 0) + (st.haze || 0), 0, 1); cu.uShaft.value.set(c.r * k, c.g * k, c.b * k); } const b = 2.6 + (st.night || 0) * 1.5; cu.uBeam.value.set(b, b * .97, b * .9);
      draw(half, a1); const du = blur.uniforms; du.tA.value = a1.texture; du.uDir.value.set(1.2 / a1.width, 0); draw(blur, a2); du.tA.value = a2.texture; du.uDir.value.set(0, 1.2 / a1.height); draw(blur, a1); tA.value = a1.texture;
    }
    if (bl.length) {
      const u = down.uniforms; let src = hdr; for (let i = 0; i < bl.length; i++) { u.tA.value = src.texture; u.uPx.value.set(1 / src.width, 1 / src.height); u.uFirst.value = i ? 0 : 1; draw(down, bl[i]); src = bl[i]; }
      renderer.autoClear = false; const k = ups.uniforms; for (let i = bl.length - 1; i > 0; i--) { k.tA.value = bl[i].texture; k.uPx.value.set(1 / bl[i].width, 1 / bl[i].height); k.uK.value = .92; draw(ups, bl[i - 1]); } renderer.autoClear = true;
      cu.tB.value = bl[0].texture; cu.tS.value = bl[Math.min(2, bl.length - 1)].texture; cu.uBloom.value = .125; cu.uStreak.value = .012 + .03 * clamp((st.night || 0) + (st.rain || 0) * .3, 0, 1);
    } else cu.uBloom.value = 0;

    // reprojection matrix: this frame's clip space to last frame's
    inv.copy(VP).invert(); const tu = taa.uniforms; tu.uRe.value.multiplyMatrices(PV, inv); if (car.mat) { if (!carWas) carWas = car.mat.clone(); tu.uReC.value.copy(car.mat).invert().premultiply(carWas).multiply(inv).premultiply(PV); carWas.copy(car.mat); } else { tu.uReC.value.copy(tu.uRe.value); carWas = null; } PV.copy(VP);
    // motion blur follows how far the car carries the camera, never how the camera turns, and is gone below town speed
    slide.makeTranslation(-moved.x * moved.w, -moved.y * moved.w, -moved.z * moved.w).invert(); cu.uRe.value.multiplyMatrices(VP, slide).multiply(inv); const go = clamp((Math.abs(car.speed || 0) - 11) / 30, 0, 1);
    cu.uShut.value = clamp(set_.motionBlur || 0, 0, 1) * .6 * go * go * (3 - 2 * go) * Math.min(1.4, dt > 0 ? .0167 / Math.max(dt, .006) : 0); cu.uNitro.value = clamp(car.nitro || 0, 0, 1);
    const wantLens = car.cockpit ? 0 : clamp((st.rain || 0) * 1.1, 0, 1); lens = car.cockpit ? 0 : lens + (wantLens - lens) * (1 - Math.exp(-dt * .9)); if (reset) lens = wantLens; cu.uLens.value = lens < .02 ? 0 : lens; cu.uTime.value = U.uTime.value % 1000;
    draw(comp, ldr);
    const fr = .003 + clamp(Math.abs(car.speed || 0) / 80, 0, 1) * .006 + clamp(car.nitro || 0, 0, 1) * .011; fringe += (fr - fringe) * (1 - Math.exp(-dt * 6)); if (reset) fringe = fr;
    out.uniforms.uFringe.value = fringe; let pic = ldr; if (T) { tu.tC.value = ldr.texture; tu.tP.value = hs[hsI].texture; tu.uNew.value = fresh ? 1 : 0; hsI ^= 1; draw(taa, hs[hsI]); pic = hs[hsI]; fresh = false; } out.uniforms.tA.value = pic.texture; out.uniforms.uT.value = (frame % 97) / 97; draw(out, null);
    renderer.autoClear = autoClear; renderer.setRenderTarget(old); reset = false;
  }

  return {
    render, setSize(x, y, d = 1, o = 0) { if (x === W && y === H && d === dpr && o === outD) return; W = x; H = y; dpr = d; outD = o; dirty = true; }, setQuality(e) { q = e; dirty = true; },
    set(s) { set_ = { ...set_, ...s }; dirty = true; }, cut() { reset = true; },
    info: () => ({ width: w, height: h, outWidth: OW || w, outHeight: OH || h, passes, calls, triangles: tris, msaa: hdr?.samples || 0, ao: useAO(), volumetric: useVol(), bloom: bl.length }),
    shutter: () => comp.uniforms.uShut.value,
    targets: () => ({ hdr, ldr, a1, bloom: bl, expo: ex[exI] }),
    dispose() { drop(); for (const t of [...ex, ...hs]) t.dispose(); taa.dispose(); for (const m of [half, blur, down, ups, expo, comp, out]) m.dispose(); quad.geometry.dispose(); black.dispose(); renderer.info.autoReset = true; },
  };
}
