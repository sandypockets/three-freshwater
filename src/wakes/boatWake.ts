import * as THREE from 'three';
import type { Boat } from '../boating/boat';
import type { BoatModel } from '../boating/boatModel';
import { cockpitUniforms, cockpitVolume, setCockpit } from '../boating/runaboutInterior';
import type { PontoonContact } from './pontoonWake';
import { releaseStations } from '../boating/boatEncounter';
import { createBoatContact, type Waterline } from '../boating/boatContact';
import { foamTexture } from './boatFoam';
import { createBoatRipples } from './boatRipples';
import { createBoatTrail } from './boatTrail';
import { createSprayFan } from './boatSprayFan';
import { resetWetLine, trackWetLine } from '../boating/runaboutWetLine';
import { locateBoatPropeller, type PropellerFrame } from '../boating/boatPropeller';

function createSpray(light: THREE.IUniform, tubes:PontoonContact) {
  const capacity = 4096;
  const position = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const life = new THREE.BufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const velocity = new Float32Array(capacity * 3);
  const travel = new THREE.BufferAttribute(velocity,3).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position).setAttribute('life', life).setAttribute('travel',travel);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...cockpitUniforms, light, pixels: { value: 800 } }, transparent: true, depthWrite: false,
    vertexShader: `
      ${cockpitVolume}
      attribute vec2 life; attribute vec3 travel; varying vec2 axis;
      uniform float pixels;
      varying float alpha, mist;
      void main() {
        if (life.x<=0.) {
          gl_PointSize = 1.;
          gl_Position = vec4(2.,2.,2.,1.);
          return;
        }
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        vec2 direction = (mat3(modelViewMatrix)*travel).xy;
        axis = direction/max(.001,length(direction)); axis.y *= -1.;
        mist = life.y;
        alpha = inCockpit(position,.055) ? 0. : life.x * (1. - .42 * mist);
        float diameter = pixels * (.015 + .031 * mist + .021 * (1. - life.x)) / max(.1,-eye.z);
        gl_PointSize = clamp(diameter,1.,35.);
        alpha *= min(1.,diameter*diameter);
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      varying float alpha, mist; varying vec2 axis; uniform vec3 light;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r = length(vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x))*mix(2.8,1.6,mist)));
        float coverage = (1. - smoothstep(.02, 1., r)) * alpha;
        if (coverage < .014) discard;
        gl_FragColor = vec4(light * mix(vec3(.54,.72,.73),vec3(.94,.97,.95), 1.-r), coverage * mix(.51,.28,mist));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false; mesh.name = 'boat-spray'; mesh.renderOrder = 4;
  let debt = 0, next = 0, count = 0;
  const at = new THREE.Vector3(), fwd = new THREE.Vector3();
  function update(boat: Boat, dt: number, pixels: number, wet: boolean, propeller?: PropellerFrame) {
    const engine = boat.spec.engine, runabout = boat.spec.id === 'runabout', speed = boat.surge;
    material.uniforms.pixels.value = pixels;
    boat.forward(fwd).setY(0).normalize();
    const drive = wet && engine && speed > 2.2 ? boat.spray : 0;
    const jetPower = engine && boat.throttle > 0 ? boat.churn*drive : 0;
    const jetRate = jetPower*(runabout ? 5800 : 920);
    const rate = drive*(runabout ? 780 : 345)+jetRate;
    debt += dt*rate;
    while (debt >= 1) {
      debt--;
      const jet = Math.random()*rate < jetRate;
      const side = Math.random() < .5 ? -1 : 1;
      const r = Math.random(), fine = Math.random();
      const x = jet ? engine!.prop[0] - .18 : 1.7 - boat.plane * 1.2 - r * 1.65;
      const z = jet ? (r - .5) * .33 : side * (.76 + r * .24);
      const axis = jet && propeller ? propeller.axis : fwd;
      if (!runabout && !jet) {
        const station = (side<0 ? 0 : releaseStations)+Math.floor(r*releaseStations);
        const root = tubes.roots[station];
        if (!root.w) continue;
        at.set(boat.position.x+fwd.x*root.x-fwd.z*root.z,root.y,boat.position.z+fwd.z*root.x+fwd.x*root.z);
      } else if (jet && propeller) {
        at.copy(propeller.hub).addScaledVector(axis,-.23-r*.28);
        at.x -= axis.z*z; at.z += axis.x*z;
      } else boat.point(at.set(x, 0, z), at);
      const along = jet ? -2.1 - r * speed * .32 : speed * (.15 + fine * .34);
      const outward = jet ? side * r * (1.3+fine*1.7) : side * (1.15 + speed * (.055 + r * .105));
      const back = debt/rate;
      const height = jet ? .105 : runabout ? .055 : at.y+.055;
      position.setXYZ(next,at.x-boat.velocity.x*back,boat.level+height,at.z-boat.velocity.z*back);
      velocity[next * 3] = axis.x * along - axis.z * outward;
      velocity[next * 3 + 1] = (jet ? 1.19 : .62) + drive * (jet ? 2.25 : 1.9) * fine;
      velocity[next * 3 + 2] = axis.z * along + axis.x * outward;
      life.setXY(next, 1+(dt-back)*1.25, fine);
      next = (next + 1) % capacity;
      count = Math.min(capacity, count + 1);
    }
    const drag = Math.exp(-dt * 1.35);
    let airborne = false;
    for (let i = 0; i < count; i++) {
      if (!life.getX(i)) continue;
      const j = i * 3;
      const age = Math.max(0,dt-Math.max(0,life.getX(i)-1)/1.25);
      const damping = age===dt ? drag : Math.exp(-age*1.35);
      velocity[j] *= damping; velocity[j + 2] *= damping;
      const y = position.getY(i) + age*(velocity[j+1]-4.905*age);
      velocity[j+1] -= 9.81*age;
      position.setXYZ(i, position.getX(i)+age*velocity[j], y, position.getZ(i)+age*velocity[j+2]);
      const remaining = y < boat.level ? 0 : Math.max(0, life.getX(i) - dt * 1.25);
      life.setX(i, remaining);
      if (remaining) airborne = true;
    }
    if (!airborne) next = count = 0;
    geometry.setDrawRange(0, count);
    travel.needsUpdate = position.needsUpdate = life.needsUpdate = true;
  }
  function clear() { count = debt = next = 0; geometry.setDrawRange(0, 0); }
  clear();
  return { mesh, update, clear, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}

export function createWake(scene: THREE.Scene, overlay: number, foam?: THREE.Texture, pixels?: Uint8Array<ArrayBuffer>) {
  const group = new THREE.Group();
  const bubbles = foamTexture(pixels);
  const foamMap = foam ?? bubbles;
  foamMap.wrapS = foamMap.wrapT = THREE.RepeatWrapping; foamMap.anisotropy = 8;
  const uniforms = { ...cockpitUniforms, spraySun:{value:new THREE.Vector3(0,1,0)}, foamMap:{value:foamMap}, light: { value: new THREE.Color() }, time: { value: 0 }, bubbles: { value: bubbles } };
  const driveFrame = { hub: new THREE.Vector3(), axis: new THREE.Vector3() };
  const trail = createBoatTrail(uniforms), contact = createBoatContact(uniforms);
  const ripples = createBoatRipples(uniforms), spray = createSpray(uniforms.light,contact.pontoon);
  const sprayFan = createSprayFan(contact.mesh,uniforms,contact.pontoon);
  for (const effect of [trail, contact, ripples, spray, sprayFan]) {
    effect.mesh.traverse(object => object.layers.set(overlay));
    group.add(effect.mesh);
  }
  scene.add(group);
  let release: Waterline | null = null;
  let lastLevel = NaN, propeller:PropellerFrame | undefined;
  function clear() {
    setCockpit();
    resetWetLine();
    trail.clear(); spray.clear(); ripples.clear(); sprayFan.clear();
    contact.mesh.geometry.setDrawRange(0, 0);
    contact.pontoon.clear();
    lastLevel = NaN;
    propeller = undefined;
    release = null;
  }
  return {
    get release() { return release; },
    get propeller() { return propeller; },
    sources: { trail: trail.mesh, contact: contact.mesh, pontoon: contact.pontoon, eddies: ripples.mesh, impacts: sprayFan.impacts },
    update(boat: Boat, model: BoatModel, delta: number, daylight: THREE.Color, pixels: number, afloat: boolean, chamberLevel?: (x: number, z: number) => number, swell?: (x: number, z: number, t: number) => number, sun?: THREE.Vector3) {
      if (Math.abs(boat.level - lastLevel) > .2) clear();
      else if (Math.abs(boat.level - lastLevel) > .001) ripples.clear();
      lastLevel = boat.level;
      uniforms.time.value += delta;
      uniforms.light.value.copy(daylight);
      if (sun) uniforms.spraySun.value.copy(sun);
      const wet = afloat && boat.immersed > 0;
      trackWetLine(boat,wet ? swell : undefined);
      const ends = contact.update(boat, model, wet, boat.spec.id === 'canoe' ? undefined : swell);
      release = boat.spec.id === 'runabout' ? ends : null;
      propeller = wet ? locateBoatPropeller(boat, model.meta, driveFrame) : undefined;
      contact.pontoon.drive(boat,propeller);
      trail.update(boat, uniforms.time.value, ends, chamberLevel, propeller);
      ripples.update(boat, uniforms.time.value, wet, propeller);
      spray.update(boat, delta, pixels, wet, propeller);
      sprayFan.update(boat, pixels, delta, propeller, swell, release?.speeds);
    },
    clear,
    group, bubbles,
    set visible(on: boolean) { group.visible = on; },
    dispose() {
      resetWetLine();
      for (const effect of [trail, contact, ripples, spray, sprayFan]) effect.dispose();
      uniforms.bubbles.value.dispose();
      if (foamMap !== bubbles) foamMap.dispose();
      group.removeFromParent();
    },
  };
}
export type Wake = ReturnType<typeof createWake>;
