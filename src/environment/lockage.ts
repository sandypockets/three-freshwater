// The lockmaster works the flight for the boat that is being driven: a boat that comes up to either end with its bow
// toward the flight has the end chamber made level with it and the gates opened; once it is inside a chamber and has
// stopped, the gates behind it close, the chamber is filled (going up) or drained (going down) to the level of the
// next, and the gates ahead open. A mitre gate opens into the recess upstream of its hinge, so each leaf swings back
// along the wall toward the canal.
import * as THREE from 'three';
import { LEVEL } from './canal';
import { RIVER_LEVEL } from '../water/diveWaters';
import { GATES, onLockGate } from './lockGates';
export { GATES };

type P = [number, number];
/** Each chamber's water as the survey represents it, from the lowest (Lock 1) to the highest, which stands at the canal's level. */
export const IDLE = [1.43, 3.68, 6.23, 8.78, 11.81, 14.87, 17.81, LEVEL];
const CHAMBERS = IDLE.length;
/** Seconds a gate takes to swing, and metres a second the water rises or falls. */
const SWING = 6, FILL = .32;
const gateParts = ['locks_timber_gate', 'locks_locks_paint', 'locks_iron'];
/** The way up the flight, toward the canal. */
const UPWARD: P = [0, -1];

interface Leaf { gate: number; side: 0 | 1; hinge: P; closed: number; open: number; length: number; meshes: { mesh: THREE.Mesh; from: THREE.Mesh }[] }
export interface LockBoat { x: number; z: number; forwardX: number; forwardZ: number; speed: number; /** Points round the hull, in the world. */ outline: THREE.Vector3[] }
export interface LockHost {
  scene: THREE.Scene;
  /** The core's authored meshes by node name (`locks_timber_gate`, `locks_locks_paint`, `locks_iron`). */
  landmark(name: string): THREE.Mesh | null;
  /** The water meshes now drawn. */
  waters(): THREE.Mesh[];
  /** A number that changes whenever meshes have been rebuilt or restyled. */
  revision(): number;
}

const angleOf = (x: number, z: number) => Math.atan2(z, x);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** The z of a gate's line at x (between its two hinges, the mitre ignored). */
const gateZ = (g: number, x: number) => { const { left, right } = GATES[g], t = (x - left[0]) / (right[0] - left[0]); return left[1] + (right[1] - left[1]) * t; };

