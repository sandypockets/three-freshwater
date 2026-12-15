import { createDiveInstances } from './diveInstances';
import { createPierWash } from '../wakes/divePierWash';
import * as THREE from 'three';
import { bedTextures, diveLight, wetMaterial, waterVolume } from './diveMaterials';
import { createHabitat } from './diveHabitat';
import { createWaterline } from '../water/diveWaterline';
import { underwaterSheet } from '../water/diveUnderside';
import { loadWaves, waveStrength, waveUniforms } from '../waves/diveWaves';
import { surfaceGrid } from '../water/diveSurface';
import { createSurfaceProbe } from '../reflections/diveProbe';
import { createDiveCover } from './diveCover';
import { createWeedBeds } from './diveWeeds';
import { createDiveParticles } from './diveParticles';
import { createFish } from './diveFish';
import { sceneTextures, type LoadImage } from './diveTextures';
import { createDiveStructures, loadDiveStructures, type DryBridges, type InitialBridge } from '../environment/diveStructures';
import type { DiveWater, DiveGear } from '../water/diveWaters';

function createBed(scene: THREE.Scene, textures: ReturnType<typeof bedTextures>) {
  const g = new THREE.PlaneGeometry(132, 132, 96, 96).rotateX(-Math.PI / 2);
  const m = wetMaterial(
    {
      map: textures.gravel,
      normalMap: textures.gravelNormal,
      roughnessMap: textures.gravelRoughness,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughness: 0.98,
      vertexColors: true,
    },
    '',
    `
    vec2 p=diveWorld.xz;
    float bars=sin(p.x*.33+p.y*.19+1.1*sin(p.y*.38));
    float pockets=bars*.48+.38*cos(p.y*.62-p.x*.21)+.16*cos(p.x*1.23+p.y*.81);
    float silt=smoothstep(-.19,.58,pockets+bedMix);
    vec2 uv2=mat2(.62,-.78,.78,.62)*vMapUv*.73+vec2(.36,.51);
    vec3 gravel=texture2D(map,uv2).rgb;
    vec3 grains=mix(diffuseColor.rgb,gravel*diffuseColor.a,.40+.22*sin(p.x*.36+p.y*.41));
    vec3 grit=texture2D(map,uv2*2.74+.08*gravel.rg).rgb;
    float shell=dot(grit,vec3(.3,.57,.13));
    vec3 sand=vec3(.245,.225,.161)*(.73+.5*shell+.18*gravel.g);
    sand=mix(sand,grit*.76,smoothstep(.15,.46,shell)*.38);
    diffuseColor.rgb=mix(grains*.88,sand,silt*.82);
  `,
  );
  const floor = new THREE.Mesh(g, m);
  floor.receiveShadow = true;
  scene.add(floor);
  const pos = g.attributes.position,
    uv = g.attributes.uv,
    col = new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3);
  g.setAttribute('color', col);
  return (water: DiveWater, x: number, z: number) => {
    floor.position.set(x, 0, z);
    for (let i = 0; i < pos.count; i++) {
      const px = x + pos.getX(i),
        pz = z + pos.getZ(i),
        deep = water.depth(px, pz);
      const silt = 0.5 + 0.5 * Math.sin(px * 0.26 + 0.7 * Math.cos(pz * 0.45)) * Math.cos(pz * 0.19);
      pos.setY(i, water.surface - deep + 0.035 * Math.sin(px * 1.22) * Math.cos(pz * 1.7));
      uv.setXY(i, px / 2.9 + 0.092 * Math.sin(pz * 0.31), pz / 2.9 + 0.06 * Math.cos(px * 0.39));
      const v = 0.56 + 0.38 * silt;
      col.setXYZ(i, v * (1.03 - silt * 0.13), v, 0.8 * v);
    }
    pos.needsUpdate = uv.needsUpdate = col.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  };
}

