import type { AddDiveInstances } from './diveInstances';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshBVH } from 'three-mesh-bvh';
import { assetRoot } from '../shared/assetRoot';
import { fetchPacked } from '../shared/landmarks';
import { wetMaterial } from './diveMaterials';
import { diveSites, type DiveWater } from '../water/diveWaters';

type Feature = 'timber' | 'shelf' | 'stone';
type Cluster = [Feature, number, number, number, number];
const timber: Cluster[] = [
  ['timber', 5.5, 1.75, 5.3, 0.86],
  ['timber', 8.8, -0.2, 3.6, -0.52],
  ['stone', 4.4, -1.9, 1.3, 0.9],
  ['timber', 13.4, 3, 4.5, 0.35],
  ['stone', 6.9, 3.9, 0.95, 2],
  ['stone', 10, -5.2, 1.5, 1.4],
];
const ledge: Cluster[] = [
  ['shelf', 6.8, 2.7, 3.65, 0.38],
  ['stone', 4.1, 2.4, 1.55, 0.92],
  ['stone', 3.3, -2, 1.25, 0.45],
  ['shelf', 11.2, 2.9, 5.6, 0.75],
  ['stone', 7.3, -1.8, 2.05, -0.8],
  ['stone', 13, -2.4, 2.3, 1.3],
  ['timber', 10, 5.8, 4.2, 0.5],
  ['stone', 6.2, 2.75, 1.8, -0.72],
  ['stone', 6.6, 1.65, 0.94, 1.1],
  ['stone', 8.3, 2.3, 1.05, 2.12],
  ['stone', 10.9, 2.7, 2.4, -0.6],
];
const grasses: Cluster[] = [
  ['timber', 6, 2.2, 3, 0.56],
  ['stone', 5.1, -2.1, 1.4, -0.7],
  ['stone', 10, 1, 2.1, 1.2],
  ['timber', 12, -4, 4.9, -0.35],
];
const layouts = [ledge, grasses, timber, timber, ledge];
const fraction = (n: number) => n - Math.floor(n);
const rand = (a: number, b: number, n: number) => fraction(Math.sin(a * 25.23 + b * 82.17 + n * 19.461) * 42183.42);

async function scan(id: string) {
  const buffer = await fetchPacked(`${assetRoot}/underwater/${id}.glb.gz`, 1, () => {});
  const model = await new GLTFLoader().parseAsync(buffer, '');
  model.scene.updateMatrixWorld(true);
  const source = model.scene.getObjectByProperty('type', 'Mesh') as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >;
  const g = source.geometry;
  g.applyMatrix4(source.matrixWorld);
  if (id === 'rock_face_02') {
    const exposedFace = new THREE.Vector3(-0.075, 0.374, 0.564).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(exposedFace, new THREE.Vector3(0, 1, 0)));
  }
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3()),
    centre = g.boundingBox!.getCenter(new THREE.Vector3());
  g.translate(-centre.x, -g.boundingBox!.min.y, -centre.z);
  if (size.z > size.x) g.rotateY(Math.PI / 2);
  const scale = 1 / Math.max(size.x, size.z);
  g.scale(scale, scale, scale);
  g.computeBoundingBox();
  const m = source.material;
  const material = wetMaterial({
    map: m.map,
    normalMap: m.normalMap,
    roughnessMap: m.roughnessMap,
    aoMap: m.aoMap,
    aoMapIntensity: 0.83,
    roughness: 0.86,
    color: id === 'dead_tree_trunk_02' ? 0xc0ad88 : 0xb2b7a4,
    side: THREE.DoubleSide,
  });
  const tree = new MeshBVH(g);
  return { g, material, tree };
}

