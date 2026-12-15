// Boating: a boat as a rigid body on the water. The hull is cut into columns (stations along it, strips across it),
// and each column is pushed up by the water it puts down into the surface, so heave, pitch and roll and the way a
// boat settles all come from the hull's own shape: the canoe's round bottom, the runabout's deep V, the pontoon's
// three tubes. The water moving past the hull holds it sideways (a long keel resists being pushed broadside far more
// than being pushed ahead, which is what makes a boat go where it points), drags it back, damps its rocking and, under
// a planing hull at speed, lifts it up onto the surface. An outboard pushes from the stern in the direction it is
// turned, and its leg is a small wing that steers even with the power off; a canoe is driven by its two paddlers,
// stroke by stroke, the one in the stern steering with sweeps and pries at the end of each. The bed is felt under
// the keel (running aground slows a boat and lifts it), and walls, piers and lock gates stop it. No three.js scene
// access: the world is whatever answers `surface`, `bed`, `swell` and `cast`.
//
// Axes are the boat's own: x forward, y up, z to starboard, from the middle of the waterline. A boat's heading is the
// scene's: it points along (cos h, 0, sin h).
import * as THREE from 'three';
import { encounterRate } from './boatEncounter';

export interface BoatHit { distance: number; point: THREE.Vector3; normal: THREE.Vector3 }
export interface BoatWorld {
  /** The calm level of the water at a place, or NaN where there is none (land, or water not yet loaded). */
  surface(x: number, z: number): number;
  /** The height of the bed under the water at a place; on land, the land. */
  bed(x: number, z: number): number;
  /** How far the swell lifts the surface at a place and moment, about zero. */
  swell(x: number, z: number, t: number): number;
  /** The first solid thing along a ray (walls, piers, bridge footings, the cut ground), or null. */
  cast(origin: THREE.Vector3, direction: THREE.Vector3, far: number): BoatHit | null;
  /** Walls that move (lock gates), as segments [x0, z0, x1, z1] standing from the bed to above the water. */
  gates?(): number[][];
}
/** What the helm is asked: throttle and steer are -1 to 1 (steer 1 is to port, the left); `sprint` paddles harder. */
export interface BoatInput { throttle: number; steer: number; sprint: boolean }

const G = 9.81, RHO = 1000, KNOT = .514444;

/** The shape of a hull: where its bottom is under a point of its plan (NaN outside it), and how high its sides stand there. */
export interface Hull {
  /** Fore and aft ends, and the half breadth, of the box the hull fits in. */
  aft: number; fore: number; half: number;
  bottom(x: number, y: number): number;
  top(x: number, y: number): number;
}
export interface Engine {
  /** Watts the propeller puts into the water flat out, and its push standing still (N); reverse pushes this share as hard. */
  power: number; still: number; reverse: number;
  /** Where the propeller is: aft of the middle (negative), and below the waterline (negative). */
  prop: [number, number];
  /** How far the motor turns either way (radians) and how fast (radians a second). */
  lock: number; rate: number;
  /** Revolutions at idle and flat out. */
  idle: number; redline: number;
  /** The leg as a wing: newtons per (m/s)² per radian of flow across it. */
  foil: number;
}
export interface Paddling {
  /** The paddles: where each dips (forward of the middle, out to starboard): the stern's on the starboard side, the bow's on the port side. */
  stern: [number, number]; bow: [number, number];
  /** A paddler's pull at the height of a stroke (N), strokes a second, and the same when sprinting. */
  peak: number; cadence: number; sprint: number;
  /** The turn the stern paddler can put on the boat at the most, by sweeps, draws and pries (N m). */
  turn: number;
}
export interface BoatSpec {
  id: 'canoe' | 'runabout' | 'pontoon';
  name: string;
  /** Kilograms afloat with its people, and its radii of gyration about the roll, yaw and pitch axes (m). */
  mass: number; gyration: [number, number, number];
  /** Height of the centre of gravity over the waterline, and how far forward of the hull's centre of buoyancy it lies (it floats level with none). */
  cg: number; cgx: number;
  length: number; beam: number;
  hull: Hull;
  /** Columns: stations along the hull and strips across it. */
  stations: number; strips: number;
  /** Resistance ahead: newtons per m/s and per (m/s)²; and a hump of wave-making, [m/s it peaks at, its width, newtons]. */
  drag: [number, number]; hump: [number, number, number];
  /** Resistance broadside, per square metre of hull side in the water: per m/s and per (m/s)². */
  lateral: [number, number];
  /** A planing hull's lift: the share of the weight carried at full plane, the speeds it comes in between, and where along the hull it acts at the hump and on the plane. */
  planing?: { share: number; from: number; to: number; at: [number, number]; rise: number };
  /** How far it leans into (positive) or out of (negative) a turn: N m per (m/s · rad/s). */
  bank: number;
  /** Damping of the rocking, per square metre of column, as a share of what would stop it dead. */
  damping: number;
  engine?: Engine;
  paddles?: Paddling;
  /** The fastest it is meant to go, for the speedometer's scale and the camera (m/s). */
  top: number;
}

