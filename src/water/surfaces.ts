import * as THREE from 'three';
import { cockpitUniforms, cockpitVolume, setCockpit } from '../boating/runaboutInterior';
import { pontoonOptics, riverOptics, riverUniforms, wakeLamplight } from '../reflections/boatReflection';

/**
 * Values every patched material reads: seconds since the page opened, how far lamps are on (0 in daylight, 1 in
 * darkness), a gain that keeps lamps from blazing while the exposure is raised for dusk, how much snow lies (0 or 1),
 * and the height of the picture in pixels.
 */
export const shared = { time: { value: 0 }, breeze: { value: 0 }, night: { value: 0 }, gain: { value: 1 }, snow: { value: 0 }, pixels: { value: 1000 } };

/**
 * What a vehicle mirrors: not the lighting probe, whose ground is dark so that walls are not lit from below, but the
 * street it stands in, with the road in daylight under it. The viewer makes that picture whenever the light changes
 * and hands it to every material registered here; with none (a style without reflections) they fall back to the scene's.
 */
const mirrors = new Set<THREE.MeshStandardMaterial>();
let street: THREE.Texture | null = null;
export function mirrorStreet<T extends THREE.MeshStandardMaterial>(material: T): T {
  mirrors.add(material);
  material.envMap = street;
  material.addEventListener('dispose', () => mirrors.delete(material));
  return material;
}
export function setStreet(texture: THREE.Texture | null) {
  street = texture;
  for (const material of mirrors) { if (!material.envMap !== !texture) material.needsUpdate = true; material.envMap = texture; }
}

/**
 * The aeroplane being flown has a slice of the depth buffer to itself. Its cabin is an arm's length from the eye, and a
 * near plane that close leaves distant objects kilometres away with metres of depth to a step: far roofs, walls and the haze
 * worked out from their depth crawled and smeared up to the horizon. So the scene's near plane stands as far out as
 * the surroundings allow, as it does for the free camera, and the materials patched here put the aeroplane in front
 * of it: projected with a near and far of its own into depths below `limit` (0: off, it is drawn as anything else).
 * The picture's last pass reads depths below `limit` the same way.
 */
