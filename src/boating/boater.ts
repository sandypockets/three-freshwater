// The caller works in its boat's axes (x forward, y up, z to starboard, metres) and hands over a `SeatPose` each frame:
// the H-point, the way the figure faces, where the heels rest, what each hand holds. Inside, everything is worked out
// in the figure's own rest frame and units (the file's: y up, facing +z, its left at +x, 1.80 m tall), and one matrix
// (`body`) sets that frame on the seat at the scale that gives the seated eye height asked for (`EYE_HEIGHT`).
//
import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { loadModel } from '../shared/activityAssets';
import { loadHelmHands, fitHandSurface, type HelmGrip, type HelmHands } from './helmHands';

/** A rod to close a hand on: a point on it and its direction (either way), and its radius in metres. */
export interface Grip {
  at: THREE.Vector3; along: THREE.Vector3; radius?: number;
  /** How far the wrist is cocked back from the forearm's line (radians); left out, `COCK`. A twist grip rolled on is a wrist cocked further. */
  cock?: number;
  /** 0..1: the index and middle fingers reach over a lever ahead of the grip and draw it in. */
  lever?: number;
  /** 0..1: the thumb opens from the grip to press a thumb lever. */
  thumb?: number;
  rim?: { face: THREE.Vector3; blend: number; throttleRoll?: number };
  release?: number;
}
/** A hand with nothing to hold, put where it is asked: the middle of its palm (in the parent's axes, or as an offset
 *  from its own shoulder along the parent's axes), the way its fingers run and the way its palm looks, and how far
 *  its fingers are curled (1, left out: relaxed). */
export interface Free { at: THREE.Vector3; from?: 'shoulder'; fingers: THREE.Vector3; palm: THREE.Vector3; curl?: number }
/** A foot set down by its sole: where the ball of the foot and the heel are (the ball is kept; the heel gives the way
 *  the foot points), the sole's normal (left out, up) and how far the toes are bent up from the sole (radians). */
export interface Sole { ball: THREE.Vector3; heel: THREE.Vector3; up?: THREE.Vector3; toes?: number }
export interface SeatPose {
  /** H-point (between the hip joints), in the parent's axes. */
  hip: THREE.Vector3;
  /** The way the figure faces (horizontal unit vector). */
  forward: THREE.Vector3;
  /** Left, right heel contact points. */
  heels: [THREE.Vector3, THREE.Vector3];
  /** Where the knees should be (pole), optional. */
  knees?: [THREE.Vector3, THREE.Vector3];
  /** null: the hand rests on the thigh. */
  left: Grip | Free | null; right: Grip | Free | null;
  /** The trunk's lean from upright, forward (+) or back (radians). Left out, a slight recline (`RECLINE`). */
  lean?: number;
  /** Trunk turn about the spine (radians, + to the figure's left). */
  twist?: number;
  /** Head yaw (+ to the left), pitch (+ up), radians, from the way the seat faces. */
  look?: [number, number];
  /** The figure's own up, in the parent's axes (left out, the parent's): the whole figure is tilted about the H-point. */
  up?: THREE.Vector3;
  /** 1 (left out): seated, the pelvis rolled back on the seat. 0: standing, the pelvis upright. */
  sit?: number;
  /** The trunk's bend to the side (radians, + to the figure's right). */
  side?: number;
  /** Left, right foot by its sole instead of its heel; a null foot goes to its heel as before. */
  feet?: [Sole | null, Sole | null];
  /** The way each elbow goes (left, right), in the parent's axes; left out, down and out. */
  elbows?: [THREE.Vector3, THREE.Vector3];
  /** The share of an arm's full length its grip should lie at from its shoulder (about .8 to .97): the trunk leans,
   *  bends and turns, within `ASSIST` of what it is asked, to have both arms so. Left out, the trunk moves only for a grip out of reach. */
  reach?: number;
  /** The head's own facing and up in the parent's axes, in place of `look`: a head kept level whatever the body does. */
  head?: { forward: THREE.Vector3; up?: THREE.Vector3 };
}
/** What a figure wears, in place of what its seed picks (sRGB). `sleeves` paints the arms as long sleeves and `gloves`
 *  the hands as gloves; `hide` names materials of the file not to draw (cap, hair, lens, frame, eye). */
export interface Outfit {
  skin?: string; shirt?: string; trousers?: string; cap?: string; shoe?: string; belt?: string; sleeves?: string; gloves?: string; hide?: string[];
  /** The cuff of the file's one glove, when no gloves are worn: a band on the left wrist (left out, skin). */
  band?: string;
  /** How far long sleeves stand off the arm, metres (a jacket's; left out, painted on the skin). */
  padding?: number;
}

type V = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), quat = () => new THREE.Quaternion();
const X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);
const turned = (axis: V, angle: number) => quat().setFromAxisAngle(axis, angle);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** The part of `a` that is square to the unit vector `n`, at unit length. */
const square = (a: V, n: V) => a.clone().addScaledVector(n, -a.dot(n)).normalize();
const frame = new THREE.Matrix4(), other = new THREE.Matrix4();
/** The turn that carries one frame onto another; each is a direction and a second one, which need not be square to it. */
function carry(a0: V, b0: V, a1: V, b1: V) {
  const from = a0.clone().normalize(), across = square(b0, from), to = a1.clone().normalize(), over = square(b1, to);
  frame.makeBasis(from, across, from.clone().cross(across)).transpose();
  other.makeBasis(to, over, to.clone().cross(over)).multiply(frame);
  return quat().setFromRotationMatrix(other);
}

// ---- Numbers ----
/** Seated eye height above the H-point, metres: the figure is scaled to it. */
const EYE_HEIGHT = .78;
/** The trunk's lean when none is given: a little back, as at a helm. */
const RECLINE = -.17;
/** Each trunk bone's own bend from upright when the trunk as a whole is upright (pelvis rolled back on the seat, the
 *  lumbar curve taking it up again), and the share of the lean and of the twist it takes: pelvis, two of the spine, chest. */
const SIT = [-.3, -.1, 0, .06], LEANS = [.55, .85, 1, 1], TWISTS = [0, .22, .58, 1];
/** Clear of the finger's middle from the rod's surface: half a finger's thickness (rest units). */
const FINGER = .0072;
/** Where on the grip a thumb lies (toward the palm's side, across the fingers), and how far its middle is from the grip's face at the knuckle and at the next joint. */
const THUMB = [.55, -.83, .013, .0035];
/** The share of an upper arm's swing from where it hangs that its collar bone takes, and the most it takes (radians). */
const GIRDLE = .36, GIRDLE_MOST = .5;
/** How far a collar bone brings its shoulder forward for a grip out of reach (rest units). */
const SHRUG = .1;
/** How far the trunk may lean (forward), bend to the side (to its right) and twist (to its left) beyond what it is asked, to bring a hand to a grip out of reach. */
const ASSIST = [[-.3, .45], [-.3, .3], [-.5, .5]];
/** How straight an arm is called straight: the share of its length from shoulder to wrist. */
const LONG = .985;
/** How far a gripping wrist is cocked back from the forearm's line (radians). */
const COCK = .3;
/** The index and middle fingers' bends laid over a lever ahead of the grip, and with the lever drawn in. */
const LEVER = [[.05, .5, .35], [.24, 1.25, .6]];
/** How far a head may be turned from the chest when it is given its own facing (radians). */
const NECK_MOST = 1.25;
/** A resting hand's finger bends (three joints) and how far toward the grip's its thumb is. */
const RELAXED = [[.3, .36, .22], [.33, .38, .22], [.37, .4, .24], [.42, .42, .26]], RELAXED_THUMB = .3;
/** Springs: the rate of the blend that takes out a jump (1/s; 40 has it gone in about 0.12 s), and of the fingers. */
const OMEGA = 40, FINGER_RATE = 22;
/** Radius of the sphere about the eyes that is cut away in the driver's own view, metres. */
const CLEAR = .1;
/** How small the neck and head are shrunk in the driver's own view. */
const SHRUNK = .002;
/** Material roles: what each of the file's materials is worn as. */
const HEADGEAR = new Set(['cap', 'hair', 'eye', 'lens', 'frame']);

// Clothes and skin, picked by seed. sRGB; skin tones are near the file's own.
const SHIRTS = ['#c23a30', '#2f5d8a', '#e9e6de', '#3f6e4c', '#e2b53e', '#25282e', '#7f9bb8', '#d4763a', '#8a3b5e', '#5d6b74'];
const BOTTOMS = ['#232b3a', '#a8946c', '#5f6267', '#4c5236', '#3a4e69', '#2a2a2c', '#c9bfa6', '#6e4a36'];
const CAPS = ['#f1efe9', '#1f2a44', '#b0332c', '#c8b78f', '#2d3a2a', '#3a6ea5'];
const SKINS = ['#c99273', '#e0b096', '#a8735a', '#7b5138', '#d9a585', '#b98466'];
const SHOES = ['#eeece6', '#3a2a20', '#2b2c30', '#8a7a64'];
const BELTS = ['#2a1d15', '#4a3424', '#1c1c1e', '#6b4a2e'];

