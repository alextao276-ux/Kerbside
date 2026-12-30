// Free roam surfaces: one road shader for every kind of road (streets, coast road, lanes, pass, dirt, runway, drift pad, junctions),
// the land beside it, and the sea and lake with their real depth.
import * as THREE from 'three';
import { worldMat, W } from './world-mat.js';
import { GROUND, gu } from './world-ground.js';
const std = o => { const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...o }); m.defines = { ...m.defines, MAPID: 4 }; return m; };
export function roamRoadMaterial() {
  const m = std({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  return worldMat(m, 'road-roam', {
    ground: true, refl: true, uniforms: gu(), vPars: 'attribute vec4 aR,aC; varying vec4 vG; varying vec4 vC;', vMain: 'vG=aR;vC=aC;',
    pars: GROUND + /* glsl */`
    varying vec4 vC;
    float line(float x,float c,float w){float fw=max(fwidth(x),1e-4);float a=clamp((w*.5-abs(x-c))/fw+.5,0.,1.);return a*min(1.,w/fw*1.2);}
    float box2(vec2 p,vec2 b){vec2 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,q.y),0.);}
    float aa(float sd,float w){return clamp(.5-sd/max(w,1e-4),0.,1.);}
    float dash(float s,float per,float on){float x=mod(s,per)-per*.5,fw=max(fwidth(s),1e-4);return fw>per*.6?on/per:clamp((on*.5-abs(x))/fw+.5,0.,1.);}
    `,
    surf: /* glsl */`
    float s=vG.x,d=vG.y,ad=abs(d),cr=vG.z,HALF=vG.w,ty=floor(vC.x+.5),cv=vC.w;vec2 q=vec2(d,s);vec3 Ng=N;float px=length(vec2(fwidth(d),fwidth(s)));
    float kerb=(ty<1.5||abs(ty-8.)<.5)?1.:0.,dirt=abs(ty-5.)<.5?1.:0.,pad=abs(ty-7.)<.5?1.:0.,rw=abs(ty-6.)<.5?1.:0.,jn=ty>8.5?1.:0.;
    float LW=ty<.5?3.5:ty<1.5?3.3:kerb>.5?3.9:ty<2.5?3.6:ty<3.5?3.2:3.5;gUrb=clamp(-vC.z,0.,1.);gFarm=clamp(vC.z,0.,1.);
    vec4 big=texture2D(tNoise,vWp.xz/71.),mid=texture2D(tNoise,vWp.xz/14.3+.3),fin=texture2D(tNoise,vWp.xz/3.7);
    vec3 c;float r,ht=.6,tw=0.,far=smoothstep(18.,110.,dist);
    if(ad<HALF+.02){
      vec4 a1=texture2D(tAsph,q/2.4),a2=texture2D(tAsph,mat2(.6,.8,-.8,.6)*q/3.3+.37),as=mix(a1,a2,smoothstep(.40,.60,mid.r));
      float ln=ty<.5?min(floor(ad/LW),1.):0.,off=ad-(ln+.5)*LW;tw=(jn+pad+rw>.5)?0.:exp(-pow((abs(off)-.80)/.34,2.))*(.8+.4*mid.g);float ol=exp(-off*off*5.)*(1.-jn-pad-rw);
      if(dirt>.5){
        vec4 gv=texture2D(tAsph,q/1.7);float rut=exp(-pow((abs(ad-1.1)-.0)/.55,2.));float e=ad+(fin.r-.5)*1.2+(mid.g-.5)*1.2;
        c=mix(vec3(.255,.165,.095),vec3(.36,.255,.16),mid.r*.6+big.g*.4)*(.60+.55*gv.b)*(.86+.28*fin.g);c*=1.-.28*rut;r=.95;N=unpackN(gv,Ng,1.0*(1.-far));N=normalize(N+vec3(sin(d*17.+fin.r*5.)*.05*rut*(1.-far),0.,0.));tw=rut*.6;
        float gt=smoothstep(HALF-1.4,HALF+.1,e);vec3 gc=vec3(0),gN=Ng;float gr=1.,gh=0.,ga=1.;landMat(vWp,.0,vC.y,dist,gc,gr,gN,gh,ga);c=mix(c,gc,gt*.85);N=normalize(mix(N,gN,gt));ht=(.52-(big.r*.4+mid.r*.6))*2.2+rut*.35;
      }else{
      float age=big.r*.6+mid.r*.4;c=mix(vec3(.064,.064,.067),vec3(.142,.137,.128),age)*(.62+.55*as.b)*(.80+.42*as.w);
      if(ty>2.5&&ty<3.5)c=mix(c,vec3(.13,.125,.115)*(.6+.6*as.b),.4);
      r=.93-.12*as.b;N=unpackN(as,Ng,mix(1.05,.62,min(tw,1.))*(1.-far));ao*=.82+.18*as.b;c*=1.-.24*tw;r-=.17*tw;
      if(pad>.5){vec2 sl=vWp.xz/6.,sf=abs(fract(sl)-.5);float j=smoothstep(.496-.02*px,.5,max(sf.x,sf.y));c=mix(vec3(.20,.195,.185),vec3(.27,.262,.245),h21(floor(sl)))*(.62+.5*as.b)*(.8+.4*mid.r);c*=1.-.6*j*(1.-smoothstep(60.,200.,dist)); // drift marks: arcs of rubber
        float k=0.;for(int i=0;i<4;i++){float f=float(i);vec2 o=vec2(cos(f*2.4),sin(f*1.7))*vec2(70.,22.)*.8+vec2(900.,1910.);float rr=length(vWp.xz-o)+(mid.r-.5)*2.;k+=smoothstep(.28,.05,abs(abs(rr-(9.+f*3.3))-.8))*smoothstep(.3,.7,mid.g+.25*sin(atan(vWp.z-o.y,vWp.x-o.x)*2.+f));}c=mix(c,vec3(.018),clamp(k,0.,1.)*.75);}
      else{vec2 pc=vec2(floor((d+HALF)/LW),floor(s/19.));float ph=h21(pc+3.1);
      if(ph<.27&&jn<.5){vec2 pp=vec2(mod(d+HALF,LW)-LW*.5,mod(s,19.)-9.5),pb=vec2(.55+h21(pc+7.)*1.0,1.2+h21(pc+9.)*5.5);float sd=box2(pp-vec2((h21(pc+1.)-.5)*.9,0.),pb)+(fin.g-.5)*.12;float in_=aa(sd,px);c=mix(c,vec3(.036,.037,.040)*(.7+.5*as.b)*(1.3+1.2*h21(pc+5.)),in_*.7);r=mix(r,.86,in_);float ed=aa(abs(sd)-.022,px)*(.35+.65*mid.g);c=mix(c,vec3(.016),ed*.7);r=mix(r,.42,ed);}}
      vec2 cq=q+vec2(fin.r-.5,mid.g-.5)*.5;float ck=texture2D(tNoise,cq/11.).b,cm=smoothstep(.52,.68,mid.r+(big.g-.5)*.5)*(1.-far);float cr1=smoothstep(.035,.008,ck)*cm;c*=1.-.5*cr1;ao*=1.-.35*cr1;
      float tk=texture2D(tNoise,q/29.+.63).b,sm=smoothstep(.50,.62,big.b*.5+mid.g*.5)*(1.-smoothstep(60.,160.,dist));float tar=smoothstep(.020,.012,tk)*sm;c=mix(c,vec3(.010),tar*.9);r=mix(r,.56,tar);
      float near=1.-smoothstep(6.,46.,abs(cr));float oil=ol*smoothstep(.50,.80,fin.r*.5+mid.g*.5+near*.12)*.55;c*=1.-oil;r-=.3*oil;
      float skid=clamp((smoothstep(.35,.0,abs(abs(off)-.78))*smoothstep(.45,.75,texture2D(tNoise,vec2(d*.9,s/47.)).g+near*.35-.12)*near+smoothstep(.012,.04,abs(cv))*.5*tw)*.8,0.,.75)*(1.-jn)*.7;c=mix(c,vec3(.017),skid);r-=.14*skid;
      float pn=0.,ac=abs(cr),open_=smoothstep(.0,.6,ac);
      if(ty<.5){pn=max(line(ad,.13,.11),line(ad,HALF-.36,.12));pn=max(pn,line(ad,LW,.11)*mix(dash(s,12.,3.),1.,smoothstep(32.,30.,ac)));}
      else if(ty<1.5){pn=line(d,0.,.11)*mix(dash(s,9.,3.),1.,smoothstep(22.,20.,ac));float pk=step(16.,ac);pn=max(pn,line(ad,3.3,.09)*dash(s,2.,1.)*pk*.8);pn=max(pn,line(mod(s,6.),3.,.09)*step(3.3,ad)*step(ad,4.1)*pk);}
      else if(ty<2.5)pn=max(line(d,0.,.11)*(smoothstep(.0045,.0065,abs(cv))<.5?dash(s,12.,4.):0.),max(line(ad,.12,.10)*smoothstep(.0045,.0065,abs(cv)),line(ad,HALF-.55,.12)));
      else if(ty>3.5&&ty<4.5)pn=max(line(ad,.12,.10),line(ad,HALF-.45,.11));
      else if(rw>.5){pn=max(line(d,0.,.5)*dash(s,50.,30.),line(ad,HALF-1.5,.6));float e=min(s,880.-s);pn=max(pn,step(8.,e)*step(e,38.)*step(1.5,ad)*step(ad,HALF-3.)*aa(abs(mod(ad,2.4)-1.2)-.55,px));}
      else if(pad>.5)pn=line(ad,HALF-1.,.3);
      if(ac<46.&&jn<.5&&ty<1.5){float ap=cr*d>0.?1.:0.;pn*=step(.0,ac-3.9);
        pn=max(pn,step(ad,HALF-.7)*aa(abs(ac-2.1)-1.35,px)*clamp((.26-abs(mod(d,1.04)-.52))/max(fwidth(d),1e-4)+.5,0.,1.));pn=max(pn,ap*aa(abs(ac-4.75)-.17,px)*step(.2,ad)*step(ad,min(HALF-.36,LW*2.)));
        if(ap>.5&&ty<.5){vec2 p2=vec2(d>0.?-off:off,-(ac-13.));float a_=min(box2(p2-vec2(0.,-.6),vec2(.075,1.5)),max(abs(p2.x)*1.7+(p2.y-1.9),.9-p2.y));if(ln>.5){vec2 bp=p2-vec2(0.,-.4);a_=min(a_,box2(bp-vec2(-.3,0.),vec2(.3,.09)));a_=min(a_,max(abs(bp.y)*1.5-(bp.x+1.05),bp.x+.55));}pn=max(pn,aa(a_,px));}}
      else if(ac<30.&&jn<.5){float ap=cr*d>0.?1.:0.;pn=mix(pn,0.,step(ac,.9));pn=max(pn,ap*aa(abs(ac-.55)-.15,px)*step(.15,ad)*step(ad,HALF-.3)*clamp((.30-abs(mod(d,.9)-.45))/max(fwidth(d),1e-4)+.5,0.,1.));if(ty<4.5)pn=max(pn,line(d,0.,.11)*step(1.,ac)*step(ac,22.));}
      float wear=smoothstep(.16,.52,.62*fin.g+.5*mid.r-.26*tw-.22*as.b+.22-skid*.4+far*.12);pn*=wear;c=mix(c,vec3(.66,.655,.63)*(.80+.2*fin.r)*(.9+.1*as.b),pn*.93);r=mix(r,.62,pn);N=normalize(mix(N,Ng,pn*.45));retro=pn*.25;
      if(kerb>.5){vec2 mc=vec2(floor(s/33.),sign(d));float mh=h21(mc+1.7);if(mh<.62&&jn<.5){vec2 mp=vec2(ad-(ty<.5?(mh<.3?1.75:5.2):1.7)-(mh-.3)*.8,mod(s,33.)-8.-mh*14.);float ml=length(mp),mk=aa(ml-.34,px);if(ml<.6){float rg=aa(abs(ml-.325)-.018,px);vec2 gp=abs(fract(mp*9.)-.5);float gr=smoothstep(.36,.30,max(gp.x,gp.y));c=mix(c,vec3(.12,.115,.11)*(.55+.6*gr)*(.7+.5*fin.g),mk);c=mix(c,vec3(.012),rg*.8);r=mix(r,.46,mk);metalnessFactor=mix(metalnessFactor,.75,mk*(1.-rg));vec2 gn=fract(mp*9.)-.5;N=normalize(mix(N,Ng+vec3(gn.x,0.,gn.y)*.5*smoothstep(.2,.4,max(gp.x,gp.y))*(1.-far),mk));c*=1.-.5*exp(-pow((ml-.40)/.06,2.));}}
        float gx=HALF-.30-ad;if(gx<.30&&jn<.5){float cg=smoothstep(.0,.02,.30-gx);c=mix(c,vec3(.17,.165,.155)*(.72+.4*mid.r)*(.85+.25*fin.a),cg);r=mix(r,.86,cg);vec2 gp=vec2(ad-(HALF-.16),mod(s,24.)-12.);float gd=aa(box2(gp,vec2(.14,.42)),px);float bars=smoothstep(.3,.5,abs(fract(gp.y*11.)-.5)*2.);c=mix(c,mix(vec3(.10),vec3(.004),bars),gd);}}
      else if(jn<.5){float ed=ad+(fin.r-.5)*.5+(mid.g-.5)*.7;float gt=smoothstep(HALF-.55,HALF+.05,ed);vec3 gc=vec3(.155,.142,.12)*(.5+.7*as.b);c=mix(c,gc,gt);r=mix(r,.95,gt);N=normalize(mix(N,unpackN(texture2D(tAsph,q/1.3),Ng,1.1*(1.-far)),gt));tw*=1.-gt;}
      ht=(.56-(big.r*.45+mid.r*.55))*2.4+tw*.10-as.b*.10+(jn>.5?0.:smoothstep(HALF-1.1,HALF-.3,ad)*(.12+.30*kerb))-.04*pn;}
    }else if(kerb>.5&&ad<HALF+(ty<.5?4.7:ty<1.5?4.3:2.3)+(vC.y<-.5?60.:0.)){
      float kb=ad-HALF;c=vec3(.21,.205,.195);r=.84;vec4 co=texture2D(tAsph,q/1.9);
      if(kb<.46){c*=(.70+.4*mid.r)*(.88+.2*co.b);float jt=line(mod(s,1.2),.6,.010);c*=1.-.55*jt;c*=mix(.62,1.,smoothstep(.0,.14,kb));N=unpackN(co,Ng,.25*(1.-far));}
      else{vec2 sl=vec2(kb-.46,s)/vec2(.9,.6);sl.y+=mod(floor(sl.x),2.)*.5;vec2 si=floor(sl),sf=fract(sl);float sh=h21(si);vec2 ee=min(sf,1.-sf)*vec2(.9,.6);float j=min(ee.x,ee.y),jk=smoothstep(.0,.008+px*.6,j-.003);jk=mix(jk,.96,smoothstep(.05,.25,px));
        c=mix(vec3(.205,.195,.18),vec3(.27,.26,.24),sh)*(.74+.38*mid.r)*(.9+.18*co.b);c*=mix(.42,1.,jk);c*=1.-.35*smoothstep(.66,.8,fin.r)*step(sh,.8);N=normalize(unpackN(co,Ng,.22*(1.-far))+vec3((h21(si+2.)-.5)*.012,0.,(h21(si+5.)-.5)*.012));r=.80;}
      ht=(.42-(big.r*.4+mid.r*.6))*1.6;
    }else{c=vec3(.2);r=.9;landMat(vWp,ad-HALF,max(vC.y,0.),dist,c,r,N,ht,ao);if(kerb<.5&&pad+rw<.5){vec4 gv=texture2D(tAsph,q/1.5);float sk=1.-smoothstep(HALF+.4,HALF+1.7,ad+(fin.r-.5)*1.5+(mid.g-.5)*1.2);c=mix(c,(dirt>.5?vec3(.27,.18,.105):vec3(.165,.148,.122))*(.5+.75*gv.b)*(.85+.3*gv.w),sk*.9);N=normalize(mix(N,unpackN(gv,Ng,1.1*(1.-far)),sk));}ht=(.5-ht)*1.8;}
    diffuseColor.rgb=c;roughnessFactor=r;groundWeather(vWp,ht,tw,dist,diffuseColor.rgb,roughnessFactor,N,metalnessFactor,reflK,reflR,reflW,reflS,Ng);ao=mix(ao,1.,gSnow*.8);`,
  });
}
export function roamLandMaterial() {
  return worldMat(std(), 'land-roam', { ground: true, refl: true, uniforms: gu(), vPars: 'attribute vec4 aT; varying vec4 vG;', vMain: 'vG=aT;', pars: GROUND,
    surf: `vec3 c=vec3(.2),Ng=N;float r=.9,ht=.5;gUrb=vG.z;gFarm=vG.w;landMat(vWp,max(vG.x,0.),vG.y,dist,c,r,N,ht,ao);diffuseColor.rgb=c;roughnessFactor=r;groundWeather(vWp,(.45-ht)*1.4,0.,dist,diffuseColor.rgb,roughnessFactor,N,metalnessFactor,reflK,reflR,reflW,reflS,Ng);` });
}
export function roamWaterMaterial(tHgt, size, level) {
  return worldMat(new THREE.MeshStandardMaterial({ roughness: .06, metalness: 0 }), 'water-roam', {
    refl: true, clampFar: true, ground: true, uniforms: { tWater: W.tWater, tHgt: { value: tHgt } }, pars: 'uniform sampler2D tWater,tHgt;',
    surf: /* glsl */`
    vec2 p=vWp.xz,hu=(p+${(size / 2).toFixed(1)})/${size.toFixed(1)};float dp=all(greaterThan(hu,vec2(.002)))&&all(lessThan(hu,vec2(.998)))?${level.toFixed(2)}-texture2D(tHgt,hu).r:16.;dp=max(dp,0.);
    float lake=smoothstep(200.,450.,p.x)*smoothstep(600.,0.,p.y)*step(-900.,p.y),k=mix(1.,.36,lake);vec2 wd=normalize(uWind+1e-3);float t=uT,fd=smoothstep(30.,700.,dist);
    vec4 a=texture2D(tWater,p/19.+wd*t*.021),b=texture2D(tWater,mat2(.8,.6,-.6,.8)*p/47.-wd.yx*t*.013),e=texture2D(tWater,p/5.1+wd.yx*t*.05),f=texture2D(tWater,p/211.+wd*t*.003);
    vec2 n=((a.xy-.5)*.9+(b.xy-.5)*1.1+(e.xy-.5)*.6*(1.-fd)+(f.xy-.5)*.9)*k;n*=mix(1.,.5,fd)*smoothstep(-.1,1.2,dp)*.85+.15;if(uRain>.01&&dist<30.)n+=ripples(p)*uRain*.35;N=normalize(vec3(n.x,1.,n.y));
    vec3 deep=mix(vec3(.004,.030,.046),vec3(.004,.028,.030),lake),shal=mix(vec3(.035,.20,.19),vec3(.05,.12,.095),lake),bed=mix(vec3(.40,.33,.22),vec3(.13,.115,.085),lake);
    diffuseColor.rgb=mix(shal,deep,1.-exp(-dp*.36));float see=exp(-dp*1.6);vec3 T=normalize(vec3(-V.x,-1.33,-V.z)*1.);vec2 bp=p+T.xz*dp*.7+N.xz*dp;float ca=caustic(bp*.8);
    diffuseColor.rgb=mix(diffuseColor.rgb,bed*(.75+.5*texture2D(tNoise,bp/3.1).g)*mix(vec3(1.),vec3(.55,.95,.95),1.-see),see*.8);if(dist<220.)diffuseColor.rgb+=(shal*.9+bed*.7)*ca*exp(-dp*.55)*1.5*(1.-smoothstep(90.,220.,dist));
    diffuseColor.rgb+=shal*max(a.z+b.z-1.05,0.)*.5*k;
    float wv=sin(dp*2.6-t*1.+b.z*3.)*.5+.5,foam=smoothstep(1.5,.0,dp)*smoothstep(.35,.75,a.w*.6+wv*.6)+smoothstep(.36,.0,dp)*.8;foam+=smoothstep(.80,.94,b.z*.6+f.z*.55)*smoothstep(.35,.7,a.w)*.7*(1.-fd*.6);foam=clamp(foam*mix(1.,.25,lake),0.,1.);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.83,.85),foam);roughnessFactor=mix(.05+.10*fd,.9,foam);reflK=(1.-foam)*.95;reflR=.05+.06*fd;reflW=mix(9.,5.,lake)*min(1.,dist/60.);reflS=.6;`,
  });
}
