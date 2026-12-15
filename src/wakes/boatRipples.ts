import * as THREE from 'three';
import type { Boat } from '../boating/boat';
import { foamPattern, surfaceBlend } from './boatFoam';
import type { PropellerFrame } from '../boating/boatPropeller';
import { cockpitVolume } from '../boating/runaboutInterior';

const capacity = 40;

export function createBoatRipples(uniforms: Record<string, THREE.IUniform>) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  geometry.rotateX(-Math.PI / 2);
  const pulse = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const drift = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('pulse', pulse).setAttribute('drift', drift);
  const material = new THREE.ShaderMaterial({
    ...surfaceBlend, uniforms,
    vertexShader:`
      varying vec3 foamPosition;
      uniform float time;
      attribute vec3 pulse;
      attribute vec2 drift;
      varying vec2 disk; varying vec3 event;
      void main() {
        disk = uv * 2. - 1.;
        float age = max(0., time - pulse.x);
        event = vec3(age, pulse.yz);
        float spread = (.16 + .30 * age + .18 * pulse.z) * (1. + pulse.z);
        vec4 at = instanceMatrix * vec4(position * spread, 1.);
        at.xz += drift*(1.-exp(-age*.94));
        foamPosition = (modelMatrix * at).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * at;
      }`,
    fragmentShader:`
      ${cockpitVolume}
      varying vec3 foamPosition;
      varying vec2 disk; varying vec3 event;
      ${foamPattern}
      void main() {
        if (inCockpit(foamPosition,0.)) discard;
        float age = event.x, motor = event.z;
        if (age > 3.5 || event.y <= 0.) discard;
        vec3 grain = froth(disk * (.9 + age), age);
        float bend = sin(disk.y * 3.8 + age) * .13;
        float d = length(vec2(disk.x * 1.12 + bend, disk.y)) + (grain.x - .5) * .15;
        float wave = .5 + .5 * cos(d * 25. - age * 2.);
        float arc = .17 + .83 * smoothstep(.12,.75, grain.x + .25 * sin(disk.x * 4. + age));
        float rings = smoothstep(.46, .99, wave) * smoothstep(.15,.62,d) * arc;
        float foam = (1.-smoothstep(.18,.81,d)) * (.45 * grain.x + .55 * grain.y) * exp(-age * 1.1);
        float fade = exp(-age * .85) * smoothstep(0., .075, age) * (1.-smoothstep(.76,.99,d));
        float alpha = (.28 * rings + foam * (.39 + motor)) * fade * event.y;
        if (alpha < .003) discard;
        gl_FragColor = vec4(foamLight(.17 + .75 * max(rings, foam)), alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'boat-eddies';
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  const matrix = new THREE.Matrix4(), at = new THREE.Vector3();
  let next = 0, last = -Infinity, stern = 0, bow = 0;

  function emit(x: number, level: number, z: number, time: number, strength: number, motor: number, dx = 0, dz = 0) {
    mesh.setMatrixAt(next, matrix.makeTranslation(x, level + .024, z));
    pulse.setXYZ(next, time, strength, motor);
    drift.setXY(next, dx, dz);
    mesh.count = Math.min(capacity, mesh.count + 1);
    next = (next + 1) % capacity;
    mesh.instanceMatrix.needsUpdate = pulse.needsUpdate = drift.needsUpdate = true;
  }

  function update(boat: Boat, time: number, wet: boolean, propeller?: PropellerFrame) {
    const engine = boat.spec.engine, strokes = boat.strokes;
    if (engine && wet && boat.churn > .04 && (boat.surge < 4 || boat.throttle < 0) && time - last > .14) {
      if (propeller) {
        const { hub, axis } = propeller;
        const sign = boat.throttle < 0 ? 1 : -1;
        const side = sign > 0 ? (next % 2 ? .86 : -.86) : .18 * Math.sin(next * 2.4);
        const thrust = (1.4 + boat.churn * 1.9) * sign;
        at.copy(hub).addScaledVector(axis, sign * .32);
        emit(at.x - axis.z * side * .4, boat.level, at.z + axis.x * side * .4, time, boat.churn * .73, 1,
          axis.x * thrust - axis.z * side, axis.z * thrust + axis.x * side);
      } else {
        boat.point(at.set(engine.prop[0] - .25, 0, 0), at);
        emit(at.x, boat.level, at.z, time, boat.churn, 1);
      }
      last = time;
    }
    if (wet && boat.spec.paddles && strokes.resting < .6) {
      for (const rear of [true, false]) {
        const stroke = rear ? strokes.stern : strokes.bow;
        if ((rear ? stern : bow) >= .55 || stroke < .55) continue;
        const [x, z] = rear ? boat.spec.paddles.stern : boat.spec.paddles.bow;
        boat.point(at.set(x - Math.sign(strokes.ahead) * .38, 0, z * 1.45), at);
        emit(at.x, boat.level, at.z, time, 1 - strokes.resting, 0);
      }
    }
    stern = strokes.stern;
    bow = strokes.bow;
  }

  return {
    mesh, update,
    clear() { next = mesh.count = 0; last = -Infinity; stern = bow = 0; },
    dispose() { mesh.dispose(); geometry.dispose(); material.dispose(); mesh.removeFromParent(); },
  };
}