export async function createDiveScene(bridges: DryBridges, initial?: InitialBridge, loadImage?: LoadImage) {
  const { textures, specimens, ready } = sceneTextures(loadImage);
  const scene = new THREE.Scene(),
    haze = new THREE.FogExp2(0x477f72, 0.056);
  scene.fog = haze;
  const addInstances = createDiveInstances(scene);
  const [records, cover] = await Promise.all([loadDiveStructures(initial), createDiveCover(addInstances), loadWaves(), ready]);
  const pierWash = createPierWash();
  const shore = createSurfaceProbe('air'),
    riverbed = createSurfaceProbe('water'),
    geometry = surfaceGrid(),
    waterline = createWaterline(geometry, shore, riverbed);
  const sheet = underwaterSheet(geometry, shore, riverbed);
  const volume = waterVolume();
  scene.add(sheet, volume);
  const bed = createBed(scene, textures),
    habitat = createHabitat(addInstances, textures),
    weeds = createWeedBeds(addInstances),
    structures = createDiveStructures(scene, records, textures, bridges);
  const blocked = (p: THREE.Vector3, d: THREE.Vector3, n: number) => structures.blocked(p, d, n) || cover.blocked(p, d, n);
  const fish = createFish(addInstances, blocked, specimens);
  const air = createDiveParticles(scene);
  const sun = new THREE.DirectionalLight(0xffefd0, 2.1),
    ambient = new THREE.HemisphereLight(0xa4d7ca, 0x70684c, 1.32);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 0.5, far: 95 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.035;
  const lamp = new THREE.SpotLight(0xffefcc, 50, 26, 0.56, 0.72, 1.85);
  scene.add(sun, sun.target, ambient, lamp, lamp.target);
  const aheadRight = new THREE.Vector3();
  const tint = new THREE.Color(),
    sight = new THREE.Vector3();
  let cx = Infinity,
    cz = Infinity,
    previous: DiveWater | null = null;
  function place(water: DiveWater, x: number, z: number) {
    const bx = Math.floor(x / 7) * 7,
      bz = Math.floor(z / 7) * 7;
    structures.syncFragments(water,bx,bz);
    if (bx === cx && bz === cz && previous === water) return;
    cx = bx;
    cz = bz;
    previous = water;
    waterline.place(water, bx, bz);
    bed(water, bx, bz);
    habitat(water, bx, bz);
    weeds(water, bx, bz);
    cover.update(water, bx, bz);
    structures.update(water, bx, bz);
  }
  return {
    place,
    blocked,
    sight: fish.sight,
    prepareUnderwater(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      return renderer.compileAsync(scene, camera);
    },
    resetWaterline() { waterline.reset(); pierWash.hide(); },
    showAir: structures.showAir,
    hideAir() { structures.hideAir(); pierWash.hide(); },
    inside: (p: THREE.Vector3) => structures.inside(p) || cover.inside(p),
    draw(
      renderer: THREE.WebGLRenderer,
      airScene: THREE.Scene,
      camera: THREE.PerspectiveCamera,
      water: DiveWater,
      gear: DiveGear,
      on: boolean,
      day: number,
      time: number,
      solar: THREE.Vector3,
    ) {
      const eye = camera.position;
      place(water, eye.x, eye.z);
      const depth = Math.max(0, water.surface - eye.y);
      waveUniforms.waveStrength.value = waveStrength(water, eye.x, eye.z);
      waveUniforms.surfaceDrift.value = water.id === 'river' ? 0.28 : water.id === 'canal' ? 0.035 : 0.12;
      volume.position.copy(eye);
      diveLight.sun.value
        .set(solar.x * 0.75, Math.sqrt(Math.max(0.35, 1 - 0.5625 * (solar.x * solar.x + solar.z * solar.z))), solar.z * 0.75)
        .normalize();
      diveLight.bedMix.value = water.id === 'canal' ? 0.26 : -0.13;
      diveLight.time.value = time;
      diveLight.level.value = water.surface;
      diveLight.day.value = day;
      tint
        .set(water.id === 'river' ? '#475f4f' : water.id === 'deschenes' ? '#48685b' : '#506e5c')
        .multiplyScalar((0.46 + 0.54 * Math.exp(-depth * 0.075)) * (0.14 + day * 0.86));
      haze.color.copy(tint);
      scene.background = tint;
      haze.density = (water.id !== 'canal' ? 0.055 : 0.067) + Math.min(0.017, depth * 0.0009);
      diveLight.haze.value.copy(tint);
      diveLight.extinction.value = haze.density;
      sun.intensity = (0.06 + 2.85 * day) * Math.exp(-0.047 * depth);
      ambient.intensity = (0.1 + 0.91 * day) * Math.exp(-0.04 * depth);
      sun.target.position.set(cx, eye.y, cz);
      sun.position.copy(sun.target.position).addScaledVector(diveLight.sun.value, 36);
      camera.getWorldDirection(sight);
      lamp.position.copy(eye);
      lamp.position.addScaledVector(aheadRight.setFromMatrixColumn(camera.matrixWorld, 0), gear === 'sub' ? -0.47 : -0.26);
      lamp.position.y -= gear === 'sub' ? 0.29 : 0.19;
      lamp.target.position.copy(eye).addScaledVector(sight, 10);
      lamp.intensity = on ? (gear === 'sub' ? 43 : 26) : 0;
      diveLight.lampAt.value.copy(lamp.position);
      diveLight.lampAim.value.subVectors(lamp.target.position, lamp.position).normalize();
      diveLight.lampOn.value = Number(on);
      fish.update(water, eye, time, gear === 'sub');
      air.update(water, camera, gear, time, renderer.domElement.height);
      if (structures.besidePier && depth < 6) pierWash.update(renderer,eye,time,water.surface);
      else pierWash.hide();
      structures.showAir(airScene);
      shore.update(renderer, airScene, eye, water.surface, time, day);
      sheet.visible = false;
      air.group.visible = false;
      try {
        riverbed.update(renderer, scene, eye, water.surface, time, day, on);
      } finally {
        sheet.visible = true;
        air.group.visible = true;
      }
      waterline.draw(renderer, airScene, scene, camera, sheet, water, gear, time, solar);
    },
  };
}