// ---- What the file holds ----
interface Source {
  position: THREE.BufferAttribute; normal: THREE.BufferAttribute; skinIndex: THREE.BufferAttribute; skinWeight: THREE.BufferAttribute;
  colour: Float32Array; index: Uint32Array; groups: { start: number; count: number; name: string }[];
  /** The material each corner is painted for. */
  owner: Uint8Array; names: string[]; bones: string[]; heads: V[];
}
let file: Promise<Source> | undefined;
export function loadSource(): Promise<Source> {
  return file ??= loadModel(`${assetRoot}/golfer.glb.gz`).then(model => {
    const root = model.scene.getObjectByName('golfer');
    if (!root) throw new Error('golfer.glb.gz has no golfer.');
    const meshes: THREE.SkinnedMesh[] = [];
    root.traverse(child => { if ((child as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(child as THREE.SkinnedMesh); });
    const count = meshes.reduce((sum, mesh) => sum + mesh.geometry.getAttribute('position').count, 0), corners = meshes.reduce((sum, mesh) => sum + mesh.geometry.getIndex()!.count, 0);
    const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), colour = new Float32Array(count * 3), joints = new Uint16Array(count * 4), weights = new Float32Array(count * 4), index = new Uint32Array(corners), owner = new Uint8Array(count);
    const groups: Source['groups'] = [], names: string[] = [];
    let base = 0, cursor = 0;
    for (const mesh of meshes) {
      const from = mesh.geometry, p = from.getAttribute('position'), n = from.getAttribute('normal'), c = from.getAttribute('color'), bone = from.getAttribute('skinIndex'), weight = from.getAttribute('skinWeight'), list = from.getIndex()!;
      const name = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material).name;
      let slot = names.indexOf(name);
      if (slot < 0) { slot = names.length; names.push(name); }
      for (let i = 0; i < p.count; i++) {
        const at = (base + i) * 3, to = (base + i) * 4;
        position[at] = p.getX(i); position[at + 1] = p.getY(i); position[at + 2] = p.getZ(i);
        normal[at] = n.getX(i); normal[at + 1] = n.getY(i); normal[at + 2] = n.getZ(i);
        colour[at] = c ? c.getX(i) : 1; colour[at + 1] = c ? c.getY(i) : 1; colour[at + 2] = c ? c.getZ(i) : 1;
        const w = [weight.getX(i), weight.getY(i), weight.getZ(i), weight.getW(i)], sum = w[0] + w[1] + w[2] + w[3] || 1;
        joints[to] = bone.getX(i); joints[to + 1] = bone.getY(i); joints[to + 2] = bone.getZ(i); joints[to + 3] = bone.getW(i);
        for (let k = 0; k < 4; k++) weights[to + k] = w[k] / sum;
        owner[base + i] = slot;
      }
      groups.push({ start: cursor, count: list.count, name });
      for (let i = 0; i < list.count; i++) index[cursor++] = base + list.getX(i);
      base += p.count;
    }
    const skeleton = meshes[0].skeleton, inverse = new THREE.Matrix4();
    return {
      position: new THREE.BufferAttribute(position, 3), normal: new THREE.BufferAttribute(normal, 3),
      skinIndex: new THREE.Uint16BufferAttribute(joints, 4), skinWeight: new THREE.BufferAttribute(weights, 4),
      colour, index, groups, owner, names,
      bones: skeleton.bones.map(bone => bone.name), heads: skeleton.boneInverses.map(m => v3().setFromMatrixPosition(inverse.copy(m).invert())),
    };
  }).catch(error => { file = undefined; throw error; });
}

// ---- A spring that takes out jumps ----
/** Follows a list of numbers exactly while they move a little at a time; a jump bigger than `tolerance` is blended out (`OMEGA`). */
class Follow {
  raw: Float64Array; off: Float64Array; vel: Float64Array; out: Float64Array; started = false;
  constructor(n: number) { this.raw = new Float64Array(n); this.off = new Float64Array(n); this.vel = new Float64Array(n); this.out = new Float64Array(n); }
  step(target: ArrayLike<number>, dt: number, tolerance: number) {
    const { raw, off, vel, out } = this;
    if (!this.started) { raw.set(target); off.fill(0); vel.fill(0); this.started = true; }
    else {
      let jump = false;
      for (let i = 0; i < raw.length; i++) if (Math.abs(target[i] - raw[i]) > tolerance) jump = true;
      for (let i = 0; i < raw.length; i++) { if (jump) off[i] += raw[i] - target[i]; raw[i] = target[i]; }
    }
    settle(off, vel, dt);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] + off[i];
    return out;
  }
}
/** A critically damped spring toward zero, exactly, over `dt`. */
function settle(x: { [i: number]: number; length: number }, v: { [i: number]: number; length: number }, dt: number) {
  if (dt <= 0) return;
  const e = Math.exp(-OMEGA * dt);
  for (let i = 0; i < x.length; i++) {
    const kick = v[i] + OMEGA * x[i];
    x[i] = (x[i] + kick * dt) * e; v[i] = (v[i] - kick * OMEGA * dt) * e;
  }
}
/** A rotation as a vector (axis times angle), and back. */
function logOf(q: THREE.Quaternion, out: number[]) {
  const w = clamp(q.w < 0 ? -q.w : q.w, -1, 1), s = q.w < 0 ? -1 : 1, angle = 2 * Math.acos(w), sin = Math.sqrt(1 - w * w);
  const k = sin < 1e-6 ? 2 : angle / sin;
  out[0] = q.x * s * k; out[1] = q.y * s * k; out[2] = q.z * s * k;
  return out;
}
function expOf(r: ArrayLike<number>, out: THREE.Quaternion) {
  const angle = Math.hypot(r[0], r[1], r[2]);
  if (angle < 1e-8) return out.identity();
  return out.setFromAxisAngle(v3(r[0] / angle, r[1] / angle, r[2] / angle), angle);
}

// ---- Materials of its own ----
/** Cuts a sphere about the eyes out of whatever wears it (object space; radius 0 cuts nothing). */
function cutting(material: THREE.MeshStandardMaterial, uniforms: { eye: { value: V }; clear: { value: number } }) {
  material.onBeforeCompile = shader => {
    shader.uniforms.boaterEye = uniforms.eye; shader.uniforms.boaterClear = uniforms.clear;
    shader.vertexShader = 'varying vec3 vBoaterAt;\n' + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n\tvBoaterAt = transformed;');
    shader.fragmentShader = 'uniform vec3 boaterEye;\nuniform float boaterClear;\nvarying vec3 vBoaterAt;\n' + shader.fragmentShader.replace('void main() {', 'void main() {\n\tif (boaterClear > 0.0 && distance(vBoaterAt, boaterEye) < boaterClear) discard;');
  };
  material.customProgramCacheKey = () => 'boater-cut';
  return material;
}
function dress(name: string, uniforms: Parameters<typeof cutting>[1]) {
  const cloth = name === 'shirt' || name === 'trousers' || name === 'cap' || name === 'sleeve';
  const material = cloth
    ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: .88, metalness: 0, sheen: .6, sheenRoughness: .7, sheenColor: new THREE.Color('#ffffff').multiplyScalar(.35), side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, ...LOOKS[name] ?? { roughness: .7, metalness: 0 } });
  material.name = `boater ${name}`;
  return cutting(material, uniforms);
}
const LOOKS: Record<string, { roughness: number; metalness: number }> = {
  skin: { roughness: .52, metalness: 0 }, belt: { roughness: .5, metalness: 0 }, buckle: { roughness: .3, metalness: .5 }, shoe: { roughness: .5, metalness: 0 },
  sole: { roughness: .85, metalness: 0 }, hair: { roughness: .7, metalness: 0 }, eye: { roughness: .2, metalness: 0 }, lens: { roughness: .08, metalness: 0 },
  frame: { roughness: .35, metalness: 0 }, button: { roughness: .4, metalness: 0 }, glove: { roughness: .62, metalness: 0 },
};

