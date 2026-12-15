import { cockpitVolume } from '../boating/runaboutInterior';
import * as THREE from 'three';
import type { Waterline } from '../boating/boatContact';
import type { Boat } from '../boating/boat';
import type { PropellerFrame } from '../boating/boatPropeller';
import { runaboutWash, sprayMargin } from './runaboutWash';
import { pontoonWash } from './pontoonWash';
import { pontoonDivergence } from './pontoonWake';
import { foamPattern, surfaceBlend } from './boatFoam';

const CAPACITY = 480, COLUMNS = 5;
interface Row {
  x: number; y: number; z: number; dx: number; dz: number; birth: number; distance: number;
  offset: number; deflection: number; hubDistance: number; bank: number; port:number; starboard:number;
  speed: number; churn: number; spread: number; width: number; reach: number; segment: number;
}

export function createBoatTrail(uniforms: { bubbles: THREE.IUniform; light: THREE.IUniform }) {
  const position = new THREE.BufferAttribute(new Float32Array(CAPACITY * COLUMNS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const section = new THREE.BufferAttribute(new Float32Array(CAPACITY * COLUMNS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const flow = new THREE.BufferAttribute(new Float32Array(CAPACITY * COLUMNS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const load = new THREE.BufferAttribute(new Float32Array(CAPACITY * COLUMNS * 2),2).setUsage(THREE.DynamicDrawUsage);
  const motor = new THREE.BufferAttribute(new Float32Array(CAPACITY * COLUMNS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const index = new THREE.BufferAttribute(new Uint16Array((CAPACITY - 1) * (COLUMNS - 1) * 6), 1).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position).setAttribute('section', section).setAttribute('flow', flow).setAttribute('motorFlow', motor).setAttribute('loads',load).setIndex(index);
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    ...surfaceBlend, uniforms: { ...uniforms, canoe: { value: 0 }, pontoon: { value: 0 } },
    vertexShader: `
      varying vec3 foamPosition;
      attribute vec4 section;
      attribute vec3 flow;
      attribute vec4 motorFlow;
      attribute vec2 loads;
      varying vec2 entryLoads;
      varying vec4 propeller;
      varying vec4 crossSection;
      varying vec3 current;
      void main() {
        crossSection = section; current = flow; propeller = motorFlow; entryLoads = loads;
        foamPosition = (modelMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      ${cockpitVolume}
      varying vec3 foamPosition;
      varying vec4 crossSection;
      varying vec3 current;
      uniform float canoe, pontoon;
      ${foamPattern}
      #define SURFACE_OVERLAY
      ${runaboutWash}
      ${pontoonWash}
      void main() {
        if (inCockpit(foamPosition,0.)) discard;
        float lateral = crossSection.x, width = max(.05, crossSection.y), age = max(0., crossSection.z), along = crossSection.w;
        float speed = max(0., current.x), fade = clamp(current.z, 0., 1.);
        float across = abs(lateral), drive = smoothstep(.16, mix(7., 1.65, canoe), speed);
        vec3 grain = froth(vec2(along * .78, lateral), age);
        float irregular = grain.x - .5;
        if (canoe + pontoon < .5) {
          vec4 wash = planingWake(crossSection,current,bubbles);
          float white = clamp(wash.g*(.43+.60*grain.y+.37*grain.x),0.,1.);
          float film = clamp(white+.26*wash.b+.48*abs(wash.r),0.,.92);
          gl_FragColor = vec4(mix(light*vec3(.14,.29,.26),foamLight(.9),white/max(.01,film)),film);
          #include <colorspace_fragment>
          return;
        }
        vec4 propWash = pontoon>.5 ? pontoonWash(crossSection,current,bubbles) : vec4(0.);
        float aeration = .52*propWash.g+.26*propWash.b;
        float edge = across / width;
        float lip = .77 + irregular * .15 + .035 * sin(along * 1.45 + lateral * .8);
        float d = (edge - lip) * width;
        float crestWidth = .12 + .07 * sqrt(age) + .07 * drive;
        float crest = exp(-d * d / (crestWidth * crestWidth));
        float phase = along * (1.55 + .55 * canoe) + (1. - edge) * 8.2 - age * .75 + irregular * 1.7;
        float comb = .5 + .5 * cos(phase);
        float feather = smoothstep(.14, .78, comb);
        float face = exp(-abs(d + crestWidth * 1.6) / (crestWidth * 1.4));
        float folds = cos(d * 6.4 - along * 1.05 - age * .8 + irregular * 1.8);
        float shoulders = smoothstep(.18, .92, folds) * exp(-abs(d + .65) / 1.05) * (1. - smoothstep(-.22, .0, d));
        float heel = 1.+propeller.w*sign(lateral)*.48;
        float wave = heel * drive * (crest * (.28 + .65 * feather) + face * .25 + shoulders * .46);
        float inner = sin(phase + abs(d) * 2.2);
        float ripples = drive * (1. - smoothstep(.54, .94, edge)) * (.5 + .5 * inner) * exp(-age / 6.);
        float breaking = heel * (crest * feather + .38 * shoulders) * drive * (.13 + .59 * smoothstep(2., 12., speed)) * exp(-age / 3.2);
        float density = clamp(aeration * (.54 + .72 * irregular) + breaking, 0., 1.);
        float cells = smoothstep(.24, .78, density + irregular * .9 + grain.y * .38);
        float foam = density * (.18 + .82 * cells) + grain.y * sqrt(density) * .42;
        float sheen = wave * (.60 - .35 * canoe) + ripples * (.045 + .065 * canoe);
        float alpha = (foam * .92 + aeration * .23 + sheen) * fade * (1. - smoothstep(.93, 1., edge));
        if (alpha < .003) discard;
        vec3 waveColor = light * mix(vec3(.055,.15,.17), vec3(.54,.69,.72), crest * (.40 + .6 * feather) + .09 * inner);
        vec3 water = mix(waveColor, foamLight(.06), aeration / max(.001, aeration + sheen));
        vec3 color = mix(water, foamLight(.48 + .47 * cells + .05 * grain.z), clamp(foam / max(.001, sheen + foam + aeration * .15), 0., 1.));
        float shoulderEntry = smoothstep(0., .54, age * speed);
        gl_FragColor = vec4(color, min(.94, alpha) * mix(1., shoulderEntry, smoothstep(.36, .7, edge)));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = 'boat-wake';
  mesh.renderOrder = 2;
  const history: Row[] = [];
  let segment = 0, emitting = false, reverse = false;

  function clear() {
    history.length = 0;
    emitting = false;
    geometry.setDrawRange(0, 0);
  }

  function update(boat: Boat, clock: number, ends: Waterline | null, chamberLevel?: (x: number, z: number) => number, propeller?: PropellerFrame) {
    const { spec } = boat, speed = Math.hypot(boat.velocity.x, boat.velocity.z);
    const canoe = spec.id === 'canoe', pontoon = spec.id === 'pontoon';
    material.uniforms.canoe.value = Number(canoe);
    material.uniforms.pontoon.value = Number(pontoon);
    while (history.length && clock - history[history.length - 1].birth > 22) history.pop();
    const underway = ends !== null && speed > .14;
    let head: Row | undefined;
    if (underway) {
      const astern = boat.surge < -.14;
      if (!emitting || astern !== reverse) segment++;
      reverse = astern;
      const end = astern ? ends.bow - .15 : ends.stern + (canoe ? .12 : pontoon ? .47 : .19);
      const heading = boat.heading;
      const x = boat.position.x + end * Math.cos(heading), z = boat.position.z + end * Math.sin(heading);
      const previous = history[0], connected = previous?.segment === segment;
      const moved = connected ? Math.hypot(x - previous.x, z - previous.z) : 0;
      const froude = speed / Math.sqrt(9.81 * spec.length * .88);
      const spread = spec.id==='runabout' && !astern
        ? Math.min(.44*speed,1.78+.24*(ends.speeds.x+ends.speeds.y))
        : speed*Math.tan(THREE.MathUtils.clamp(.32 / Math.max(.1, froude), .245, .41));
      const turnRadius = speed / Math.max(.02, Math.abs(boat.omega.y));
      const dx = boat.velocity.x / speed, dz = boat.velocity.z / speed;
      let offset = 0, deflection = 0, hubDistance = 0, bank = 0;
      if (propeller && !astern) {
        const { hub, axis } = propeller;
        offset = (hub.z-z)*dx - (hub.x-x)*dz;
        hubDistance = Math.max(0,(x-hub.x)*dx + (z-hub.z)*dz);
        deflection = THREE.MathUtils.clamp(axis.x*dz - axis.z*dx,-.8,.8);
        bank = THREE.MathUtils.clamp(boat.roll*2.3,-1,1);
      }
      const run = astern ? end-ends.stern : ends.bow-end;
      const width = pontoon
        ? (spec.beam*.5+Math.max(0,run-.12)*pontoonDivergence(boat.surge))/.79
        : canoe ? .22 : Math.max(1.2,ends.widths.x,ends.widths.y)+.64;
      head = {
        x, y: boat.level + .018, z,
        dx, dz, speed, offset, deflection, hubDistance, bank, port:ends.port, starboard:ends.starboard,
        birth: clock, distance: connected ? previous.distance + moved : 0,
        width, spread,
        reach: Math.min(spec.id === 'runabout' ? 42 : 25, Math.max(spec.beam, turnRadius * .63)), segment,
        churn: propeller && !astern && boat.throttle > 0 ? boat.churn : 0,
      };
      if (!connected || moved >= Math.max(.20, speed * (spec.id==='runabout' ? .046 : .071))) {
        history.unshift(head);
        if (history.length >= CAPACITY) history.pop();
        head = undefined;
      }
    }
    emitting = underway;
    const rows = history.length + Number(!!head);
    let indices = 0, prior: Row | undefined;
    for (let i = 0; i < rows; i++) {
      const row = head && i === 0 ? head : history[i - Number(!!head)];
      const chamber = chamberLevel?.(row.x, row.z) ?? NaN;
      const y = Number.isFinite(chamber) ? chamber + .018 : row.y;
      const age = clock - row.birth;
      const growth = age * row.spread + .11 * Math.sqrt(age);
      const spread = row.reach * (1 - Math.exp(-growth / row.reach));
      const margin = spec.id === 'runabout' ? sprayMargin * THREE.MathUtils.smoothstep(row.speed, 2, 10) : 0;
      const width = row.width + spread + margin;
      const fade = Math.exp(-age / (canoe ? 5 : 9)) * (1 - THREE.MathUtils.smoothstep(age, 14, 22)) * THREE.MathUtils.smoothstep(row.distance, 0, canoe ? .5 : 1.3);
      for (let j = 0; j < COLUMNS; j++) {
        const k = i * COLUMNS + j, across = (2 * j / (COLUMNS - 1) - 1) * width;
        position.setXYZ(k, row.x - row.dz * across, y, row.z + row.dx * across);
        section.setXYZW(k, across, width, age, row.distance);
        motor.setXYZW(k,row.offset,row.deflection,row.hubDistance,row.bank);
        load.setXY(k,row.port,row.starboard);
        flow.setXYZ(k, row.speed, row.churn, fade);
        if (j && prior?.segment === row.segment) {
          const a = k - COLUMNS - 1;
          index.array[indices++] = a;
          index.array[indices++] = k - 1;
          index.array[indices++] = a + 1;
          index.array[indices++] = a + 1;
          index.array[indices++] = k - 1;
          index.array[indices++] = k;
        }
      }
      prior = row;
    }
    geometry.setDrawRange(0, indices);
    for (const attr of [position, section, flow, motor, load, index]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, attr === index ? indices : rows * COLUMNS * attr.itemSize);
      attr.needsUpdate = true;
    }
  }
  return { mesh, update, clear, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}
