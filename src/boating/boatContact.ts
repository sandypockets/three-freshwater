import * as THREE from 'three';
import type { Boat } from './boat';
import type { BoatModel } from './boatModel';
import { foamPattern, surfaceBlend } from '../wakes/boatFoam';
import { cockpitVolume, setCockpit } from './runaboutInterior';
import { chineLoad, sprayPressure } from './boatEncounter';
import { createPontoonContact } from '../wakes/pontoonWake';
import { cutHull } from '../water/surfaces';

export interface Waterline {
  stern: number; bow: number; port: number; starboard: number;
  widths: THREE.Vector2; speeds: THREE.Vector2;
}

type Pair = [number, number];
interface Station { x: number; section: Pair[] }

function symmetricSection(half: Pair[], centre = 0): Pair[] {
  return [...half, ...half.slice().reverse().map(([z, y]): Pair => [2 * centre - z, y])];
}

function hullSections(model: BoatModel): Station[][] {
  const meta = model.meta;
  if (meta?.tubes) return meta.tubes.map(tube => {
    const circle = (bottom: number, top: number, radius: number): Pair[] =>
      Array.from({ length: 24 }, (_, i) => {
        const a = i * Math.PI / 12;
        return [-tube.y + radius * Math.sin(a), (top + bottom) / 2 - (top - bottom) / 2 * Math.cos(a)];
      });
    const profile = tube.profile.map(([x, bottom, top, r]) => ({ x, section: circle(bottom, top, r) }));
    return [{ x: tube.stern, section: profile[0].section }, { x: 0, section: profile[0].section }, ...profile];
  });
  if (meta?.sections) {
    const stations: Station[] = [];
    for (const [index,station] of meta.sections.entries()) {
      const previous = meta.sections[index-1];
      if (previous && meta.id==='runabout' && previous.points.length===station.points.length) {
        const steps = Math.ceil((station.x-previous.x)/.29);
        for (let step=1; step<steps; step++) {
          const t = step/steps;
          const half = station.points.map(([z,h],i): Pair => [
            THREE.MathUtils.lerp(previous.points[i][0],z,t),
            THREE.MathUtils.lerp(previous.points[i][1],h,t),
          ]);
          stations.push({x:THREE.MathUtils.lerp(previous.x,station.x,t),section:symmetricSection(half)});
        }
      }
      stations.push({ x:station.x, section:symmetricSection(station.points) });
    }
    for (const [x, y] of meta.keel ?? []) {
      if (x < meta.sections[0].x || x > meta.sections[meta.sections.length - 1].x) {
        stations.push({ x, section: [[0, y], [0, y + .6]] });
      }
    }
    return [stations.sort((a, b) => a.x - b.x)];
  }
  const edges = new Map<number, number>();
  for (const p of model.outline) edges.set(p.x, Math.max(edges.get(p.x) ?? 0, Math.abs(p.y)));
  return [[...edges].sort(([a], [b]) => a - b).map(([x, w]) => ({ x, section: symmetricSection([[0, -.18], [w, -.02], [w, .5]]) }))];
}

