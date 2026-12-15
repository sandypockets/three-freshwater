import * as THREE from 'three';
import { setStreet } from '../water/surfaces';
import type { Slot } from '../shared/types';

const REFLECTION = 3;
const omitted = new Set<Slot>(['car', 'craft', 'vehicleGlass', 'vehicleTrim', 'glow', 'beam', 'lamplight', 'bulb', 'festive', 'skateway']);

export function reflectScenery(mesh: THREE.Object3D, slot?: Slot) {
  if (!slot || !omitted.has(slot)) mesh.layers.enable(REFLECTION);
}

export function createStreetReflections(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pmrem: THREE.PMREMGenerator,
  dome: THREE.Mesh, sky: THREE.Material) {
  const target = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cube = new THREE.CubeCamera(.6, 230, target);
  cube.layers.set(REFLECTION);
  cube.coordinateSystem = renderer.coordinateSystem; cube.updateCoordinateSystem();
  const backdrop = new THREE.Mesh(dome.geometry, sky);
  backdrop.layers.set(REFLECTION); backdrop.scale.setScalar(215); backdrop.renderOrder = -1000;
  scene.add(backdrop);
  for (const object of scene.children) if (object instanceof THREE.Light) reflectScenery(object);
  const at = new THREE.Vector3();
  let filtered: THREE.WebGLRenderTarget | undefined, fallback: THREE.Texture | null = null;
  let face = -1, active = false, version = -1, started = -Infinity;
  const cycle = 360;
  let lastDraw = 0;
  function reset(texture: THREE.Texture | null) {
    fallback = texture; face = -1; active = false; version = -1; setStreet(fallback);
  }
  return {
    reset,
    update(position: THREE.Vector3, ground: number, sceneVersion: number, now: number, reflectingWater = false) {
      const frame = Math.max(17, now - lastDraw);
      lastDraw = now;
      if (!fallback || position.y - ground > 24) {
        if (active || face >= 0) reset(fallback);
        return false;
      }
      at.set(position.x, Math.max(ground + 1.4, position.y - 1.15), position.z);
      const distance = at.distanceToSquared(cube.position);
      if (distance > 60 ** 2 && (active || face >= 0)) reset(fallback);
      if (face < 0) {
        if (active && (now - started < cycle || (distance < 11 ** 2 && (version === sceneVersion || now - started < 1600)))) return false;
        cube.position.copy(at); cube.updateMatrixWorld(true); backdrop.position.copy(at); backdrop.updateMatrixWorld();
        face = 0; version = sceneVersion; started = now;
      }
      if (active && reflectingWater && now - started + (7 - face) * frame < cycle) return false;
      const previous = renderer.getRenderTarget(), side = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      const shadows = renderer.shadowMap, auto = shadows.autoUpdate, dirty = shadows.needsUpdate;
      try {
        shadows.autoUpdate = false; shadows.needsUpdate = false;
        renderer.setRenderTarget(target, face); renderer.clear(); renderer.render(scene, cube.children[face] as THREE.Camera);
      } finally {
        shadows.autoUpdate = auto; shadows.needsUpdate = dirty;
        renderer.setRenderTarget(previous, side, mip);
      }
      if (++face < 6) return false;
      filtered = pmrem.fromCubemap(target.texture, filtered);
      setStreet(filtered.texture); active = true; face = -1;
      return true;
    },
  };
}