export async function createDiveCover(addInstances: AddDiveInstances) {
  const names = ['timber', 'shelf', 'stone'] as const;
  const scans = await Promise.all(['dead_tree_trunk_02', 'rock_face_02', 'rock_09'].map(scan));
  const groups = scans.map(({ g, material }) => {
    const mesh = new THREE.InstancedMesh(g, material, 84);
    mesh.count = 0;
    mesh.receiveShadow = mesh.castShadow = true;
    addInstances(mesh);
    return mesh;
  });
  const transform = new THREE.Object3D(),
    localRay = new THREE.Ray(),
    currentRay = new THREE.Ray(),
    end = new THREE.Vector3();
  const solids: { box: THREE.Box3; inverse: THREE.Matrix4; tree: MeshBVH }[] = [];
  const horizontal = new THREE.Vector3(0.95, 0.012, 0.31).normalize();
  function update(water: DiveWater, x: number, z: number) {
    groups.forEach((g) => (g.count = 0));
    solids.length = 0;
    function put(kind: Feature, px: number, pz: number, length: number, yaw: number, roll = 0) {
      const i = names.indexOf(kind),
        group = groups[i],
        depth = water.depth(px, pz);
      if (depth < 0.85 || Math.hypot(px - x, pz - z) > 39 || group.count >= group.instanceMatrix.count) return;
      const bed = water.surface - depth,
        grown = kind === 'shelf' ? 0.69 : 1;
      const span = Math.min(length * 0.35, 1.8),
        dx = Math.cos(yaw) * span,
        dz = -Math.sin(yaw) * span;
      const grade = Math.atan2(water.bed(px + dx, pz + dz) - water.bed(px - dx, pz - dz), 2 * span);
      transform.position.set(px, bed - (kind === 'shelf' ? 0.17 : 0.09) * length, pz);
      transform.rotation.set(roll, yaw, THREE.MathUtils.clamp(grade, -0.42, 0.42), 'YXZ');
      transform.scale.set(length, length * grown, length);
      transform.updateMatrix();
      group.setMatrixAt(group.count++, transform.matrix);
      const box = group.geometry.boundingBox!.clone().applyMatrix4(transform.matrix);
      solids.push({ box, inverse: transform.matrix.clone().invert(), tree: scans[i].tree });
    }
    for (const [i, s] of diveSites.entries()) {
      if (s.water !== water.id || Math.hypot(s.x - x, s.z - z) > 64) continue;
      const fx = Math.cos(s.heading),
        fz = Math.sin(s.heading);
      for (const [kind, a, b, length, angle] of layouts[i])
        put(kind, s.x + fx * a - fz * b, s.z + fz * a + fx * b, length, -s.heading + angle);
    }
    const cell = 15;
    for (let i = Math.floor(x / cell) - 3; i <= Math.floor(x / cell) + 3; i++)
      for (let j = Math.floor(z / cell) - 3; j <= Math.floor(z / cell) + 3; j++) {
        const px = (i + rand(i, j, 1)) * cell,
          pz = (j + rand(i, j, 2)) * cell;
        if (diveSites.some((s) => s.water === water.id && Math.hypot(s.x - px, s.z - pz) < 15)) continue;
        const r = rand(i, j, 4);
        if (r < 0.35) continue;
        const kind: Feature = r > 0.82 ? 'timber' : water.id !== 'canal' && r > 0.65 ? 'shelf' : 'stone';
        const yaw = rand(i, j, 5) * 6.28;
        put(kind, px, pz, kind === 'stone' ? 1.1 + r : 2.7 + 2.1 * r, yaw);
        if (kind !== 'timber')
          put('stone', px + 1.5 * Math.cos(yaw), pz + 1.5 * Math.sin(yaw), 0.75 + rand(i, j, 7), yaw + 2);
      }
    groups.forEach((g) => (g.instanceMatrix.needsUpdate = true));
  }
  function blocked(p: THREE.Vector3, dir: THREE.Vector3, dist: number) {
    currentRay.set(p, dir);
    for (const { box, inverse, tree } of solids) {
      if (box.distanceToPoint(p) > dist || !currentRay.intersectsBox(box)) continue;
      localRay.copy(currentRay).applyMatrix4(inverse);
      currentRay.at(dist, end).applyMatrix4(inverse);
      if (tree.raycastFirst(localRay, THREE.DoubleSide, 0, end.distanceTo(localRay.origin))) return true;
    }
    return false;
  }
  function inside(p: THREE.Vector3) {
    for (const { box, inverse, tree } of solids) {
      if (!box.containsPoint(p)) continue;
      localRay.set(p, horizontal).applyMatrix4(inverse);
      const hit = tree.raycastFirst(localRay, THREE.DoubleSide);
      if (hit?.face && hit.face.normal.dot(localRay.direction) > 0) return true;
    }
    return false;
  }
  return { update, blocked, inside };
}