export const close = { near: { value: .16 }, far: { value: 60 }, limit: { value: 0 } };
export const CLOSE_LIMIT = .004;
export function patchClose<T extends THREE.Material>(material: T): T {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.freshwaterCloseNear = close.near;
    shader.uniforms.freshwaterCloseFar = close.far;
    shader.uniforms.freshwaterCloseLimit = close.limit;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float freshwaterCloseNear, freshwaterCloseFar, freshwaterCloseLimit;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        if (freshwaterCloseLimit > 0.0) {
          // Clip-space depth under the close projection, then squeezed into the first part of the depth range.
          float freshwaterDepth = -(freshwaterCloseFar + freshwaterCloseNear) / (freshwaterCloseFar - freshwaterCloseNear) * mvPosition.z - 2.0 * freshwaterCloseFar * freshwaterCloseNear / (freshwaterCloseFar - freshwaterCloseNear);
          gl_Position.z = (freshwaterDepth + gl_Position.w) * freshwaterCloseLimit - gl_Position.w;
        }`);
  };
  material.customProgramCacheKey = () => `${key.call(material)}|close`;
  return material;
}

/**
 * The canal's picture for its ice: red is how many
 * metres a point lies inside the skateway's cleared lane, green how many from the bank, each as 0.5 + metres / (2 x
 * range). `frame` is the picture's corner in the world, then one over its width and its depth in metres; all zero
 * until the picture has come, and the canal is then ice like any river's.
 */
export const canalIce = { map: { value: null as THREE.Texture | null }, frame: { value: new THREE.Vector4(0, 0, 0, 0) }, range: { value: 32 } };

const WORLD_VERTEX = (shader: { vertexShader: string }) => {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFreshwaterWorld;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvFreshwaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
};
const HASH = /* glsl */`
  float freshwaterHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;

/**
 * A boat's hull at the waterline, cut out of the water: the water's surface inside a canoe or a speedboat would
 * otherwise show over its floor, which lies below the level outside. `frame` is where the boat is (x, z) and which way
 * it points (cos, sin of its heading), `points` its outline in its own axes (x forward, y to starboard), `count` how
 * many of them there are (0: no boat) and `reach` the farthest of them from its middle.
 */
export const hullCut = {
  frame: { value: new THREE.Vector4(0, 0, 1, 0) },
  points: { value: Array.from({ length: 40 }, () => new THREE.Vector2()) },
  count: { value: 0 },
  reach: { value: -1 },
};
export const boatWaterPatch = {
  frame: { value: new THREE.Vector4(0, 0, 0, -1) },
  mask: { value: null as THREE.Texture | null },
  maskFrame: { value: new THREE.Vector2() },
};
export const boatMaskUV = 'vec2 boatMaskUV(vec2 p) { return (p - boatMaskFrame) * vec2(1.,-1.) / 452. + .5; }';

/** Sets the hull cut out of the water (none with `outline` null). */
export function cutHull(outline: THREE.Vector2[] | null, x = 0, z = 0, heading = 0) {
  if (!outline) { setCockpit(); hullCut.count.value = 0; hullCut.reach.value = -1; return; }
  const n = Math.min(40, outline.length);
  let reach = 0;
  for (let i = 0; i < n; i++) { const p = outline[Math.floor(i * outline.length / n)]; hullCut.points.value[i].copy(p); reach = Math.max(reach, p.length()); }
  hullCut.count.value = n; hullCut.reach.value = reach;
  hullCut.frame.value.set(x, z, Math.cos(heading), Math.sin(heading));
}

export function patchHullWater<T extends THREE.Material>(material: T): T {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms,cockpitUniforms);
    shader.uniforms.freshwaterHullFrame = hullCut.frame;
    shader.uniforms.freshwaterHullPoints = hullCut.points;
    shader.uniforms.freshwaterHullCount = hullCut.count;
    shader.uniforms.freshwaterHullReach = hullCut.reach;
    WORLD_VERTEX(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (cockpitActive && distance(vFreshwaterWorld.xz,freshwaterHullFrame.xy)<3.6 && inCockpit(vFreshwaterWorld,0.)) discard;
      if (freshwaterHullCount > 0) {
        vec2 freshwaterOff = vFreshwaterWorld.xz - freshwaterHullFrame.xy;
        if (dot(freshwaterOff, freshwaterOff) < freshwaterHullReach * freshwaterHullReach) {
          // Into the boat's own axes, then the usual crossing count against its outline.
          vec2 freshwaterLocal = vec2(dot(freshwaterOff, freshwaterHullFrame.zw), dot(freshwaterOff, vec2(-freshwaterHullFrame.w, freshwaterHullFrame.z)));
          bool freshwaterInside = false;
          for (int i = 0; i < 40; i++) {
            if (i >= freshwaterHullCount) break;
            vec2 a = freshwaterHullPoints[i], b = freshwaterHullPoints[i == freshwaterHullCount - 1 ? 0 : i + 1];
            if ((a.y > freshwaterLocal.y) != (b.y > freshwaterLocal.y) && freshwaterLocal.x < a.x + (freshwaterLocal.y - a.y) * (b.x - a.x) / (b.y - a.y)) freshwaterInside = !freshwaterInside;
          }
          if (freshwaterInside) discard;
        }
      }`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vFreshwaterWorld;
      ${cockpitVolume}
      uniform vec4 freshwaterHullFrame;
      uniform vec2 freshwaterHullPoints[40];
      uniform int freshwaterHullCount;
      uniform float freshwaterHullReach;
`);
  };
  material.customProgramCacheKey = () => key + '|wet-hull';
  return material;
}