// ---- The hulls. ----

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * A sixteen-foot wood-canvas tripping canoe: round bilges, a little rocker and recurved stems that rise high. With two
 * paddlers aboard it draws 13 cm; its sides stand 20 cm over the water amidships and 56 cm at the ends.
 */
export const CANOE_HULL: Hull = {
  aft: -2.44, fore: 2.44, half: .445,
  top: x => .2 + .36 * (Math.abs(x) / 2.44) ** 4,
  bottom(x, y) {
    const s = Math.abs(x) / 2.44;
    if (s >= 1) return NaN;
    const half = .445 * (1 - s ** 2.2) ** .55;
    if (Math.abs(y) >= half) return NaN;
    const keel = -.13 + .05 * (x / 2.2) ** 2 + Math.max(0, Math.abs(x) - 2) ** 2 * 1.5, top = this.top(x, y);
    return keel + (top - keel) * (Math.abs(y) / half) ** 4;
  },
};
/**
 * A twenty-one-foot bowrider: a deep V of twenty degrees at the transom, finer and steeper forward, chines a little
 * above the water aft, sides with some flare, and a forefoot that leaves the water about two and a half metres ahead
 * of the middle.
 */
export const RUNABOUT_HULL: Hull = {
  aft: -3.2, fore: 3.2, half: 1.25,
  top: x => .62 + .33 * smooth(-3.2, 3.2, x),
  bottom(x, y) {
    if (x < -3.2 || x > 3.2) return NaN;
    const half = x < .5 ? 1.22 : 1.22 * Math.sqrt(Math.max(0, 1 - ((x - .5) / 2.75) ** 2)), a = Math.abs(y);
    if (a >= half) return NaN;
    const keel = -.43 + Math.max(0, x - 1) ** 2 * .19, rise = Math.tan((20 + 10 * smooth(-3.2, 1, x) + 18 * smooth(1, 3.2, x)) * Math.PI / 180);
    const chine = .86 * half, top = this.top(x, y);
    if (a <= chine) return Math.min(top, keel + a * rise);
    return Math.min(top, keel + chine * rise + (a - chine) * 3.5);
  },
};
const TUBES: [number, number][] = [[-.93, -3.3], [0, -3.5], [.93, -3.3]];
const NOSE = [[2.95, -.27, .37], [3.1, -.245, .366], [3.25, -.195, .359], [3.4, -.125, .348], [3.55, -.035, .335], [3.7, .084, .317], [3.775, .161, .306], [3.85, .287, .287]];
function tube(x: number, y: number) {
  if (x < -3.5 || x > 3.85) return null;
  let bottom = -.27, top = .37;
  if (x > NOSE[0][0]) for (let i = 1; i < NOSE.length; i++) if (x <= NOSE[i][0]) { const [x0, b0, t0] = NOSE[i - 1], [x1, b1, t1] = NOSE[i], t = (x - x0) / (x1 - x0); bottom = b0 + (b1 - b0) * t; top = t0 + (t1 - t0) * t; break; }
  const r = (top - bottom) / 2, centre = (top + bottom) / 2;
  for (const [at, stern] of TUBES) { if (x < stern) continue; const d = y - at; if (Math.abs(d) < r) { const h = Math.sqrt(r * r - d * d); return [centre - h, centre + h]; } }
  return null;
}
export const PONTOON_HULL: Hull = {
  aft: -3.5, fore: 3.85, half: 1.25,
  bottom: (x, y) => tube(x, y)?.[0] ?? NaN,
  top: (x, y) => tube(x, y)?.[1] ?? .75,
};

