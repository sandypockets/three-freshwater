import { pedal, steering } from '../shared/touchControls';
import * as THREE from 'three';
import { Boat, BOATS, type BoatInput, type BoatSpec, type BoatWorld } from './boat';
import type { BoatLight, BoatModel } from './boatModel';
import { boatLaunch } from './boatLaunch';
import type { BoatGeometry } from '../water/boatGeometry';
import { retryAsset } from '../shared/download';
import { BOAT_CAMERAS, boatViews, cinematicTrack, seatVibration, type BoatView } from './boatCamera';
import { createBoatSound, type SoundBuilder } from '../audio/boatSound';
import { createWake } from '../wakes/boatWake';
import { createBoatWater } from '../water/boatWater';
import { loadDiveWater, type DiveWater, type Waterway } from '../water/diveWaters';
import { riverHeight } from '../waves/boatSwell';
import { geoToLocal } from '../shared/geo';
import { compass } from '../shared/compass';
import { cutHull } from '../water/surfaces';
import type { Locks } from '../environment/lockage';

export interface BoatingHost {
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  overlay: number;
  waters(): THREE.Mesh[];
  realistic(): boolean;
  selected(kind: number): void;
  switchBoat(kind: number): void;
  geometry(): Promise<BoatGeometry>;
  sound: SoundBuilder;
  preparePasses(objects: THREE.Object3D[], targets: THREE.WebGLRenderTarget[]): Promise<void>;
  prepare(objects: THREE.Object3D[], maps?: THREE.Texture[]): Promise<void>;
  viewChanged(view: BoatView): void;
  container: HTMLElement;
  keys: Set<string>;
  /** Where the tiles stream around: the boat. */
  focus: THREE.Vector3;
  cast: BoatWorld['cast'];
  ground(x: number, z: number): number;
  /** The level of drawn water over a point (searched from `y` + 6 down to `y` - 0.5), or null. */
  waterOver(x: number, y: number, z: number): number | null;
  light(): BoatLight;
  /** The sky's light as the water's foam should take it. */
  daylight(): THREE.Color;
  map(): HTMLCanvasElement | null;
  locks: Locks;
  /** Changes whenever the drawn tiles do, so that what was read from them is read again. */
  revision(): number;
  /** Pixels per metre at one metre from the eye, for the spray's droplets. */
  pixels(): number;
}

/** Where a trip can start: a name, the water it is on, and a place (scene x, z, or longitude and latitude) and heading. */
interface Site { name: string; water: Waterway; at?: [number, number]; geo?: [number, number]; heading?: number }
const SITES: Site[] = [
  { name: 'Ottawa River · below the Ottawa Locks', water: 'river', at: [0, 128], heading: -Math.PI / 2 },
  { name: 'Ottawa River · Alexandra Bridge', water: 'river', at: [-47, 506], heading: 2.75 },
  { name: 'Ottawa River · Hull marina', water: 'river', geo: [-75.7065, 45.4375] },
  { name: 'Ottawa River · Rockcliffe', water: 'river', geo: [-75.6705, 45.4560] },
  { name: 'Ottawa River · Kettle Island', water: 'river', at: [-4780, 735], heading: 2.7 },
  { name: 'Rideau Canal · above the Ottawa Locks', water: 'canal', at: [1, -305] },
  { name: 'Rideau Canal · Pretoria Bridge', water: 'canal', geo: [-75.6857, 45.4097] },
  { name: 'Dow’s Lake', water: 'canal', at: [3004, -1950], heading: -.85 },
  { name: 'Rideau Canal · Hartwells Locks', water: 'canal', geo: [-75.6935, 45.3866] },
  { name: 'Lac Deschênes · Britannia Bay', water: 'deschenes', at: [11557, 3776], heading: -2.2 },
  { name: 'Lac Deschênes · Aylmer', water: 'deschenes', geo: [-75.8435, 45.3945] },
  { name: 'Ottawa River · Alexandra main span', water: 'river', at: [203, 665], heading: Math.PI - .16 },
];
export interface LaunchSpot { name: string; water: Waterway; x: number; z: number; heading: number }

export function launchSpot<T extends { name: string }>(places: T[], which?: number | string) {
  if (typeof which === 'number') return places[which];
  if (which !== undefined) return places.find(place => place.name.toLowerCase().includes(which.toLowerCase()));
}

function sitePosition(site: Site) {
  return site.at ?? geoToLocal(site.geo![0], site.geo![1]);
}

export function launchPreview(which: number | string) {
  const site = launchSpot(SITES, which);
  if (!site) return;
  const [x, z] = sitePosition(site);
  return { x, z, heading: site.heading ?? -Math.PI / 2 };
}