/** Open water: a dark body that mirrors the sky at grazing angles, with small waves that calm into a sheen far away. */
export function waterMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: '#0b2226', roughness: .07, metalness: 0, envMapIntensity: 1.25 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,riverUniforms);
    shader.uniforms.boatPatch = boatWaterPatch.frame;
    shader.uniforms.boatMask = boatWaterPatch.mask;
    shader.uniforms.boatMaskFrame = boatWaterPatch.maskFrame;
    shader.uniforms.freshwaterTime = shared.time;
    shader.uniforms.freshwaterSnow = shared.snow;
    shader.uniforms.freshwaterCanalMap = canalIce.map;
    shader.uniforms.freshwaterCanalFrame = canalIce.frame;
    shader.uniforms.freshwaterCanalRange = canalIce.range;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      ${riverOptics}
      uniform float freshwaterTime, freshwaterSnow, freshwaterCanalRange;
      uniform vec4 boatPatch;
      uniform sampler2D boatMask;
      uniform vec2 boatMaskFrame;
      ${boatMaskUV}
      uniform sampler2D freshwaterCanalMap;
      uniform vec4 freshwaterCanalFrame;
      ${HASH}
      // Value noise with its gradient, so wave slopes come without extra samples.
      vec3 freshwaterNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
        float a = freshwaterHash(i), b = freshwaterHash(i + vec2(1.0, 0.0)), c = freshwaterHash(i + vec2(0.0, 1.0)), d = freshwaterHash(i + vec2(1.0, 1.0));
        return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx));
      }
      // The canal at a point: metres into the cleared lane and metres from the bank (both negative outside).
      vec2 freshwaterCanalAt(vec2 at) {
        vec2 uv = (at - freshwaterCanalFrame.xy) * freshwaterCanalFrame.zw;
        if (freshwaterCanalFrame.z <= 0.0 || uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return vec2(-99.0);
        return (texture2D(freshwaterCanalMap, uv).rg * 2.0 - 1.0) * freshwaterCanalRange;
      }
      // Blade marks one way: long thin strokes, each bent a little, lighter than the ice they are cut in.
      float freshwaterStrokes(vec2 p, float turn) {
        float c = cos(turn), s = sin(turn);
        vec2 q = mat2(c, -s, s, c) * p;
        q.y += 1.6 * freshwaterNoise(q * vec2(.11, .05) + turn).x;
        return smoothstep(.955, 1.0, freshwaterNoise(q * vec2(.4, 13.0) + turn * 7.0).x);
      }`)
      .replace('#include <normal_fragment_maps>', `
        if (boatPatch.w > 0. && abs(vFreshwaterWorld.y - boatPatch.z) < .21 &&
            distance(vFreshwaterWorld.xz, boatPatch.xy) < boatPatch.w && texture2D(boatMask, boatMaskUV(vFreshwaterWorld.xz)).r > .97) discard;
        float freshwaterReach = length(vViewPosition);
        vec2 freshwaterSlope = freshwaterNoise(vFreshwaterWorld.xz * .9 + freshwaterTime * vec2(.55, .31)).yz * .05
          + freshwaterNoise(vFreshwaterWorld.xz * .31 - freshwaterTime * vec2(.21, .37)).yz * .09 + freshwaterNoise(vFreshwaterWorld.xz * .07 + freshwaterTime * vec2(.06, -.04)).yz * .16;
        // Far away the ripples are smaller than a pixel: they show as a rougher, duller mirror rather than as sparkle.
        freshwaterSlope *= 1.0 / (1.0 + freshwaterReach * .012);
        float riverFootprint = max(length(dFdx(vFreshwaterWorld.xz)),length(dFdy(vFreshwaterWorld.xz)))*riverFilterScale;
        bool river = boatPatch.w > 0. && abs(vFreshwaterWorld.y-boatPatch.z) < .21;
        if (river) {
          freshwaterSlope = riverWindSlope(vFreshwaterWorld.xz);
          roughnessFactor = .14+.075*smoothstep(.12,2.8,riverFootprint);
        }
        vec2 freshwaterLane = freshwaterCanalAt(vFreshwaterWorld.xz);
        float freshwaterCanal = smoothstep(-1.6, -.6, freshwaterLane.y);
        // The canal is still water between walls: a ripple, not the river's chop, and green-brown with what grows in it.
        freshwaterSlope *= 1.0 - .72 * freshwaterCanal;
        if (freshwaterHullReach >= 0. && freshwaterReach < 100.) {
          float nearWater = (1. - smoothstep(16., 100., freshwaterReach)) * (1. - .65 * freshwaterCanal);
          vec2 fine = freshwaterNoise(vFreshwaterWorld.xz * vec2(4.4, 6.8) + freshwaterTime * vec2(.66, -.85)).yz;
          vec2 crossing = freshwaterNoise(vFreshwaterWorld.zx * vec2(10.2, 5.6) - freshwaterTime * vec2(.9, .52)).yz;
          freshwaterSlope += nearWater * (.036 * fine + .019 * crossing.yx);
          roughnessFactor += .066 * nearWater;
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.052, .066, .04), freshwaterCanal * (1.0 - freshwaterSnow));
        // Winter. The rivers freeze over and the snow lies on them, swept thin in places, with leads of open water
        // where the current runs. The canal is the skateway: see below.
        float freshwaterBroad = freshwaterNoise(vFreshwaterWorld.xz * .006).x * .65 + freshwaterNoise(vFreshwaterWorld.xz * .023 + 31.0).x * .35;
        float freshwaterIce = freshwaterSnow * mix(1.0 - smoothstep(.66, .73, freshwaterBroad), 1.0, freshwaterCanal);
        freshwaterSlope *= 1.0 - freshwaterIce;
        normal = normalize((viewMatrix * vec4(normalize(vec3(-freshwaterSlope.x, 1.0, -freshwaterSlope.y)), 0.0)).xyz);
        if (freshwaterIce > 0.0) {
          // Turned from one octave to the next, so the noise's own grid never shows in what is thresholded from it.
          float freshwaterFine = freshwaterNoise(vFreshwaterWorld.xz * .21).x * .56 + freshwaterNoise(mat2(.8, -.6, .6, .8) * vFreshwaterWorld.xz * .67).x * .3 + freshwaterNoise(mat2(.5, .87, -.87, .5) * vFreshwaterWorld.xz * 2.3).x * .14;
          vec3 freshwaterRiver = mix(vec3(.74, .79, .86), vec3(.42, .52, .6), smoothstep(.58, .82, freshwaterFine) * .8);
          vec3 freshwaterRink = freshwaterRiver;
          float freshwaterRough = .86;
          if (freshwaterCanal > 0.0) {
            // The skateway. Its ice is cleared in a lane (the whole canal between its snowbanks; a lane along the
            // shore of the lake) and is snow elsewhere: wind-packed, a little blue in its hollows.
            float freshwaterNear = exp(-freshwaterReach * .012);
            float freshwaterClear = smoothstep(-.5, .7, freshwaterLane.x) * smoothstep(2.2, 3.0, freshwaterLane.y);
            vec3 freshwaterSnowed = mix(vec3(.73, .78, .86), vec3(.86, .88, .91), smoothstep(.3, .7, freshwaterFine));
            // The ploughed ridge along a lane's edge on the lake.
            freshwaterSnowed = mix(freshwaterSnowed, vec3(.9, .91, .93), smoothstep(2.4, .4, abs(freshwaterLane.x + 1.2)) * step(3.0, freshwaterLane.y));
            // Cleared ice is matte and grey-white: scraped pale in the bands the machines leave along the lane, with
            // snow dust drifting in from the edges, darker where a flood has mended it, and white in its cracks.
            float freshwaterBand = .5 + .5 * sin(freshwaterLane.x * 1.4 + 2.0 * freshwaterNoise(vFreshwaterWorld.xz * .035).x);
            float freshwaterMend = smoothstep(.62, .74, freshwaterNoise(vFreshwaterWorld.xz * .045 + 51.0).x) * smoothstep(.45, .6, freshwaterNoise(vFreshwaterWorld.xz * .19 + 7.0).x);
            float freshwaterDust = smoothstep(.42, .9, freshwaterFine + .3 * smoothstep(9.0, 2.5, freshwaterLane.y) + .22 * smoothstep(4.0, 0.0, freshwaterLane.x));
            vec3 freshwaterBare = mix(vec3(.3, .37, .44), vec3(.41, .47, .54), freshwaterBand * .7);
            freshwaterBare = mix(freshwaterBare, vec3(.2, .27, .34), freshwaterMend * .7);
            // Which way the lane runs here, from the picture's own slope: most blade marks go along it.
            vec2 freshwaterAcross = vec2(freshwaterCanalAt(vFreshwaterWorld.xz + vec2(3.0, 0.0)).x - freshwaterCanalAt(vFreshwaterWorld.xz - vec2(3.0, 0.0)).x, freshwaterCanalAt(vFreshwaterWorld.xz + vec2(0.0, 3.0)).x - freshwaterCanalAt(vFreshwaterWorld.xz - vec2(0.0, 3.0)).x);
            float freshwaterTurn = atan(freshwaterAcross.x, -freshwaterAcross.y);
            float freshwaterMarks = freshwaterStrokes(vFreshwaterWorld.xz, freshwaterTurn) + .7 * freshwaterStrokes(vFreshwaterWorld.xz + 40.0, freshwaterTurn + .32) + .7 * freshwaterStrokes(vFreshwaterWorld.xz - 23.0, freshwaterTurn - .27) + .4 * freshwaterStrokes(vFreshwaterWorld.xz + 9.0, freshwaterTurn + 1.3);
            // Cracks: hair lines, broken along their length, in some places and not in others.
            float freshwaterCrack = smoothstep(.005, .0, abs(freshwaterNoise(vFreshwaterWorld.xz * .13 + 13.0).x - .5)) * smoothstep(.55, .7, freshwaterNoise(vFreshwaterWorld.xz * .02 + 3.0).x) * smoothstep(.35, .6, freshwaterNoise(vFreshwaterWorld.xz * .9 + 5.0).x);
            freshwaterBare = mix(freshwaterBare, vec3(.78, .83, .88), clamp((freshwaterMarks * .5 + freshwaterCrack * .6) * freshwaterNear, 0.0, .8));
            freshwaterBare = mix(freshwaterBare, vec3(.74, .78, .84), freshwaterDust * .5);
            freshwaterRink = mix(freshwaterSnowed, freshwaterBare, freshwaterClear);
            // A soft sheen at grazing angles and no mirror: scuffed ice scatters what it reflects.
            freshwaterRough = mix(.92, mix(.66, .84, freshwaterDust) - .14 * freshwaterMend, freshwaterClear);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(freshwaterRiver, freshwaterRink, freshwaterCanal), freshwaterIce);
          roughnessFactor = mix(roughnessFactor, mix(.86, freshwaterRough, freshwaterCanal), freshwaterIce);
        }`)
      .replace('#include <opaque_fragment>', `
        if (river) {
          vec3 facing = normalize(cameraPosition-vFreshwaterWorld);
          vec3 skin = normalize(vec3(-freshwaterSlope.x,1.,-freshwaterSlope.y));
          float fresnel = riverFresnel(facing,skin,roughnessFactor);
          vec4 bank = riverReflection(vFreshwaterWorld,skin,facing,roughnessFactor,riverFootprint);
          outgoingLight = (reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)*(1.-fresnel) + riverGlints(reflectedLight.directSpecular)
            + riverSpecular(reflectedLight.indirectSpecular,bank,fresnel);
        }
        #include <opaque_fragment>`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(.06, .3, smoothstep(40.0, 1800.0, length(vViewPosition)));');
  };
  material.customProgramCacheKey = () => 'freshwater-water';
  return patchHullWater(material);
}

