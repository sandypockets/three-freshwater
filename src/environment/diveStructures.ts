import { bridgeSections } from './bridgeSections';
import { assetRoot } from '../shared/assetRoot';
import { PIER_WASH_SPAN } from './bridgeMineral';
import { bridgeFinish } from './bridgeFinish';
import { createDiveBridgeFragments, type BridgeFragments } from './diveBridgeFragments';
import { bridgeWater, type BridgeWater } from './bridgeWater';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { bridgeFrames, buildBridge, type BridgeRecord } from './bridges';
import { wetMaterial, type bedTextures } from '../underwater/diveMaterials';
import type { Slot } from '../shared/types';
import type { DiveWater } from '../water/diveWaters';

export interface InitialBridge {
  water: Promise<DiveWater>;
  x: number;
  z: number;
}

function nearby(record: BridgeRecord, x: number, z: number) {
  return record.stations.some(s => Math.abs(s[0] - x) < 100 && Math.abs(s[1] - z) < 100);
}

function survey(record: BridgeRecord, water: DiveWater) {
  return bridgeFrames(record, (x, z) => water.depth(x, z) > 0.1 ? water.bed(x, z) : null);
}

async function prepareBridge(water: DiveWater, record: BridgeRecord) {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./bridge.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const part = await new Promise<ReturnType<typeof buildBridge>>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Bridge worker timed out')), 10000);
      worker.onmessage = event => resolve(event.data);
      worker.onerror = worker.onmessageerror = reject;
      worker.postMessage([record, survey(record, water)]);
    });
    return { water, record, part };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}

export async function loadDiveStructures(initial?: InitialBridge) {
  const json = async (file: string) => {
    const r = await fetch(`${assetRoot}/${file}`);
    if (!r.ok) throw Error(file + ' could not be loaded');
    return r.json();
  };
  const [pieces, quays, water] = await Promise.all([json('setpieces.json'), json('dive-quays.json'), initial?.water]);
  const bridges = pieces.bridges as BridgeRecord[];
  const first = initial && bridges.find(record => nearby(record, initial.x, initial.z));
  const prepared = water && first ? await prepareBridge(water, first) : undefined;
  return { bridges, quays: quays as number[][], prepared };
}