/** How much the swell moves each water: the canal is sheltered, the lake open. */
const SWELL: Record<Waterway | 'other', number> = { canal: .22, river: .78, deschenes: .93, other: .4 };
const KNOT = Boat.KNOT;
/** What each boat's driver is told on setting out. */
const BRIEF: Record<BoatSpec['id'], string> = {
  canoe: 'W paddles ahead (Shift harder), A D steer, S back-paddles',
  runabout: 'W and S move the throttle, which stays where it is left; Space for neutral; A D steer',
  pontoon: 'W and S move the throttle, which stays where it is left; Space for neutral; A D steer',
};

export function createBoating(host: BoatingHost) {
  const { camera } = host, sound = createBoatSound(host.sound);
  let wake: ReturnType<typeof createWake> | undefined;
  let water: ReturnType<typeof createBoatWater> | undefined;
  const chartDepth = (x: number, z: number) => here === 'other' ? 0 : waters[here]?.depth(x,z) ?? 0;
  let kind = 0;
  try { kind = Math.max(0, BOATS.findIndex(entry => entry.id === localStorage.getItem('freshwater-boat'))); } catch { /* storage may be refused */ }
  const boat = new Boat(BOATS[kind]);
  const launchAssets = boatLaunch(host);
  let model: BoatModel | null = null, view: BoatView = 'chase', active = false, clock = 0, spot: LaunchSpot | null = null;
  const waters: Partial<Record<Waterway, DiveWater>> = {};
  let ready: Promise<void> | null = null;
  const load = () => ready ??= Promise.all((['canal', 'river', 'deschenes'] as Waterway[]).map(async id => {
    waters[id] = await retryAsset(() => loadDiveWater(id));
  })).then(() => {}).catch(error => { ready = null; throw error; });
  // ---- The water. ----
  /** Drawn water, read once per 3 m cell until the tiles change. */
  const drawn = new Map<number, number>();
  let drawnRevision = -1, guess = 0;
  const cellOf = (x: number, z: number) => Math.floor(x / 3) * 100003 + Math.floor(z / 3);
  function drawnLevel(x: number, z: number) {
    if (host.revision() !== drawnRevision) { drawn.clear(); drawnRevision = host.revision(); }
    const key = cellOf(x, z);
    let level = drawn.get(key);
    if (level === undefined) { level = host.waterOver(Math.floor(x / 3) * 3 + 1.5, guess - 2, Math.floor(z / 3) * 3 + 1.5) ?? NaN; drawn.set(key, level); }
    return level;
  }
  function waterAt(x: number, z: number): [DiveWater, number] | null {
    for (const id of ['canal', 'deschenes', 'river'] as Waterway[]) { const water = waters[id]; if (!water) continue; const depth = water.depth(x, z); if (depth > .02) return [water, depth]; }
    return null;
  }
  const world: BoatWorld = {
    surface(x, z) {
      const lock = host.locks.levelAt(x, z);
      if (Number.isFinite(lock)) return lock;
      const chart = waterAt(x, z);
      if (chart) return chart[0].surface;
      return drawnLevel(x, z);
    },
    bed(x, z) {
      const floor = host.locks.floorAt(x, z);
      if (Number.isFinite(floor)) return floor;
      const chart = waterAt(x, z);
      if (chart) return chart[0].surface - Math.max(chart[1], .05);
      const level = drawnLevel(x, z);
      if (Number.isFinite(level)) return level - 2.5;
      // Land: the shore stands above the water, however low the ground's lattice has it.
      return Math.max(host.ground(x, z), boat.level + .35);
    },
    swell(x, z, t) {
      const strength = host.locks.chamberAt(x, z) >= 0 ? .03 : SWELL[here];
      return riverHeight(x, z, t, strength);
    },
    cast: host.cast,
    gates: () => host.locks.gates(),
  };
  let here: Waterway | 'other' = 'river';
  /** Which water a place is on. */
  const waterOf = (x: number, z: number): Waterway | 'other' => waterAt(x, z)?.[0].id ?? 'other';
  /** Whether a boat could float at a place, at least `depth` deep. */
  const floats = (x: number, z: number, depth = 1.2) => { const s = world.surface(x, z); return Number.isFinite(s) && s - world.bed(x, z) >= depth; };
  /** Whether nothing solid (a pier, a wall, a bridge's footing) stands within `room` metres of a place on the water. */
  const probe = new THREE.Vector3(), aside = new THREE.Vector3();
  function roomy(x: number, z: number, room: number) {
    if (room <= 0) return true;
    probe.set(x, world.surface(x, z) + .6, z);
    for (let i = 0; i < 12; i++) { aside.set(Math.cos(i / 12 * Math.PI * 2), 0, Math.sin(i / 12 * Math.PI * 2)); if (host.cast(probe, aside, room)) return false; }
    return true;
  }
  /** The nearest place at least `depth` deep with `room` metres clear about it, searching outward ring by ring to `reach` metres. */
  function nearestWater(x: number, z: number, reach = 400, depth = 1.6, room = 0) {
    if (floats(x, z, depth) && roomy(x, z, room)) return [x, z];
    for (let r = 4; r <= reach; r += 4) {
      const n = Math.max(8, Math.round(r * .8));
      for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (floats(px, pz, depth) && roomy(px, pz, room)) return [px, pz]; }
    }
    return null;
  }
  /** The way with the most open water ahead of a place. */
  function openWay(x: number, z: number) {
    let best = 0, way = 0;
    for (let i = 0; i < 24; i++) {
      const a = i / 24 * Math.PI * 2;
      let run = 0;
      for (let d = 6; d <= 300; d += 6) { if (!floats(x + Math.cos(a) * d, z + Math.sin(a) * d, 1)) break; run = d; }
      if (run > best) { best = run; way = a; }
    }
    return way;
  }
  let spots: LaunchSpot[] = [];
  let surveying: Promise<void> | undefined;
  async function survey() {
    const result: LaunchSpot[] = [];
    let deadline = performance.now() + 5;
    for (const site of SITES) {
      if (performance.now() >= deadline) {
        await new Promise(resolve => setTimeout(resolve, 0));
        deadline = performance.now() + 5;
      }
      const water = waters[site.water];
      if (!water) continue;
      const [x0, z0] = sitePosition(site);
      guess = water.surface;
      const found = nearestWater(x0, z0, 350, site.water === 'canal' ? 1.4 : 1.8, site.water === 'canal' ? 0 : 8);
      if (!found) continue;
      const heading = site.heading ?? openWay(found[0], found[1]);
      result.push({ name: site.name, water: site.water, x: found[0], z: found[1], heading });
    }
    spots = result;
  }

  // ---- The readouts. ----
  const hud = document.createElement('div');
  hud.className = 'freshwater-boat';
  hud.hidden = true;
  hud.innerHTML = ['speed|kn', 'kmh|km/h', 'heading|hdg', 'depth|m under keel', 'power|rpm', 'trim|°'].map(item => { const [name, unit] = item.split('|'); return `<div><b class="freshwater-boat-${name}">0</b><span>${unit}</span></div>`; }).join('') + '<small></small>';
  host.container.append(hud);
  const text = (name: string) => hud.querySelector<HTMLElement>(`.freshwater-boat-${name}`)!;
  const readings = { speed: text('speed'), kmh: text('kmh'), heading: text('heading'), depth: text('depth'), power: text('power'), trim: text('trim') }, noteText = hud.querySelector<HTMLElement>('small')!;
  const units = { power: readings.power.nextElementSibling as HTMLElement };
  const shown: Record<string, string> = {};
  const show = (name: keyof typeof readings, value: string) => { if (shown[name] !== value) { shown[name] = value; readings[name].textContent = value; } };
  const presses = new Map<string, number>(), held = new Set<string>();
  function tapped(key: string) {
    const down = host.keys.has(key), fresh = down && !held.has(key), count = presses.get(key) ?? 0;
    if (down) held.add(key); else held.delete(key);
    if (count > 1) presses.set(key, count - 1); else presses.delete(key);
    return count > 0 || fresh;
  }
  let said = 0, stuck = 0, capsized = 0;
  const brief = () => host.container.classList.contains('has-touch')
    ? boat.spec.id === 'canoe' ? 'Hold Ahead to paddle and Sprint for extra speed' : 'The throttle stays set. Tap Neutral to release it.'
    : BRIEF[BOATS[kind].id];
  const describe = () => { noteText.textContent = `${view === 'helm' && boat.spec.id === 'canoe' ? 'Stern seat' : BOAT_CAMERAS[view]} view · ${host.container.classList.contains('has-touch') ? 'Drag to look around' : 'C changes it'}`; hud.classList.toggle('is-seated', view === 'helm'); };
  const say = (words: string, seconds = 5) => { noteText.textContent = words; said = clock + seconds; };

  // ---- The camera. ----
  const follow = { heading: 0, fov: 60, shake: 0 }, rest = { fov: camera.fov, up: camera.up.clone() };
  const gaze = { yaw: 0, pitch: 0, zoom: 0, helmZoom: 0, round: 0, over: 0, idle: 9 };
  let lastView: BoatView | undefined;
  const eye = new THREE.Vector3(), look = new THREE.Vector3(), fwd = new THREE.Vector3(), way = new THREE.Vector3(), up = new THREE.Vector3();
  const seated = new THREE.Quaternion(), nod = new THREE.Quaternion(), roll = new THREE.Quaternion(), turnQ = new THREE.Quaternion(), rideQ = new THREE.Quaternion(), inverse = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0), PITCH = new THREE.Vector3(1, 0, 0), ROLL = new THREE.Vector3(0, 0, -1), felt = new THREE.Vector3();
  /** The driver's head on its neck: where it has swung to from the seat, how fast, what the body last felt. */
  const head = { offset: new THREE.Vector3(), speed: new THREE.Vector3(), last: new THREE.Vector3(), felt: new THREE.Vector3(), into: 0, enginePhase: 0 };
  /** Back and up from the boat for the chase camera, by its size. */
  const chase = () => boat.spec.id === 'canoe' ? [6.4, 1.65] : boat.spec.id === 'runabout' ? [8.2, 1.85] : [10.2, 2.6];
  const orbitTest = new THREE.Vector3();
  const orbitOffsets = [.40,-.40,.81,-.81,1.27,-1.27,1.81,-1.81,2.36,-2.36];
  let clearanceAngle = 0, shotTime = 0, shotRoom = Infinity;
  function resetHead() {
    head.offset.set(0,0,0);
    head.speed.set(0,0,0);
    head.last.copy(boat.velocity);
    head.felt.set(0,0,0);
    head.into = 0;
  }
  function changeView(next: BoatView) {
    if (view === next) return;
    if (next === 'helm') resetHead();
    if (next === 'cinematic' || view === 'cinematic') {
      gaze.round = gaze.over = gaze.zoom = 0;
      follow.heading = boat.heading;
    }
    shotTime = 0; shotRoom = Infinity; clearanceAngle = 0;
    view = next;
    host.viewChanged(view);
    describe();
  }
  function traceOrbit(angle: number, radius: number, height: number, result: THREE.Vector3) {
    result.set(look.x + radius*Math.cos(angle),height,look.z + radius*Math.sin(angle));
    way.subVectors(result,look);
    const reach = way.length(), obstacle = host.cast(look,way.normalize(),reach+.35);
    const room = obstacle ? Math.min(reach,Math.max(1.2,obstacle.distance-.35)) : reach;
    result.copy(look).addScaledVector(way,room);
    return room;
  }
  function trackFromSide(angle: number, radius: number, height: number, delta: number) {
    if (boat.spec.id !== 'runabout') { traceOrbit(angle,radius,height,eye); return; }
    const returning = THREE.MathUtils.damp(clearanceAngle,0,2.4,delta);
    const wanted = Math.abs(returning) < .003 ? 0 : returning;
    let room = traceOrbit(angle+wanted,radius,height,eye);
    const minimum = radius*.70;
    if (room >= minimum) { clearanceAngle = wanted; return; }
    if (clearanceAngle && traceOrbit(angle+clearanceAngle,radius,height,orbitTest) >= minimum) {
      eye.copy(orbitTest); return;
    }
    const sign = Math.sign(clearanceAngle) || 1;
    clearanceAngle = wanted;
    for (const step of orbitOffsets) {
      const offset = sign*step, available = traceOrbit(angle+offset,radius,height,orbitTest);
      if (available > room) { clearanceAngle = offset; room = available; eye.copy(orbitTest); }
      if (room >= minimum) break;
    }
  }
  function aim(delta: number, snap = false) {
    const pace = Math.hypot(boat.velocity.x, boat.velocity.z), knock = boat.takeKnock();
    const cut = snap || lastView !== view;
    lastView = view;
    let targetFov: number;
    follow.shake = Math.max(follow.shake * Math.exp(-delta * 6), Math.min(1, knock / 3));
    if (knock > 1.2) sound.knock(knock / 3);
    boat.forward(fwd);
    if (view === 'chase' || view === 'above') {
      const wanted = pace > 1.5 && boat.surge > 0 ? Math.atan2(boat.velocity.z, boat.velocity.x) : Math.atan2(fwd.z, fwd.x), turn = Math.atan2(Math.sin(wanted - follow.heading), Math.cos(wanted - follow.heading));
      follow.heading += cut ? turn : turn * Math.min(1, delta * 2.4);
      const [back0, lift0] = chase(), back = back0 * Math.max(1, .96 / camera.aspect) + pace * .045 + gaze.zoom * 8, lift = lift0 + .55 + pace * .032;
      gaze.idle += delta;
      if (gaze.idle > 2.5 || snap) { const ease = snap ? 0 : Math.exp(-delta * 2.2); gaze.round *= ease; gaze.over *= ease; if (Math.abs(gaze.round) + Math.abs(gaze.over) < 1e-3) gaze.round = gaze.over = 0; }
      const heading = follow.heading + gaze.round + (view === 'chase' ? .61 : 0), rise = Math.max(-.05, Math.min(1.35, Math.atan2(lift, back) + gaze.over)), far = Math.hypot(back, lift);
      if (view === 'above') eye.set(boat.position.x - Math.cos(heading) * 6, boat.position.y + 55 + pace * 1.5, boat.position.z - Math.sin(heading) * 6);
      else eye.set(boat.position.x - Math.cos(heading) * Math.cos(rise) * far, boat.position.y + Math.sin(rise) * far, boat.position.z - Math.sin(heading) * Math.cos(rise) * far);
      // Never under the water nor through a wall or a bridge.
      const from = look.copy(boat.position).setY(boat.position.y + 1.2);
      way.subVectors(eye, from);
      const reach = way.length(), hit = host.cast(from, way.normalize(), reach + .4);
      if (hit && hit.distance < reach + .4) eye.copy(from).addScaledVector(way, Math.max(1.5, hit.distance - .4));
      eye.y = Math.max(eye.y, boat.level + .6, host.ground(eye.x, eye.z) + .5);
      look.set(boat.position.x + Math.cos(follow.heading) * (view === 'above' ? 0 : 1.0), boat.position.y + (view === 'above' ? 0 : .9), boat.position.z + Math.sin(follow.heading) * (view === 'above' ? 0 : 1.0));
      if (gaze.round || gaze.over) look.copy(boat.position).setY(boat.position.y + 1);
      if (follow.shake) { const jolt = follow.shake * .12; eye.x += (Math.random() - .5) * jolt; eye.y += (Math.random() - .5) * jolt; eye.z += (Math.random() - .5) * jolt; }
      camera.position.copy(eye); camera.up.set(0, 1, 0); camera.lookAt(look);
      targetFov = 48 + Math.min(6, pace * .22);
    } else if (view === 'cinematic') {
      shotTime += delta;
      const turn = boat.heading - follow.heading;
      follow.heading += Math.atan2(Math.sin(turn),Math.cos(turn)) * (1-Math.exp(-delta*2.1));
      const shot = cinematicTrack(shotTime,boat.spec.length,pace);
      const distance = shot.distance * Math.max(1,1.15/camera.aspect) * Math.exp(gaze.zoom*.48);
      look.copy(boat.position).setY(boat.position.y + .7);
      const height = boat.level + shot.height + distance*Math.sin(gaze.over);
      const room = traceOrbit(follow.heading+shot.bearing+gaze.round,distance,height,eye);
      shotRoom = THREE.MathUtils.damp(Math.min(shotRoom,room),room,2.5,delta);
      eye.copy(look).addScaledVector(way,shotRoom);
      eye.y = Math.max(eye.y,boat.level+.65,host.ground(eye.x,eye.z)+.5);
      look.x -= Math.cos(follow.heading)*shot.lookAft;
      look.z -= Math.sin(follow.heading)*shot.lookAft;
      camera.position.copy(eye); camera.up.copy(UP); camera.lookAt(look);
      targetFov = 42;
    } else if (view === 'side' || view === 'front') {
      const size = boat.spec.length, wide = Math.max(1, 1.18 / camera.aspect);
      const angle = boat.heading + (view === 'side' ? Math.PI / 2 : -.76) + gaze.round;
      const radius = (view === 'side' ? size * 1.28 : size * 1.48) * wide * Math.exp(gaze.zoom*.48);
      look.copy(boat.position).setY(boat.position.y + .46);
      if (snap) clearanceAngle = 0;
      const height = boat.level + (view === 'front' ? 1.75 : 1.15) + radius * Math.sin(gaze.over);
      trackFromSide(angle,radius,height,delta);
      eye.y = Math.max(eye.y,boat.level+.55,host.ground(eye.x,eye.z)+.45);
      camera.position.copy(eye); camera.up.set(0,1,0); camera.lookAt(look);
      targetFov = 43;
    } else {
      // From the seat: the eyes ride with the hull, turned by the mouse about the neck, and the head is a mass on a
      // sprung, damped neck: it lags as the boat surges, is thrown aside in a turn, drops as the bow falls off a
      // wave, and buzzes with the engine.
      const g = Math.min(.05, Math.max(delta, 1e-4));
      if (snap) resetHead();
      felt.subVectors(boat.velocity, head.last).divideScalar(g);
      head.last.copy(boat.velocity);
      // What the body feels, in the boat's axes, a little smoothed (the seat's cushion and the spine take the edge off).
      inverse.copy(boat.orientation).invert();
      felt.applyQuaternion(inverse);
      head.felt.lerp(felt, 1 - Math.exp(-g * 14));
      const k = 90, c = 13;
      for (const axis of ['x', 'y', 'z'] as const) {
        const force = -k * head.offset[axis] - c * head.speed[axis] - head.felt[axis] * (axis === 'y' ? .55 : 1);
        head.speed[axis] += force * g;
        head.offset[axis] = Math.max(-.09, Math.min(.09, head.offset[axis] + head.speed[axis] * g));
      }
      eye.copy(model?.eye ?? UP);
      eye.x += .08 * (Math.cos(gaze.yaw) - 1) + head.offset.x; eye.z += .08 * Math.sin(gaze.yaw) + head.offset.z; eye.y += head.offset.y;
      // The engine's buzz through the seat, and the knocks of the hull meeting a wave or a wall.
      if (boat.spec.engine) {
        const hz = boat.rpm / 60, buzz = (boat.rpm / boat.spec.engine.redline) ** 2 * .0011;
        head.enginePhase += delta * hz * 2 * Math.PI;
        eye.y += seatVibration(head.enginePhase * .5, hz * .5, delta) * buzz;
        eye.z += seatVibration(head.enginePhase * .37 + 1, hz * .37, delta) * buzz * .6;
      }
      if (follow.shake) { eye.y += (Math.random() - .5) * follow.shake * .05; eye.z += (Math.random() - .5) * follow.shake * .02; }
      camera.position.copy(eye.applyQuaternion(boat.orientation).add(boat.position));
      // A little of the hull's pitch and roll is taken out, as a head held level takes it; more when the hull's motion
      // is quick, as the inner ear steadies the eyes.
      const level = turnQ.setFromAxisAngle(UP, -Math.atan2(fwd.z, fwd.x));
      const ride = rideQ.copy(level).slerp(boat.orientation, .5);
      // The eyes go where the boat is turning, a little ahead of the bow.
      const into = Math.max(-.16, Math.min(.16, boat.omega.y * .35));
      head.into += (into - head.into) * (1 - Math.exp(-g * 3));
      // The head tips with the lateral push and nods with the surge.
      const tilt = -head.offset.z * 1.6, dip = head.offset.x * .9;
      const restPitch = boat.spec.id === 'runabout' ? -.085 : -.13;
      seated.setFromAxisAngle(UP, -Math.PI / 2 - gaze.yaw + head.into).multiply(nod.setFromAxisAngle(PITCH, restPitch + gaze.pitch + dip)).multiply(roll.setFromAxisAngle(ROLL, tilt));
      camera.quaternion.copy(ride).multiply(seated);
      camera.up.set(0, 1, 0).applyQuaternion(ride);
      targetFov = 70 * Math.exp(-gaze.helmZoom);
    }
    const rate = view === 'helm' ? 8 : view === 'cinematic' ? 4 : 3;
    follow.fov = cut ? targetFov : THREE.MathUtils.damp(follow.fov, targetFov, rate, delta);
    if (Math.abs(camera.fov - follow.fov) > .0001) { camera.fov = follow.fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
    host.focus.copy(boat.position);
  }

  function showBoat() {
    if (!model?.authored) throw Error('Boat is not ready');
    if (!model.group.parent) host.scene.add(model.group);
    model.group.visible = true;
  }
  /** Sets the boat down at a place, still, pointing along `heading`. */
  function launch(x: number, z: number, heading: number) {
    guess = world.surface(x, z);
    if (!Number.isFinite(guess)) guess = waterAt(x, z)?.[0].surface ?? 0;
    here = waterOf(x, z);
    boat.place(x, z, heading, Number.isFinite(world.surface(x, z)) ? world.surface(x, z) : guess);
    wake?.clear(); water?.stop();
    follow.heading = heading;
    shotTime = 0; shotRoom = Infinity;
    stuck = capsized = 0;
  }

  return {
    press(key: string) { if (active && ['c', 'v', 'n', 'r', ' '].includes(key)) presses.set(key, (presses.get(key) ?? 0) + 1); },
    get active() { return active; },
    get view() { return view; },
    boat,
    get spots() { return spots; },
    get chosen() { return spot ? spots.indexOf(spot) : -1; },
    get kind() { return kind; },
    /** Near plane the view wants: the helm is at arm's length; from behind nothing is nearer than the boat. */
    get near() { return view === 'helm' ? .06 : .25; },
    /** Two places it is about to be, for the tiles to be fetched around. */
    leads(points: THREE.Vector3[]) {
      const pace = Math.hypot(boat.velocity.x, boat.velocity.z), dx = pace > 1 ? boat.velocity.x / pace : Math.cos(boat.heading), dz = pace > 1 ? boat.velocity.z / pace : Math.sin(boat.heading);
      [Math.min(380, 90 + pace * 8), Math.min(760, 180 + pace * 16)].forEach((far, i) => points[i].set(boat.position.x + dx * far, boat.position.y, boat.position.z + dz * far));
      return points;
    },
    async prepare(next: number, valid: () => boolean) {
      const [, assets] = await Promise.all([
        load().then(() => surveying ??= survey().catch(error => { surveying = undefined; throw error; })),
        launchAssets.prepare(next, valid), sound.prime(BOATS[next]),
      ]);
      if (!assets || !valid()) return;
      if (model && model !== assets.model) {
        model.group.visible = false;
        model.shadow?.release();
      }
      model = assets.model;
      wake = assets.wake;
      water = assets.water;
      if (next === kind) return;
      kind = next;
      boat.fit(BOATS[kind]);
      host.selected(kind);
      try { localStorage.setItem('freshwater-boat', BOATS[kind].id); } catch {}
    },
    switchHere() {
      const { x, z } = boat.position;
      showBoat();
      launch(x, z, boat.heading);
      say(`${BOATS[kind].name} · ${brief()}`, 7);
      aim(0, true);
    },
    /**
     * Begins a trip: from the launch spot named (its place on the list, or a word of its name), from the water at
     * (x, z) if there is some within a few hundred metres, or from the spot nearest it.
     */
    start(x: number, z: number, which?: number | string) {
      const list = spots;
      let at = launchSpot(list, which);
      let place: [number, number] | null = null, heading = 0;
      if (!at && which === undefined) {
        guess = waterAt(x, z)?.[0].surface ?? guess;
        const found = nearestWater(x, z, 260, 1.4, 4);
        if (found) { place = [found[0], found[1]]; heading = openWay(found[0], found[1]); }
      }
      if (!at && !place) for (const entry of list) if (!at || Math.hypot(entry.x - x, entry.z - z) < Math.hypot(at.x - x, at.z - z)) at = entry;
      if (at) { spot = at; place = [at.x, at.z]; heading = at.heading; }
      else spot = null;
      if (!place) return false;
      if (!wake) return false;
      showBoat();
      host.locks.engage(true);
      launch(place[0], place[1], heading);
      if (!active) { rest.fov = camera.fov; rest.up.copy(camera.up); }
      gaze.yaw = gaze.pitch = gaze.zoom = gaze.helmZoom = gaze.round = gaze.over = 0; gaze.idle = 9;
      presses.clear(); held.clear(); for (const key of host.keys) held.add(key);
      active = true; hud.hidden = false; wake.visible = true;
      sound.start();
      describe();
      say(`${BOATS[kind].name}${spot ? ` · ${spot.name}` : ''} · ${brief()}`, 9);
      aim(0, true);
      return true;
    },
    stop() {
      launchAssets.release();
      water = undefined;
      if (!active) { sound.stop(); return; }
      active = false; hud.hidden = true; if (wake) { wake.visible = false; wake.clear(); }
      if (model) model.group.visible = false;
      model?.shadow?.release();
      cutHull(null);
      host.locks.engage(false);
      camera.fov = rest.fov; camera.up.copy(rest.up); camera.updateProjectionMatrix();
      sound.honk(false); sound.stop();
    },
    setView: changeView,
    look(dx: number, dy: number) {
      if (view === 'helm') { gaze.yaw = Math.max(-2.9, Math.min(2.9, gaze.yaw + dx * .0036)); gaze.pitch = Math.max(-1.1, Math.min(1.2, gaze.pitch - dy * .0036)); }
      else { gaze.round += dx * .005; gaze.over = Math.max(-.6, Math.min(1.2, gaze.over + dy * .004)); gaze.idle = 0; }
    },
    zoom(by: number) {
      if (view === 'helm') gaze.helmZoom = Math.max(-.12, Math.min(.9, gaze.helmZoom - by * .0012));
      else gaze.zoom = Math.max(-.4, Math.min(2.5, gaze.zoom + by * .002));
    },
    centre() { gaze.yaw = gaze.pitch = gaze.zoom = gaze.helmZoom = gaze.round = gaze.over = 0; },
    gaze(yaw: number, pitch: number, zoom = 0) {
      gaze.yaw = gaze.round = yaw * Math.PI / 180;
      gaze.pitch = pitch * Math.PI / 180;
      gaze.over = -gaze.pitch;
      if (view === 'helm') gaze.helmZoom = zoom;
      else gaze.zoom = zoom;
      gaze.idle = 0;
    },
    /** Sets the boat down on the water nearest a place (a click on the map). */
    go(x: number, z: number) {
      guess = waterAt(x, z)?.[0].surface ?? boat.level;
      const found = nearestWater(x, z, 500, 1.2, 3);
      if (!found) { say('No water there to put the boat on', 3); return false; }
      launch(found[0], found[1], openWay(found[0], found[1]));
      spot = null;
      aim(0, true);
      return true;
    },
    update(delta: number) {
      if (!active || !model) return;
      clock += delta;
      const keys = host.keys, has = (...names: string[]) => names.some(name => keys.has(name));
      if (tapped('c')) { changeView(boatViews[(boatViews.indexOf(view) + 1) % boatViews.length]); said = 0; }
      if (tapped('v')) say(sound.toggle() ? 'Sound on' : 'Sound off', 2);
      if (tapped('n')) { host.switchBoat((kind + 1) % BOATS.length); return; }
      if (tapped('r')) {
        // Back to open water nearby, or to where the trip began.
        guess = boat.level;
        const found = nearestWater(boat.position.x, boat.position.z, 160, 2.2);
        if (found && Math.hypot(found[0] - boat.position.x, found[1] - boat.position.z) > 3) { launch(found[0], found[1], openWay(found[0], found[1])); say('Back in open water', 3); }
        else if (spot) { launch(spot.x, spot.z, spot.heading); say(`Back at ${spot.name}`, 3); }
        aim(0, true);
      }
      sound.honk(has('h') && !!boat.spec.engine);
      const input: BoatInput = {
        throttle: (pedal(keys, 'w')) - (pedal(keys, 's')),
        steer: -steering(keys),
        sprint: has('shift'),
      };
      // Space pulls a motorboat's lever back to neutral at once.
      if ((tapped(' ') || has(' ')) && boat.spec.engine) { boat.throttle = 0; input.throttle = 0; }
      guess = boat.level;
      here = waterOf(boat.position.x, boat.position.z);
      boat.update(delta, input, world);
      // The lockmaster: the gates, the chambers, and the lines that hold a boat still while its chamber is worked.
      boat.forward(fwd);
      const outline = model.outline, pts = outline.filter((_, i) => i % 2 === 0).map(p => boat.point(new THREE.Vector3(p.x, 0, p.y), new THREE.Vector3()));
      host.locks.update(delta, { x: boat.position.x, z: boat.position.z, forwardX: fwd.x, forwardZ: fwd.z, speed: boat.surge, outline: pts });
      if (host.locks.holding) {
        const ease = Math.exp(-delta * 1.4);
        boat.velocity.x *= ease; boat.velocity.z *= ease; boat.omega.y *= Math.exp(-delta * 2);
      }
      // Overturned: the crew right it where it lies.
      capsized = boat.capsized ? capsized + delta : 0;
      if (capsized > 1.2) { launch(boat.position.x, boat.position.z, boat.heading); say('Capsized · righted again', 4); }
      // Hard aground with the power on and going nowhere.
      const pushing = input.throttle !== 0;
      stuck = boat.aground > .02 && pushing && Math.abs(boat.surge) < .3 ? stuck + delta : 0;
      if (stuck > 2.5 && clock > said) say(host.container.classList.contains('has-touch') ? 'Aground · Tap Reset for open water' : 'Aground · R puts you back in open water', 4);
      const status = host.locks.status;
      if (status) { if (noteText.textContent !== status) noteText.textContent = status; said = clock + .5; }
      else if (said && clock > said) { said = 0; describe(); }
      model.update(boat, host.light(), view, delta);
      const surface = world.surface(boat.position.x, boat.position.z);
      wake?.update(boat, model, delta, host.daylight(), host.pixels(), Number.isFinite(surface), host.locks.near ? host.locks.levelAt : undefined, host.realistic() ? world.swell : undefined,host.light().sun);
      aim(delta);
      sound.update(boat, view === 'helm', delta);
      // The readouts.
      const speed = Math.abs(boat.surge);
      show('speed', (speed / KNOT).toFixed(speed / KNOT < 10 ? 1 : 0));
      show('kmh', String(Math.round(speed * 3.6)));
      show('heading', String(Math.round(compass(fwd.x, fwd.z)) % 360 || 360).padStart(3, '0'));
      const under = surface - world.bed(boat.position.x, boat.position.z) - Math.max(0, boat.immersed);
      show('depth', Number.isFinite(under) ? Math.max(0, under).toFixed(1) : '—');
      if (boat.spec.engine) { show('power', String(Math.round(boat.rpm / 50) * 50)); units.power.textContent = boat.throttle < -.01 ? `rpm · ${Math.round(-boat.throttle * 100)}% astern` : boat.throttle < .01 ? 'rpm · neutral' : `rpm · ${Math.round(boat.throttle * 100)}%`; }
      else { show('power', boat.strokes.resting > .5 ? '0' : String(Math.round((input.sprint ? BOATS[0].paddles!.sprint : BOATS[0].paddles!.cadence) * 60))); units.power.textContent = 'strokes/min'; }
      show('trim', (boat.pitch * 180 / Math.PI).toFixed(1));
      hud.classList.toggle('is-shallow', Number.isFinite(under) && under < .6);
    },
    get reflectionDue() { return active && host.realistic() && !!water?.reflectionDue(camera, boat.clock); },
    prepareWater(renderer: THREE.WebGLRenderer, scale: number) {
      if (!active || !wake) return;
      model?.shadow?.render(renderer, host.light().sun);
      const on = host.realistic();
      const chamber = Number.isFinite(host.locks.levelAt(boat.position.x, boat.position.z));
      water?.prepare(renderer,camera,boat,chamber ? .03 : SWELL[here],chamber || here === 'other' ? undefined : chartDepth,host.revision(),host.waters,on,scale);
    },
    get state() {
      const f = boat.forward(new THREE.Vector3());
      return {
        active, view, boat: BOATS[kind].id, sceneHeading: +boat.heading.toFixed(4), position: boat.position.toArray().map(v => +v.toFixed(3)), knots: +(boat.surge / KNOT).toFixed(2), heading: +compass(f.x, f.z).toFixed(1),
        pitch: +(boat.pitch * 180 / Math.PI).toFixed(2), roll: +(boat.roll * 180 / Math.PI).toFixed(2), level: +boat.level.toFixed(3), immersed: +boat.immersed.toFixed(3), plane: +boat.plane.toFixed(2), aground: +boat.aground.toFixed(3),
        rpm: Math.round(boat.rpm), throttle: +boat.throttle.toFixed(2), steer: +boat.steer.toFixed(3), water: here, spot: spot?.name ?? null, note: noteText.textContent, authored: model?.authored ?? false,
        locks: host.locks.state,
      };
    },
  };
}
export type Boating = ReturnType<typeof createBoating>;