export function createLocks(host: LockHost) {
  /** How open each gate is (0 shut, 1 back in its recess), and what is wanted of it. */
  const open = GATES.map(() => 0), want = GATES.map(() => false);
  /** Each chamber's water now, and the level it is being brought to. */
  const level = [...IDLE], target = [...IDLE];
  const leaves: Leaf[] = [];
  let hung = false, revision = -1, active = false, status = '', holding = false, near = false;
  /** The water vertices of each chamber, per mesh. */
  let pools: { mesh: THREE.Mesh; vertices: number[]; chamber: number[] }[] = [];
  const shown = new Map<number, number>();

  /** Which chamber a point is in (-1: none; 'river' or 'canal' are told apart by `reach`). */
  function chamberAt(x: number, z: number) {
    if (x < -8 || x > 8.5 || z > GATES[0].left[1] + 1 || z < GATES[CHAMBERS].left[1] - 1) return -1;
    for (let k = 0; k < CHAMBERS; k++) if (z <= gateZ(k, x) && z > gateZ(k + 1, x)) {
      const lower = GATES[k], upper = GATES[k + 1], t = (z - lower.left[1]) / (upper.left[1] - lower.left[1]);
      const left = lower.left[0] + (upper.left[0] - lower.left[0]) * t, right = lower.right[0] + (upper.right[0] - lower.right[0]) * t;
      return x > left - .3 && x < right + .3 ? k : -1;
    }
    return -1;
  }
  /** Below the flight (the river side), above it (the canal), or in it. */
  function reach(x: number, z: number): 'river' | 'canal' | number {
    const k = chamberAt(x, z);
    if (k >= 0) return k;
    return z > gateZ(0, x) - 2 ? 'river' : z < gateZ(CHAMBERS, x) + 2 ? 'canal' : 'river';
  }

  /** Cuts the leaves (and what stands on them) out of the core's model and hangs each on its hinge. */
  function hang() {
    if (hung) return true;
    const timber = host.landmark('locks_timber_gate');
    if (!timber) return false;
    for (let g = 0; g < GATES.length; g++) for (const side of [0, 1] as const) {
      const { left, right, mitre } = GATES[g], hinge = side === 0 ? left : right;
      const closed = angleOf(mitre[0] - hinge[0], mitre[1] - hinge[1]), wanted = angleOf(UPWARD[0], UPWARD[1]);
      leaves.push({ gate: g, side, hinge, closed, open: closed + wrap(wanted - closed), length: Math.hypot(mitre[0] - hinge[0], mitre[1] - hinge[1]), meshes: [] });
    }
    for (const name of gateParts) {
      const from = host.landmark(name);
      if (!from) continue;
      from.updateMatrixWorld(true);
      const geometry = from.geometry, position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
      const index = geometry.index, count = index ? index.count : position.count, keep: number[] = [];
      const parts = leaves.map(() => [] as number[]);
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), turn = new THREE.Matrix3().getNormalMatrix(from.matrixWorld);
      const at = (i: number) => index ? index.getX(i) : i;
      for (let i = 0; i < count; i += 3) {
        a.fromBufferAttribute(position, at(i)).applyMatrix4(from.matrixWorld);
        b.fromBufferAttribute(position, at(i + 1)).applyMatrix4(from.matrixWorld);
        c.fromBufferAttribute(position, at(i + 2)).applyMatrix4(from.matrixWorld);
        const x = (a.x + b.x + c.x) / 3, z = (a.z + b.z + c.z) / 3;
        // The leaf it belongs to: the nearest, along its length; timber goes to a leaf wherever it is, the walkway and
        // rails only where they lie on one, clear of the wall at its hinge.
        let best = -1, bestDistance = name === 'locks_timber_gate' ? 2.5 : .6;
        leaves.forEach((leaf, n) => {
          const dx = Math.cos(leaf.closed), dz = Math.sin(leaf.closed), rx = x - leaf.hinge[0], rz = z - leaf.hinge[1], along = rx * dx + rz * dz, across = Math.abs(-rx * dz + rz * dx);
          const from = name === 'locks_timber_gate' ? -.6 : .55;
          if (along < from || along > leaf.length + .5) return;
          if (across < bestDistance) { bestDistance = across; best = n; }
        });
        if (best < 0) { keep.push(at(i), at(i + 1), at(i + 2)); continue; }
        parts[best].push(at(i), at(i + 1), at(i + 2));
      }
      if (keep.length === count) continue;
      leaves.forEach((leaf, n) => {
        const list = parts[n];
        if (!list.length) return;
        // The leaf's own geometry, measured from its hinge, so that it turns about it.
        const positions = new Float32Array(list.length * 3), normals = new Float32Array(list.length * 3), uvs = uv ? new Float32Array(list.length * 2) : null, p = new THREE.Vector3();
        list.forEach((v, i) => {
          p.fromBufferAttribute(position, v).applyMatrix4(from.matrixWorld);
          positions.set([p.x - leaf.hinge[0], p.y, p.z - leaf.hinge[1]], i * 3);
          if (normal) { p.fromBufferAttribute(normal, v).applyMatrix3(turn).normalize(); normals.set([p.x, p.y, p.z], i * 3); }
          if (uvs && uv) uvs.set([uv.getX(v), uv.getY(v)], i * 2);
        });
        const piece = new THREE.BufferGeometry();
        piece.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        if (normal) piece.setAttribute('normal', new THREE.BufferAttribute(normals, 3)); else piece.computeVertexNormals();
        if (uvs) piece.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        const mesh = new THREE.Mesh(piece, from.material);
        mesh.position.set(leaf.hinge[0], 0, leaf.hinge[1]);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.name = `lock-gate-${leaf.gate}-${leaf.side}`;
        host.scene.add(mesh);
        leaf.meshes.push({ mesh, from });
      });
      // What stays in the authored mesh: everything that is not on a leaf.
      geometry.setIndex(keep);
    }
    hung = true;
    return true;
  }

  /** Finds the vertices of the chambers' water in the meshes now drawn. */
  function survey() {
    pools = [];
    for (const mesh of host.waters()) {
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!position) continue;
      const ox = mesh.position.x, oz = mesh.position.z;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      if (box.max.x + ox < -9 || box.min.x + ox > 9 || box.max.z + oz < -290 || box.min.z + oz > 60) continue;
      const vertices: number[] = [], chamber: number[] = [];
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i) + ox, z = position.getZ(i) + oz, y = position.getY(i);
        if (x < -8.5 || x > 9 || z > 54 || z < -279) continue;
        // On a gate's line a vertex may belong to either side: the one whose water it stands at.
        let best = -1, err = Infinity;
        for (let k = 0; k < CHAMBERS; k++) {
          const inside = z <= gateZ(k, x) + .6 && z >= gateZ(k + 1, x) - .6;
          if (!inside) continue;
          const e = Math.abs(y - IDLE[k]);
          if (e < err) { err = e; best = k; }
        }
        if (best >= 0 && err < 1.2) { vertices.push(i); chamber.push(best); }
      }
      if (vertices.length) pools.push({ mesh, vertices, chamber });
    }
    shown.clear();
  }

  /** The chambers' water where the meshes stand. */
  function pour() {
    for (const { mesh, vertices, chamber } of pools) {
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      let moved = false;
      for (let n = 0; n < vertices.length; n++) {
        const y = Math.fround(level[chamber[n]]);
        if (position.getY(vertices[n]) !== y) { position.setY(vertices[n], y); moved = true; }
      }
      if (moved) position.needsUpdate = true;
    }
  }

  /** Each leaf where its gate's opening puts it, in the material its authored mesh wears now. */
  function swing() {
    for (const leaf of leaves) {
      const t = open[leaf.gate], e = t * t * (3 - 2 * t), angle = leaf.closed + (leaf.open - leaf.closed) * e;
      for (const { mesh, from } of leaf.meshes) { mesh.rotation.y = -(angle - leaf.closed); mesh.material = from.material; mesh.visible = from.visible; }
    }
  }

  /** Whether any of the boat stands across a gate's line, so that it may not close on it. */
  const astride = (g: number, boat: LockBoat) => {
    let ahead = false, behind = false;
    for (const p of boat.outline) { const d = p.z - gateZ(g, p.x); if (Math.abs(p.x) > 9) continue; if (d > -1.2) ahead = true; if (d < 1.2) behind = true; }
    return ahead && behind && Math.abs(boat.z - gateZ(g, boat.x)) < 30;
  };
  /** Whether the boat is wholly inside chamber k, clear of both gates' leaves. */
  const within = (k: number, boat: LockBoat) => boat.outline.every(p => p.z < gateZ(k, p.x) - 3.4 && p.z > gateZ(k + 1, p.x) + .8);

  const sideLevel = (k: number) => k < 0 ? RIVER_LEVEL : k >= CHAMBERS ? LEVEL : level[k];

  return {
    gateMaterials: () => gateParts.flatMap(name => host.landmark(name)?.material ?? []),
    get active() { return active; },
    /** What the lockmaster says, if anything. */
    get status() { return status; },
    /** While a chamber is being worked the boat is held on its lines. */
    get holding() { return holding; },
    /** Near the flight: the boat's water comes from the chambers. */
    get near() { return near; },
    chamberAt,
    /** The water standing in a chamber at a point, or NaN outside the flight. */
    levelAt(x: number, z: number) { const k = chamberAt(x, z); return k >= 0 ? level[k] : NaN; },
    /** The bed of a chamber: its floor, which is under every level it is worked to. */
    floorAt(x: number, z: number) { const k = chamberAt(x, z); return k >= 0 ? Math.min(IDLE[Math.max(0, k - 1)], level[k]) - 3.2 : NaN; },
    /**
     * Whether a point is on a gate as the model was drawn, shut: the scene's collider still holds the leaves (and the
     * walkways and rails on them) there, while the boat meets them where they have swung to (`gates`).
     */
    onGate(x: number, z: number) { return onLockGate(x, z, 1.1); },
    /** The leaves that are not back in their recesses, as segments, for the boat to meet. */
    gates() {
      const out: number[][] = [];
      if (!active) return out;
      for (const leaf of leaves) {
        const t = open[leaf.gate], e = t * t * (3 - 2 * t), angle = leaf.closed + (leaf.open - leaf.closed) * e;
        out.push([leaf.hinge[0], leaf.hinge[1], leaf.hinge[0] + Math.cos(angle) * leaf.length, leaf.hinge[1] + Math.sin(angle) * leaf.length]);
      }
      if (!leaves.length) for (const g of GATES) out.push([g.left[0], g.left[1], g.mitre[0], g.mitre[1]], [g.right[0], g.right[1], g.mitre[0], g.mitre[1]]);
      return out;
    },
    /** Takes charge of the flight (on starting to boat); `false` gives it back with every chamber at its own level. */
    engage(on: boolean) {
      active = on;
      if (on) { hang(); revision = -1; }
      else {
        for (let g = 0; g < GATES.length; g++) { open[g] = 0; want[g] = false; }
        for (let k = 0; k < CHAMBERS; k++) level[k] = target[k] = IDLE[k];
        status = ''; holding = false;
        if (hung) { swing(); survey(); pour(); }
      }
    },
    /** One frame of the flight's working, for the boat as it is now. */
    update(delta: number, boat: LockBoat) {
      if (!active) return;
      if (!hung && !hang()) return;
      if (host.revision() !== revision) { revision = host.revision(); survey(); }
      const where = reach(boat.x, boat.z), up = boat.forwardX * UPWARD[0] + boat.forwardZ * UPWARD[1] > 0;
      const distance = Math.min(Math.hypot(boat.x - GATES[0].mitre[0], boat.z - GATES[0].mitre[1]), Math.hypot(boat.x - GATES[CHAMBERS].mitre[0], boat.z - GATES[CHAMBERS].mitre[1]));
      near = where !== 'river' && where !== 'canal' || distance < 160;
      for (let g = 0; g < GATES.length; g++) want[g] = false;
      status = ''; holding = false;
      for (let k = 0; k < CHAMBERS; k++) target[k] = level[k];
      const lock = (k: number) => `Lock ${k + 1} of 8`;
      if (where === 'river' || where === 'canal') {
        // At either end, bow toward the flight: the end chamber is made level with this water and its gates opened.
        const end = where === 'river' ? 0 : CHAMBERS - 1, gate = where === 'river' ? 0 : CHAMBERS, toward = where === 'river' ? up : !up;
        const g = GATES[gate], away = Math.hypot(boat.x - g.mitre[0], boat.z - g.mitre[1]);
        if (toward && away < 140) {
          const water = where === 'river' ? RIVER_LEVEL : LEVEL;
          if (Math.abs(level[end] - water) > .01) { target[end] = water; status = `${where === 'river' ? 'Ottawa Locks' : 'Ottawa Locks, from the canal'} · ${lock(end)} is being ${water > level[end] ? 'filled' : 'emptied'} for you`; }
          else { want[gate] = true; status = open[gate] < .98 ? `${lock(end)} · the gates are opening` : `${lock(end)} · gates open: go in and stop inside`; }
        }
        // Gates left open behind a boat that has come out close again once it is clear.
      } else {
        const k = where, behindGate = up ? k : k + 1, aheadGate = up ? k + 1 : k, next = up ? k + 1 : k - 1;
        const inside = within(k, boat), still = Math.abs(boat.speed) < .7;
        const nextLevel = sideLevel(next);
        if (!inside) {
          // Still coming in: whichever gates it is passing stay open.
          if (open[behindGate] > 0) want[behindGate] = true;
          if (open[aheadGate] > 0) want[aheadGate] = true;
          status = `${lock(k)} · come right in, clear of the gates`;
        } else if (Math.abs(level[k] - nextLevel) > .01 || open[aheadGate] < .02 && open[behindGate] > 0) {
          if (!still && open[behindGate] > 0) { want[behindGate] = true; status = `${lock(k)} · stop (S) to be locked ${up ? 'up' : 'down'}`; }
          else {
            holding = true;
            if (open[behindGate] > 0) { status = `${lock(k)} · closing the gates behind you`; }
            else { target[k] = nextLevel; const left = nextLevel - level[k]; status = `${lock(k)} · ${left > 0 ? 'filling' : 'emptying'} · ${Math.abs(left).toFixed(1)} m to ${left > 0 ? 'rise' : 'fall'}`; }
          }
        } else {
          want[aheadGate] = true;
          // The next chamber, if there is one, is made ready behind its own gates.
          status = open[aheadGate] < .98 ? `${lock(k)} · the gates ahead are opening` : next < 0 ? 'Gates open · out into the Ottawa River' : next >= CHAMBERS ? 'Gates open · out onto the Rideau Canal' : `${lock(k)} · gates open: on into ${lock(next)}`;
          holding = open[aheadGate] < .98;
        }
      }
      // A gate never closes on a boat.
      for (let g = 0; g < GATES.length; g++) if (!want[g] && open[g] > 0 && astride(g, boat)) want[g] = true;
      // The gates move, and a chamber's water may move only with both its gates shut.
      for (let g = 0; g < GATES.length; g++) {
        const levelled = Math.abs(sideLevel(g - 1) - sideLevel(g)) < .02;
        if (want[g] && levelled) open[g] = Math.min(1, open[g] + delta / SWING);
        else if (!want[g]) open[g] = Math.max(0, open[g] - delta / SWING);
      }
      for (let k = 0; k < CHAMBERS; k++) {
        if (open[k] > 0 || open[k + 1] > 0) continue;
        const d = target[k] - level[k];
        // Sluices open gently, run full, and ease off as the levels meet.
        const rate = FILL * Math.min(1, Math.abs(d) / .6 + .15);
        level[k] += Math.sign(d) * Math.min(Math.abs(d), rate * delta);
      }
      swing();
      pour();
    },
    /** For the checks: gates' openings and chambers' levels. */
    get state() { return { open: [...open], level: level.map(v => +v.toFixed(3)), status, holding, near, hung, pools: pools.map(p => p.vertices.length), leaves: leaves.map(leaf => leaf.meshes.map(m => `${m.from.name}:${m.mesh.geometry.getAttribute('position').count / 3}`).join(' ')) }; },
  };
}
export type Locks = ReturnType<typeof createLocks>;
