import type { AddDiveInstances } from './diveInstances';
import * as THREE from 'three';
import { diveSites, type DiveWater } from '../water/diveWaters';
import type { fishSpecimens } from './diveSpecimens';
import type { Species } from './diveSpecies';

interface Animal {
  kind: Species;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  length: number;
  visible: boolean;
  phase: number;
  alert: number;
  turn: number;
}
interface Shoal {
  home: THREE.Vector3;
  centre: THREE.Vector3;
  fish: Animal[];
  radius: number;
  seed: number;
}
export interface Sighting {
  kind: Species;
  metres: number;
  behaviour: string;
  position: THREE.Vector3;
}
const species: Species[] = ['perch', 'shiner', 'pike'];
const random = (n: number) => THREE.MathUtils.euclideanModulo(Math.sin(n * 78.233 + 17.41) * 43758.5453, 1);
const pace = { perch: 0.27, shiner: 0.42, pike: 0.115 };
const capacities = { perch: 55, shiner: 100, pike: 6 };

export function createFish(
  addInstances: AddDiveInstances,
  blocked: (p: THREE.Vector3, d: THREE.Vector3, n: number) => boolean,
  specimens: ReturnType<typeof fishSpecimens>,
) {
  const makeMesh = (kind: Species) => {
    const { g, material } = specimens[kind],
      mesh = new THREE.InstancedMesh(g, material, capacities[kind]);
    mesh.count = 0;
    mesh.castShadow = mesh.receiveShadow = true;
    addInstances(mesh, 0.11);
    return mesh;
  };
  const meshes = { perch: makeMesh('perch'), shiner: makeMesh('shiner'), pike: makeMesh('pike') };
  const schools = new Map<string, Shoal>(),
    pose = new THREE.Object3D(),
    goal = new THREE.Vector3(),
    steer = new THREE.Vector3();
  const offset = new THREE.Vector3(),
    ahead = new THREE.Vector3(),
    heading = new THREE.Vector3();
  let previous: DiveWater | undefined,
    lastTime = -1,
    lastCell = '';
  function populate(water: DiveWater, eye: THREE.Vector3) {
    const cx = Math.floor(eye.x / 12),
      cz = Math.floor(eye.z / 12),
      cell = water.id + '/' + cx + '/' + cz;
    if (cell === lastCell) return;
    lastCell = cell;
    if (previous !== water) {
      schools.clear();
      previous = water;
    }
    const wanted = new Set<string>();
    function school(
      id: string,
      kind: Species,
      x: number,
      z: number,
      count: number,
      seed: number,
      height: number,
      radius: number,
      angle: number,
    ) {
      if (Math.hypot(x - eye.x, z - eye.z) > 38 || water.depth(x, z) < 0.8) return;
      wanted.add(id);
      if (schools.has(id)) return;
      const depth = water.depth(x, z),
        y = water.bed(x, z) + Math.min(depth - 0.3, height);
      const home = new THREE.Vector3(x, y, z),
        fish: Animal[] = [];
      for (let i = 0; i < count; i++) {
        const k = seed + i * 13,
          range = kind === 'pike' ? 0.1 : kind === 'perch' ? 2.6 : 2.1;
        const p = home
          .clone()
          .add(
            new THREE.Vector3((random(k + 1) - 0.5) * range, (random(k + 2) - 0.5) * 0.48, (random(k + 3) - 0.5) * range),
          );
        if (water.depth(p.x, p.z) < 0.7) continue;
        p.y = THREE.MathUtils.clamp(p.y, water.bed(p.x, p.z) + 0.19, water.surface - 0.21);
        const length =
          kind === 'pike'
            ? 0.72 + random(k + 4) * 0.24
            : kind === 'perch'
              ? 0.24 + random(k + 4) * 0.13
              : 0.115 + random(k + 4) * 0.065;
        const yaw = angle + (random(k + 8) - 0.5) * (kind === 'shiner' ? 0.75 : 1.65);
        fish.push({
          kind,
          visible: false,
          position: p,
          length,
          velocity: new THREE.Vector3(Math.cos(yaw), 0.06 * (random(k + 9) - 0.5), Math.sin(yaw)).multiplyScalar(pace[kind]),
          phase: random(k + 6) * Math.PI * 2,
          alert: 0,
          turn: random(k + 7) * 0.4,
        });
      }
      schools.set(id, { home, centre: home.clone(), fish, seed, radius });
    }
    for (const [i, s] of diveSites.entries()) {
      if (s.water !== water.id) continue;
      const fx = Math.cos(s.heading),
        fz = Math.sin(s.heading);
      const siteSchool = (kind: Species, a: number, b: number, n: number, height: number, r: number) =>
        school(
          'site' + i + kind,
          kind,
          s.x + fx * a - fz * b,
          s.z + fz * a + fx * b,
          n,
          29 + i * 17 + kind.length,
          height,
          r,
          s.heading + 1.2,
        );
      const clearance = water.depth(s.x, s.z) > 5 ? 1.72 : water.depth(s.x, s.z) * 0.44;
      siteSchool('perch', 4.4, 0.1, i === 2 ? 3 : 5, clearance, 2.7);
      siteSchool('shiner', 7.5, i % 2 === 0 ? 1.9 : -1.8, 17 + i * 2, clearance + 0.3, 4);
      if (i === 2 || i === 3 || i === 1) siteSchool('pike', i === 2 ? 5.8 : 8.9, -1.25, 1, 0.95, 1.5);
    }
    for (let i = cx - 3; i <= cx + 3; i++)
      for (let j = cz - 3; j <= cz + 3; j++) {
        const seed = i * 63 + j * 127,
          r = random(seed);
        if (r > 0.32) continue;
        const x = (i + 0.5) * 12,
          z = (j + 0.5) * 12;
        if (diveSites.some((s) => s.water === water.id && Math.hypot(s.x - x, s.z - z) < 14)) continue;
        const kind: Species = r < 0.12 ? 'shiner' : r < 0.28 ? 'perch' : 'pike';
        school(
          i + '/' + j,
          kind,
          x,
          z,
          kind === 'pike' ? 1 : kind === 'perch' ? 3 : 10,
          seed,
          0.65 + random(seed + 2) * 1.2,
          2.8,
          seed,
        );
      }
    for (const id of schools.keys()) if (!wanted.has(id)) schools.delete(id);
  }
  function update(water: DiveWater, eye: THREE.Vector3, time: number, sub: boolean) {
    populate(water, eye);
    const dt = Math.min(0.1, Math.max(0, time - lastTime));
    lastTime = time;
    species.forEach((k) => (meshes[k].count = 0));
    const predators: Animal[] = [];
    for (const s of schools.values()) if (s.fish[0]?.kind === 'pike') predators.push(...s.fish);
    for (const s of schools.values()) {
      if (!s.fish.length) continue;
      const kind = s.fish[0].kind,
        mesh = meshes[kind];
      s.centre.set(0, 0, 0);
      for (const f of s.fish) s.centre.add(f.position);
      s.centre.divideScalar(s.fish.length);
      const phase = s.seed + time * (kind === 'pike' ? 0.065 : 0.18);
      goal.set(
        s.home.x + Math.cos(phase) * s.radius,
        s.home.y + 0.17 * Math.sin(phase * 0.79),
        s.home.z + Math.sin(phase * 0.84) * s.radius,
      );
      for (const f of s.fish) {
        const pos = f.position;
        steer.subVectors(goal, pos).multiplyScalar(0.65);
        steer.addScaledVector(offset.subVectors(s.centre, pos), kind === 'shiner' ? 0.8 : 0.25);
        for (const mate of s.fish) {
          if (mate === f) continue;
          const d = offset.subVectors(pos, mate.position).lengthSq(),
            comfort = kind === 'shiner' ? 0.28 : 0.56;
          if (d > 0 && d < comfort * comfort) steer.addScaledVector(offset, Math.min(12, 0.38 / d));
        }
        let threat = eye,
          alarm = sub ? 3.6 : 2.45;
        if (kind === 'shiner')
          for (const p of predators)
            if (
              p.position.distanceToSquared(pos) < 3.2 ** 2 &&
              p.position.distanceToSquared(pos) < threat.distanceToSquared(pos)
            ) {
              threat = p.position;
              alarm = 3.2;
            }
        const gap = pos.distanceTo(threat);
        f.alert = Math.max(gap < alarm ? 1 - gap / (alarm * 1.7) : 0, f.alert - dt * 0.41);
        if (f.alert > 0.08) {
          offset.subVectors(pos, threat).normalize();
          steer.addScaledVector(offset, 9 * f.alert);
        }
        steer.x += 0.33 * Math.sin(time * 0.59 + f.phase);
        steer.z += 0.35 * Math.cos(time * 0.73 + f.phase);
        const depth = water.depth(pos.x, pos.z),
          minY = water.surface - depth + 0.2;
        steer.y = THREE.MathUtils.clamp(steer.y, -0.6, 0.6);
        if (pos.y < minY + 0.23) steer.y += 1.3;
        if (pos.y > water.surface - 0.35) steer.y -= 1.3;
        const speed = pace[kind] * (0.77 + 0.4 * random(f.phase) + f.alert * (kind === 'pike' ? 12 : 5));
        steer.normalize().multiplyScalar(speed);
        f.turn -= dt;
        if (f.turn <= 0 && pos.distanceToSquared(eye) < 24 ** 2) {
          f.turn = 0.26 + random(f.phase) * 0.22;
          heading.copy(steer).normalize();
          if (blocked(pos, heading, 0.6 + speed * 0.55)) f.velocity.set(-heading.z, 0.11, heading.x).multiplyScalar(speed);
        }
        f.velocity.lerp(steer, 1 - Math.exp(-dt * (2.1 + 4 * f.alert)));
        ahead.copy(pos).addScaledVector(f.velocity, dt);
        const bed = water.bed(ahead.x, ahead.z);
        heading.copy(f.velocity).normalize();
        if (
          bed < water.surface - 0.5 &&
          !(pos.distanceToSquared(eye) < 14 ** 2 && blocked(pos, heading, dt * f.velocity.length() + f.length * 0.14))
        )
          pos.copy(ahead);
        else {
          f.velocity.set(-heading.z, 0.08, heading.x).multiplyScalar(speed);
        }
        pos.y = THREE.MathUtils.clamp(pos.y, water.bed(pos.x, pos.z) + 0.19, water.surface - 0.19);
        f.visible = mesh.count < capacities[kind];
        if (!f.visible) continue;
        pose.position.copy(pos);
        pose.rotation.set(
          0,
          -Math.atan2(f.velocity.z, f.velocity.x),
          Math.atan2(f.velocity.y, Math.hypot(f.velocity.x, f.velocity.z)),
          'YXZ',
        );
        pose.scale.setScalar(f.length);
        pose.updateMatrix();
        mesh.setMatrixAt(mesh.count++, pose.matrix);
      }
    }
    species.forEach((k) => (meshes[k].instanceMatrix.needsUpdate = true));
  }
  function sight(eye: THREE.Vector3, direction: THREE.Vector3, water: DiveWater): Sighting | null {
    let best = 0.012,
      seen: Sighting | null = null;
    for (const s of schools.values())
      for (const f of s.fish) {
        if (!f.visible) continue;
        const dist = offset.subVectors(f.position, eye).length();
        if (dist < 0.35 || dist > 15) continue;
        offset.divideScalar(dist);
        const miss = 1 - offset.dot(direction),
          score = miss + dist * 0.00015;
        if (score >= best || blocked(eye, offset, dist - 0.15)) continue;
        let visible = true;
        for (let d = 1; d < dist; d += 1.25) {
          ahead.copy(eye).addScaledVector(offset, d);
          if (ahead.y <= water.bed(ahead.x, ahead.z)) {
            visible = false;
            break;
          }
        }
        if (!visible) continue;
        best = score;
        seen = {
          kind: f.kind,
          metres: dist,
          position: f.position,
          behaviour:
            f.alert > 0.28
              ? 'Moving away'
              : f.kind === 'pike'
                ? 'Holding in cover'
                : f.kind === 'perch'
                  ? 'Cruising'
                  : 'Schooling',
        };
      }
    return seen;
  }
  return { update, sight };
}