/**
 * What the lamps' light is drawn from: the frame's depth, set before drawing the light.
 */
export const lampPass = { insideBus: { value: false }, viewToBus: { value: new THREE.Matrix4() }, depth: { value: null as THREE.Texture | null }, size: { value: new THREE.Vector2(1, 1) }, projectionInverse: { value: new THREE.Matrix4() }, near: { value: 1 }, far: { value: 1 } };

/**
 * Street lamps' light. A lamp's mesh is the space its light reaches, and this draws its far side
 * with no depth test, so every pixel that could show something inside is visited once. It reads the frame's depth to
 * find what is there, works out which way that surface faces from the depth beside it, and writes how much of the
 * lamp's light falls on it: as the square of the distance, by the angle the light arrives at, carried further along
 * the street than across it and further over the road than back to the houses, and nothing above the lamp, as an LED
 * head gives. The picture is added up over all lamps and the last pass lights the frame with it, by what
 * each pixel's own colour says of the surface, so paint, slabs, walls, cars and leaves each take the light as they are.
 * Nothing casts a shadow in it.
 */
export function lamplightMaterial(tint: THREE.ColorRepresentation = '#ffd9a6') {
  return new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: {
      insideBus: lampPass.insideBus, viewToBus: lampPass.viewToBus, tDepth: lampPass.depth, size: lampPass.size,
      projectionInverse: lampPass.projectionInverse, near: lampPass.near, far: lampPass.far,
      closeNear: close.near, closeFar: close.far, closeLimit: close.limit, freshwaterNight: shared.night, tint: { value: new THREE.Color(tint) },
      ...pontoonOptics, boatPatch: boatWaterPatch.frame, boatMask: boatWaterPatch.mask, boatMaskFrame: boatWaterPatch.maskFrame,
    },
    vertexShader: /* glsl */`
      attribute vec3 color;
      varying vec3 vLamp, vAlong, vAcross, vUp;
      varying vec3 vReach;
      varying float vHeight;
      void main() {
        vHeight = color.z;
        // Everything in the eye's frame: the scene's own coordinates are too large to keep centimetres in.
        vLamp = (modelViewMatrix * vec4(position + normal, 1.0)).xyz;
        float along = max(length(uv), 1e-3);
        vAlong = (viewMatrix * vec4(uv.x, 0.0, uv.y, 0.0)).xyz / along;
        vAcross = (viewMatrix * vec4(-uv.y, 0.0, uv.x, 0.0)).xyz / along;
        vUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        vReach = vec3(along, color.y, color.x);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tDepth;
      uniform vec2 size;
      uniform mat4 projectionInverse;
      uniform float near, far, closeNear, closeFar, closeLimit, freshwaterNight;
      uniform bool insideBus;
      uniform mat4 viewToBus;
      uniform vec3 tint;
      varying vec3 vLamp, vAlong, vAcross, vUp;
      varying vec3 vReach;
      varying float vHeight;
      uniform vec2 boatMaskFrame;
      ${boatMaskUV}
      ${wakeLamplight}
      // Depths below closeLimit are the aeroplane being flown, which has a near and far of its own (patchClose).
      vec3 seen(vec2 uv, float depth) {
        vec4 point = projectionInverse * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec3 at = point.xyz / point.w;
        if (depth < closeLimit) { float z = depth / closeLimit * 2.0 - 1.0; at *= 2.0 * closeNear * closeFar / (closeFar + closeNear - z * (closeFar - closeNear)) / -at.z; }
        return at;
      }
      float throughBusWindow(vec3 here, vec3 toLamp) {
        vec3 p = (viewToBus * vec4(here, 1.)).xyz;
        if (abs(p.x) > 6.065 || abs(p.z) > 1.27 || p.y < .42 || p.y > 2.9) return 1.;
        vec3 d = normalize(mat3(viewToBus) * toLamp);
        float end = (6.065 - sign(d.x) * p.x) / max(abs(d.x), .0001);
        float side = (1.27 - sign(d.z) * p.z) / max(abs(d.z), .0001);
        vec3 exitPoint = p + d * min(end, side);
        float top = side < end ? 2.42 : 2.47;
        float sill = side < end && d.z > 0. && exitPoint.x > 4.63 ? .52 : 1.07;
        float glass = smoothstep(sill - .03, sill + .03, exitPoint.y) * (1. - smoothstep(top - .04, top + .04, exitPoint.y));
        return mix(.035, .82, glass);
      }
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        float depth = texture2D(tDepth, uv).x;
        if (depth >= 1.0) discard;
        vec3 here = seen(uv, depth), from = here - vLamp;
        float drop = -dot(from, vUp), a = dot(from, vAlong), c = dot(from, vAcross);
        float edge = a * a / (vReach.x * vReach.x) + c * c / (vReach.y * vReach.y);
        if (edge >= 1.0 || drop < 0.0) discard;
        // Which way the surface faces: from the depth beside it, on whichever side is nearer in depth, so that the
        // edge of a thing is not read as a surface running from it to what lies behind.
        vec2 px = 1.0 / size;
        float left = texture2D(tDepth, uv - vec2(px.x, 0.0)).x, right = texture2D(tDepth, uv + vec2(px.x, 0.0)).x, below = texture2D(tDepth, uv - vec2(0.0, px.y)).x, above = texture2D(tDepth, uv + vec2(0.0, px.y)).x;
        vec3 dx = abs(left - depth) < abs(right - depth) ? here - seen(uv - vec2(px.x, 0.0), left) : seen(uv + vec2(px.x, 0.0), right) - here;
        vec3 dy = abs(below - depth) < abs(above - depth) ? here - seen(uv - vec2(0.0, px.y), below) : seen(uv + vec2(0.0, px.y), above) - here;
        vec3 normal = normalize(cross(dx, dy));
        // From far off a step of depth is metres and the facing read from it is noise: what is seen there is ground and roofs.
        normal = normalize(mix(normal, vUp, smoothstep(250.0, 700.0, -here.z)));
        float inverseRange = inversesqrt(max(dot(from, from), 1e-4));
        float facing = max(dot(normal, -from) * inverseRange, 0.0);
        if (tubeFrame.z>0. && boatPatch.w>0.) facing = wakeIncidence(here,-from*inverseRange,facing);
        // The light is thrown along the street, and over the road more than back toward the houses.
        float reach = a * a / 5.6 + c * c / mix(.75, 2.0, smoothstep(-3.0, 3.0, c)) + drop * drop;
        // Nothing is lit more than three times as brightly as the ground under the lamp: its own pole would glow.
        float light = vReach.z * facing / max(reach, vHeight * vHeight / 3.0) * (1.0 - smoothstep(.4, 1.0, edge)) * smoothstep(0.0, .8, drop);
        if (insideBus && -here.z < 12.5) light *= throughBusWindow(here, -from);
        gl_FragColor = vec4(tint * light * freshwaterNight, 1.0);
      }`,
  });
}

