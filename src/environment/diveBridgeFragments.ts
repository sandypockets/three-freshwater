import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { bridgeFinish } from './bridgeFinish';
import { bridgeMineral, PIER_WASH_SPAN } from './bridgeMineral';
import { plazaWater } from './bridgeWater';
import { wetMaterial } from '../underwater/diveMaterials';
import type { DiveWater } from '../water/diveWaters';
import type { Slot } from '../shared/types';

export interface BridgeFragment {
  slot: Slot;
  plaza?: 'sandstone' | 'rock' | 'iron';
  colour?: THREE.Color;
}
export type BridgeFragments = ReadonlyMap<THREE.Mesh, BridgeFragment>;

function submergedFootings(source: THREE.Mesh, water: DiveWater) {
  const geometry = source.geometry.clone(),
    positions = geometry.getAttribute('position'),
    uv = geometry.getAttribute('uv');
  const world = new THREE.Vector3(),
    inverse = source.matrixWorld.clone().invert();
  for (let face = 0; face + 3 < positions.count; face += 4) {
    for (const i of [face, face + 1]) {
      world.fromBufferAttribute(positions, i).applyMatrix4(source.matrixWorld);
      if (water.depth(world.x, world.z) <= 0.1) continue;
      const change = Math.min(0, water.bed(world.x, world.z) - 0.4 - world.y);
      world.y += change;
      world.applyMatrix4(inverse);
      positions.setXYZ(i, world.x, world.y, world.z);
      uv.setY(i, uv.getY(i) + change);
    }
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createDiveBridgeFragments(scene: THREE.Scene, sources: BridgeFragments) {
  const active = new Map<THREE.Mesh, { mesh: THREE.Mesh; inverse: THREE.Matrix4; bvh?: MeshBVH; owned: boolean }>();
  const bases = new Map<string, THREE.Material>();
  const near = new THREE.Box3(),
    wash = new THREE.Box3(),
    bounds = new THREE.Box3(),
    ray = new THREE.Ray();
  const point = new THREE.Vector3(),
    across = new THREE.Vector3(0.971, 0, 0.239).normalize();
  let besidePier = false,
    lastX = Infinity,
    lastZ = Infinity,
    lastRevision = -1,
    lastWater: DiveWater | null = null;
  const release = (source: THREE.Mesh) => {
    const entry = active.get(source)!;
    entry.mesh.removeFromParent();
    if (entry.owned) entry.mesh.geometry.dispose();
    active.delete(source);
  };
  return {
    get besidePier() {
      return besidePier;
    },
    update(water: DiveWater, x: number, z: number, revision: number) {
      if (lastX === x && lastZ === z && lastWater === water && lastRevision === revision) return;
      if (lastWater !== water) for (const source of active.keys()) release(source);
      lastX = x;
      lastZ = z;
      lastWater = water;
      lastRevision = revision;
      besidePier = false;
      near.min.set(x - 96, water.surface - 80, z - 96);
      near.max.set(x + 96, water.surface + 70, z + 96);
      const reach = PIER_WASH_SPAN / 2 + 7;
      wash.min.set(x - reach, water.surface - 0.3, z - reach);
      wash.max.set(x + reach, water.surface + 0.3, z + reach);
      for (const source of active.keys()) if (!sources.has(source) || !source.visible) release(source);
      for (const [source, part] of sources) {
        if (!source.visible) continue;
        if (!source.geometry.boundingBox) source.geometry.computeBoundingBox();
        bounds.copy(source.geometry.boundingBox!).applyMatrix4(source.matrixWorld);
        if (!near.intersectsBox(bounds)) {
          if (active.has(source)) release(source);
          continue;
        }
        let entry = active.get(source);
        if (!entry) {
          const colour = part.colour,
            vertexColors = !!source.geometry.getAttribute('color');
          const key = (colour?.getHexString() ?? 'ffffff') + '/' + vertexColors;
          let base = bases.get(key);
          if (!base) {
            base = wetMaterial({ color: colour ?? 0xffffff, vertexColors, side: THREE.DoubleSide });
            bases.set(key, base);
          }
          const material =
            part.plaza && part.plaza !== 'iron'
              ? bridgeMineral(base, part.plaza, plazaWater)
              : bridgeFinish(base, part.slot);
          const owned = part.slot === 'bridgeWetConcrete' || part.slot === 'bridgeWetMasonry';
          const geometry = owned ? submergedFootings(source, water) : source.geometry;
          const mesh = new THREE.Mesh(geometry, material);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(source.matrixWorld);
          mesh.receiveShadow = mesh.castShadow = true;
          scene.add(mesh);
          if (owned) bounds.copy(geometry.boundingBox!).applyMatrix4(source.matrixWorld);
          entry = {
            mesh,
            owned,
            inverse: source.matrixWorld.clone().invert(),
            bvh: bounds.min.y <= water.surface + 0.5 ? new MeshBVH(geometry, { indirect: true }) : undefined,
          };
          active.set(source, entry);
        }
        if (!besidePier && entry.bvh && wash.intersectsBox(bounds))
          besidePier = entry.bvh.intersectsBox(wash, entry.inverse);
      }
    },
    inside(position: THREE.Vector3) {
      for (const [source, entry] of active) {
        if (!entry.bvh || (!entry.owned && !sources.get(source)?.plaza)) continue;
        ray.set(position, across).applyMatrix4(entry.inverse);
        const forward = entry.bvh.raycastFirst(ray, THREE.DoubleSide);
        if (!forward?.face || forward.face.normal.dot(ray.direction) <= 0) continue;
        ray.direction.negate();
        const back = entry.bvh.raycastFirst(ray, THREE.DoubleSide);
        if (back?.face && back.face.normal.dot(ray.direction) > 0) return true;
      }
      return false;
    },
    blocked(origin: THREE.Vector3, direction: THREE.Vector3, distance: number) {
      for (const entry of active.values()) {
        if (!entry.bvh) continue;
        ray.set(origin, direction).applyMatrix4(entry.inverse);
        const far = point
          .copy(origin)
          .addScaledVector(direction, distance)
          .applyMatrix4(entry.inverse)
          .distanceTo(ray.origin);
        if (entry.bvh.raycastFirst(ray, THREE.DoubleSide, 0, far)) return true;
      }
      return false;
    },
  };
}
