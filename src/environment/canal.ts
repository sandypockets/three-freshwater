import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { canalIce } from '../water/surfaces';
import type { Ground, Vec2 } from '../shared/types';
import { ICE, LEVEL } from './canalLevels';

export { ICE, LEVEL, DRAWDOWN } from './canalLevels';

const inRing = (ring: Vec2[], x: number, z: number) => { let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > z) !== (b[1] > z) && x < a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) inside = !inside; } return inside; };

/** Whether a point lies in the canal's water. */
export function inCanal(ground: Ground, x: number, z: number) {
  for (const surface of ground.surfaces) if (surface.canal && inRing(surface.rings[0], x, z) && !surface.rings.slice(1).some(hole => inRing(hole, x, z))) return true;
  return false;
}
/** Where the canal's edge is a shore and not a wall. */
export function onShore(ground: Ground, x: number, z: number) {
  for (const rings of ground.shores ?? []) if (inRing(rings[0], x, z) && !rings.slice(1).some(hole => inRing(hole, x, z))) return true;
  return false;
}

export function mappedWaterLevel(ground: Ground, x: number, z: number) {
  return ground.surfaces.find(surface => surface.kind === 'water' && surface.level !== undefined &&
    inRing(surface.rings[0], x, z) && !surface.rings.slice(1).some(hole => inRing(hole, x, z)))?.level;
}


export function settle(mesh: THREE.Mesh, winter: boolean) {
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined, colour = mesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!position || !colour || position.count !== colour.count) return;
  const level = winter ? ICE : LEVEL;
  let moved = false;
  for (let i = 0; i < position.count; i++) {
    const mark = colour.getX(i), y = mark < .5 ? level : mark > 1.5 ? winter ? colour.getZ(i) : colour.getY(i) : position.getY(i);
    if (position.getY(i) !== Math.fround(y)) { position.setY(i, y); moved = true; }
  }
  if (!moved) return;
  position.needsUpdate = true;
  mesh.geometry.computeBoundingBox();
  mesh.geometry.computeBoundingSphere();
}

export interface Canal { level: number; ice: number; picture: { x: number; z: number; width: number; height: number; pixel: number; range: number }; routes: { id: string; points: [number, number, number][] }[]; rests: { name: string; at: [number, number]; out: [number, number] }[] }

export async function loadIce(data: Canal) {
  const picture = await new THREE.TextureLoader().loadAsync(`${assetRoot}/canal-ice.png`);
  picture.flipY = false;
  picture.colorSpace = THREE.NoColorSpace;
  picture.wrapS = picture.wrapT = THREE.ClampToEdgeWrapping;
  picture.minFilter = THREE.LinearFilter;
  picture.generateMipmaps = false;
  picture.needsUpdate = true;
  canalIce.map.value = picture;
  canalIce.range.value = data.picture.range;
  canalIce.frame.value.set(data.picture.x, data.picture.z, 1 / (data.picture.width * data.picture.pixel), 1 / (data.picture.height * data.picture.pixel));
}