export const BOATS: BoatSpec[] = [
  {
    id: 'canoe', name: 'Canoe', mass: 215, gyration: [.33, 1.25, 1.2], cg: .18, cgx: 0, length: 4.88, beam: .89, hull: CANOE_HULL, stations: 16, strips: 7,
    drag: [5, 7.5], hump: [2.5, .65, 60], lateral: [55, 260], bank: 0, damping: .45,
    paddles: { stern: [-1.72, .5], bow: [1.45, -.48], peak: 108, cadence: .72, sprint: .98, turn: 340 },
    top: 3.2,
  },
  {
    id: 'runabout', name: 'Speedboat', mass: 1750, gyration: [.85, 1.85, 1.75], cg: .34, cgx: 0, length: 6.4, beam: 2.5, hull: RUNABOUT_HULL, stations: 18, strips: 9,
    drag: [60, 6.2], hump: [6.2, 2.6, 2600], lateral: [180, 700], bank: 200, damping: .4,
    planing: { share: .62, from: 4.5, to: 13, at: [.9, .12], rise: .3 },
    engine: { power: 100000, still: 6200, reverse: .45, prop: [-3.55, -.62], lock: .52, rate: 1.1, idle: 650, redline: 6000, foil: 95 },
    top: 24,
  },
  {
    id: 'pontoon', name: 'Pontoon boat', mass: 1900, gyration: [1.0, 2.0, 1.95], cg: .78, cgx: 0, length: 7.2, beam: 2.55, hull: PONTOON_HULL, stations: 18, strips: 21,
    drag: [70, 16], hump: [5.4, 2.4, 900], lateral: [150, 520], bank: -60, damping: .5,
    planing: { share: .22, from: 5, to: 11, at: [.4, .1], rise: .08 },
    engine: { power: 50000, still: 4700, reverse: .45, prop: [-3.75, -.62], lock: .55, rate: .95, idle: 700, redline: 6000, foil: 80 },
    top: 13.5,
  },
];

interface Column { x: number; y: number; area: number; lo: number; hi: number }
/** The hull cut into columns: each a patch of its plan, with its bottom and its top. */
function columnsOf(spec: BoatSpec): Column[] {
  const { hull, stations, strips } = spec, dx = (hull.fore - hull.aft) / stations, dy = 2 * hull.half / strips, out: Column[] = [];
  for (let i = 0; i < stations; i++) for (let j = 0; j < strips; j++) {
    // Each column's bottom is the mean of a few points of its patch, so that a coarse cut still floats the hull's own volume.
    let lo = 0, hi = 0, n = 0;
    for (const [u, v] of [[.25, .25], [.75, .25], [.25, .75], [.75, .75], [.5, .5]]) {
      const x = hull.aft + (i + u) * dx, y = -hull.half + (j + v) * dy, b = hull.bottom(x, y);
      if (Number.isFinite(b)) { lo += b; hi += hull.top(x, y); n++; }
    }
    if (n < 2) continue;
    out.push({ x: hull.aft + (i + .5) * dx, y: -hull.half + (j + .5) * dy, area: dx * dy * n / 5, lo: lo / n, hi: hi / n });
  }
  return out;
}

/** Points that can touch the bed: along the keel, the chines, and the motor's skeg. */
function feelersOf(spec: BoatSpec) {
  const { hull } = spec, out: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const x = hull.aft + .02 + (hull.fore - hull.aft - .04) * i / 10;
    for (const s of spec.id === 'pontoon' ? TUBES.map(([at]) => at) : [0, -.6, .6]) {
      const y = spec.id === 'pontoon' ? s : s * hull.half, b = hull.bottom(x, y);
      if (Number.isFinite(b)) out.push(new THREE.Vector3(x, b, y));
    }
  }
  if (spec.engine) out.push(new THREE.Vector3(spec.engine.prop[0] - .05, spec.engine.prop[1] - .2, 0));
  return out;
}

/** Points round the hull at the height of its sides, for meeting walls. */
function fendersOf(spec: BoatSpec) {
  const { hull } = spec, out: THREE.Vector3[] = [], y = spec.id === 'pontoon' ? .5 : .25;
  out.push(new THREE.Vector3(hull.fore - .05, y, 0));
  for (let i = 0; i <= 6; i++) {
    const x = hull.aft + .05 + (hull.fore - hull.aft - .1) * i / 6;
    let half = 0;
    for (let w = hull.half; w > 0; w -= .02) if (Number.isFinite(hull.bottom(x, w)) || spec.id === 'pontoon') { half = spec.id === 'pontoon' ? hull.half : w; break; }
    if (half > .05) { out.push(new THREE.Vector3(x, y, half)); out.push(new THREE.Vector3(x, y, -half)); }
  }
  if (spec.engine) out.push(new THREE.Vector3(spec.engine.prop[0] - .1, .3, 0));
  return out;
}

const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), q1 = new THREE.Quaternion();