export interface DryBridges {
  present(id: string): boolean;
  material(slot: Slot, id: string, channels: BridgeWater): THREE.Material;
  fragments: BridgeFragments;
  revision(): number;
}
export function createDiveStructures(
  scene: THREE.Scene,
  data: Awaited<ReturnType<typeof loadDiveStructures>>,
  textures: ReturnType<typeof bedTextures>,
  dryBridges: DryBridges,
) {
  const patina = `
    vec3 p=diveWorld;
    float depth=max(0.,diveLevel-p.y);
    float grain=sin(p.y*17.1+.43*cos(p.x*26.+p.z*21.))*.5+.5;
    float band=exp(-abs(depth-.42)*2.3);
    float vertical=sin(p.x*1.7+p.z*1.43+.40*sin(p.y*.71))+.62*cos(p.z*3.5-p.x*2.6+.49*sin(p.y*.34));
    float film=(.09+.37*smoothstep(-.12,1.1,vertical)+band*.26)*smoothstep(-.1,.35,depth);
    diffuseColor.rgb*=mix(vec3(.98),vec3(.63,.71,.54),film);
    diffuseColor.rgb+=vec3(.036,.050,.026)*film*(.42+.58*grain);
  `;
  const mineral = wetMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .94 }, '', patina);
  const metal = wetMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const quayMat = wetMaterial({ map: textures.stone, color: 0x80957b, side: THREE.DoubleSide, roughness: 0.96 }, '', patina);
  const quay = new THREE.Mesh(new THREE.BufferGeometry(), quayMat);
  quay.receiveShadow = true;
  scene.add(quay);
  const airBridges = new THREE.Group();
  const fragments = createDiveBridgeFragments(scene,dryBridges.fragments);
  const bridges = new Map<string, { id: string; channels: BridgeWater; group: THREE.Group; air?: THREE.Group; solids: MeshBVH[] }>();
  const ray = new THREE.Ray(),
    zero = new THREE.Vector3(),
    across = new THREE.Vector3(0.91, 0, 0.415).normalize();
  const walls: number[][] = [];
  const washBounds = new THREE.Box3(), localAxes = new THREE.Matrix4();
  const washReach = PIER_WASH_SPAN / 2 + 7;
  let besidePier = false;
  return {
    get besidePier() {
      return besidePier || fragments.besidePier;
    },
    syncFragments(water: DiveWater,x: number,z: number) { fragments.update(water,x,z,dryBridges.revision()); },
    showAir(airScene: THREE.Scene) {
      if (!airBridges.parent) airScene.add(airBridges);
      airBridges.visible = true;
      for (const entry of bridges.values()) {
        const needed = entry.group.visible && !dryBridges.present(entry.id);
        if (needed && !entry.air) {
          entry.air = entry.group.clone(false);
          entry.air.position.copy(entry.group.position);
          const materials = new Map<Slot, THREE.Material>();
          for (const source of entry.group.children) {
            const mesh = source as THREE.Mesh;
            const slot = mesh.userData.slot as Slot;
            let material = materials.get(slot);
            if (!material) {
              material = dryBridges.material(slot, entry.id, entry.channels);
              materials.set(slot, material);
            }
            const dry = new THREE.Mesh(mesh.geometry, material);
            dry.castShadow = dry.receiveShadow = true;
            entry.air.add(dry);
          }
          airBridges.add(entry.air);
        }
        if (entry.air) entry.air.visible = needed;
      }
    },
    hideAir() {
      airBridges.visible = false;
    },
    update(water: DiveWater, x: number, z: number) {
      besidePier = false;
      for (const item of bridges.values()) item.group.visible = false;
      for (const record of data.bridges) {
        if (!nearby(record, x, z)) continue;
        const key = water.id + record.id;
        let entry = bridges.get(key);
        if (!entry) {
          const part = data.prepared?.record === record && data.prepared.water === water
            ? data.prepared.part
            : buildBridge(record, survey(record, water));
          const group = new THREE.Group(),
            solids: MeshBVH[] = [];
          group.position.set(part.x, 0, part.z);
          const channels = bridgeWater(record);
          for (const [slot, s] of part.slots) {
            if (slot === 'lamp' || !s.indices.length) continue;
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
            g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3));
            g.setAttribute('color', new THREE.BufferAttribute(s.colors, 3));
            g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2));
            g.setIndex(new THREE.BufferAttribute(s.indices, 1));
            const base = slot === 'concrete' || slot === 'limestone' || slot === 'bridgeAshlar' ? mineral : metal;
            const material = bridgeFinish(base, slot, record.id, channels);
            g.computeBoundingBox();
            if (g.boundingBox!.min.y <= water.surface) solids.push(new MeshBVH(g));
            for (const section of bridgeSections(g)) {
              const mesh = new THREE.Mesh(section, material);
              mesh.userData.slot = slot;
              mesh.castShadow = mesh.receiveShadow = true;
              group.add(mesh);
            }
          }
          entry = { id: record.id, group, solids, channels };
          bridges.set(key, entry);
          scene.add(group);
        }
        entry.group.visible = true;
        if (!besidePier) {
          const px = x - entry.group.position.x, pz = z - entry.group.position.z;
          washBounds.min.set(px - washReach, water.surface - .30, pz - washReach);
          washBounds.max.set(px + washReach, water.surface + .30, pz + washReach);
          besidePier = entry.solids.some(solid => solid.intersectsBox(washBounds, localAxes));
        }
      }
      data.prepared = undefined;
      const positions: number[] = [],
        uvs: number[] = [];
      walls.length = 0;
      if (water.id === 'canal')
        for (const [ax, az, bx, bz] of data.quays) {
          if (
            Math.max(ax, bx) < x - 85 ||
            Math.min(ax, bx) > x + 85 ||
            Math.max(az, bz) < z - 85 ||
            Math.min(az, bz) > z + 85
          )
            continue;
          walls.push([ax, az, bx, bz]);
          const top = water.surface + 0.9,
            low = water.surface - 7,
            len = Math.hypot(bx - ax, bz - az),
            u = (ax * 0.77 + az * 0.63) / 2;
          positions.push(ax, top, az, bx, top, bz, ax, low, az, bx, top, bz, bx, low, bz, ax, low, az);
          uvs.push(u, 4, u + len / 2, 4, u, 0, u + len / 2, 4, u + len / 2, 0, u, 0);
        }
      quay.geometry.dispose();
      quay.geometry = new THREE.BufferGeometry();
      quay.visible = positions.length > 0;
      if (quay.visible) {
        quay.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        quay.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        quay.geometry.computeVertexNormals();
      }
    },
    inside(position: THREE.Vector3) {
      if (fragments.inside(position)) return true;
      for (const { group, solids } of bridges.values()) {
        if (!group.visible) continue;
        ray.set(zero.copy(position).sub(group.position), across);
        for (const solid of solids) {
          const hit = solid.raycastFirst(ray, THREE.DoubleSide, 0, 90);
          if (hit?.face && hit.face.normal.dot(across) > 0) return true;
        }
      }
      return false;
    },
    blocked(position: THREE.Vector3, direction: THREE.Vector3, distance: number) {
      if (fragments.blocked(position,direction,distance)) return true;
      for (const [ax, az, bx, bz] of walls) {
        const ex = bx - ax,
          ez = bz - az,
          den = direction.x * ez - direction.z * ex;
        if (Math.abs(den) < 0.00001) continue;
        const dx = ax - position.x,
          dz = az - position.z;
        const t = (dx * ez - dz * ex) / den,
          u = (dx * direction.z - dz * direction.x) / den;
        if (t >= 0 && t <= distance && u >= 0 && u <= 1) return true;
      }
      for (const { group, solids } of bridges.values()) {
        if (!group.visible) continue;
        ray.set(zero.copy(position).sub(group.position), direction);
        for (const solid of solids) if (solid.raycastFirst(ray, THREE.DoubleSide, 0, distance)) return true;
      }
      return false;
    },
  };
}