/**
 * Winter: snow lies on whatever faces the sky. `depth` says how much of a level surface it covers, in drifts and patches:
 * 1 for all of it (roofs, lawns), .5 for half, less where it is ploughed or trodden; `wet` darkens what shows between the patches, as salted
 * roads are; `grain` makes the patches that many times smaller, for the boughs of evergreens. Keeps whatever the
 * material's shader was already patched with.
 */
export function patchSnow<T extends THREE.Material>(material: T, depth = 1, wet = 0, grain = 1, cling = 0): T {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.freshwaterSnow = shared.snow;
    shader.uniforms.freshwaterSnowDepth = { value: new THREE.Vector4(depth, wet, grain, cling) };
    if (!shader.vertexShader.includes('vFreshwaterWorld')) WORLD_VERTEX(shader);
    const source = shader.fragmentShader;
    shader.fragmentShader = source
      .replace('#include <common>', `#include <common>
        ${source.includes('varying vec3 vFreshwaterWorld') ? '' : 'varying vec3 vFreshwaterWorld;'}
        uniform float freshwaterSnow;
        uniform vec4 freshwaterSnowDepth;
        float freshwaterSnowHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float freshwaterSnowNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
          return mix(mix(freshwaterSnowHash(i), freshwaterSnowHash(i + vec2(1.0, 0.0)), u.x), mix(freshwaterSnowHash(i + vec2(0.0, 1.0)), freshwaterSnowHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (freshwaterSnow > 0.0) {
          float freshwaterUp = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
          vec2 freshwaterAt = (vFreshwaterWorld.xz + vFreshwaterWorld.y * .41 * step(1.5, freshwaterSnowDepth.z)) * freshwaterSnowDepth.z;
          float freshwaterDrift = freshwaterSnowNoise(freshwaterAt * .11) * .54 + freshwaterSnowNoise(mat2(.8, -.6, .6, .8) * freshwaterAt * .43) * .32 + freshwaterSnowNoise(mat2(.5, .87, -.87, .5) * freshwaterAt * 1.5) * .14;
          // Thin on steep roofs, gone from walls; where it is cleared it stays in patches.
          float freshwaterCover = freshwaterSnow * smoothstep(.3, .58, freshwaterUp + (freshwaterDrift - .5) * .22) * smoothstep(.87 - freshwaterSnowDepth.x, 1.13 - freshwaterSnowDepth.x, freshwaterDrift);
          // On a rough face (rock, its cling) snow lodges in the cracks along the beds: broken streaks, none on an overhang.
          if (freshwaterSnowDepth.w > 0.0) {
            vec2 freshwaterCrack = vec2((vFreshwaterWorld.x - vFreshwaterWorld.z) * .23, vFreshwaterWorld.y * 2.6);
            float freshwaterStreak = freshwaterSnowNoise(freshwaterCrack) * .65 + freshwaterSnowNoise(freshwaterCrack * vec2(3.1, 1.7) + 17.0) * .35;
            freshwaterCover = max(freshwaterCover, freshwaterSnow * freshwaterSnowDepth.w * smoothstep(.5, .72, freshwaterStreak) * smoothstep(-.3, .1, freshwaterUp));
          }
          float freshwaterWet = freshwaterSnow * freshwaterSnowDepth.y * smoothstep(.3, .6, freshwaterUp) * (1.0 - freshwaterCover);
          diffuseColor.rgb *= 1.0 - .38 * freshwaterWet;
          roughnessFactor = mix(roughnessFactor, .42, freshwaterWet);
          // Hollows in the drifts are a little bluer, as snow in its own shade is.
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.7, .76, .86), vec3(.82, .85, .89), freshwaterDrift), freshwaterCover);
          roughnessFactor = mix(roughnessFactor, .8, freshwaterCover);
          metalnessFactor *= 1.0 - freshwaterCover;
          normal = normalize(mix(normal, nonPerturbedNormal, freshwaterCover * .85));
        }`);
  };
  material.customProgramCacheKey = () => `${key}+snow`;
  return material;
}

