// Tyre smoke, road spray, dust, snow plumes, sparks, exhaust haze and skid marks. All motion runs on the GPU; the CPU only writes a particle when it is born.
import * as THREE from 'three';
import { U, NOISE, clamp } from './shared.js';
const KINDS = { smoke: 0, spray: 1, dust: 2, snow: 3, spark: 4, haze: 5 };
export function createFX(scene, { count = 900, half = 6 } = {}) {
  const N = count, g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1);
  g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
  const a = (n, k) => { const b = new THREE.InstancedBufferAttribute(new Float32Array(N * k), k).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; };
  const P = a('aPos', 4), V = a('aVel', 4), S = a('aSize', 4); // pos+birth, velocity+life, size0 size1 kind seed
  for (let i = 0; i < N; i++) P.array[i * 4 + 3] = -1e3;
  g.instanceCount = N;
  const common = { uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: U.uTime, uSunDir: U.uSunDir, uSunColor: U.uSunColor, uAmbient: U.uAmbient, uWind: U.uWind, uTint: { value: new THREE.Color('#8f7a5c') } }, transparent: true, depthWrite: false, fog: true };
  const mat = new THREE.ShaderMaterial({
    ...common, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `attribute vec4 aPos,aVel,aSize;uniform float uTime;uniform vec2 uWind;varying vec2 vUv;varying float vT,vKind,vSeed,vY;varying vec3 vW;
#include <fog_pars_vertex>
void main(){float age=uTime-aPos.w,t=age/aVel.w;vT=t;vUv=uv;vKind=aSize.z;vSeed=aSize.w;
 if(t<0.||t>1.){gl_Position=vec4(2.,2.,2.,1.);return;}
 bool spark=vKind>3.5&&vKind<4.5;float dr=spark?.6:2.6;float k=(1.-exp(-dr*age))/dr;vec3 p=aPos.xyz+aVel.xyz*k;
 float fall=spark?9.8:(vKind>.5&&vKind<1.5?3.2:(vKind>2.5&&vKind<3.5?1.4:-.5));p.y=max(aPos.y-.05,p.y-.5*fall*age*age);
 if(!spark)p.xz+=uWind*.35*age*age/(age+1.);
 float s=mix(aSize.x,aSize.y,1.-pow(1.-t,2.2));vec4 mv=viewMatrix*vec4(p,1.);
 float r=aSize.w*6.28+age*(aSize.w-.5)*1.4;vec2 c=position.xy;
 if(spark){vec3 v=(viewMatrix*vec4(aVel.xyz*exp(-dr*age)-vec3(0.,fall*age,0.),0.)).xyz;vec2 d=normalize(v.xy+1e-4);c=d*c.y*(.05+length(v.xy)*.035)+vec2(-d.y,d.x)*c.x*.012;mv.xy+=c;}
 else mv.xy+=mat2(cos(r),-sin(r),sin(r),cos(r))*c*s;
 vW=p;vY=p.y-aPos.y+.08+c.y*s;vec4 mvPosition=mv;gl_Position=projectionMatrix*mv;
#include <fog_vertex>
}`,
    fragmentShader: `uniform vec3 uSunColor,uAmbient,uSunDir,uTint;varying vec2 vUv;varying float vT,vKind,vSeed,vY;varying vec3 vW;
#include <fog_pars_fragment>
${NOISE}
void main(){vec2 c=vUv*2.-1.;float r=dot(c,c);float al;vec3 col;
 if(vKind>3.5&&vKind<4.5){al=0.;col=vec3(1.,.45,.12)*18.*(1.-vT)*smoothstep(1.,.1,abs(c.x));gl_FragColor=vec4(col,0.);return;}
 float n=fbm(c*1.5+vSeed*37.+vT*.6);float d=smoothstep(1.,.15,r+(n-.5)*1.1);
 vec3 V=normalize(cameraPosition-vW);float fw=pow(max(dot(-V,uSunDir),0.),6.);
 vec3 nrm=normalize(vec3(c.x,c.y*.8+.5,sqrt(max(0.,1.-r))));float lit=.45+.55*clamp(nrm.y*.6+.4,0.,1.);
 vec3 L=uAmbient*1.05+uSunColor*(.22*lit+.55*fw);float a0;
 if(vKind<.5){col=vec3(.82);a0=.42;}else if(vKind<1.5){col=vec3(.8,.86,.92);a0=.24;}else if(vKind<2.5){col=uTint;a0=.4;}else if(vKind<3.5){col=vec3(.97);a0=.34;}else{col=vec3(.55);a0=.07;}
 al=d*a0*smoothstep(0.,.08,vT)*pow(1.-vT,1.4)*smoothstep(0.,.18,vY);al*=smoothstep(.5,2.2,distance(cameraPosition,vW));
 gl_FragColor=vec4(col*L,1.);
#include <fog_fragment>
 gl_FragColor=vec4(gl_FragColor.rgb*al,al);}`,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 20; scene.add(mesh);
  let head = 0, seed = 1;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function emit(kind, x, y, z, vx, vy, vz, life, s0, s1, spread = .4) {
    const i = head; head = (head + 1) % N; const o = i * 4, r = () => (rand() - .5) * 2 * spread;
    P.array.set([x + r() * .15, y, z + r() * .15, U.uTime.value], o); V.array.set([vx + r(), vy + Math.abs(r()) * .5, vz + r(), life * (.7 + rand() * .6)], o); S.array.set([s0, s1 * (.7 + rand() * .6), KINDS[kind], rand()], o);
    for (const b of [P, V, S]) { b.addUpdateRange(o, 4); b.needsUpdate = true; }
  }
  // skid marks: a ribbon per wheel
  const M = 420, sg = new THREE.BufferGeometry(), sp = new Float32Array(4 * M * 4 * 3), sa = new Float32Array(4 * M * 4), si = new Uint32Array(4 * M * 6);
  for (let i = 0; i < 4 * M; i++) si.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
  const pA = new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage), aA = new THREE.BufferAttribute(sa, 1).setUsage(THREE.DynamicDrawUsage);
  sg.setAttribute('position', pA); sg.setAttribute('aA', aA); sg.setIndex(new THREE.BufferAttribute(si, 1));
  const sm = new THREE.ShaderMaterial({ uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog) }, fog: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide,
    vertexShader: `attribute float aA;varying float vA;varying vec2 vP;
#include <fog_pars_vertex>
void main(){vA=aA;vP=position.xz;vec4 mvPosition=viewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`, fragmentShader: `varying float vA;varying vec2 vP;
#include <fog_pars_fragment>
${NOISE}
void main(){gl_FragColor=vec4(vec3(.012),vA*(.55+.45*vnoise(vP*22.)));
#include <fog_fragment>
}` });
  const skids = new THREE.Mesh(sg, sm); skids.frustumCulled = false; skids.renderOrder = 2; scene.add(skids);
  const sh = [0, 0, 0, 0], last = Array.from({ length: 4 }, () => ({ on: false, x: 0, z: 0, lx: 0, lz: 0, rx: 0, rz: 0, a: 0 }));
  function skid(w, x, z, gy, dx, dz, width, a) {
    const l = last[w]; if (a < .05) { l.on = false; return; }
    const mx = x - l.x, mz = z - l.z, d = Math.hypot(mx, mz); if (l.on && d < .22) return;
    const nx = l.on ? -mz / d : -dz, nz = l.on ? mx / d : dx, Lx = x + nx * width / 2, Lz = z + nz * width / 2, Rx = x - nx * width / 2, Rz = z - nz * width / 2;
    if (l.on && d < 4) { const i = w * M + sh[w], y = gy + .012 + w * .0006, ly = (l.y ?? gy) + .012 + w * .0006; sh[w] = (sh[w] + 1) % M; sp.set([l.lx, ly, l.lz, l.rx, ly, l.rz, Lx, y, Lz, Rx, y, Rz], i * 12); sa.set([l.a, l.a, a, a], i * 4); pA.addUpdateRange(i * 12, 12); aA.addUpdateRange(i * 4, 4); pA.needsUpdate = aA.needsUpdate = true; }
    l.on = true; l.y = gy; l.x = x; l.z = z; l.lx = Lx; l.lz = Lz; l.rx = Rx; l.rz = Rz; l.a = a;
  }
  const acc = [0, 0, 0, 0]; let level = 1;
  return {
    mesh, skids, emit, setLevel(v) { level = v; }, setDustColor(c) { mat.uniforms.uTint.value.set(c); },
    clearRanges() { for (const b of [P, V, S, pA, aA]) b.clearUpdateRanges(); },
    // wheel contact points come from the car: wp = [{x,z,type,rough} x4]
    update(dt, p, wp, tyreW) {
      const sp0 = Math.hypot(p.vx, p.vz), wet = U.uWet.value, snow = U.uSnow.value, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      for (let i = 0; i < 4; i++) {
        const c = wp[i], sl = clamp((p.slip[i] - .75) * 1.6, 0, 1), soft = c.type === 'grass' || c.type === 'sand' || c.type === 'verge' || c.type === 'snow';
        skid(i, c.x, c.z, c.y || 0, fx, fz, tyreW * .85, soft || snow > .4 ? 0 : sl * .75 * (1 - wet * .75));
        let rate = 0, kind = 'smoke';
        if (snow > .35 || c.type === 'snow') { kind = 'snow'; rate = clamp(sp0 / 18, 0, 1.4) + sl; }
        else if (soft) { kind = 'dust'; rate = clamp(sp0 / 14, 0, 1.6) * (1 - wet * .7) + sl; }
        else if (wet > .25) { kind = 'spray'; rate = clamp((sp0 - 6) / 26, 0, 1.6) * wet; }
        else rate = sl * 1.3;
        acc[i] += rate * dt * 42 * level; if (acc[i] > 5) acc[i] = 5;
        while (acc[i] > 1) { acc[i]--; const b = kind === 'spray' ? .45 : .25; emit(kind, c.x - fx * .2, (c.y || 0) + .08, c.z - fz * .2, p.vx * b, kind === 'spray' ? 1.3 + sp0 * .035 : .5, p.vz * b, kind === 'smoke' ? 1.9 : kind === 'spray' ? .75 : 1.5, .35, kind === 'spray' ? 1.7 + sp0 * .02 : 2.6, kind === 'spray' ? .8 : .6); }
      }
    },
    sparks(x, y, z, vx, vz, n) { for (let i = 0; i < n; i++) emit('spark', x, y, z, vx * .6, 1.5 + rand() * 2.5, vz * .6, .6, .02, .02, 3.5); },
    dispose() { for (const m of [mesh, skids]) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); } },
  };
}