export class Boat {
  static KNOT = KNOT;
  spec: BoatSpec;
  /** The middle of the waterline, in the world. */
  readonly position = new THREE.Vector3();
  readonly orientation = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  /** Turning, radians a second about world axes. */
  readonly omega = new THREE.Vector3();
  /** The throttle as the lever stands (-1 full astern … 1 full ahead), the motor's turn (radians, positive to port), and the engine's revolutions. */
  throttle = 0; steer = 0; rpm = 0;
  /** Seconds the lever stays in neutral's detent. */
  private detent = 0;
  /** How far the propeller has turned, for the model. */
  spin = 0;
  /** Each paddle's place in its stroke (0 to 1), and how it is being used: 1 ahead, -1 back, 0 resting; `pry`: the stern's correction or turn at the end of its stroke, -1 to 1. */
  readonly strokes = { stern: 0, bow: 0, ahead: 0, pry: 0, resting: 1, sweep: 0 };
  /** The water's level under the boat, how deep the keel is in it, the share of the hull lifted onto the plane, and how hard the bed was last felt. */
  level = 0; immersed = 0; plane = 0; aground = 0;
  /** What it last hit hard, as a strength (m/s), taken by the caller. */
  private knock = 0;
  /** Spray and wash, for the model: how fast water leaves the bow, and how hard the propeller is churning. */
  spray = 0; churn = 0;
  /** The water's surface at the bow, the middle and the stern, as the model and the wake want them. */
  clock = 0;
  private columns: Column[] = [];
  private feelers: THREE.Vector3[] = [];
  private fenders: THREE.Vector3[] = [];
  private inertia = new THREE.Vector3();
  /** How far forward of the middle the centre of gravity is. */
  cgx = 0;
  /** Upside down or on its beam ends. */
  get capsized() { return v1.set(0, 1, 0).applyQuaternion(this.orientation).y < .3; }
  private readonly force = new THREE.Vector3();
  private readonly torque = new THREE.Vector3();

  constructor(spec: BoatSpec = BOATS[0]) { this.spec = spec; this.fit(); }
  /** Takes another boat's numbers. */
  fit(spec = this.spec) {
    this.spec = spec;
    this.columns = columnsOf(spec); this.feelers = feelersOf(spec); this.fenders = fendersOf(spec);
    // The centre of gravity stands over the centre of the hull's volume under the waterline, so it floats level.
    let volume = 0, moment = 0;
    for (const c of this.columns) { const d = Math.max(0, Math.min(c.hi, 0) - c.lo) * c.area; volume += d; moment += d * c.x; }
    this.cgx = (volume > 0 ? moment / volume : 0) + spec.cgx;
    const [kr, ky, kp] = spec.gyration;
    this.inertia.set(spec.mass * kr * kr, spec.mass * ky * ky, spec.mass * kp * kp);
  }
  forward(out = new THREE.Vector3()) { return out.set(1, 0, 0).applyQuaternion(this.orientation); }
  get heading() { const f = this.forward(v1); return Math.atan2(f.z, f.x); }
  /** Speed through the water along the way it points (m/s), and across it. */
  get surge() { return this.velocity.dot(this.forward(v1)); }
  get pitch() { const f = this.forward(v1); return Math.asin(clamp(f.y, -1, 1)); }
  get roll() { const right = v1.set(0, 0, 1).applyQuaternion(this.orientation); return Math.asin(clamp(-right.y, -1, 1)); }
  /** Floating level and still on the water at a place, pointing along `heading`. */
  place(x: number, z: number, heading: number, level: number) {
    this.position.set(x, level, z);
    this.orientation.setFromAxisAngle(UP, -heading);
    this.velocity.set(0, 0, 0); this.omega.set(0, 0, 0);
    this.throttle = 0; this.steer = 0; this.rpm = this.spec.engine?.idle ?? 0;
    this.strokes.resting = 1; this.strokes.ahead = 0; this.strokes.pry = 0;
    this.level = level; this.aground = 0; this.knock = 0; this.plane = 0;
    this.detent = this.spray = this.churn = this.immersed = 0;
    this.strokes.stern = this.strokes.bow = this.strokes.sweep = 0;
  }
  takeKnock() { const k = this.knock; this.knock = 0; return k; }

  /** World position of a point of the boat. */
  point(local: THREE.Vector3, out: THREE.Vector3) { return out.copy(local).applyQuaternion(this.orientation).add(this.position); }

  /** Pushes at a point (world), adding its moment. */
  private push(force: THREE.Vector3, at: THREE.Vector3) {
    this.force.add(force);
    v4.subVectors(at, this.centre(v3)).cross(force);
    this.torque.add(v4);
  }
  /** The centre of gravity, in the world. */
  centre(out: THREE.Vector3) { return out.set(this.cgx, this.spec.cg, 0).applyQuaternion(this.orientation).add(this.position); }
  /** The velocity of a point of the boat (world). */
  private pointVelocity(at: THREE.Vector3, out: THREE.Vector3) { const r = this.centre(v3); r.subVectors(at, r); return out.copy(this.omega).cross(r).add(this.velocity); }