/**
 * A ground tint: the aerial photograph's colour relative to the average of the surface it falls on, stored so that a
 * mid-grey byte means "no change". `frame` places the picture in the world: the x and z
 * of its low corner, then one over its width and depth. Several materials may share one source.
 */
export interface TintSource {
  texture: { value: THREE.Texture };
  frame: { value: THREE.Vector4 };
  previous?: { texture: { value: THREE.Texture | null }; frame: { value: THREE.Vector4 }; weight: { value: number } };
}
let neutral: THREE.DataTexture | undefined;
/** A source that changes nothing, until a picture is put in it. */
export function createTintSource(): TintSource {
  if (!neutral) { neutral = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat); neutral.needsUpdate = true; }
  return { texture: { value: neutral }, frame: { value: new THREE.Vector4(0, 0, 1, 1) } };
}
/**
 * Cuts out of a painted ground whatever its picture marks with no alpha at all (paletteTexture's `hole`): a tile's
 * water, whose real surface lies just under the picture and so keeps the outline it was mapped with.
 */
export function patchHole<T extends THREE.Material>(material: T): T {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', 'if (diffuseColor.a < .004) discard;\n#include <color_fragment>');
  };
  material.customProgramCacheKey = () => `${key}+hole`;
  return material;
}

/**
 * The other half of `patchHole`, for a surface drawn on the same geometry as a picture with a hole in it: only what
 * lies in the hole is kept. `mask` is that picture and the ground it covers. The distant water is drawn this way, so
 * that it is the same water as nearby.
 */
export function patchMask<T extends THREE.Material>(material: T, mask: TintSource): T {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.freshwaterMask = mask.texture;
    shader.uniforms.freshwaterMaskFrame = mask.frame;
    if (!shader.vertexShader.includes('vFreshwaterWorld')) WORLD_VERTEX(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${shader.fragmentShader.includes('varying vec3 vFreshwaterWorld') ? '' : 'varying vec3 vFreshwaterWorld;'}\nuniform sampler2D freshwaterMask;\nuniform vec4 freshwaterMaskFrame;`)
      .replace('#include <map_fragment>', 'if (texture2D(freshwaterMask, (vFreshwaterWorld.xz - freshwaterMaskFrame.xy) * freshwaterMaskFrame.zw).a > .02) discard;\n#include <map_fragment>');
  };
  material.customProgramCacheKey = () => `${key}+mask`;
  return material;
}

export const isNeutralTint = (texture: THREE.Texture) => texture === neutral;