// ---- The rig ----
/** A hand closed on a rod: where the rod lies in the rest hand and the way it runs, the way the fingers run across it, each finger's hinge and three bends, the thumb's three turns. */
interface Shape { held: V; way: V; across: V; axes: V[]; curls: number[][]; thumbs: THREE.Quaternion[] }
const isGrip = (held: Grip | Free | null): held is Grip => !!held && 'along' in held;
function createRig(src: Source, seed: number, size?: number, handsAsset?: HelmHands | null) {
  const digits = handsAsset?.digits;
  const { bones } = src;
  const h = src.heads.map((head, i) => digits?.[bones[i]] ? v3().fromArray(digits[bones[i]][0]) : head);
  const id = (name: string) => { const found = bones.indexOf(name); if (found < 0) throw new Error(`The boater has no bone called ${name}.`); return found; };
  const q = bones.map(() => quat()), p = h.map(head => head.clone());
  const hang = (child: number, parent: number) => p[child].copy(h[child]).sub(h[parent]).applyQuaternion(q[parent]).add(p[parent]);
  const PELVIS = id('pelvis'), TRUNK = [PELVIS, id('spine1'), id('spine2'), id('chest')], CHEST = TRUNK[3], NECK = id('neck'), HEAD = id('head');
  const rest = src.position.array as Float32Array, joints = src.skinIndex.array as Uint16Array, weights = src.skinWeight.array as Float32Array, count = src.position.count;
  const weightOf = (i: number, bone: number) => { let w = 0; for (let k = 0; k < 4; k++) if (joints[i * 4 + k] === bone) w += weights[i * 4 + k]; return w; };
  const at = (i: number, out = v3()) => out.set(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]);

  // Measured on the mesh: the eyes, the H-point, each heel's contact and how far the front of the thigh stands off its bone.
  const eyeRest = v3();
  { let n = 0; const slot = src.names.indexOf('eye'); for (let i = 0; i < count; i++) if (src.owner[i] === slot) { eyeRest.add(at(i)); n++; } eyeRest.divideScalar(Math.max(1, n)); }
  const hipRest = h[id('thigh_L')].clone().lerp(h[id('thigh_R')], .5);
  const scale = size ?? EYE_HEIGHT / (eyeRest.y - hipRest.y);

  const limbs = (letter: 'L' | 'R') => {
    const sign = letter === 'L' ? 1 : -1, name = (bone: string) => id(`${bone}_${letter}`);
    const clavicle = name('clavicle'), upper = name('upper_arm'), fore = name('forearm'), twist = name('forearm_twist'), hand = name('hand'), thigh = name('thigh'), shin = name('shin'), foot = name('foot'), toe = name('toe');
    const fingers = ['index', 'middle', 'ring', 'pinky'].map(finger => [1, 2, 3].map(k => name(`${finger}${k}`))), thumb = [1, 2, 3].map(k => name(`thumb${k}`));
    const wrist = h[hand], along = h[fingers[1][0]].clone().sub(wrist).normalize();
    let palm = h[fingers[0][0]].clone().sub(wrist).cross(h[fingers[3][0]].clone().sub(wrist)).normalize();
    if (palm.x * sign > 0) palm.negate();
    palm = square(palm, along);
    // The heel: the back of the sole's lowest corners.
    const sole = src.names.indexOf('sole'), point = v3();
    let low = Infinity;
    for (let i = 0; i < count; i++) if (src.owner[i] === sole && rest[i * 3] * sign > 0) low = Math.min(low, rest[i * 3 + 1]);
    const heel = v3(0, low, Infinity);
    for (let i = 0; i < count; i++) if (src.owner[i] === sole && rest[i * 3] * sign > 0 && rest[i * 3 + 1] < low + .012) { at(i, point); if (point.z < heel.z) { heel.z = point.z; heel.x = point.x; } }
    heel.z += .02;
    // The ball of the foot: under the toes' joint, on the sole; and the way the foot points, heel to ball.
    const ball = v3(h[toe].x, low, h[toe].z), footWay = ball.clone().sub(heel).setY(0).normalize();
    // The thigh's front, two thirds of the way to the knee: what a resting hand lies on.
    const knee = h[shin], hip = h[thigh], bone = knee.clone().sub(hip), length = bone.length();
    bone.normalize();
    let front = 0;
    for (let i = 0; i < count; i++) {
      if (weightOf(i, thigh) < .6) continue;
      at(i, point).sub(hip);
      const t = point.dot(bone) / length;
      if (t > .55 && t < .75) front = Math.max(front, point.addScaledVector(bone, -point.dot(bone)).dot(Z));
    }
    const d1 = h[fore].clone().sub(h[upper]), d2 = h[hand].clone().sub(h[fore]), l1 = h[shin].clone().sub(h[thigh]), l2 = h[foot].clone().sub(h[shin]);
    // The middle of the palm's skin, and the hand's length to the middle knuckle.
    const palmMiddle = wrist.clone().lerp(h[fingers[1][0]], .5).addScaledVector(palm, .014);
    return {
      throttle: letter === 'R' ? handsAsset?.throttle : undefined,
      wheel: handsAsset?.grips[letter], sign, clavicle, upper, fore, twist, hand, thigh, shin, foot, toe, fingers, thumb, palm, along, heel, ball, footWay, toeHinge: footWay.clone().cross(Y).normalize(), front: front || .07, palmMiddle,
      arm: [d1.length(), d2.length()], armWay: [d1.clone().normalize(), d2.clone().normalize()], elbow: [square(X.clone().negate(), d1.clone().normalize()), square(X.clone().negate(), d2.clone().normalize())],
      leg: [l1.length(), l2.length()], legWay: [l1.clone().normalize(), l2.clone().normalize()], kneeSide: [square(X, l1.clone().normalize()), square(X, l2.clone().normalize())],
      shapes: new Map<number, Shape>(),
    };
  };
  type Limb = ReturnType<typeof limbs>;

  const shape = (limb: Limb, rod: number): Shape => {
    const { fingers, thumb, palm, along } = limb, hold = rod + FINGER, slant = .006;
    const crook = (chain: number[], tilt: number) => {
      const knuckle = h[chain[0]], way = h[chain[1]].clone().sub(knuckle).normalize(), inward = way.clone().cross(palm).cross(way).normalize();
      return knuckle.clone().addScaledVector(way, .004 + tilt).addScaledVector(inward, hold + .004);
    };
    const high = crook(fingers[0], slant), low = crook(fingers[3], -slant);
    const way = high.clone().sub(low).normalize(), held = high.clone().lerp(low, .5), across = square(along, way);
    const axes: V[] = [], curls: number[][] = [];
    for (const chain of fingers) {
      const knuckle = h[chain[0]], first = h[chain[1]].clone().sub(knuckle), second = h[chain[2]].clone().sub(h[chain[1]]), dir = first.clone().normalize(), to = low.clone().addScaledVector(way, knuckle.clone().sub(low).dot(way)).sub(knuckle);
      const hinge = dir.clone().cross(palm).normalize(), inward = hinge.clone().cross(dir);
      const before = to.dot(dir), off = Math.max(.01, to.dot(inward)), far = Math.hypot(before, off), fold = clamp(Math.acos(Math.min(1, hold / far)) - Math.atan2(before, off), .05, 1.6);
      const touched = Math.sqrt(Math.max(0, far * far - hold * hold)), left = Math.max(.004, first.length() - touched), more = second.length() - left, resting = dir.angleTo(second);
      axes.push(hinge);
      curls.push([fold, Math.min(2, 2 * Math.atan(left / hold)) - resting, (more > 0 ? Math.min(1.5, 2 * Math.atan(more / hold)) : .35) - resting * .6]);
    }
    const onto = square(palm.clone().multiplyScalar(THUMB[0]).addScaledVector(across, THUMB[1]), way), root = h[thumb[0]];
    const first = h[thumb[1]].clone().sub(root), second = h[thumb[2]].clone().sub(h[thumb[1]]);
    const face = held.clone().addScaledVector(onto, rod + THUMB[2]), from = root.clone().sub(face), level = from.dot(way), apart = from.lengthSq() - level * level;
    const reach = face.clone().addScaledVector(way, level + Math.sqrt(Math.max(0, first.lengthSq() - apart))).sub(root).normalize(), knuckle = root.clone().addScaledVector(reach, first.length());
    const out = knuckle.clone().sub(held), clear = out.addScaledVector(way, -out.dot(way)).length(), inward = out.normalize().negate();
    const sink = Math.min(.7, Math.max(0, clear - rod - THUMB[3]) / second.length()), down = way.clone().multiplyScalar(Math.sqrt(1 - sink * sink)).addScaledVector(inward, sink), tip = way.clone().addScaledVector(inward, .2).normalize();
    const thumbs = [quat().setFromUnitVectors(first.clone().normalize(), reach)];
    thumbs.push(quat().setFromUnitVectors(second.clone().normalize().applyQuaternion(thumbs[0]), down).multiply(thumbs[0]));
    thumbs.push(quat().setFromUnitVectors(down, tip).multiply(thumbs[1]));
    return { held, way, across, axes, curls, thumbs };
  };
  const shapeOf = (limb: Limb, radius: number) => {
    const key = Math.round(clamp(radius, .006, .04) * 1000);
    let found = limb.shapes.get(key);
    if (!found) limb.shapes.set(key, found = shape(limb, key / 1000 / scale));
    return found;
  };
  const left = limbs('L'), right = limbs('R'), sides = [left, right];

  // ---- Bones ----
  const axis = v3(), aside = v3();
  /** The joint of two bones from `root` to `tip`, bent toward `pole`; also the hinge's axis and the tip as far as the bones reach. */
  const bend = (root: V, tip: V, upper: number, lower: number, pole: V) => {
    axis.subVectors(tip, root);
    const far = clamp(axis.length(), Math.abs(upper - lower) * 1.02 + 1e-4, (upper + lower) * .998);
    axis.normalize();
    const along = (upper * upper - lower * lower + far * far) / (2 * far), off = Math.sqrt(Math.max(0, upper * upper - along * along));
    aside.copy(pole).addScaledVector(axis, -pole.dot(axis));
    if (aside.lengthSq() < 1e-6) aside.set(0, -1, 0).addScaledVector(axis, -axis.y);
    aside.normalize();
    return { joint: root.clone().addScaledVector(axis, along).addScaledVector(aside, off), hinge: aside.clone().cross(axis).normalize(), tip: root.clone().addScaledVector(axis, far) };
  };
  /** The arm reaching for a wrist at `wrist` with the hand turned `turn`: collar bone, upper arm, forearm and its twist. */
  const reachFor = (limb: Limb, wrist: V, turn: THREE.Quaternion, pole: V, shrug: number) => {
    const shoulder = p[limb.upper];
    q[limb.clavicle].copy(q[CHEST]).multiply(turned(Z, limb.sign * shrug));
    hang(limb.upper, limb.clavicle);
    // The shoulder girdle goes part of the way with the upper arm, as a shoulder blade does.
    {
      const hung = limb.armWay[0].clone().applyQuaternion(q[CHEST]), first = bend(shoulder, wrist, limb.arm[0], limb.arm[1], pole).joint.sub(shoulder).normalize();
      const swing = quat().setFromUnitVectors(hung, first), angle = 2 * Math.acos(Math.min(1, Math.abs(swing.w)));
      if (angle > 1e-3) {
        const across = clamp(first.dot(X.clone().applyQuaternion(q[CHEST])) * -limb.sign, 0, 1), share = GIRDLE * (.3 + .7 * across);
        q[limb.clavicle].premultiply(quat().slerp(swing, Math.min(share, GIRDLE_MOST / angle)));
        hang(limb.upper, limb.clavicle);
      }
    }
    // A shoulder comes forward for a grip out of reach.
    const far = wrist.distanceTo(shoulder), most = (limb.arm[0] + limb.arm[1]) * LONG;
    if (far > most) {
      const socket = p[limb.clavicle], want = shoulder.clone().addScaledVector(wrist.clone().sub(shoulder).normalize(), Math.min(far - most, SHRUG));
      q[limb.clavicle].premultiply(quat().setFromUnitVectors(shoulder.clone().sub(socket).normalize(), want.sub(socket).normalize()));
      hang(limb.upper, limb.clavicle);
    }
    const bent = bend(shoulder, wrist, limb.arm[0], limb.arm[1], pole);
    q[limb.upper].copy(carry(limb.armWay[0], limb.elbow[0], bent.joint.clone().sub(shoulder), bent.hinge));
    q[limb.fore].copy(carry(limb.armWay[1], limb.elbow[1], bent.tip.clone().sub(bent.joint), bent.hinge));
    p[limb.fore].copy(bent.joint);
    q[limb.hand].copy(turn);
    // The forearm's far half turns most of the way with the hand.
    const roll = q[limb.fore].clone().invert().multiply(q[limb.hand]), way = limb.armWay[1], share = roll.x * way.x + roll.y * way.y + roll.z * way.z;
    const spin = quat().set(way.x * share, way.y * share, way.z * share, roll.w);
    if (spin.lengthSq() > 1e-8) spin.normalize(); else spin.identity();
    q[limb.twist].copy(q[limb.fore]).multiply(quat().slerp(spin, .7));
    hang(limb.twist, limb.fore);
    p[limb.hand].copy(bent.tip);
    return bent;
  };
  /** A leg from its hip to a heel, the foot pitched toes-up `pitch` and turned out `out`. */
  const leg = (limb: Limb, heel: V, pole: V, out: number, facing: THREE.Quaternion) => {
    hang(limb.thigh, PELVIS);
    const hip = p[limb.thigh];
    let pitch = 0, bent = bend(hip, heel, limb.leg[0], limb.leg[1], pole), turn = quat();
    for (let pass = 0; pass < 2; pass++) {
      turn = facing.clone().multiply(turned(Y, out)).multiply(turned(X, -pitch));
      const ankle = h[limb.foot].clone().sub(limb.heel).applyQuaternion(turn).add(heel);
      bent = bend(hip, ankle, limb.leg[0], limb.leg[1], pole);
      // A shin that slopes forward from the knee leaves the foot on its heel, toes up a little; an upright one, flat.
      const shin = bent.tip.clone().sub(bent.joint).normalize().applyQuaternion(facing.clone().invert()), slope = Math.atan2(shin.z, -shin.y);
      pitch = clamp((slope - .25) * .75, 0, .45);
    }
    q[limb.thigh].copy(carry(limb.legWay[0], limb.kneeSide[0], bent.joint.clone().sub(hip), bent.hinge));
    q[limb.shin].copy(carry(limb.legWay[1], limb.kneeSide[1], bent.tip.clone().sub(bent.joint), bent.hinge));
    p[limb.shin].copy(bent.joint);
    q[limb.foot].copy(turn); q[limb.toe].copy(turn);
    p[limb.foot].copy(bent.tip);
    hang(limb.toe, limb.foot);
  };

  /** A leg from its hip to a foot set down by its sole: the ball where it is asked, the foot pointing from the heel to it. */
  const stand = (limb: Limb, sole: Sole, pole: V) => {
    hang(limb.thigh, PELVIS);
    const hip = p[limb.thigh], turn = carry(limb.footWay, Y, sole.ball.clone().sub(sole.heel), sole.up ?? Y);
    const ankle = h[limb.foot].clone().sub(limb.ball).applyQuaternion(turn).add(sole.ball), bent = bend(hip, ankle, limb.leg[0], limb.leg[1], pole);
    q[limb.thigh].copy(carry(limb.legWay[0], limb.kneeSide[0], bent.joint.clone().sub(hip), bent.hinge));
    q[limb.shin].copy(carry(limb.legWay[1], limb.kneeSide[1], bent.tip.clone().sub(bent.joint), bent.hinge));
    p[limb.shin].copy(bent.joint);
    q[limb.foot].copy(turn); q[limb.toe].copy(turn);
    if (sole.toes) q[limb.toe].multiply(turned(limb.toeHinge, sole.toes));
    p[limb.foot].copy(bent.tip);
    hang(limb.toe, limb.foot);
  };

  // ---- Each hand's state: what it held last, the spring on the jump, its fingers ----
  const hands = sides.map(limb => ({
    limb, had: false, on: false, free: false, at: v3(), way: v3(), radius: 0, wrist: v3(), turn: quat(), aim: v3(),
    off: [0, 0, 0], offV: [0, 0, 0], rot: [0, 0, 0], rotV: [0, 0, 0],
    curls: RELAXED.map(row => [...row]), bases: [quat(), quat(), quat(), quat()], thumbs: [quat(), quat(), quat()], axes: shapeOf(limb, .016).axes,
  }));
  type Hand = typeof hands[number];
  const step = quat(), baseTarget = quat(), neutral = quat();

  /** Where a hand rests on its thigh, and how it is turned there. */
  const lying = (limb: Limb) => {
    const hip = p[limb.thigh], knee = p[limb.shin], along = knee.clone().sub(hip).normalize(), up = Z.clone().applyQuaternion(q[limb.thigh]);
    const side = X.clone().applyQuaternion(q[PELVIS]).multiplyScalar(limb.sign);
    const spot = hip.clone().lerp(knee, .6).addScaledVector(up, limb.front + .004).addScaledVector(side, .012);
    const fingers = along.clone().addScaledVector(side, -.25).normalize();
    const turn = carry(limb.along, limb.palm, fingers, up.clone().negate());
    return { wrist: spot.sub(limb.palmMiddle.clone().sub(h[limb.hand]).applyQuaternion(turn)), turn };
  };
  /** The hand on its grip: the rod along the grip, the fingers going on in the forearm's line. */
  const holdRod = (hand: Hand, at: V, way: V, radius: number, pole: V, cock = COCK) => {
    const limb = hand.limb, form = shapeOf(limb, radius), shoulder = p[limb.upper];
    let lie = square(at.clone().sub(shoulder), way), turn = quat(), wrist = v3();
    for (let pass = 0; pass < 3; pass++) {
      if (!Number.isFinite(lie.x)) lie = square(Y.clone().negate(), way);
      turn = carry(form.way, form.across, way, lie);
      wrist = at.clone().sub(form.held.clone().sub(h[limb.hand]).applyQuaternion(turn));
      if (pass === 2) break;
      const elbow = bend(shoulder, wrist, limb.arm[0], limb.arm[1], pole).joint;
      // The fingers go on from the forearm, the wrist cocked back a little toward the back of the hand.
      lie = square(at.clone().sub(elbow), way);
      const palm = limb.palm.clone().applyQuaternion(carry(form.way, form.across, way, lie));
      lie.multiplyScalar(Math.cos(cock)).addScaledVector(palm, -Math.sin(cock)).normalize();
    }
    return { wrist, turn, curls: form.curls, thumbs: form.thumbs };
  };
  const fitGrip = (limb: Limb, form: HelmGrip, at: V, way: V, face: V) => {
    const turn = carry(form.way, form.face, way, face);
    const wrist = at.clone().sub(form.held.clone().sub(h[limb.hand]).applyQuaternion(turn));
    return { wrist, turn, curls: form.curls, thumbs: form.thumbs };
  };
  const holding = (hand: Hand, grip: Grip, way: V, radius: number, pole: V, dry: boolean) => {
    const { limb } = hand, { at, rim } = grip;
    if (rim && limb.wheel && rim.blend === 1) return fitGrip(limb, limb.wheel, at, way, rim.face);
    const held = rim && limb.throttle
      ? fitGrip(limb, limb.throttle, at, way, Y.clone().applyAxisAngle(way, rim.throttleRoll ?? 0))
      : holdRod(hand, at, way, radius, pole, grip.cock);
    if (!rim || !limb.wheel || !rim.blend) return held;
    const wheel = fitGrip(limb, limb.wheel, at, way, rim.face);
    held.wrist.lerp(wheel.wrist, rim.blend);
    held.turn.slerp(wheel.turn, rim.blend);
    if (!dry) {
      held.thumbs = wheel.thumbs.map((q,i) => held.thumbs[i].clone().slerp(q,rim.blend));
      held.curls = wheel.curls.map((row,j) => row.map((v,k) => THREE.MathUtils.lerp(held.curls[j][k],v,rim.blend)));
    }
    return held;
  };

  // ---- The figure's life ----
  let clock = (seed % 97) * 1.37;

  type Pose = {
    heels: V[]; knees: V[] | null; grips: (Grip | Free | null)[]; lean: number; twist: number; look: [number, number];
    soles?: (Sole | null)[] | null; sit?: number; side?: number; elbows?: V[] | null; reach?: number; head?: { forward: V; up: V } | null;
  };
  let breath = 0, shift = 0, sway = 0;
  /** The trunk, head and legs: the pelvis rolled back on the seat, the spine bending the rest of the way to the lean and turned toward the twist; `assist` adds lean, a bend to the side and twist to bring the shoulders to grips out of reach. */
  const body = (pose: Pose, assist: number[], still: boolean) => {
    const roll = .014 * shift, lean = pose.lean + assist[0], twist = pose.twist + assist[2], sit = pose.sit ?? 1, aside = assist[1] + (pose.side ?? 0);
    for (let k = 0; k < 4; k++) {
      const b = TRUNK[k], bendBy = SIT[k] * sit + lean * LEANS[k] + (k >= 2 ? .01 * breath * (k - 1) : 0) + (k === 3 ? .008 * sway : 0);
      const side = (k === 0 ? roll : roll * (1 - .7 * k / 3)) + aside * LEANS[k];
      q[b].copy(turned(Z, side)).multiply(turned(X, bendBy)).multiply(turned(Y, twist * TWISTS[k] + (k === 3 ? .012 * sway : 0)));
      if (k) hang(b, TRUNK[k - 1]); else p[b].copy(hipRest).add(h[PELVIS].clone().sub(hipRest).applyQuaternion(q[b]));
    }
    // Head: level, looking where it is asked, whatever the trunk does; the neck goes part of the way. Still in the driver's own view.
    const life = still ? 0 : 1, [yaw, pitch] = pose.look;
    if (pose.head) {
      q[HEAD].copy(carry(Z, Y, pose.head.forward, pose.head.up)).multiply(turned(Y, life * .03 * sway)).multiply(turned(X, .06 + life * .015 * shift));
      // No further round from the chest than a neck goes.
      const far = 2 * Math.acos(Math.min(1, Math.abs(q[CHEST].dot(q[HEAD]))));
      if (far > NECK_MOST) q[HEAD].copy(q[CHEST].clone().slerp(q[HEAD], NECK_MOST / far));
    } else q[HEAD].copy(turned(Y, yaw + life * .03 * sway)).multiply(turned(X, -pitch + .06 + life * .015 * shift));
    q[NECK].copy(q[CHEST]).slerp(q[HEAD], .5);
    hang(NECK, CHEST); hang(HEAD, NECK);
    // Legs to the heels, knees toward their poles (or up and a little out).
    const facing = quat();
    for (let s = 0; s < 2; s++) {
      const limb = sides[s], sole = pose.soles?.[s], heel = sole ? sole.ball : pose.heels[s];
      hang(limb.thigh, PELVIS);
      const pole = pose.knees ? pose.knees[s].clone().sub(p[limb.thigh].clone().lerp(heel, .5)) : v3(limb.sign * .25, 1, .5);
      if (sole) stand(limb, sole, pole);
      else leg(limb, heel, pole, limb.sign * (.12 + .03 * shift * limb.sign), facing);
    }
  };
  /** Both arms. A trial (`dry`) changes nothing kept from frame to frame and says how far each hand falls short of its grip. */
  const arms = (pose: Pose, dt: number, dry: boolean) => {
    const short = [v3(), v3()];
    for (let s = 0; s < 2; s++) {
      const hand = hands[s], limb = hand.limb, grip = pose.grips[s];
      q[limb.clavicle].copy(q[CHEST]); hang(limb.clavicle, CHEST); hang(limb.upper, limb.clavicle);
      const pole = pose.elbows ? pose.elbows[s] : v3(limb.sign * .6, -1, -.25).applyQuaternion(q[CHEST]);
      let raw: { wrist: V; turn: THREE.Quaternion }, curls: number[][] = RELAXED, thumbs: THREE.Quaternion[] = [];
      let jump = !hand.had;
      if (grip && !isGrip(grip)) {
        // A free hand: the middle of its palm where it is asked, fingers and palm turned as asked.
        if (hand.on || !hand.free) jump = true;
        const turn = carry(limb.along, limb.palm, grip.fingers, grip.palm), at = grip.from === 'shoulder' ? grip.at.clone().add(p[limb.upper]) : grip.at;
        raw = { wrist: at.clone().sub(limb.palmMiddle.clone().sub(h[limb.hand]).applyQuaternion(turn)), turn };
        const curl = grip.curl ?? 1;
        if (curl !== 1) curls = RELAXED.map(row => row.map(bent => bent * curl));
        thumbs = shapeOf(limb, .016).thumbs.map(t => quat().slerp(t, RELAXED_THUMB));
        if (!dry) { hand.on = false; hand.free = true; }
      } else if (grip) {
        const radius = grip.radius ?? .016, way = grip.along.clone().normalize();
        if (!grip.rim && hand.on && hand.way.dot(way) < 0) way.negate();
        else if (!grip.rim && !hand.on) {
          // A rod newly taken: the thumb toward the middle and up, as a hand closes from where it hangs.
          if (way.y + way.dot(X) * -limb.sign + .3 * way.z < 0) way.negate();
        }
        const moved = hand.at.distanceTo(grip.at) * scale, turnedBy = hand.way.angleTo(way);
        if (!hand.on || moved > .03 + 2.5 * dt || turnedBy > .3 + 6 * dt || Math.abs(radius - hand.radius) > .003) jump = true;
        const held = holding(hand, grip, way, radius, pole, dry);
        raw = held; curls = held.curls; thumbs = held.thumbs;
        if (!dry && grip.release) {
          const opening = grip.release;
          curls = curls.map((row,j) => row.map((angle,k) => THREE.MathUtils.lerp(angle,RELAXED[j][k]*.68,opening)));
          thumbs = thumbs.map(q => q.clone().slerp(quat(),opening*.57));
        }
        if (grip.lever) {
          // Two fingers leave the grip for the lever, then draw it in.
          const over = Math.min(1, grip.lever * 5), pull = clamp(grip.lever, 0, 1);
          curls = curls.map((row, j) => j > 1 ? row : row.map((bent, n) => bent + (LEVER[0][n] + (LEVER[1][n] - LEVER[0][n]) * pull - bent) * over));
        }
        if (grip.thumb) { const open = 1 - .65 * clamp(grip.thumb, 0, 1); thumbs = thumbs.map(t => quat().slerp(t, open)); }
        if (!dry) { hand.on = true; hand.free = false; hand.at.copy(grip.at); hand.way.copy(way); hand.radius = radius; }
      } else {
        if (hand.on || hand.free) jump = true;
        raw = lying(limb);
        thumbs = shapeOf(limb, .016).thumbs.map(t => quat().slerp(t, RELAXED_THUMB));
        if (!dry) { hand.on = false; hand.free = false; }
      }
      let off = hand.off, rot = hand.rot;
      if (jump && hand.had) { off = hand.wrist.clone().sub(raw.wrist).toArray(); rot = logOf(hand.turn.clone().multiply(raw.turn.clone().invert()), [0, 0, 0]); }
      if (!dry) { hand.off = off; hand.rot = rot; settle(off, hand.offV, dt); settle(rot, hand.rotV, dt); }
      const wrist = raw.wrist.clone().add(v3(off[0], off[1], off[2])), turn = expOf(rot, step).clone().multiply(raw.turn);
      let elbow = pole;
      if (limb.wheel && isGrip(grip) && grip.rim?.blend) {
        const reach = wrist.clone().sub(p[limb.upper]).normalize();
        const behindPalm = limb.along.clone().applyQuaternion(turn).negate();
        behindPalm.addScaledVector(reach,-behindPalm.dot(reach));
        const guide = square(pole,reach);
        const support = behindPalm.addScaledVector(guide,.48);
        support.addScaledVector(guide,Math.max(0,.12-support.dot(guide)));
        elbow = guide.lerp(support.normalize(),grip.rim.blend * (1 - .55 * (grip.release ?? 0)));
      }
      reachFor(limb, wrist, turn, elbow, .012 * breath);
      if (isGrip(grip)) {
        short[s].subVectors(wrist, p[limb.hand]);
        // Asked to hold its grip at a share of its length: how far the shoulder is from where that puts it, along the arm.
        if (pose.reach) { const way = wrist.clone().sub(p[limb.upper]), far = way.length(); short[s].copy(way).multiplyScalar(1 - pose.reach * (limb.arm[0] + limb.arm[1]) / Math.max(1e-4, far)); }
      }
      if (dry) continue;
      const first = !hand.had;
      hand.wrist.copy(p[limb.hand]); hand.turn.copy(turn); hand.had = true;
      // Fingers close (or open) a little behind the hand.
      const k = first || dt <= 0 ? 1 : 1 - Math.exp(-FINGER_RATE * dt);
      for (let j = 0; j < 4; j++) for (let n = 0; n < 3; n++) hand.curls[j][n] += (curls[j][n] - hand.curls[j][n]) * k;
      for (let n = 0; n < 3; n++) hand.thumbs[n].slerp(thumbs[n], k);
      for (let j = 0; j < 4; j++) {
        const chain = limb.fingers[j], running = q[limb.hand].clone();
        if (limb.wheel?.bases) {
          baseTarget.identity();
          if (isGrip(grip) && grip.rim) {
            if (limb.throttle?.bases) baseTarget.copy(limb.throttle.bases[j]);
            baseTarget.slerp(limb.wheel.bases[j], grip.rim.blend).slerp(neutral, grip.release ?? 0);
          }
          running.multiply(hand.bases[j].slerp(baseTarget,k));
        }
        for (let n = 0; n < 3; n++) { q[chain[n]].copy(running.multiply(turned(hand.axes[j], hand.curls[j][n]))); hang(chain[n], n ? chain[n - 1] : limb.hand); }
      }
      for (let n = 0; n < 3; n++) { q[limb.thumb[n]].copy(q[limb.hand]).multiply(hand.thumbs[n]); hang(limb.thumb[n], n ? limb.thumb[n - 1] : limb.hand); }
    }
    return short;
  };
  /** The turns of the trunk (lean, side, twist) about the H-point that would carry each shoulder by `short`, damped least squares, within `ASSIST`. */
  const jacobian = new THREE.Matrix3(), normal = new THREE.Matrix3();
  const helping = (short: V[], assist: number[]) => {
    const cols = [X, Z, Y].map(() => [v3(), v3()]), rhs = v3();
    for (let s = 0; s < 2; s++) {
      const arm = p[sides[s].upper].clone().sub(hipRest);
      cols[0][s].copy(X).cross(arm); cols[1][s].copy(Z).cross(arm); cols[2][s].copy(Y).cross(arm);
    }
    // Jᵀ J + λ, and Jᵀ short.
    const e = normal.elements;
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) e[a + b * 3] = cols[a][0].dot(cols[b][0]) + cols[a][1].dot(cols[b][1]) + (a === b ? .02 : 0);
      rhs.setComponent(a, cols[a][0].dot(short[0]) + cols[a][1].dot(short[1]));
    }
    rhs.applyMatrix3(jacobian.copy(normal).invert());
    for (let a = 0; a < 3; a++) assist[a] = clamp(assist[a] + rhs.getComponent(a), ASSIST[a][0], ASSIST[a][1]);
  };

  /** Poses every bone. All points in rest units and the figure's frame (x its left, y up, z forward). */
  const solve = (pose: Pose, dt: number, still: boolean) => {
    clock += dt;
    breath = Math.sin(clock * 2 * Math.PI / 4.3); shift = .6 * Math.sin(clock * .41) + .4 * Math.sin(clock * .93 + 1.7); sway = .5 * Math.sin(clock * .27 + .4) + .5 * Math.sin(clock * .61);
    // A grip out of reach of the arms (and of the collar bones' reach) brings the trunk round to it, as far as a seated trunk goes.
    const assist = [0, 0, 0];
    if (isGrip(pose.grips[0]) || isGrip(pose.grips[1])) {
      for (let pass = 0; pass < (pose.reach ? 5 : 4); pass++) {
        body(pose, assist, still);
        const short = arms(pose, dt, true);
        if (Math.max(short[0].length(), short[1].length()) < .002) break;
        helping(short, assist);
      }
    }
    body(pose, assist, still);
    const short = arms(pose, dt, false);
    reach.short = short.map(v => v.length() * scale); reach.assist = assist;
  };
  /** How far each hand fell short of its grip (metres) and what the trunk did to help, last frame. */
  const reach = { short: [0, 0], assist: [0, 0, 0] };
  const eyeNow = (out: V) => out.copy(eyeRest).sub(h[HEAD]).applyQuaternion(q[HEAD]).add(p[HEAD]);
  /** The figure's own measures, metres: thigh, shin, the ankle above the sole and behind the ball of the foot, upper arm, forearm (to the wrist), the wrist to a closed hand's middle, half the hips' and the shoulders' width, the shoulders and the eyes above the H-point (standing straight). */
  const sizes = {
    thigh: left.leg[0] * scale, shin: left.leg[1] * scale, ankle: (h[left.foot].y - left.ball.y) * scale, instep: h[left.foot].clone().sub(left.ball).setY(0).length() * scale,
    upperArm: left.arm[0] * scale, forearm: left.arm[1] * scale, hand: shapeOf(left, .016).held.distanceTo(h[left.hand]) * scale,
    hips: Math.abs(h[left.thigh].x) * scale, shoulders: Math.abs(h[left.upper].x) * scale, trunk: (h[left.upper].y - hipRest.y) * scale, eyes: (eyeRest.y - hipRest.y) * scale,
  };
  return { bones, q, p, h, hipRest, scale, solve, eyeNow, seed, neck: NECK, head: HEAD, reach, sizes };
}