  update(delta: number, input: BoatInput, world: BoatWorld) {
    delta = Math.min(delta, .1);
    const { spec } = this;
    // The throttle is a lever: W and S move it at the pace a hand does, and it stays where it is left. Going from
    // ahead to astern it stops a moment at neutral, as the gearshift's detent does.
    if (spec.engine) {
      const e = spec.engine, push = clamp(input.throttle, -1, 1);
      this.detent = Math.max(0, this.detent - delta);
      if (push && !this.detent) {
        const next = clamp(this.throttle + push * .6 * delta, -1, 1);
        if (this.throttle !== 0 && Math.sign(next) !== Math.sign(this.throttle)) { this.throttle = 0; this.detent = .45; }
        else this.throttle = next;
      }
      // At speed the helm asks for less lock, as a driver's hands do: full lock at fifty knots would throw everyone out.
      const target = clamp(input.steer, -1, 1) * e.lock * (1 - .55 * smooth(4, spec.top * .85, Math.abs(this.surge))), turnRate = input.steer ? e.rate : e.rate * .8;
      this.steer += clamp(target - this.steer, -turnRate * delta, turnRate * delta);
    }
    const level = world.surface(this.position.x, this.position.z);
    if (Number.isFinite(level)) this.level = level;
    const steps = Math.max(1, Math.ceil(delta / (spec.id === 'canoe' ? 1 / 300 : 1 / 200))), dt = delta / steps;
    for (let i = 0; i < steps; i++) this.step(dt, input, world);
    this.walls(delta, world);
    // The engine's revolutions follow the throttle, held back by the load of the water on the propeller.
    if (spec.engine) {
      const e = spec.engine, open = Math.abs(this.throttle), speed = Math.abs(this.surge), slip = 1 - clamp(speed / spec.top, 0, 1);
      const want = this.immersed > 0 ? e.idle + (e.redline - e.idle) * open * (1 - .22 * slip * open) : e.idle + (e.redline - e.idle) * open;
      this.rpm += (want - this.rpm) * Math.min(1, delta * (want > this.rpm ? 2.2 : 3.2));
      this.spin += this.rpm / 60 * Math.PI * 2 * delta * Math.sign(this.throttle || 1) * (open > .04 ? 1 : 0);

    }
    this.spray = clamp((Math.abs(this.surge) - (spec.engine ? 3 : 1.4)) / (spec.top * .6), 0, 1);
  }

