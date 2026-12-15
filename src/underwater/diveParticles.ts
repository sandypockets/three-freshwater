import * as THREE from 'three';
import { diveLight } from './diveMaterials';
import { exhale } from '../audio/diveSound';
import type { DiveWater, DiveGear } from '../water/diveWaters';

export function createDiveParticles(scene: THREE.Scene) {
  const group = new THREE.Group(),
    dustCount = 370,
    capacity = 128;
  scene.add(group);
  const uniforms = {
    t: diveLight.time,
    level: diveLight.level,
    day: diveLight.day,
    lamp: diveLight.lampOn,
    resolution: { value: 720 },
  };
  const dust = new Float32Array(dustCount * 3);
  for (let i = 0; i < dust.length; i++) dust[i] = Math.random() * 22;
  const fragmentShader = `varying float opacity,kind;uniform float day,lamp;
    void main(){
      vec2 p=gl_PointCoord*2.-1.;float r=length(p);float a=1.-smoothstep(.05,1.,r);
      vec3 col=mix(vec3(.24,.28,.20),vec3(.72,.85,.78),clamp(day*.65+lamp*.25,0.,1.));
      if(kind>.5&&kind<1.5){
        a=smoothstep(.52,.82,r)*(1.-smoothstep(.84,1.,r))*.7+exp(-42.*dot(p+vec2(.38,.37),p+vec2(.38,.37)));
      }else if(kind>1.5){col=mix(vec3(.22,.20,.14),vec3(.50,.43,.29),day*.7+lamp*.25);a*=a*(.8+.2*sin(p.x*7.+sin(p.y*5.)));}
      gl_FragColor=vec4(col,opacity*a);
    }`;
  function cloud(geometry: THREE.BufferGeometry, vertexShader: string) {
    const material = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader,
      fragmentShader,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 4;
    group.add(points);
  }
  const drift = new THREE.BufferGeometry();
  drift.setAttribute('position', new THREE.BufferAttribute(dust, 3));
  cloud(
    drift,
    `uniform float t,resolution;varying float opacity,kind;
    void main(){float seed=position.x*3.+position.z;vec3 drift=vec3(sin(t*.24+seed)*.28,t*.05,cos(t*.31+seed)*.16);
      vec3 world=cameraPosition+mod(position+drift-cameraPosition,22.)-11.;
      vec4 mv=viewMatrix*vec4(world,1.);gl_Position=projectionMatrix*mv;gl_PointSize=clamp(resolution*.009/max(.3,-mv.z),1.,4.);
      float dist=length(world-cameraPosition);kind=0.;opacity=.21*smoothstep(0.,2.,dist)*(1.-smoothstep(5.,12.,dist));}`,
  );
  const trails = new THREE.BufferGeometry();
  const pos = new THREE.Float32BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const release = new THREE.Float32BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < capacity; i++) release.setX(i, -100);
  trails.setAttribute('position', pos);
  trails.setAttribute('release', release);
  cloud(
    trails,
    `attribute vec3 release;uniform float t,level,resolution;varying float opacity,kind;
    void main(){
      float age=t-release.x,seed=release.z,air=1.-step(1.5,release.y);
      float life=mix(4.4,4.0+seed,air);
      vec3 world=position+vec3(age*(.06+.10*seed),0.,age*.035);
      world.xz+=vec2(sin(seed*51.+age*3.),cos(seed*73.+age*2.3))*.055*min(age,2.);
      world.y+=mix((1.-exp(-age*.9))*(.21+.30*seed),age*(.38+.35*seed),air);
      kind=release.y;opacity=mix(.14,.57,air)*smoothstep(0.,.13,age)*(1.-smoothstep(life*.44,life,age))*smoothstep(0.,.12,level-world.y);
      vec4 mv=viewMatrix*vec4(world,1.);gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(resolution*mix(.12+max(0.,age)*.12,.005+.008*seed,air)/max(.12,-mv.z),1.,95.);
      if(age<0.||age>life||world.y>=level){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;}
    }`,
  );
  const origin = new THREE.Vector3(),
    last = new THREE.Vector3(Infinity, Infinity, Infinity),
    right = new THREE.Vector3(),
    forward = new THREE.Vector3();
  let index = 0,
    lastTime = 0,
    airCount = 0,
    siltCount = 0,
    previous: DiveWater | undefined;
  function emit(time: number, kind: number, spread: number) {
    const seed = Math.random();
    pos.setXYZ(index, origin.x + (seed - 0.5) * spread, origin.y, origin.z + (Math.random() - 0.5) * spread);
    release.setXYZ(index, time, kind, seed);
    index = (index + 1) % capacity;
  }
  return {
    group,
    update(water: DiveWater, camera: THREE.PerspectiveCamera, gear: DiveGear, time: number, height: number) {
      const eye = camera.position,
        dt = Math.min(0.1, Math.max(0, time - lastTime)),
        distance = last.distanceTo(eye);
      if (previous !== water || distance > 5) {
        for (let i = 0; i < capacity; i++) release.setX(i, -100);
        release.needsUpdate = true;
        airCount = siltCount = 0;
      }
      const speed = dt > 0 && distance < 5 ? distance / dt : 0;
      last.copy(eye);
      previous = water;
      lastTime = time;
      uniforms.resolution.value = height;
      camera.getWorldDirection(forward);
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      const bottom = water.bed(eye.x, eye.z),
        clearance = eye.y - bottom;
      airCount += gear === 'scuba' && eye.y < water.surface + 0.1 ? dt * exhale(time) * 26 : 0;
      siltCount += dt * Math.min(2.5, speed) * Math.max(0, 1 - clearance / (gear === 'sub' ? 1.35 : 0.92)) * 12;
      if (airCount < 1 && siltCount < 1) return;
      while (airCount >= 1) {
        origin
          .copy(eye)
          .addScaledVector(right, (Math.random() > 0.5 ? 1 : -1) * (0.14 + Math.random() * 0.06))
          .addScaledVector(forward, 0.23);
        origin.y -= 0.19;
        emit(time, 1, 0.055);
        airCount--;
      }
      while (siltCount >= 1) {
        origin.copy(eye).addScaledVector(forward, -0.72);
        origin.y = water.bed(origin.x, origin.z) + 0.07;
        emit(time, 2, 0.66);
        siltCount--;
      }
      pos.needsUpdate = release.needsUpdate = true;
    },
  };
}