// ---- The figure ----
/** A seated figure for a boat. `seed` picks the clothes. Add `group` to the boat's group; its axes are the boat's. */
export function buildBoater(options: { seed?: number; /** The figure's size against the file's (1.80 m): left out, whatever gives the seated eye height `EYE_HEIGHT`. */ scale?: number; outfit?: Outfit; detailedHands?: boolean } = {}) {
  const seed = Math.abs(Math.floor(options.seed ?? 1));
  const group = new THREE.Group(), body = new THREE.Object3D();
  group.name = 'boater';
  body.matrixAutoUpdate = false;
  group.add(body);
  const uniforms = { eye: { value: v3() }, clear: { value: 0 } };
  let rig: ReturnType<typeof createRig> | undefined, last: SeatPose | undefined, bare = false, gone = false;
  let mesh: THREE.SkinnedMesh | undefined, head: THREE.SkinnedMesh | undefined;
  const geometries: THREE.BufferGeometry[] = [], materials: THREE.Material[] = [];
  const bonesOut: THREE.Bone[] = [], ONE = v3(1, 1, 1), at = v3();
  // Springs on the seat itself: the H-point and facing, the heels and knees, lean, twist and look.
  const seat = new Follow(6), feet = new Follow(6), kneeing = new Follow(6), trunk = new Follow(4);
  const upward = new Follow(3), soles = new Follow(20), manner = new Follow(3), facing = new Follow(6);
  const basis = new THREE.Matrix4(), inverse = new THREE.Matrix4(), turnBack = new THREE.Matrix4();
  const outfit = options.outfit ?? {}, hidden = new Set(outfit.hide ?? []), dressed = new Map<string, THREE.Material>();
  const carried: { bone: string; slot: number; object: THREE.Object3D }[] = [];

  const handSurfaces = options.detailedHands ? loadHelmHands() : null;
  const ready = Promise.all([loadSource(),handSurfaces]).then(([src,hands]) => {
    if (gone) return;
    rig = createRig(src, seed, options.scale, hands);
    // Colours: the file's painted corners, recoloured for this figure.
    const pick = <T>(list: T[], salt: number) => list[Math.floor(hash(seed * 7919 + salt) * list.length)];
    const base: Record<string, string> = { skin: '#c99273', shirt: '#c23a30', trousers: '#232b3a', cap: '#f1efe9', shoe: '#eeece6', belt: '#e9e6df' };
    const want: Record<string, string> = { skin: pick(SKINS, 1), shirt: pick(SHIRTS, 2), trousers: pick(BOTTOMS, 3), cap: pick(CAPS, 4), shoe: pick(SHOES, 5), belt: pick(BELTS, 6) };
    if (want.trousers === want.shirt) want.trousers = BOTTOMS[0];
    for (const name of Object.keys(want)) { const asked = outfit[name as keyof Outfit]; if (typeof asked === 'string') want[name] = asked; }
    // Long sleeves and gloves are painted on the arms' and the hands' own skin.
    const boneSet = (test: RegExp) => new Set(rig!.bones.map((name, b) => test.test(name) ? b : -1).filter(b => b >= 0));
    const armBones = boneSet(/^(upper_arm|forearm|forearm_twist)_/), handBones = boneSet(/^(hand|index\d|middle\d|ring\d|pinky\d|thumb\d)_/);
    const share = (i: number, set: Set<number>) => { let w = 0; for (let k = 0; k < 4; k++) if (set.has(joints[i * 4 + k])) w += weights[i * 4 + k]; return w; };
    const skinSlot = src.names.indexOf('skin'), gloveSlot = src.names.indexOf('glove');
    /** What a corner of the skin is worn as. */
    const wornAs = (i: number) => {
      if (src.owner[i] === gloveSlot) return outfit.gloves ? 'glove' : outfit.band && share(i, armBones) > share(i, handBones) ? 'band' : 'skin';
      if (src.owner[i] !== skinSlot) return src.names[src.owner[i]];
      if (outfit.gloves && share(i, handBones) >= .5) return 'glove';
      if (outfit.sleeves && share(i, armBones) >= .5) return 'sleeve';
      return 'skin';
    };
    const colour = src.colour.slice(), slot = (name: string) => src.names.indexOf(name), from = new THREE.Color(), to = new THREE.Color();
    const joints = src.skinIndex.array as Uint16Array, weights = src.skinWeight.array as Float32Array;
    for (let i = 0; i < src.owner.length; i++) {
      let name = src.names[src.owner[i]];
      if (name === 'glove') name = 'skin';
      if (!(name in want)) continue;
      const c = i * 3, worn = name === 'skin' ? wornAs(i) : name;
      if (worn === 'band') { to.set(outfit.band!); colour[c] = to.r; colour[c + 1] = to.g; colour[c + 2] = to.b; continue; }
      if (worn === 'glove' || worn === 'sleeve') {
        // Painted over the skin, keeping the skin's own shading (creases, knuckles) as a share of its brightness.
        from.set(base.skin); to.set(worn === 'glove' ? outfit.gloves! : outfit.sleeves!);
        const was = .2126 * from.r + .7152 * from.g + .0722 * from.b, now = .2126 * colour[c] + .7152 * colour[c + 1] + .0722 * colour[c + 2], k = src.owner[i] === gloveSlot ? 1 : clamp(now / was, .5, 1.3);
        colour[c] = to.r * k; colour[c + 1] = to.g * k; colour[c + 2] = to.b * k;
        continue;
      }
      from.set(base[name]); to.set(want[name]);
      if (src.owner[i] === slot('glove')) { colour[c] = to.r; colour[c + 1] = to.g; colour[c + 2] = to.b; continue; }
      if (name === 'skin') { colour[c] *= to.r / from.r; colour[c + 1] *= to.g / from.g; colour[c + 2] *= to.b / from.b; continue; }
      // Cloth keeps its shading (hems, seams) as a share of its own colour's brightness.
      const was = .2126 * from.r + .7152 * from.g + .0722 * from.b, now = .2126 * colour[c] + .7152 * colour[c + 1] + .0722 * colour[c + 2], k = clamp(now / was, .3, 1.6);
      colour[c] = to.r * k; colour[c + 1] = to.g * k; colour[c + 2] = to.b * k;
    }
    const colours = new THREE.BufferAttribute(colour, 3);
    // Triangles split between the head (hidden in the driver's own view) and the rest, each kept in material groups.
    const headBone = rig.bones.indexOf('head');
    const heady = (i: number) => { let w = 0; for (let k = 0; k < 4; k++) if (joints[i * 4 + k] === headBone) w += weights[i * 4 + k]; return w >= .5; };
    const lists: [number[], number[]] = [[], []], groupsOf: [{ start: number; count: number; name: string }[], { start: number; count: number; name: string }[]] = [[], []];
    const replaced = hands ? new Uint8Array(src.owner.length) : undefined;
    if (replaced) for (let i=0; i<replaced.length; i++) {
      replaced[i] = Number(src.owner[i] === gloveSlot || share(i,armBones)+share(i,handBones) > .48);
    }
    const painted = !!(outfit.sleeves || outfit.gloves || outfit.band);
    for (const g of src.groups) {
      const gear = HEADGEAR.has(g.name), skin = g.name === 'skin' || g.name === 'glove';
      // A group's triangles by what they are worn as (the skin's may be sleeve or glove: whatever two of its corners are).
      const sorted: [Map<string, number[]>, Map<string, number[]>] = [new Map(), new Map()];
      for (let t = g.start; t < g.start + g.count; t += 3) {
        const a = src.index[t], b = src.index[t + 1], c = src.index[t + 2], part = gear || heady(a) || heady(b) || heady(c) ? 1 : 0;
        if (skin && replaced && replaced[a]+replaced[b]+replaced[c]>=2) continue;
        let name = skin ? 'skin' : g.name;
        if (skin && painted) { const wa = wornAs(a), wb = wornAs(b), wc = wornAs(c); name = wa === wb || wa === wc ? wa : wb === wc ? wb : wa; }
        let list = sorted[part].get(name);
        if (!list) sorted[part].set(name, list = []);
        list.push(a, b, c);
      }
      for (let part = 0; part < 2; part++) for (const [name, list] of sorted[part]) { groupsOf[part].push({ start: lists[part].length, count: list.length, name }); for (const corner of list) lists[part].push(corner); }
    }
    const wear = (name: string) => { let m = dressed.get(name); if (!m) { dressed.set(name, m = dress(name, uniforms)); m.visible = !hidden.has(name); materials.push(m); } return m; };
    const skeleton = new THREE.Skeleton(rig.bones.map(name => { const bone = new THREE.Bone(); bone.name = name; bone.matrixAutoUpdate = false; bonesOut.push(bone); return bone; }), rig.bones.map(() => new THREE.Matrix4()));
    // Each figure has attributes of its own over the shared arrays: a geometry's dispose() frees its attributes' buffers
    // on the card, which must not pull them from under another figure.
    const own = (from: THREE.BufferAttribute) => new THREE.BufferAttribute(from.array, from.itemSize, from.normalized);
    const shared = { position: own(src.position), normal: own(src.normal), skinIndex: own(src.skinIndex), skinWeight: own(src.skinWeight) };
    if (outfit.sleeves && outfit.padding) {
      // A jacket's sleeves: the arms' skin stood off along its normals, from the shirt's own sleeve hem (found on the
      // mesh, so the two meet) to the wrist, where it closes in to a cuff. The figure then has corners of its own.
      const moved = (src.position.array as Float32Array).slice(), normals = src.normal.array as Float32Array, shirt = src.names.indexOf('shirt'), spot = v3();
      for (const letter of ['L', 'R']) {
        const sign = letter === 'L' ? 1 : -1, shoulder = rig.h[rig.bones.indexOf(`upper_arm_${letter}`)], wrist = rig.h[rig.bones.indexOf(`hand_${letter}`)], way = rig.h[rig.bones.indexOf(`forearm_${letter}`)].clone().sub(shoulder).normalize();
        const upper = new Set([rig.bones.indexOf(`upper_arm_${letter}`)]);
        let hem = 0;
        for (let i = 0; i < src.owner.length; i++) if (src.owner[i] === shirt && moved[i * 3] * sign > 0 && share(i, upper) > .5) hem = Math.max(hem, spot.set(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2]).sub(shoulder).dot(way));
        for (let i = 0; i < src.owner.length; i++) {
          if (src.owner[i] !== skinSlot || moved[i * 3] * sign <= 0 || wornAs(i) !== 'sleeve') continue;
          spot.set(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2]);
          const below = spot.clone().sub(shoulder).dot(way) - hem, k = clamp((below + .03) / .03, 0, 1) * clamp((spot.distanceTo(wrist) - .015) / .07, .25, 1), off = outfit.padding / rig.scale * k * k * (3 - 2 * k);
          for (let n = 0; n < 3; n++) moved[i * 3 + n] += normals[i * 3 + n] * off;
        }
      }
      shared.position = new THREE.BufferAttribute(moved, 3);
    }
    const made = [0, 1].map(part => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', shared.position); geometry.setAttribute('normal', shared.normal); geometry.setAttribute('color', colours);
      geometry.setAttribute('skinIndex', shared.skinIndex); geometry.setAttribute('skinWeight', shared.skinWeight);
      geometry.setIndex(lists[part]);
      const names: string[] = [];
      for (const g of groupsOf[part]) { let slotOf = names.indexOf(g.name); if (slotOf < 0) { slotOf = names.length; names.push(g.name); } geometry.addGroup(g.start, g.count, slotOf); }
      geometries.push(geometry);
      const skinned = new THREE.SkinnedMesh(geometry, names.map(wear));
      skinned.castShadow = true; skinned.receiveShadow = true;
      // Skinned on the card, so the processor's bounds would be wrong; the figure is small and always near the camera that sees it.
      skinned.frustumCulled = false;
      skinned.boundingSphere = new THREE.Sphere(rig!.hipRest.clone(), 2 / rig!.scale);
      skinned.raycast = () => {};
      skinned.name = part ? 'boater head' : 'boater body';
      return { skinned, names };
    });
    mesh = made[0].skinned; head = made[1].skinned;
    mesh.add(...bonesOut);
    mesh.bind(skeleton, new THREE.Matrix4());
    head.bind(skeleton, new THREE.Matrix4());
    body.add(mesh, head);
    if (hands) {
      const surface = fitHandSurface(hands, skeleton, new THREE.Color(want.skin));
      body.add(surface); geometries.push(surface.geometry); materials.push(surface.material);
    }
    for (const thing of carried) thing.slot = rig.bones.indexOf(thing.bone);
    headless(bare);
    if (last) pose(last, 0);
  });
  ready.catch(error => console.warn('The boater could not be loaded.', error));

  function hash(n: number) { const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); }

  function pose(given: SeatPose, delta: number) {
    last = given;
    if (!rig || !mesh) return;
    const dt = clamp(delta, 0, .1), s = rig.scale;
    // The seat's frame, in the parent's axes, with jumps taken out.
    const up = Y.clone();
    if (given.up) { const u = upward.step([given.up.x, given.up.y, given.up.z], dt, .2 + 4 * dt); up.set(u[0], u[1], u[2]).normalize(); } else upward.started = false;
    const f = given.forward.clone().addScaledVector(up, -given.forward.dot(up));
    if (f.lengthSq() < 1e-8) f.set(1, 0, 0);
    f.normalize();
    const o = seat.step([given.hip.x, given.hip.y, given.hip.z, f.x, f.y, f.z], dt, .03 + 3 * dt);
    const hip = v3(o[0], o[1], o[2]), forward = square(v3(o[3], o[4], o[5]), up), leftward = up.clone().cross(forward);
    basis.makeBasis(leftward, up, forward).scale(v3(s, s, s));
    basis.setPosition(hip.clone().sub(rig.hipRest.clone().applyMatrix4(basis)));
    body.matrix.copy(basis); body.matrixWorldNeedsUpdate = true;
    inverse.copy(basis).invert(); turnBack.makeBasis(leftward, up, forward).transpose();
    const local = (point: V) => point.clone().applyMatrix4(inverse), localWay = (way: V) => way.clone().applyMatrix4(turnBack);
    const knees = given.knees;
    const k = feet.step([...given.heels[0].toArray(), ...given.heels[1].toArray()], dt, .03 + 3 * dt);
    if (!knees) kneeing.started = false;
    const n = knees ? kneeing.step([...knees[0].toArray(), ...knees[1].toArray()], dt, .03 + 3 * dt) : null;
    const t = trunk.step([given.lean ?? RECLINE, given.twist ?? 0, given.look?.[0] ?? 0, given.look?.[1] ?? 0], dt, .2 + 4 * dt);
    const grip = (g: Grip | Free | null): Grip | Free | null => !g ? null : isGrip(g) ? { at: local(g.at), along: localWay(g.along), radius: g.radius, cock: g.cock, lever: g.lever, thumb: g.thumb, release: g.release,
      rim: g.rim && { ...g.rim, face: localWay(g.rim.face) } }
      : { at: g.from === 'shoulder' ? localWay(g.at).divideScalar(s) : local(g.at), from: g.from, fingers: localWay(g.fingers), palm: localWay(g.palm), curl: g.curl };
    // Feet set down by their soles, the trunk's manner and the head's own facing, each with its jumps taken out.
    let stood: (Sole | null)[] | null = null;
    if (given.feet && (given.feet[0] || given.feet[1])) {
      const flat: number[] = [];
      for (const sole of given.feet) { const upOf = sole?.up ?? Y; flat.push(...(sole ? [sole.ball.x, sole.ball.y, sole.ball.z, sole.heel.x, sole.heel.y, sole.heel.z, upOf.x, upOf.y, upOf.z, sole.toes ?? 0] : [0, 0, 0, 0, 0, 0, 0, 1, 0, 0])); }
      const e = soles.step(flat, dt, .05 + 4 * dt);
      stood = given.feet.map((sole, i) => sole && { ball: local(v3(e[i * 10], e[i * 10 + 1], e[i * 10 + 2])), heel: local(v3(e[i * 10 + 3], e[i * 10 + 4], e[i * 10 + 5])), up: localWay(v3(e[i * 10 + 6], e[i * 10 + 7], e[i * 10 + 8])), toes: e[i * 10 + 9] });
    } else soles.started = false;
    const m = manner.step([given.sit ?? 1, given.side ?? 0, given.reach ?? 0], dt, .2 + 4 * dt);
    let headed: { forward: V; up: V } | null = null;
    if (given.head) {
      const upOf = given.head.up ?? Y, e = facing.step([given.head.forward.x, given.head.forward.y, given.head.forward.z, upOf.x, upOf.y, upOf.z], dt, .5 + 8 * dt);
      headed = { forward: localWay(v3(e[0], e[1], e[2])), up: localWay(v3(e[3], e[4], e[5])) };
    } else facing.started = false;
    rig.solve({
      heels: [local(v3(k[0], k[1], k[2])), local(v3(k[3], k[4], k[5]))], knees: n ? [local(v3(n[0], n[1], n[2])), local(v3(n[3], n[4], n[5]))] : null,
      grips: [grip(given.left), grip(given.right)], lean: t[0], twist: t[1], look: [t[2], t[3]],
      soles: stood, sit: m[0], side: m[1], reach: given.reach ? m[2] : 0, elbows: given.elbows ? given.elbows.map(localWay) : null, head: headed,
    }, dt, bare);
    // The bones' matrices: rest corners to posed ones, in the body's (rest) frame.
    // In the driver's own view the neck and head bones are shrunk to the root of the neck: what is weighted to them
    // closes over the collar as a small cap of skin instead of leaving the cut neck open below the camera.
    const { q, p, h } = rig, root = p[rig.neck];
    for (let b = 0; b < bonesOut.length; b++) {
      if (bare && (b === rig.neck || b === rig.head)) bonesOut[b].matrix.compose(at.copy(h[b]).multiplyScalar(-SHRUNK).add(root), q[rig.neck], v3(SHRUNK, SHRUNK, SHRUNK));
      else bonesOut[b].matrix.compose(at.copy(h[b]).applyQuaternion(q[b]).negate().add(p[b]), q[b], ONE);
      bonesOut[b].matrixWorldNeedsUpdate = true;
    }
    // What is carried on a bone (a helmet on the head) goes where the bone's own corners go.
    for (const thing of carried) if (thing.slot >= 0) { thing.object.matrix.compose(at.copy(h[thing.slot]).applyQuaternion(q[thing.slot]).negate().add(p[thing.slot]), q[thing.slot], ONE); thing.object.matrixWorldNeedsUpdate = true; }
    rig.eyeNow(uniforms.eye.value);
    uniforms.clear.value = bare ? CLEAR / s : 0;
  }

  function headless(on: boolean) {
    bare = on;
    if (head) head.visible = !on;
    for (const thing of carried) if (thing.bone === 'head' || thing.bone === 'neck') thing.object.visible = !on;
    if (rig) uniforms.clear.value = on ? CLEAR / rig.scale : 0;
  }

  return {
    group, ready: ready.then(() => {}),
    /** Poses the figure; call every frame with the time since the last. */
    pose,
    /** True in the driver's own view: the head, hair, cap and glasses are not drawn, the neck is shrunk into the collar, and nothing within `CLEAR` of the eyes is drawn. */
    headless,
    /** Where the figure's eyes are now (midpoint), in the parent's axes. */
    eye(out: THREE.Vector3) {
      if (!rig) return last ? out.copy(last.hip).addScaledVector(Y, EYE_HEIGHT) : out.set(0, EYE_HEIGHT, 0);
      return rig.eyeNow(out).applyMatrix4(body.matrix);
    },
    /** Carries `object` on a bone (`head`, `chest`, `hand_R` ...): the object is authored in the file's rest frame, where it sits on the rest pose with no transform of its own, and is not drawn in the driver's own view if it is on the head. The caller disposes of it. */
    attach(bone: string, object: THREE.Object3D) {
      object.matrixAutoUpdate = false;
      object.visible = !(bare && (bone === 'head' || bone === 'neck'));
      carried.push({ bone, slot: rig ? rig.bones.indexOf(bone) : -1, object });
      body.add(object);
      if (last) pose(last, 0);
    },
    /** Stops drawing (or draws again) materials of the file by name: `cap`, `hair`, `lens`, `frame`, `eye`. */
    hide(names: string[], on = true) {
      for (const name of names) { if (on) hidden.add(name); else hidden.delete(name); const material = dressed.get(name); if (material) material.visible = !on; }
    },
    /** Where a bone's head is now, in the parent's axes (`upper_arm_L` is the left shoulder, `hand_R` the right wrist); null until the figure has come. */
    joint(bone: string, out: THREE.Vector3) {
      const slot = rig ? rig.bones.indexOf(bone) : -1;
      return slot < 0 ? null : out.copy(rig!.p[slot]).applyMatrix4(body.matrix);
    },
    /** The figure's measures in metres (see `sizes` in the rig), once it has come. */
    get sizes() { return rig?.sizes; },
    dispose() {
      gone = true;
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      mesh?.skeleton.dispose();
    },
    /** For the lab: the scale, and how far each hand's wrist is from where its grip puts it. */
    probe: () => rig && { hands: [rig.bones.indexOf('hand_L'), rig.bones.indexOf('hand_R')].map(b => rig!.p[b].clone().applyMatrix4(body.matrix).toArray().map(n => +n.toFixed(4))), scale: rig.scale, short: rig.reach.short.map(n => +n.toFixed(4)), assist: rig.reach.assist.map(n => +n.toFixed(3)), eyeAboveHip: rig.eyeNow(v3()).applyMatrix4(body.matrix).y - (last?.hip.y ?? 0) },
  };
}
export type Boater = ReturnType<typeof buildBoater>;