  private step(dt: number, input: BoatInput, world: BoatWorld) {
    const { spec } = this, mass = spec.mass, f = this.force.set(0, -mass * G, 0), t = this.torque.set(0, 0, 0);
    this.clock += dt;
    const fwd = this.forward(new THREE.Vector3()), right = new THREE.Vector3(0, 0, 1).applyQuaternion(this.orientation), up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.orientation);
    const at = new THREE.Vector3(), pv = new THREE.Vector3(), push = new THREE.Vector3(), local = new THREE.Vector3();
    const u = this.velocity.dot(fwd);
    // Planing: how far up onto the plane it is at this speed, and where along the hull its lift acts.
    const plane = spec.planing ? smooth(spec.planing.from, spec.planing.to, Math.abs(u)) * (u > 0 ? 1 : 0) : 0;
    this.plane = plane;
    // ---- Buoyancy and the damping of the rocking, column by column. ----
    let wet = 0, deepest = 0, wetArea = 0;
    const dx = (spec.hull.fore - spec.hull.aft) / spec.stations;
    const lateral = new Map<number, number>();
    for (const c of this.columns) {
      this.point(local.set(c.x, 0, c.y), at);
      const water = this.level + world.swell(at.x, at.z, this.clock);
      // The column's bottom and top in the world, along the boat's own up.
      const a = at.y + up.y * c.lo, b = at.y + up.y * c.hi, bottom = Math.min(a, b), top = Math.max(a, b);
      const depth = clamp(water - bottom, 0, top - bottom);
      if (depth <= 0) continue;
      wet += depth * c.area; wetArea += c.area;
      deepest = Math.max(deepest, water - bottom);
      at.y = bottom + depth / 2;
      push.set(0, RHO * G * c.area * depth, 0);
      // The column's motion up and down is damped by the water it moves.
      this.pointVelocity(at, pv);
      const stop = 2 * spec.damping * Math.sqrt(RHO * G * c.area * mass / this.columns.length) * 1.6;
      push.y -= stop * pv.y;
      this.push(push, at);
      // Broadside resistance, gathered per station (the deepest column of it says how much side is in the water).
      const key = Math.round(c.x / dx * 2);
      lateral.set(key, Math.max(lateral.get(key) ?? 0, depth));
    }
    this.immersed = deepest;
    // ---- The water along and across the hull. ----
    if (wet > 0) {
      const share = clamp(wetArea / Math.max(1e-6, this.columns.reduce((s, c) => s + c.area, 0)) * 1.6, 0, 1);
      // Ahead: friction and wave-making, with the hump of a hull climbing its own bow wave; less of it once on the plane.
      const [hs, hw, hn] = spec.hump, hump = hn * Math.exp(-(((Math.abs(u) - hs) / hw) ** 2)) * (1 - .5 * plane) * Math.min(1, Math.abs(u) / (hs * .4));
      // A hull skidding round a turn loses way to it.
      const swing = Math.abs(this.omega.dot(up)), resist = (spec.drag[0] * Math.abs(u) + spec.drag[1] * u * u + hump + mass * .35 * swing * Math.abs(u)) * Math.sign(u) * share;
      this.centre(at);
      at.addScaledVector(up, -spec.cg);
      push.copy(fwd).multiplyScalar(-resist);
      this.push(push, at);
      // Across: each station's wet side resists being pushed sideways, at that station, so that a swinging stern is held too.
      for (const [key, depth] of lateral) {
        // A motorboat's side force is taken at the height of its centre of gravity: how it leans in a turn is `bank`.
        this.point(local.set(key * dx / 2, spec.engine ? spec.cg : -depth / 3, 0), at);
        this.pointVelocity(at, pv);
        // On the plane less of the side is in the water, but the V of the bottom bites like a keel.
        const v = pv.dot(right), area = Math.max(depth, .12 * plane) * dx * (spec.id === 'pontoon' ? 3 : 1);
        push.copy(right).multiplyScalar(-(spec.lateral[0] * v + spec.lateral[1] * v * Math.abs(v)) * area * 4);
        this.push(push, at);
      }
      // Planing lift: carried by the wet bottom, forward at the hump and aft of the middle on the plane, which is
      // what lifts the bow as it climbs and then lays it down again.
      if (spec.planing && plane > 0) {
        const p = spec.planing, x = this.cgx + p.at[0] + (p.at[1] - p.at[0]) * smooth(0, 1, plane);
        this.point(local.set(x, -.2, 0), at);
        push.copy(up).multiplyScalar(mass * G * p.share * plane * share);
        this.push(push, at);
        if (spec.id === 'runabout') {
          for (let side=-1; side<=1; side+=2) {
            this.point(local.set(.86,-.21,side*.42), at);
            const entry = encounterRate(this,world.swell,at.x,at.z);
            const immersion = this.level + world.swell(at.x,at.z,this.clock) - at.y;
            const contact = smooth(-.09,.075,immersion);
            const change = Math.tanh(entry*.58)*(.28+.72*contact);
            push.set(0,mass*G*.32*plane*share*change,0);
            this.push(push,at);
          }
        }
      }
      // Climbing its own bow wave on the way onto the plane, the bow rises, then lays down again.
      if (spec.planing && u > 0) {
        const p = spec.planing, peak = p.from + (p.to - p.from) * .3, width = (p.to - p.from) * .32;
        t.addScaledVector(right, mass * G * p.rise * Math.exp(-(((u - peak) / width) ** 2)) * share);
      }
      // Leaning into the turn (a V hull) or out of it (tubes), with speed.
      const yaw = this.omega.dot(up);
      t.addScaledVector(fwd, -spec.bank * clamp(u * yaw, -9, 9));
      // A hull on the plane is held upright by the lift under it, which moves to whichever side goes down.
      if (plane > 0) t.addScaledVector(fwd, -this.roll * mass * G * .9 * plane - this.omega.dot(fwd) * mass * .9 * plane);
      // A little rotation is always damped, so it settles.
      t.addScaledVector(this.omega, -mass * .6);
      t.addScaledVector(up, -yaw * mass * (spec.engine ? 1.4 : .6));
    }
    // ---- What drives it. ----
    if (spec.engine) this.motor(input, world, fwd, right, up, u, wet > 0);
    else if (spec.paddles) this.paddle(dt, input, fwd, right, up, u);
    // ---- The bed. ----
    this.aground = 0;
    for (const feeler of this.feelers) {
      this.point(feeler, at);
      const bed = world.bed(at.x, at.z), under = bed - at.y;
      if (!(under > 0)) continue;
      // The bed's slope, from either side: a beach lifts the bow, a steep bank pushes it back.
      const sx = world.bed(at.x + 1, at.z) - world.bed(at.x - 1, at.z), sz = world.bed(at.x, at.z + 1) - world.bed(at.x, at.z - 1);
      const normal = v1.set(-sx / 2, 1, -sz / 2).normalize(), sink = Math.min(under, .5) * normal.y;
      this.pointVelocity(at, pv);
      const closing = pv.dot(normal);
      push.copy(normal).multiplyScalar(mass * (90 * sink) - mass * 6 * Math.min(0, closing) * 1);
      // Friction: the keel ploughs into sand and gravel.
      const slide = pv.addScaledVector(normal, -closing), sliding = slide.length();
      if (sliding > 1e-3) push.addScaledVector(slide, -Math.min(mass * G * .9, mass * 30 * sink + mass * 4) / Math.max(sliding, .4));
      this.push(push, at);
      this.aground = Math.max(this.aground, sink);
    }
    // ---- Moving it. ----
    this.velocity.addScaledVector(f, dt / mass);
    // Angular: in the boat's own axes, where its inertia is a diagonal.
    const inverse = q1.copy(this.orientation).invert();
    const body = v1.copy(t).applyQuaternion(inverse);
    body.set(body.x / this.inertia.x, body.y / this.inertia.y, body.z / this.inertia.z).applyQuaternion(this.orientation);
    this.omega.addScaledVector(body, dt);
    // The centre of gravity moves with the velocity, the boat turns about it.
    const cg = this.centre(new THREE.Vector3());
    const offset = new THREE.Vector3().subVectors(this.position, cg);
    cg.addScaledVector(this.velocity, dt);
    const angle = this.omega.length() * dt;
    if (angle > 1e-9) {
      q1.setFromAxisAngle(v2.copy(this.omega).normalize(), angle);
      this.orientation.premultiply(q1).normalize();
      offset.applyQuaternion(q1);
    }
    this.position.copy(cg).add(offset);
  }

  /** The outboard: its push along the way it is turned, and its leg as a wing in the flow. */
  private motor(input: BoatInput, world: BoatWorld, fwd: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, u: number, wet: boolean) {
    const e = this.spec.engine!, at = new THREE.Vector3(), pv = new THREE.Vector3(), push = new THREE.Vector3();
    this.point(new THREE.Vector3(e.prop[0], e.prop[1], 0), at);
    // The propeller only pushes in the water.
    const water = this.level + world.swell(at.x, at.z, this.clock), depth = water - at.y;
    const bite = wet && depth >= .05 ? clamp(depth / .3, 0, 1) : 0;
    this.churn = Math.abs(this.throttle) > .04 ? Math.abs(this.throttle) * bite : 0;
    if (!bite) return;
    // The way the propeller faces: turned with the motor (to port turns the bow to port, the stern to starboard).
    const dir = new THREE.Vector3(Math.cos(this.steer), 0, Math.sin(this.steer)).applyQuaternion(this.orientation);
    const open = this.throttle, speed = Math.max(0, u * Math.sign(open || 1));
    let thrust = 0;
    if (Math.abs(open) > .04) {
      const power = e.power * Math.abs(open), still = e.still * Math.sqrt(Math.abs(open));
      thrust = Math.min(still, power / Math.max(speed, .5)) * (open > 0 ? 1 : -e.reverse) * bite;
    }
    push.copy(dir).multiplyScalar(thrust);
    this.push(push, at);
    // The leg in the flow: a foil whose chord points along `dir`; water across it pushes it back toward the flow.
    this.pointVelocity(at, pv);
    const normal = v2.copy(dir).cross(up).normalize(), across = pv.dot(normal), along = Math.abs(pv.dot(dir));
    // The propeller's wash over the leg steers too, so the motor turns the boat at a standstill once it is in gear.
    const wash = Math.sqrt(Math.abs(thrust) / (e.still || 1)) * 4;
    const flow = Math.max(along, wash);
    const lift = -e.foil * across * flow * bite * Math.min(1, flow / 1.5) - e.foil * .5 * across * Math.abs(across);
    push.copy(normal).multiplyScalar(lift);
    // Under the propeller's wash at a standstill, the leg turned across it pushes the stern.
    push.addScaledVector(normal, -e.foil * .22 * wash * wash * Math.sin(this.steer) * Math.sign(thrust) * bite * (1 - clamp(along / 4, 0, 1)));
    this.push(push, at);
  }

  /**
   * Two paddlers: the bow paddles on the port side and the stern on the starboard side, in time, stroke by stroke. At the
   * end of each stroke the stern paddler pries the blade off the hull or draws it in (a J-stroke) to hold the course
   * against the bow's push, and turns the canoe with sweeps when asked.
   */
  private paddle(dt: number, input: BoatInput, fwd: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, u: number) {
    const p = this.spec.paddles!, s = this.strokes, at = new THREE.Vector3(), push = new THREE.Vector3();
    const ahead = Math.sign(input.throttle), turning = clamp(input.steer, -1, 1);
    // Strokes go on while a key is held; a paddle out of the water when it is let go comes to rest across the gunwales.
    const going = ahead !== 0 || turning !== 0;
    s.resting += ((going ? 0 : 1) - s.resting) * Math.min(1, dt * (going ? 6 : 1.4));
    if (going || (s.stern % 1) > .02) {
      const rate = input.sprint ? p.sprint : p.cadence;
      s.stern = (s.stern + rate * dt) % 1;
      s.bow = (s.bow + rate * dt) % 1;
    }
    s.ahead += (ahead - s.ahead) * Math.min(1, dt * 4);
    // How hard each paddle pulls at this point of its stroke: the catch, the pull, and the exit with its correction.
    const pull = (phase: number) => phase < .5 ? Math.sin(Math.PI * phase / .5) : 0;
    const strength = p.peak * (input.sprint ? 1.3 : 1) * (1 - s.resting);
    const yaw = this.omega.dot(up);
    // What the stern wants to turn by: the key asks for a turn; let go, it holds the course (the J).
    const want = turning * .55 - yaw;
    s.sweep += (turning - s.sweep) * Math.min(1, dt * 5);
    s.pry = clamp(want * 2.4, -1, 1);
    for (const [which, [x, z]] of [['stern', p.stern], ['bow', p.bow]] as const) {
      const phase = which === 'stern' ? s.stern : s.bow, power = pull(phase) * strength;
      if (power <= 0) continue;
      this.point(new THREE.Vector3(x, -.15, z), at);
      // Ahead or back; sweeping alone with no way on, the paddles turn the canoe where it is.
      const drive = ahead !== 0 ? ahead : 0;
      push.copy(fwd).multiplyScalar(power * drive * (drive < 0 ? .6 : 1));
      this.push(push, at);
    }
    // The stern's steering: a turning moment spread over its stroke and the bow's cross-draws, with a sideways push at the stern.
    const steering = clamp(want, -1, 1) * p.turn * (1 - s.resting) * (.55 + .45 * pull(s.stern)) * (Math.abs(u) > .4 || ahead !== 0 ? 1 : .8);
    this.torque.addScaledVector(up, steering);
  }

  /** Walls, piers and lock gates: pushed back off them along what was struck, with a knock if it was hard. */
  private walls(delta: number, world: BoatWorld) {
    const at = new THREE.Vector3(), pv = new THREE.Vector3(), dir = new THREE.Vector3(), mass = this.spec.mass;
    const gates = world.gates?.() ?? [];
    for (const fender of this.fenders) {
      this.point(fender, at);
      at.y = Math.max(at.y, this.level + .2);
      this.pointVelocity(at, pv);
      pv.y = 0;
      const speed = pv.length();
      // Toward where it is going, and also straight out from its side, so that a boat drifting against a wall rests on it.
      const outward = v1.copy(fender).setY(0).normalize().applyQuaternion(this.orientation).setY(0).normalize();
      for (const way of speed > .05 ? [dir.copy(pv).divideScalar(speed), outward] : [outward]) {
        const reach = .35 + (way === outward ? 0 : speed * delta);
        let hit = world.cast(at, way, reach), normal = hit?.normal.clone().setY(0) ?? null, distance = hit?.distance ?? Infinity;
        for (const g of gates) {
          const d = crossing(at.x, at.z, way.x, way.z, g);
          if (d !== null && d < reach && d < distance) { distance = d; normal = new THREE.Vector3(-(g[3] - g[1]), 0, g[2] - g[0]); }
        }
        if (!normal || distance > reach || normal.lengthSq() < 1e-6) continue;
        normal.normalize();
        if (normal.dot(way) > 0) normal.negate();
        const closing = -pv.dot(normal);
        if (closing > 0) {
          // A boat bounces off a wall a little, and scrapes along it.
          const impulse = closing * mass * 1.2;
          this.velocity.addScaledVector(normal, impulse / mass);
          const along = v2.copy(pv).addScaledVector(normal, closing);
          this.velocity.addScaledVector(along, -.12);
          // The blow turns it about where it struck.
          const arm = v3.subVectors(at, this.position).setY(0);
          this.omega.y += -(arm.x * normal.z - arm.z * normal.x) * closing * .9 / (this.spec.gyration[1] ** 2 + arm.lengthSq());
          if (closing > 1.2) this.knock = Math.max(this.knock, closing);
        }
        // Not inside it: moved out to the fender's margin.
        const inside = reach - distance;
        if (way === outward && inside > 0) this.position.addScaledVector(normal, Math.min(inside, .05));
      }
    }
  }
}

/** How far along a ray (from x, z along dx, dz) it meets a segment, or null. */
function crossing(x: number, z: number, dx: number, dz: number, [ax, az, bx, bz]: number[]) {
  const ex = bx - ax, ez = bz - az, den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((ax - x) * ez - (az - z) * ex) / den, s = ((ax - x) * dz - (az - z) * dx) / den;
  return t >= 0 && s >= 0 && s <= 1 ? t : null;
}