export function createBoatContact(uniforms: { bubbles: THREE.IUniform; light: THREE.IUniform; time: THREE.IUniform }) {
  const pontoon = createPontoonContact();
  const maxPoints = 256;
  const position = new THREE.BufferAttribute(new Float32Array(maxPoints * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const sprayRoot = new THREE.BufferAttribute(new Float32Array(maxPoints*6),3).setUsage(THREE.DynamicDrawUsage);
  const load = new THREE.BufferAttribute(new Float32Array(maxPoints * 2),1).setUsage(THREE.DynamicDrawUsage);
  const band = new THREE.BufferAttribute(new Float32Array(maxPoints * 4), 2).setUsage(THREE.DynamicDrawUsage);
  const index = new THREE.BufferAttribute(new Uint16Array(maxPoints * 6), 1).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position).setAttribute('band', band).setAttribute('entryLoad',load).setAttribute('sprayRoot',sprayRoot).setIndex(index);
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    ...surfaceBlend, uniforms: { ...uniforms, strength: { value: 0 }, motor: { value: 0 }, planing: { value: 0 } },
    vertexShader: `
      varying vec3 foamPosition;
      attribute vec2 band;
      attribute float entryLoad;
      varying float pressureLoad;
      varying vec2 vBand, water;
      void main() {
        pressureLoad = entryLoad; vBand = band; water = (modelMatrix * vec4(position, 1.)).xz;
        foamPosition = (modelMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      ${cockpitVolume}
      varying vec3 foamPosition;
      uniform float time, strength, motor;
      varying vec2 vBand, water;
      ${foamPattern}
      void main() {
        if (inCockpit(foamPosition,0.)) discard;
        vec3 grain = froth(water * 1.55, time);
        float rim = vBand.y, bow = vBand.x, broken = grain.x - .5;
        float lip = rim - (.35 + .17 * broken + .06 * grain.y);
        float ridge = exp(-lip * lip * 45.);
        float body = 1. - smoothstep(.08, .86, rim - broken * .28);
        float shoulder = .04 + .96 * smoothstep(.0, .43, bow);
        float foam = shoulder * strength * body * (.10 + .69 * motor) * (.22 + .66 * grain.y + .35 * grain.x);
        float wave = shoulder * strength * ridge * (.11 + .44 * bow);
        float contact = (1. - smoothstep(.0, .19, rim)) * .15;
        float alpha = foam + wave + contact;
        if (alpha < .003) discard;
        vec3 tint = mix(light * vec3(.17,.30,.33), foamLight(.82), (foam + wave * .7) / alpha);
        gl_FragColor = vec4(tint, min(.9, alpha));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'boat-hull-foam'; mesh.renderOrder = 3; mesh.frustumCulled = false;
  const localUp = new THREE.Vector3(), inverse = new THREE.Quaternion(), projected = new THREE.Vector3();
  const outline: THREE.Vector2[] = [];
  const ends: Waterline = { stern:0, bow:0, port:1, starboard:1, widths:new THREE.Vector2(), speeds:new THREE.Vector2() };
  let currentModel: BoatModel | undefined, authored = false, sections: Station[][] = [];
  const tubeHeights = new Map<number,THREE.Vector3>();

  function update(boat: Boat, model: BoatModel, wet: boolean, swell?: (x: number, z: number, t: number) => number) {
    if (model !== currentModel || model.authored !== authored) {
      currentModel = model; authored = model.authored; sections = hullSections(model);
      tubeHeights.clear();
      if (model.meta?.tubes) for (const stations of sections) {
        for (const {x} of stations) if (!tubeHeights.has(x)) tubeHeights.set(x,new THREE.Vector3());
      }
    }
    const heading = boat.heading, surge = boat.surge, spec = boat.spec, canoe = spec.id === 'canoe';
    const strength = THREE.MathUtils.smoothstep(Math.abs(surge), .1, canoe ? 2.3 : 8.);
    material.uniforms.strength.value = strength;
    material.uniforms.motor.value = Number(!canoe);
    material.uniforms.planing.value = spec.id === 'runabout' ? boat.plane : 0;
    mesh.position.set(boat.position.x, boat.level + .023, boat.position.z);
    mesh.rotation.y = -heading;
    inverse.copy(boat.orientation).invert();
    localUp.set(0, 1, 0).applyQuaternion(inverse);
    const offset = boat.position.y - boat.level, cos = Math.cos(heading), sin = Math.sin(heading);
    const surfaceAt = (x: number, z: number) => swell?.(boat.position.x+cos*x-sin*z,boat.position.z+sin*x+cos*z,boat.clock) ?? 0;
    let vertices = 0, indices = 0;
    outline.length = 0;
    ends.widths.set(0,0); ends.speeds.set(0,0);
    ends.stern = Infinity; ends.bow = -Infinity;
    let leftSum = 0, rightSum = 0, leftWeight = 0, rightWeight = 0;
    const runabout = spec.id==='runabout';
    const planing = runabout && surge>0;
    const drift = -sin*boat.velocity.x + cos*boat.velocity.z;
    pontoon.begin(boat,model.meta?.tubes);
    const half = spec.beam*.5;
    if (wet) for (const [x,row] of tubeHeights) row.set(surfaceAt(x,-half),surfaceAt(x,0),surfaceAt(x,half));
    if (wet && localUp.y > .25) for (const [sectionIndex,stations] of sections.entries()) {
      const port: THREE.Vector2[] = [], starboard: THREE.Vector2[] = [];
      let previous: { x: number; bottom: number; keel: number } | undefined;
      const project = (x: number, z: number, rise=0, surface=surfaceAt(x,z)) => {
        const y = (surface+rise-offset-x*localUp.x-z*localUp.z)/localUp.y;
        projected.set(x, y, z).applyQuaternion(boat.orientation);
        return new THREE.Vector2(cos * projected.x + sin * projected.z, -sin * projected.x + cos * projected.z);
      };
      for (const { x, section } of stations) {
        let lo = Infinity, hi = -Infinity, bottom = Infinity, keel = 0;
        const row = tubeHeights.get(x);
        const left = row?.x ?? surfaceAt(x,-half), right = row?.z ?? surfaceAt(x,half);
        const height = row?.y ?? surfaceAt(x,0);
        const leftSlope = (height-left)/half, rightSlope = (right-height)/half;
        for (let i = 0; i < section.length; i++) {
          const [a, ya] = section[i], [b, yb] = section[(i + 1) % section.length];
          const da = offset-height + x * localUp.x + ya * localUp.y + a * (localUp.z-(a<0?leftSlope:rightSlope));
          const db = offset-height + x * localUp.x + yb * localUp.y + b * (localUp.z-(b<0?leftSlope:rightSlope));
          if (da < bottom) { bottom = da; keel = a; }
          if ((da <= 0) === (db <= 0)) continue;
          const z = a + (b - a) * da / (da - db);
          lo = Math.min(lo, z); hi = Math.max(hi, z);
        }
        if (previous && (bottom < 0) !== (previous.bottom < 0)) {
          const t = previous.bottom / (previous.bottom - bottom);
          const tip = project(THREE.MathUtils.lerp(previous.x, x, t), THREE.MathUtils.lerp(previous.keel, keel, t));
          port.push(tip); starboard.push(tip);
        }
        if (hi >= lo) {
          port.push(project(x,lo,0,row && height+lo*(lo<0 ? leftSlope : rightSlope)));
          starboard.push(project(x,hi,0,row && height+hi*(hi<0 ? leftSlope : rightSlope)));
        }
        previous = { x, bottom, keel };
      }
      const ring = [...port, ...starboard.reverse()].filter((p, i, a) => p.distanceToSquared(a[(i + 1) % a.length]) > 1e-9);
      if (ring.length < 3) continue;
      if (sections.length === 1 && spec.id !== 'pontoon') outline.push(...ring);
      const start = vertices, n = ring.length, stern = ring[0].x, bow = Math.max(...ring.map(p => p.x));
      const tube = model.meta?.tubes?.[sectionIndex];
      if (tube && pontoon.active) pontoon.touch(boat,tube,bow,stern,ring,drift,swell);
      ends.stern = Math.min(ends.stern, ...ring.map(p => p.x));
      ends.bow = Math.max(ends.bow, bow);
      for (let i = 0; i < n; i++) {
        const p = ring[i], prev = ring[(i + n - 1) % n], next = ring[(i + 1) % n];
        const dx = next.x - prev.x, dz = next.y - prev.y, len = Math.hypot(dx, dz) || 1;
        const nx = dz / len, nz = -dx / len;
        const along = THREE.MathUtils.clamp((p.x - stern) / Math.max(.1, bow - stern), 0, 1);
        const front = surge < -.1 ? 1 - along : along;
        const encounter = planing
          ? chineLoad(boat,swell,boat.position.x+cos*p.x-sin*p.y,boat.position.z+sin*p.x+cos*p.y) : 1;
        const side = p.y<0 ? -1 : 1;
        const lateral = side*(drift-boat.omega.y*p.x);
        const penetration = Math.max(0,nx*surge+Math.abs(nz)*lateral);
        const compression = .83+.42*Math.tanh(penetration*.23)+.24*Math.tanh(lateral*.5);
        const impulse = planing ? encounter*compression*(1+.53*side*boat.roll) : 1;
        const weight = Math.abs(dx)*(.25+front*(1-front)*3);
        if (runabout) {
          const iSide = side<0 ? 0 : 1;
          const wetBeam = Math.abs(p.y)*(1-THREE.MathUtils.smoothstep(front,.24,.62));
          ends.widths.setComponent(iSide,Math.max(ends.widths.getComponent(iSide),wetBeam));
          const velocity = .91+.09*Math.abs(surge)+.34*penetration+.52*lateral;
          ends.speeds.setComponent(iSide,ends.speeds.getComponent(iSide)+weight*THREE.MathUtils.clamp(velocity,.35,6));
        }
        if (p.y<0) { leftSum+=weight*impulse; leftWeight+=weight; }
        else { rightSum+=weight*impulse; rightWeight+=weight; }
        load.setX(vertices,impulse); load.setX(vertices+1,impulse);
        const level = surfaceAt(p.x,p.y);
        const rise = planing ? Math.min(.26,strength*impulse*sprayPressure(front)*.155) : 0;
        let rim = p.y;
        if (rise>.001) {
          const station = stations.reduce((best,next)=>Math.abs(next.x-p.x)<Math.abs(best.x-p.x) ? next : best);
          const profile = station.section;
          for (let j=0;j<profile.length;j++) {
            const [z0,y0] = profile[j], [z1,y1] = profile[(j+1)%profile.length];
            const a = offset+station.x*localUp.x+z0*localUp.z+y0*localUp.y-level-rise;
            const b = offset+station.x*localUp.x+z1*localUp.z+y1*localUp.y-level-rise;
            if ((a<=0)===(b<=0)) continue;
            const edge = project(station.x,THREE.MathUtils.lerp(z0,z1,a/(a-b)),rise);
            if (side*(edge.y-rim)>0) rim = edge.y;
          }
        }
        sprayRoot.setXYZ(vertices,p.x,level+rise,rim+side*.035);
        const width = .065 + strength * (.12 + (canoe ? .3 : .92) * (1. - .55 * front))*Math.sqrt(impulse);
        position.setXYZ(vertices, p.x - .026 * nx, level, p.y - .026 * nz);
        position.setXYZ(vertices + 1, p.x + width * nx - Math.sign(surge) * strength * front * width * .85, level, p.y + width * nz + (rim-p.y)*.71);
        band.setXY(vertices, front, 0); band.setXY(vertices + 1, front, 1);
        const nextVertex = start + 2 * ((i + 1) % n);
        index.array.set([vertices, nextVertex, vertices + 1, vertices + 1, nextVertex, nextVertex + 1], indices);
        vertices += 2; indices += 6;
      }
    }
    cutHull(wet ? outline : null, boat.position.x, boat.position.z, heading);
    setCockpit(boat,model.meta?.sections);
    geometry.setDrawRange(0, indices);
    ends.port = leftWeight ? leftSum/leftWeight : 1;
    ends.starboard = rightWeight ? rightSum/rightWeight : 1;
    ends.speeds.x /= leftWeight || 1;
    ends.speeds.y /= rightWeight || 1;
    sprayRoot.needsUpdate = load.needsUpdate = position.needsUpdate = band.needsUpdate = index.needsUpdate = true;
    return Number.isFinite(ends.stern) ? ends : null;
  }
  return { mesh, pontoon, update, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}
