import { ICE, LEVEL } from './canalLevels';
import { MeshBuilder, type GeneratedSlot } from '../shared/generate';
import type { Slot } from '../shared/types';

import { sub, cross, unit, lerp3, offset, type P3 } from './bridgeVectors';
import { rolledChannel, laceStrap, rivetedPlate, lateralGusset, connectionAngle, spliceCover, weldBead } from './bridgeSteelwork';
/** x, z, the roadway's height, the ground under the line (null off the tiles), the water's level there (null where dry), and the decks across it: [from, to, kind], metres to the right of the line. */
export type BridgeStation = [number, number, number, number | null, number | null, [number, number, string][]];
/** `skew`: a bridge over the canal crosses it at an angle, and its supports stand along the canal's walls: how far a support's line runs along the bridge for every metre across it. */
export interface BridgeRecord { id: string; name: string; step: number; line: [number, number][]; stations: BridgeStation[]; skew?: number; /** Where the skateway's route passes under: metres along the line, and the point. */ lane?: number; cross?: [number, number] }

const rgb = (hex: string): P3 => { const value = parseInt(hex.slice(1), 16), part = (c: number) => (c / 255) ** 2.2; return [part(value >> 16), part(value >> 8 & 255), part(value & 255)]; };
const WHITE: P3 = [1, 1, 1];
/** The slab's depth below the running surface. */
const SLAB = 1.1;

/** A point of the line at a distance along it: where, which way, how high, and how wide the decks are there. */
interface Frame { s: number; x: number; z: number; y: number; tx: number; tz: number; nx: number; nz: number; bed: number; foundation: number; water: number | null; lo: number; hi: number; deck: boolean }

export function bridgeFrames(record: BridgeRecord, bedAt?: (x: number, z: number) => number | null): Frame[] {
  const st = record.stations, step = record.step;
  let lastLo = 0, lastHi = 0;
  const widths = st.map(s => s[5].length ? [Math.min(...s[5].map(i => i[0])), Math.max(...s[5].map(i => i[1]))] : null);
  for (let i = 0; i < widths.length; i++) if (widths[i]) { [lastLo, lastHi] = widths[i]!; break; }
  return st.map((s, i) => {
    const a = st[Math.max(0, i - 1)], b = st[Math.min(st.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    const w = widths[i];
    if (w) [lastLo, lastHi] = w;
    let foundation = s[3] ?? s[2] - 1;
    if (bedAt) for (const offset of [lastLo, (lastLo + lastHi) / 2, lastHi]) {
      const bed = bedAt(s[0] - dz / l * offset, s[1] + dx / l * offset);
      if (bed !== null) foundation = Math.min(foundation, bed);
    }
    return { foundation, s: i * step, x: s[0], z: s[1], y: s[2], tx: dx / l, tz: dz / l, nx: -dz / l, nz: dx / l, bed: s[3] ?? s[2] - 1, water: s[4], lo: lastLo, hi: lastHi, deck: !!w };
  });
}

class Line {
  readonly length: number;
  constructor(readonly record: BridgeRecord, readonly frames: Frame[]) {
    this.length = (frames.length - 1) * record.step;
  }
  at(s: number): Frame {
    const step = this.record.step, f = Math.max(0, Math.min(this.frames.length - 1.0001, s / step)), i = Math.floor(f), t = f - i, a = this.frames[i], b = this.frames[i + 1];
    const mix = (p: number, q: number) => p + (q - p) * t, tx = mix(a.tx, b.tx), tz = mix(a.tz, b.tz), l = Math.hypot(tx, tz) || 1;
    return { foundation: mix(a.foundation, b.foundation), s, x: mix(a.x, b.x), z: mix(a.z, b.z), y: mix(a.y, b.y), tx: tx / l, tz: tz / l, nx: -tz / l, nz: tx / l, bed: mix(a.bed, b.bed), water: t < .5 ? a.water : b.water, lo: mix(a.lo, b.lo), hi: mix(a.hi, b.hi), deck: a.deck || b.deck };
  }
  /** The decks across the line at the station nearest a distance along it, left to right. */
  decks(s: number) { return this.record.stations[Math.max(0, Math.min(this.frames.length - 1, Math.round(s / this.record.step)))][5].slice().sort((a, b) => a[0] - b[0]); }
  /** Stretches where the deck stands clear of the ground, [from, to] in metres along the line. */
  aloft(clear = 2.5): [number, number][] {
    const runs: [number, number][] = [];
    let start = -1;
    this.frames.forEach((f, i) => {
      const up = f.deck && f.y - f.bed > clear;
      if (up && start < 0) start = f.s;
      if ((!up || i === this.frames.length - 1) && start >= 0) { runs.push([start, up ? f.s : f.s - this.record.step]); start = -1; }
    });
    // Short gaps (a pier's footing read as ground) are closed and short stretches dropped.
    const merged: [number, number][] = [];
    for (const run of runs) { const last = merged[merged.length - 1]; if (last && run[0] - last[1] < 12) last[1] = run[1]; else merged.push([...run]); }
    return merged.filter(([a, b]) => b - a > 8);
  }
}

/** A point `across` metres to the right of the line and `lift` above the roadway. */
const pt = (f: Frame, across: number, lift: number): P3 => [f.x + f.nx * across, f.y + lift, f.z + f.nz * across];
/** A point in a frame's own terms: `along` the line, `across` it, at an absolute height. */
const local = (f: Frame, along: number, across: number, y: number): P3 => [f.x + f.tx * along + f.nx * across, y, f.z + f.tz * along + f.nz * across];

/** A quad whose normal faces away from `centre`. */
export function face(mesh: MeshBuilder, slot: Slot, p: P3, q: P3, r: P3, o: P3, centre: P3, colour: P3, uv?: number[]) {
  // Across the diagonals, which holds where an edge has shrunk to a point (the pole of a sphere).
  let n = unit(cross(sub(r, p), sub(o, q)));
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return;
  const m: P3 = [(p[0] + r[0]) / 2 - centre[0], (p[1] + r[1]) / 2 - centre[1], (p[2] + r[2]) / 2 - centre[2]];
  if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) n = [-n[0], -n[1], -n[2]];
  const width = Math.hypot(...sub(q, p)), height = Math.hypot(...sub(o, p));
  mesh.quad(slot, p, q, r, o, n, uv ?? [0, 0, width, 0, width, height, 0, height], colour);
}

/**
 * A straight member of rectangular section from `a` to `b`: `wide` measured along `side` (made square to the member),
 * `deep` square to both. `caps` closes its ends.
 */
export function member(mesh: MeshBuilder, a: P3, b: P3, side: P3, wide: number, deep: number, colour: P3, slot: Slot = 'frame', caps = false) {
  const d = unit(sub(b, a));
  let u = sub(side, [d[0] * (side[0] * d[0] + side[1] * d[1] + side[2] * d[2]), d[1] * (side[0] * d[0] + side[1] * d[1] + side[2] * d[2]), d[2] * (side[0] * d[0] + side[1] * d[1] + side[2] * d[2])]);
  if (Math.hypot(...u) < 1e-6) u = Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0];
  u = unit(u);
  const v = unit(cross(d, u)), hu = wide / 2, hv = deep / 2;
  const corner = (p: P3, s: number, t: number): P3 => [p[0] + u[0] * hu * s + v[0] * hv * t, p[1] + u[1] * hu * s + v[1] * hv * t, p[2] + u[2] * hu * s + v[2] * hv * t];
  const ring: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]], centre = lerp3(a, b, .5);
  for (let i = 0; i < 4; i++) {
    const [s0, t0] = ring[i], [s1, t1] = ring[(i + 1) % 4];
    face(mesh, slot, corner(a, s0, t0), corner(b, s0, t0), corner(b, s1, t1), corner(a, s1, t1), centre, colour);
  }
  if (caps) for (const p of [a, b]) face(mesh, slot, corner(p, 1, 1), corner(p, -1, 1), corner(p, -1, -1), corner(p, 1, -1), centre, colour);
}

/** An I-section: two flanges `wide` across and a web, from `a` to `b`, standing `deep` below them (`up` is its top). */
function ibeam(mesh: MeshBuilder, a: P3, b: P3, up: P3, side: P3, wide: number, deep: number, colour: P3, flange = .05, web = .025) {
  const off = (p: P3, k: number): P3 => [p[0] + up[0] * k, p[1] + up[1] * k, p[2] + up[2] * k];
  member(mesh, off(a, -flange / 2), off(b, -flange / 2), side, wide, flange, colour);
  member(mesh, off(a, -deep + flange / 2), off(b, -deep + flange / 2), side, wide, flange, colour);
  member(mesh, off(a, -deep / 2), off(b, -deep / 2), side, web, deep - flange * 2, colour);
}

/**
 * A built-up member of riveted steel, as the old trusses' posts and diagonals are: two channels `deep` apart (in the
 * plane of the truss) tied by lacing bars in a zigzag on both faces. From a distance it reads as a solid member with
 * light through it.
 */
function laced(mesh: MeshBuilder, a: P3, b: P3, plane: P3, wide: number, deep: number, colour: P3, rolled = false) {
  const d = unit(sub(b, a)), length = Math.hypot(...sub(b, a));
  // `p`: square to the member within the truss's plane; `q`: out of the plane.
  const q = unit(cross(d, plane)), p = unit(cross(q, d)), channel = Math.min(.16, deep * .28);
  for (const k of [-1, 1]) {
    const o = (deep / 2 - channel / 2) * k, shift = (x: P3): P3 => [x[0] + p[0] * o, x[1] + p[1] * o, x[2] + p[2] * o];
    if (rolled) rolledChannel(mesh, shift(a), shift(b), q, [p[0]*k,p[1]*k,p[2]*k], wide, channel, colour);
    else member(mesh, shift(a), shift(b), q, wide, channel, colour);
  }
  const pitch = Math.max(.5, deep * 1.3), count = Math.max(2, Math.round(length / pitch));
  for (const k of [-1, 1]) {
    const o = (wide / 2 + (rolled ? .009 : -.02)) * k;
    for (let i = 0; i < count; i++) {
      const t0 = i / count, t1 = (i + 1) / count, s0 = i % 2 ? 1 : -1, s1 = -s0, h = deep / 2 - channel * (rolled ? .52 : 1);
      const at = (t: number, s: number): P3 => [a[0] + (b[0] - a[0]) * t + p[0] * h * s + q[0] * o, a[1] + (b[1] - a[1]) * t + p[1] * h * s + q[1] * o, a[2] + (b[2] - a[2]) * t + p[2] * h * s + q[2] * o];
      if (rolled) {
        const outer: P3 = [q[0]*k,q[1]*k,q[2]*k];
        const lap = i % 2 ? .024 : 0;
        laceStrap(mesh,offset(at(t0,s0),outer,lap),offset(at(t1,s1),outer,lap),outer,Math.min(.13,Math.max(.075,deep*.14)),colour,i%2===1,i===0,i===count-1);
      }
      else member(mesh, at(t0, s0), at(t1, s1), q, .03, .07, colour);
    }
  }
}

/** A solid between two horizontal rings of the same number of corners, walls and lid (and floor with `floor`). */
export function prism(mesh: MeshBuilder, slot: Slot, low: P3[], high: P3[], colour: P3, floor = false) {
  if (low.length !== high.length) throw new Error('prism: rings of ' + low.length + ' and ' + high.length + ' corners');
  const n = low.length, centre: P3 = [0, 0, 0];
  for (const p of [...low, ...high]) { centre[0] += p[0] / (2 * n); centre[1] += p[1] / (2 * n); centre[2] += p[2] / (2 * n); }
  let run = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, width = Math.hypot(low[j][0] - low[i][0], low[j][2] - low[i][2]);
    face(mesh, slot, low[i], low[j], high[j], high[i], [centre[0], low[i][1] + (high[i][1] - low[i][1]) / 2, centre[2]], colour,
      [run, low[i][1], run + width, low[j][1], run + width, high[j][1], run, high[i][1]]);
    run += width;
  }
  const lid = (ring: P3[], up: number) => {
    const c: P3 = [ring.reduce((s, p) => s + p[0], 0) / n, ring[0][1], ring.reduce((s, p) => s + p[2], 0) / n];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; mesh.tri(slot, c, ring[i], ring[j], [0, up, 0], [c[0], c[2], ring[i][0], ring[i][2], ring[j][0], ring[j][2]], colour); }
  };
  lid(high, 1);
  if (floor) lid(low, -1);
}

/** A ring in a frame's terms: [along, across] corners at height y. */
const ringAt = (f: Frame, corners: [number, number][], y: number) => corners.map(([a, c]) => local(f, a, c, y));

/** The plan of a pier: `thick` along the bridge, `long` across it (with the stream), noses at both ends. */
function pierPlan(thick: number, long: number, nose: 'point' | 'round' | 'square', centre = 0): [number, number][] {
  const t = thick / 2, l = long / 2;
  if (nose === 'square') return [[-t, centre - l], [t, centre - l], [t, centre + l], [-t, centre + l]];
  if (nose === 'point') return [[-t, centre - l], [0, centre - l - t * 1.4], [t, centre - l], [t, centre + l], [0, centre + l + t * 1.4], [-t, centre + l]];
  const ring: [number, number][] = [];
  for (let k = 0; k <= 6; k++) { const a = Math.PI * k / 6; ring.push([-Math.cos(a) * t, centre - l - Math.sin(a) * t]); }
  for (let k = 0; k <= 6; k++) { const a = Math.PI * k / 6; ring.push([Math.cos(a) * t, centre + l + Math.sin(a) * t]); }
  return ring;
}

const STONE = rgb('#a39a88'), STONE_DARK = rgb('#7d7567'), STAINED = rgb('#8f8777'), COPING = rgb('#b9b1a0'), CONCRETE = rgb('#b8b5ad'), CONCRETE_DARK = rgb('#9d9a92');

/**
 * A masonry pier, battered, on a footing below the water: up to a few metres above the water it is a starling, pointed
 * up and down stream and capped with a sloping course; above that the shaft is narrower with rounded ends, under a
 * belt course and a coping. (One pointed prism from the bed to the deck read from the air as a pale box.)
 */
function stonePier(mesh: MeshBuilder, f: Frame, centre: number, long: number, thick: number, top: number) {
  const foot = Math.min(f.foundation, f.water ?? f.bed) - 1.5, water = f.water ?? f.bed, tall = top - water;
  const plan = (grow: number, nose: 'point' | 'round' | 'square', y: number, less = 0) => ringAt(f, pierPlan(thick + grow, long + grow - less, nose, centre), y);
  if (tall < 7) {
    const course = Math.min(top - 2, water + 1.2), batter = (top - course) * .05;
    coursedPier(mesh, f, centre, plan(.8 + batter * 2, 'point', foot), plan(.8 + batter * 2, 'point', course), STONE_DARK);
    coursedPier(mesh, f, centre, plan(batter * 2, 'point', course), plan(0, 'point', top - .6), STONE);
    prism(mesh, 'limestone', plan(.5, 'point', top - .6), plan(.5, 'point', top), COPING);
    return;
  }
  // Everything is measured from the coping down, widening at one in sixteen on each face.
  const wide = (y: number) => (top - y) * .125, course = water + .9, starling = water + Math.min(5.5, tall * .38), slim = thick * .16;
  coursedPier(mesh, f, centre, plan(wide(foot) + 1.3, 'point', foot), plan(wide(course) + 1.3, 'point', course), STONE_DARK);
  coursedPier(mesh, f, centre, plan(wide(course) + .5, 'point', course), plan(wide(starling) + .5, 'point', starling), STAINED);
  // The starling's cap slopes in to the shaft.
  prism(mesh, 'limestone', plan(wide(starling) + .5, 'point', starling), plan(wide(starling + 1.3) - slim - .3, 'point', starling + 1.3, thick * .9), COPING);
  coursedPier(mesh, f, centre, plan(wide(starling + 1.3) - slim, 'round', starling + 1.3, thick * .5), plan(-slim, 'round', top - 1.5, thick * .5), STONE);
  prism(mesh, 'limestone', plan(-slim + .35, 'round', top - 1.5, thick * .5), plan(-slim + .35, 'round', top - 1.1, thick * .5), STONE_DARK);
  prism(mesh, 'limestone', plan(-slim, 'round', top - 1.1, thick * .5), plan(-slim, 'round', top - .55, thick * .5), STONE);
  prism(mesh, 'limestone', plan(-slim + .7, 'square', top - .55, thick * .5 - thick * .84), plan(-slim + .7, 'square', top - .55 + .55, thick * .5 - thick * .84), COPING);
}

/** A concrete wall pier with rounded ends and a cap beam. */
function pierJacket(mesh: MeshBuilder, f: Frame, centre: number, top: number) {
  if (f.water === null) return;
  const spread=Math.max(.6,(top-f.water)*.125), width=5.5+spread, length=12.4+spread;
  const base=Math.min(f.foundation-.6,f.water-1.8), lip=Math.min(top-.9,f.water+.75);
  if (lip<=base) return;
  const profile=(y: number,edge: number)=>ringAt(f,pierPlan(width+edge,length+edge,'round',centre),y);
  const metal=rgb('#a5aca9'), sill=rgb('#b2b3a8');
  const folds=Math.max(1,Math.round((lip-base)/.16)), inside=local(f,0,centre,(lip+base)*.5);
  let lower=profile(base,0);
  for (let band=1;band<=folds*2;band++) {
    const y=base+(lip-base)*band/(folds*2), upper=profile(y,band%2?.065:0);
    for (let j=0;j<lower.length;j++) {
      const next=(j+1)%lower.length;
      face(mesh,'bridgeStainless',lower[j],lower[next],upper[next],upper[j],inside,metal);
    }
    lower=upper;
  }
  prism(mesh,'concrete',profile(lip,0),profile(lip+.13,-.11),sill);
}

function wallPier(mesh: MeshBuilder, f: Frame, centre: number, long: number, thick: number, top: number) {
  const foot = Math.min(f.foundation, f.water ?? f.bed) - 1.5;
  prism(mesh, 'concrete', ringAt(f, pierPlan(thick, long, 'round', centre), foot), ringAt(f, pierPlan(thick, long, 'round', centre), top - 1.1), CONCRETE);
  prism(mesh, 'concrete', ringAt(f, pierPlan(thick + .5, long + 1.2, 'square', centre), top - 1.1), ringAt(f, pierPlan(thick + .5, long + 1.2, 'square', centre), top), CONCRETE_DARK);
}

/** A hammerhead: a single wall column with rounded ends and a cap cantilevered out under the whole deck. */
function hammerPier(mesh: MeshBuilder, f: Frame, centre: number, long: number, thick: number, top: number) {
  const foot = Math.min(f.foundation, f.water ?? f.bed) - 1.5, column = Math.max(6, long * .42), cap = 2.4;
  prism(mesh, 'concrete', ringAt(f, pierPlan(thick, column, 'round', centre), foot), ringAt(f, pierPlan(thick, column, 'round', centre), top - cap - 1.6), CONCRETE);
  // The cap's underside rises from the column to its tips.
  prism(mesh, 'concrete', ringAt(f, pierPlan(thick + .2, column + thick, 'square', centre), top - cap - 1.6), ringAt(f, pierPlan(thick + .2, long, 'square', centre), top - cap), CONCRETE);
  prism(mesh, 'concrete', ringAt(f, pierPlan(thick + .2, long, 'square', centre), top - cap), ringAt(f, pierPlan(thick + .2, long, 'square', centre), top), CONCRETE_DARK);
}

/**
 * An abutment: a wall across the end of a span, down into the bank. With `deep`, the masonry carries on that far back
 * under the deck to where the ground comes up to it, a block as wide as the deck with a seat cut in its face for the
 * span to rest on and a coping round its top at `under`, the deck's underside; without it the deck came ashore over a
 * void with a slab of wall standing in it.
 */
function abutment(mesh: MeshBuilder, f: Frame, centre: number, long: number, top: number, slot: Slot, colour: P3, toward: number, deep = 0, under = top) {
  const foot = f.foundation - 2.5, thick = 2.4, back = toward * thick;
  const block = (a0: number, a1: number, y0: number, y1: number, grow: number, tone: P3) => {
    const ring: [number, number][] = [[a0, centre - long / 2 - grow], [a1, centre - long / 2 - grow], [a1, centre + long / 2 + grow], [a0, centre + long / 2 + grow]];
    prism(mesh, slot, ringAt(f, ring, y0), ringAt(f, ring, y1), tone);
  };
  block(0, back, foot, top, 0, colour);
  if (deep <= thick) return;
  // A plinth course, the block, and its coping.
  block(toward * -.4, toward * deep, foot, Math.min(top - 1, f.bed + 1.2), .4, STONE_DARK);
  block(back, toward * deep, foot, under - .4, 0, colour);
  block(back - toward * .2, toward * deep, under - .4, under, .3, COPING);
}

const PIN_STEEL = rgb('#545a59'), JOINT_EDGE = rgb('#787c78'), OLD_PRIMER = rgb('#69584b');

function pinJoint(mesh: MeshBuilder, p: P3, side: P3, width: number, radius: number) {
  for (const sign of [-1, 1]) {
    const axis: P3 = [side[0] * sign, 0, side[2] * sign];
    const along: P3 = [-axis[2], 0, axis[0]];
    const end = offset(p, axis, width / 2 + .075);
    tube(mesh, offset(p, axis, width / 2 - .025), end, radius, radius * .96, JOINT_EDGE, 'frame', 12);
    const tip = offset(end, axis, .07);
    tube(mesh, end, tip, radius * .63, radius * .59, OLD_PRIMER, 'frame', 6);
    const ring = (centre: P3, r: number, i: number) => {
      const t = i * Math.PI / 3;
      return offset(offset(centre, along, r * Math.cos(t)), [0, 1, 0], r * Math.sin(t));
    };
    for (let i = 0; i < 12; i++)
      mesh.tri('frame', end, ring(end, radius * .96, i / 2), ring(end, radius * .96, (i + 1) / 2), axis, [0,0,1,0,1,1], JOINT_EDGE);
    for (let i = 0; i < 6; i++) {
      mesh.tri('frame', tip, ring(tip, radius * .59, i), ring(tip, radius * .59, i + 1), axis, [0, 0, 1, 0, 1, 1], PIN_STEEL);
    }
  }
}

function eyeBars(mesh: MeshBuilder, a: P3, b: P3, side: P3, depth: number, spread: number, count: number, colour: P3, stackOffset = 0) {
  const axis = unit(sub(b, a)), perpendicular = unit(cross(axis, side));
  const shoulder = Math.min(.74, depth * 1.7), radius = depth * .78;
  for (let i = 0; i < count; i++) {
    const across = spread * (i / (count - 1) - .5) + stackOffset;
    const p = offset(a, side, across), q = offset(b, side, across);
    const path: P3[] = [];
    for (const [centre, direction] of [[p, -1], [q, 1]] as [P3, number][]) {
      path.push(offset(offset(centre, axis, -direction * shoulder), perpendicular, -direction * depth / 2));
      for (let j = 0; j <= 6; j++) {
        const t = j * Math.PI / 6;
        path.push(offset(offset(centre, perpendicular, -direction * radius * Math.cos(t)), axis, direction * radius * Math.sin(t)));
      }
      path.push(offset(offset(centre, axis, -direction * shoulder), perpendicular, direction * depth / 2));
    }
    const mid = lerp3(p, q, .5), half = .0375;
    for (let j = 0; j < path.length; j++) {
      const next = (j + 1) % path.length, a0 = offset(path[j], side, -half), a1 = offset(path[j], side, half);
      const b0 = offset(path[next], side, -half), b1 = offset(path[next], side, half);
      face(mesh, 'frame', a0, a1, b1, b0, mid, JOINT_EDGE);
    }
    for (const sign of [-1, 1]) {
      const normal: P3 = [side[0] * sign, 0, side[2] * sign];
      const skin = path.map(point => offset(point, normal, half));
      const halfPath = path.length / 2;
      face(mesh, 'frame', skin[0], skin[halfPath - 1], skin[halfPath], skin[path.length - 1], mid, colour);
      for (let j = 0; j < halfPath - 1; j++) {
        for (const start of [0, halfPath]) {
          const hub = offset(start ? q : p, normal, half);
          mesh.tri('frame', hub, skin[start + j], skin[start + j + 1], normal, [0, 0, 1, 0, 1, 1], colour);
        }
      }
      for (const start of [0, halfPath]) {
        const hub = offset(start ? q : p, normal, half);
        mesh.tri('frame', hub, skin[start + halfPath - 1], skin[start], normal, [0, 0, 1, 0, 1, 1], colour);
      }
    }
  }
}

function ashlarCourses(mesh: MeshBuilder, f: Frame, centre: number, rings: P3[][], limestone: P3, slot: Slot) {
  for (let row = 0; row < rings.length - 1; row++) {
    const lower = rings[row], upper = rings[row + 1];
    for (let j = 0; j < lower.length; j++) {
      const k = (j + 1) % lower.length, direction = unit(sub(lower[k], lower[j]));
      let normal: P3 = [-direction[2], 0, direction[0]];
      const mid = lerp3(lower[j], lower[k], .5), interior = local(f, 0, centre, mid[1]);
      if (normal[0] * (mid[0] - interior[0]) + normal[2] * (mid[2] - interior[2]) < 0) normal = [-normal[0],0,-normal[2]];
      const length = Math.hypot(...sub(lower[k], lower[j]));
      const blocks = Math.max(2, Math.round(length / 1.48));
      const phase = row % 2 * .5 + .10 * Math.sin(row * 1.9 + j);
      for (let b = -1; b < blocks + 1; b++) {
        const a = Math.max(0, (b + phase) / blocks), z = Math.min(1, (b + 1 + phase) / blocks);
        if ((z - a) * length < .12) continue;
        const noise = Math.sin((row + 2) * 71.4 + j * 29.1 + b * 37.9);
        const corners = [lerp3(lower[j],lower[k],a),lerp3(lower[j],lower[k],z),lerp3(upper[j],upper[k],z),lerp3(upper[j],upper[k],a)];
        const centreFace = lerp3(corners[0], corners[2], .5);
        const scale = .94 + .09 * noise - .08 * Math.max(0, Math.sin(centreFace[0] * 1.81 + centreFace[2] * 1.3 + row * .17));
        const colour: P3 = [limestone[0]*scale,limestone[1]*scale,limestone[2]*scale];
        const front = corners.map((point, i) => {
          const chip = Math.sin((b + 3) * 14.45 + row * 2.3 + i * 4.61 + j);
          return offset(lerp3(point, centreFace,.055 + .022*chip), normal,.043+.018*noise+.014*chip);
        });
        const u = a * length, v = corners[0][1], w = z * length, h = corners[2][1];
        const shiftU = 8.1*noise, shiftV = 4.7*Math.sin(b*14.2 + row*3.71+j);
        const uv = [[u+shiftU,v+shiftV],[w+shiftU,v+shiftV],[w+shiftU,h+shiftV],[u+shiftU,h+shiftV]];
        const peak = offset(lerp3(front[0],front[2],.48+.10*noise),normal,.022+.016*noise);
        const peakUV = [shiftU+u+(w-u)*(.48+.10*noise),shiftV+v+(h-v)*(.48+.10*noise)];
        for (let i=0;i<4;i++) {
          const k=(i+1)%4;
          let facet=unit(cross(sub(front[k],front[i]),sub(peak,front[i])));
          if (facet[0]*normal[0]+facet[2]*normal[2]<0) facet=[-facet[0],-facet[1],-facet[2]];
          mesh.tri(slot,front[i],front[k],peak,facet,[...uv[i],...uv[k],...peakUV],colour);
        }
        for (let i=0;i<4;i++) {
          const next=(i+1)%4;
          face(mesh,slot,corners[i],corners[next],front[next],front[i],interior,colour);
        }
      }
    }
  }
}

function coursedPier(mesh: MeshBuilder, f: Frame, centre: number, low: P3[], high: P3[], colour: P3) {
  const height = high[0][1] - low[0][1];
  prism(mesh, 'limestone', low, high, colour.map(c => c * .71) as P3);
  if (height < .36) return;
  const rows = Math.max(1, Math.round(height / .61));
  const rings = Array.from({length: rows+1}, (_, row) => low.map((p,i) => lerp3(p,high[i],row/rows)));
  ashlarCourses(mesh,f,centre,rings,colour,'bridgeAshlar');
}

function alexandraPier(mesh: MeshBuilder, f: Frame, centre: number, long: number, thick: number, seat: number) {
  const water = f.water ?? f.bed, foot = Math.min(f.foundation, water) - 1.5;
  const top = seat - .64, sill = Math.min(water - .9, top - 1.3);
  const outline = (y: number, extra = 0) => {
    const spread = Math.max(0, top - y) * .085 + extra;
    return ringAt(f, pierPlan(thick + spread, long - thick * .28 + spread, 'point', centre), y);
  };
  const limestone = rgb('#b3b0a4'), damp = rgb('#626760'), mortar = rgb('#838178');
  prism(mesh, 'concrete', outline(foot, .6), outline(sill, .6), damp);
  const courses = Math.max(2, Math.round((top - sill) / .61));
  const rings = Array.from({length: courses + 1}, (_, i) => outline(sill + (top - sill) * i / courses));
  prism(mesh, 'concrete', rings[0], rings[courses], mortar);
  ashlarCourses(mesh, f, centre, rings, limestone, 'concrete');
  const capBottom = outline(top, .18), capTop = outline(seat - .27, .18);
  prism(mesh,'concrete',capBottom,capTop,rgb('#a4a299'),true);
}

function bearing(mesh: MeshBuilder, f: Frame, c: number, chordBottom: number) {
  const y = chordBottom, side: P3 = [f.nx,0,f.nz];
  block(mesh,'frame',f,-1.12,1.12,c-.78,c+.78,y-.89,y-.74,PIN_STEEL);
  const hinge = local(f,0,c,y-.49);
  tube(mesh,offset(hinge,side,-.67),offset(hinge,side,.67),.28,.28,OLD_PRIMER,'frame',12);
  for(const k of [-1,1]){
    const cheek = c + k * .49;
    member(mesh,local(f,-.82,cheek,y-.70),local(f,-.35,cheek,y-.17),side,.20,.30,PIN_STEEL,'frame',true);
    member(mesh,local(f,.82,cheek,y-.70),local(f,.35,cheek,y-.17),side,.20,.30,PIN_STEEL,'frame',true);
  }
  block(mesh,'frame',f,-.76,.76,c-.70,c+.70,y-.20,y+.10,JOINT_EDGE);
  pinJoint(mesh,hinge,side,1.38,.21);
}

function cantileverWeb(mesh: MeshBuilder, top: P3[], foot: P3[], side: P3, colour: P3) {
  const last = foot.length - 1, mirror = (i: number) => Math.min(i, last - i);
  for (let i = 0; i < last; i++) {
    const panel = Math.min(i, last - 1 - i);
    laced(mesh, foot[i], foot[i + 1], side, .62, .84, colour, true);
    if (panel === 0) continue;
    if (panel >= 5 && panel < 12) eyeBars(mesh, top[i], top[i + 1], side, .46, .84, 4, colour, i % 2 ? .048 : -.048);
    else member(mesh, top[i], top[i + 1], side, .62, .50, colour, 'frame', true);
  }
  for (let i = 1; i < last; i++) {
    const panel = mirror(i), tower = panel === 8;
    if (tower || panel % 2 === 0) laced(mesh, foot[i], top[i], side, tower ? 1.06 : .46, tower ? 1.22 : .47, colour, true);
    else eyeBars(mesh, foot[i], top[i], side, .19, .43, 2, colour);
    if (panel >= 5 && panel <= 12) {
      const plateOffset = tower ? .62 : .52;
      if (tower || panel === 6 || panel === 10) rivetedPlate(mesh, top[i], side, plateOffset, PIN_STEEL);
      rivetedPlate(mesh, foot[i], side, plateOffset, PIN_STEEL);
      pinJoint(mesh, top[i], side, plateOffset * 2 + .05, tower ? .42 : .33);
      pinJoint(mesh, foot[i], side, plateOffset * 2 + .05, tower ? .46 : .30);
    }
  }
  for (const reverse of [false, true]) {
    const at = (i: number) => reverse ? last - i : i;
    for (const [lo, hi] of [[0,1],[2,1],[2,4],[4,2],[4,6],[8,6],[8,10],[12,10],[12,13],[13,14],[15,14],[16,15],[17,16]]) {
      const a = foot[at(lo)], b = top[at(hi)];
      if (lo === 8 || lo === 0 || lo === 12 && hi === 10) laced(mesh, a, b, side, lo === 8 ? 1.0 : .55, lo === 8 ? .99 : .62, colour, true);
      else eyeBars(mesh, a, b, side, .25, .52, 2, colour);
    }
    for (const i of [7, 9]) {
      const mid = lerp3(foot[at(8)], top[at(i === 7 ? 6 : 10)], .5);
      eyeBars(mesh, mid, top[at(8)], side, .22, .55, 2, colour);
      member(mesh, mid, lerp3(foot[at(8)], top[at(8)], .54), side, .29, .31, colour);
      pinJoint(mesh, mid, side, .96, .25);
    }
  }
}

interface TrussPlan {
  alexandraCantilever?: boolean;
  rolledSteel?: boolean;
  /** Where along the line the truss stands, and its panel points. */
  from: number; to: number; panels: number;
  /** The two trusses' offsets to the right of the line at a distance along it. */
  sides: (s: number) => [number, number];
  /** Height of the top chord above the bottom chord's line at a distance along the line. */
  height: (s: number) => number;
  /** How far the bottom chord drops below its line (the Alexandra's towers). */
  sag?: (s: number) => number;
  /** End posts slope from the bottom chord's end to the second panel point (Pratt, Pennsylvania); otherwise upright. */
  inclined: boolean;
  /** How the diagonals run: toward the middle of the span (`pratt`) or down from the taller end of each panel (`towers`). */
  diagonals: 'pratt' | 'towers';
  chord: number; post: number; colour: P3;
  /** The floor beams' reach: from and to (metres to the right of the line). */
  floor: [number, number];
  /** Clearance under the top bracing above the roadway. */
  clear: number;
}

/** A through truss: two trusses either side of the roadway, tied overhead and by the floor beams under the deck. */
function truss(mesh: MeshBuilder, line: Line, plan: TrussPlan, slab: number) {
  const { from, to, panels, sides, height, sag = () => 0, inclined, chord, post, colour } = plan;
  const base = -slab - chord / 2;
  const nodes = Array.from({ length: panels + 1 }, (_, i) => {
    const s = from + (to - from) * i / panels, f = line.at(s), low = base - sag(s), h = height(s);
    return { s, f, low, high: base + h, h };
  });
  const across = nodes.map(n => sides(n.s));
  const bottom = (i: number, k: number) => pt(nodes[i].f, across[i][k], nodes[i].low);
  const top = (i: number, k: number) => pt(nodes[i].f, across[i][k], nodes[i].high);
  const hasTop = (i: number) => !inclined || (i > 0 && i < panels);
  const mid = (from + to) / 2;
  for (const k of [0, 1]) {
    const f0 = nodes[0].f, side: P3 = [f0.nx, 0, f0.nz], plane: P3 = side;
    if (plan.alexandraCantilever) {
      cantileverWeb(mesh, nodes.map((_, i) => top(i, k)), nodes.map((_, i) => bottom(i, k)), side, colour);
      continue;
    }
    for (let i = 0; i < panels; i++) {
      // Chords: the bottom one deep, the top one a box.
      member(mesh, bottom(i, k), bottom(i + 1, k), side, chord * .8, chord * 1.15, colour);
      if (hasTop(i) && hasTop(i + 1)) member(mesh, top(i, k), top(i + 1, k), side, chord, chord * .9, colour, 'frame', i === 0 || i === panels - 1);
    }
    for (let i = 0; i <= panels; i++) {
      if (hasTop(i)) laced(mesh, bottom(i, k), top(i, k), plane, post * .8, post, colour, plan.rolledSteel);
      if (plan.rolledSteel && hasTop(i)) {
        const outer: P3 = k ? side : [-side[0], 0, -side[2]], along: P3 = [-side[2], 0, side[0]];
        const lowerPlate = offset(bottom(i, k), outer, chord * .4);
        const upperPlate = offset(top(i, k), outer, chord * .5);
        for (const centre of [lowerPlate, upperPlate]) {
          spliceCover(mesh, centre, along, [0, 1, 0], outer, .72, chord * 1.14, colour, false);
        }
      }
    }
    if (inclined) {
      // End posts, solid and as heavy as the top chord.
      member(mesh, bottom(0, k), top(1, k), side, chord, chord * .95, colour, 'frame', true);
      member(mesh, bottom(panels, k), top(panels - 1, k), side, chord, chord * .95, colour, 'frame', true);
    }
    for (let i = inclined ? 1 : 0; i < (inclined ? panels - 1 : panels); i++) {
      const a = nodes[i], b = nodes[i + 1];
      const down = plan.diagonals === 'pratt' ? (a.s + b.s) / 2 < mid : a.h >= b.h;
      const [p, q] = down ? [top(i, k), bottom(i + 1, k)] : [bottom(i, k), top(i + 1, k)];
      laced(mesh, p, q, plane, post * .7, post * .85, colour, plan.rolledSteel);
      // Counters in the middle panels, and the subdivided panels of tall trusses: a strut at half height and a
      // sub-post from the bottom chord to the diagonal.
      if (plan.diagonals === 'pratt' && Math.abs((a.s + b.s) / 2 - mid) < (to - from) / panels * 1.1) member(mesh, down ? bottom(i, k) : top(i, k), down ? top(i + 1, k) : bottom(i + 1, k), side, .12, .18, colour);
      if (Math.min(a.h, b.h) > 15) {
        member(mesh, pt(a.f, across[i][k], a.low + a.h / 2), pt(b.f, across[i + 1][k], b.low + b.h / 2), side, post * .5, post * .5, colour);
        const foot = lerp3(bottom(i, k), bottom(i + 1, k), .5), meet = lerp3(p, q, .5);
        laced(mesh, foot, meet, plane, post * .5, post * .6, colour, plan.rolledSteel);
        laced(mesh, meet, down ? bottom(i + 1, k) : bottom(i, k), plane, post * .5, post * .6, colour, plan.rolledSteel);
      }
    }
  }
  // Across: floor beams under the deck at every panel point, stringers between them, and overhead struts with
  // knee braces and an X in every bay where the trusses stand clear of the roadway.
  for (let i = 0; i <= panels; i++) {
    const n = nodes[i], f = n.f, along: P3 = [f.tx, 0, f.tz], up: P3 = [0, 1, 0];
    // A few centimetres under the slab's soffit.
    ibeam(mesh, pt(f, plan.floor[0], -slab - .04), pt(f, plan.floor[1], -slab - .04), up, along, .4, 1.1, colour);
    if (i < panels) {
      const g = nodes[i + 1].f;
      for (let c = plan.floor[0] + .8; c < plan.floor[1] - .5; c += 2.2) {
        ibeam(mesh, pt(f, c, -slab - .04), pt(g, c, -slab - .04), up, [f.nx, 0, f.nz], .25, .6, colour);
        if (plan.rolledSteel && (line.record.id === 'alexandra' || c < plan.floor[0] + 1 || c > plan.floor[1] - 3)) {
          for (const face of [-1, 1]) {
            const forward: P3 = [along[0] * face, 0, along[2] * face];
            const flange = local(f, face * .014, c, f.y - slab - .10);
            for (const side of [-1, 1]) {
              const outward: P3 = [f.nx * side, 0, f.nz * side];
              connectionAngle(mesh, offset(flange, outward, .014), forward, outward, PIN_STEEL);
            }
          }
        }
      }
    }
    if (plan.alexandraCantilever && i < panels) {
      const g = nodes[i + 1].f;
      const [left, right] = across[i], [nextLeft, nextRight] = across[i + 1];
      for (let k = 0; k < 2; k++) {
        const edge = plan.floor[k], root = across[i][k], sign = k === 0 ? -1 : 1;
        const rim = edge - sign * .17;
        ibeam(mesh,pt(f,rim,-slab-.13),pt(g,rim,-slab-.13),up,[f.nx,0,f.nz],.22,.48,PIN_STEEL,.036);
        if (n.low < -slab-2.5) {
          const knee = pt(f,root,Math.max(n.low,-slab-3.1));
          member(mesh,knee,pt(f,rim-sign*.19,-slab-.62),along,.23,.28,colour,'frame',true);
        }
      }
      const lift = Math.min(-slab - 1.06, n.low), nextLift = Math.min(-slab - 1.06, nodes[i + 1].low);
      lateralGusset(mesh, pt(f, left, lift), pt(g, nextLeft, nextLift), pt(f, right, lift), PIN_STEEL);
      lateralGusset(mesh, pt(g, nextRight, nextLift), pt(f, right, lift), pt(g, nextLeft, nextLift), PIN_STEEL);
      laced(mesh, pt(f, left, lift), pt(g, nextRight, nextLift), up, .21, .38, colour, plan.rolledSteel);
      member(mesh, pt(f, right, lift - .20), pt(g, nextLeft, nextLift - .20), up, .065, .20, PIN_STEEL);
    }
    if (hasTop(i) && n.h - slab > plan.clear + 1) {
      const a = top(i, 0), b = top(i, 1), end = inclined ? i === 1 || i === panels - 1 : i === 0 || i === panels;
      if (plan.rolledSteel) laced(mesh, a, b, up, .36, end && !plan.alexandraCantilever ? 1.25 : .66, colour, true);
      else member(mesh, a, b, along, .35, end ? 1.4 : .55, colour, 'frame', true);
      for (const [p, q] of [[a, b], [b, a]] as [P3, P3][]) {
        const knee = [p[0], p[1] - (end ? 3 : 1.8), p[2]] as P3, onto = lerp3(p, q, end ? .22 : .14);
        member(mesh, knee, [onto[0], onto[1] - (end ? .7 : .25), onto[2]], along, .2, .2, colour);
      }
      if (i < panels && hasTop(i + 1) && nodes[i + 1].h - slab > plan.clear + 1) {
        member(mesh, top(i, 0), top(i + 1, 1), up, .14, .14, colour);
        member(mesh, top(i, 1), top(i + 1, 0), up, .14, .14, colour);
      }
    }
  }
}

/** Steel plate girders under a deck from `from` to `to` along the line: `deep`, every `spacing` metres across, with cross frames. */
function plateGirders(mesh: MeshBuilder, line: Line, from: number, to: number, deep: number, spacing: number, colour: P3, slab: number, haunch?: (s: number) => number, skew = 0) {
  const step = 4, count = Math.max(1, Math.round((to - from) / step));
  for (let i = 0; i < count; i++) {
    const s0 = from + (to - from) * i / count, s1 = from + (to - from) * (i + 1) / count, f0 = line.at(s0), g0 = line.at(s1);
    const lo = Math.min(f0.lo, g0.lo) + .6, hi = Math.max(f0.hi, g0.hi) - .6, lines = Math.max(2, Math.round((hi - lo) / spacing) + 1);
    const d0 = deep + (haunch?.(s0) ?? 0), d1 = deep + (haunch?.(s1) ?? 0);
    for (let k = 0; k < lines; k++) {
      const c = lo + (hi - lo) * k / (lines - 1);
      // (On a skewed bridge each girder begins and ends where its own piece of the supports stands.)
      const a = pt(line.at(s0 + skew * c), c, -slab - .04), b = pt(line.at(s1 + skew * c), c, -slab - .04), side: P3 = [f0.nx, 0, f0.nz];
      // The web's depth may change along the piece (a haunch at a pier): a quad on each face.
      const a1: P3 = [a[0], a[1] + .04 - d0, a[2]], b1: P3 = [b[0], b[1] + .04 - d1, b[2]];
      for (const o of [-.012, .012]) {
        const sh = (p: P3): P3 => [p[0] + f0.nx * o, p[1], p[2] + f0.nz * o];
        face(mesh, 'frame', sh(a), sh(b), sh(b1), sh(a1), [a[0] - f0.nx * o * 10, a[1], a[2] - f0.nz * o * 10], colour);
      }
      member(mesh, [a[0], a[1] - .03, a[2]], [b[0], b[1] - .03, b[2]], side, .45, .05, colour);
      member(mesh, [a1[0], a1[1] + .03, a1[2]], [b1[0], b1[1] + .03, b1[2]], side, .5, .06, colour);
      // Stiffeners on the outer girders' faces, which are what is seen.
      if (k === 0 || k === lines - 1) for (const t of [0, .5]) {
        const p = lerp3(a, b, t), q = lerp3(a1, b1, t), o = (k === 0 ? -1 : 1) * .1;
        member(mesh, [p[0] + f0.nx * o, p[1] - .05, p[2] + f0.nz * o], [q[0] + f0.nx * o, q[1] + .05, q[2] + f0.nz * o], [f0.tx, 0, f0.tz], .024, .18, colour);
      }
      if ((k === 0 || k === lines - 1) && i % 5 === 2) {
        const n: P3 = k === 0 ? [-side[0],0,-side[2]] : side;
        const web = lerp3(lerp3(a,b,.78),lerp3(a1,b1,.78),.5);
        spliceCover(mesh, offset(web,n,.012), [f0.tx,0,f0.tz], [0,1,0], n, .53, Math.min(d0,d1)*.68, colour);
      }
      // Cross frames every other piece.
      if (k < lines - 1 && i % 2 === 0) {
        const c2 = lo + (hi - lo) * (k + 1) / (lines - 1), fc = line.at(s0 + skew * c), f2 = line.at(s0 + skew * c2), p = pt(f2, c2, -slab - .15), q = pt(f2, c2, -slab - d0 + .15), ap = pt(fc, c, -slab - .15), aq = pt(fc, c, -slab - d0 + .15);
        member(mesh, ap, q, [f0.tx, 0, f0.tz], .08, .08, colour);
        member(mesh, aq, p, [f0.tx, 0, f0.tz], .08, .08, colour);
        member(mesh, aq, q, [f0.tx, 0, f0.tz], .08, .08, colour);
      }
    }
  }
}

/** Steel box girders, one under each band across [from, to] of the deck, deepening over the piers. */
function boxGirders(mesh: MeshBuilder, line: Line, from: number, to: number, bands: [number, number][], deep: (s: number) => number, colour: P3, slab: number) {
  const step = 4, count = Math.max(1, Math.round((to - from) / step));
  for (let i = 0; i < count; i++) {
    const s0 = from + (to - from) * i / count, s1 = from + (to - from) * (i + 1) / count, f = line.at(s0), g = line.at(s1), d0 = deep(s0), d1 = deep(s1);
    for (const [lo, hi] of bands) {
      const width = hi - lo, inset = Math.min(1.6, width * .14);
      // The box: webs leaning in to a narrower bottom flange; its top is under the slab.
      const corners = (fr: Frame, d: number): P3[] => [pt(fr, lo + .3, -slab), pt(fr, lo + .3 + inset, -slab - d), pt(fr, hi - .3 - inset, -slab - d), pt(fr, hi - .3, -slab)];
      const p = corners(f, d0), q = corners(g, d1), centre = lerp3(lerp3(p[1], p[2], .5), lerp3(q[0], q[3], .5), .5);
      for (let k = 0; k < 3; k++) face(mesh, 'frame', p[k], q[k], q[k + 1], p[k + 1], centre, colour);
      if (i > 0 && i % 4 === 0) {
        const joint = lerp3(p[0],p[2],.5);
        for (let edge=0;edge<3;edge++) {
          const normal=unit(sub(lerp3(p[edge],p[edge+1],.5),joint));
          weldBead(mesh,p[edge],p[edge+1],normal,colour);
        }
      }
      // An overhang bracket under the slab outside each web every 8 m.
      if (i % 2 === 0) for (const [c, toward] of [[lo + .3, -1], [hi - .3, 1]] as [number, number][]) {
        const reach = toward < 0 ? c - f.lo : f.hi - c;
        if (reach > 1) member(mesh, pt(f, c + toward * .1, -slab - Math.min(d0 * .55, 2)), pt(f, c + toward * (reach - .4), -slab - .1), [f.tx, 0, f.tz], .15, .25, colour);
      }
    }
  }
}

function concreteGirders(mesh: MeshBuilder, line: Line, from: number, to: number, depth: (s: number)=>number, slab: number, skew = 0) {
  const mid=line.at((from+to)/2), count=Math.max(2,Math.round((mid.hi-mid.lo)/2.8)), bays=Math.max(1,Math.ceil((to-from)/2.8));
  const section=(s: number,k: number)=>{
    const station=line.at(s), c=station.lo+(station.hi-station.lo)*(k+.5)/count, f=line.at(s+skew*c), d=depth(s);
    return [[-.54,0],[-.34,-.20],[-.30,-d+.09],[-.23,-d],[.23,-d],[.30,-d+.09],[.34,-.20],[.54,0]].map(([w,y])=>pt(f,c+w,y-slab));
  };
  for(let k=0;k<count;k++){
    let start=section(from,k);
    for(let bay=1;bay<=bays;bay++){
      const along=from+(to-from)*bay/bays, end=section(along,k);
      const centre=lerp3(lerp3(start[0],start[4],.5),lerp3(end[3],end[7],.5),.5);
      for(let j=0;j<7;j++){
        face(mesh,'concrete',start[j],end[j],end[j+1],start[j+1],centre,j===3?CONCRETE_DARK:CONCRETE);
      }
      start=end;
    }
  }
}

/** Lamp standards along both edges of a deck, every `spacing` metres, their heads over the roadway. */
function lamps(mesh: MeshBuilder, line: Line, from: number, to: number, spacing: number, colour: P3, style: 'modern' | 'heritage') {
  const count = Math.floor((to - from) / spacing);
  for (let i = 0; i <= count; i++) {
    const s = from + (to - from) * (count ? i / count : .5), f = line.at(s);
    for (const [edge, inward] of [[f.lo + .35, 1], [f.hi - .35, -1]] as [number, number][]) {
      if (i % 2 && inward < 0) continue;
      const base = pt(f, edge, 0), high = style === 'heritage' ? 5.2 : 10, top: P3 = [base[0], base[1] + high, base[2]], along: P3 = [f.tx, 0, f.tz];
      member(mesh, base, top, along, style === 'heritage' ? .2 : .18, style === 'heritage' ? .2 : .18, colour, 'frame', true);
      if (style === 'heritage') {
        member(mesh, [base[0], base[1], base[2]], [base[0], base[1] + 1, base[2]], along, .42, .42, colour, 'frame', true);
        for (const k of [-1, 1]) {
          const arm: P3 = [top[0] + f.tx * .7 * k, top[1] - .1, top[2] + f.tz * .7 * k];
          member(mesh, [top[0], top[1] - .4, top[2]], arm, [f.nx, 0, f.nz], .06, .06, colour);
          member(mesh, [arm[0], arm[1] - .55, arm[2]], [arm[0], arm[1] + .05, arm[2]], along, .3, .3, WHITE, 'lamp', true);
        }
      } else {
        const tip = pt(f, edge + inward * 2.6, high + .3);
        member(mesh, [top[0], top[1] - .2, top[2]], tip, [0, 1, 0], .12, .12, colour);
        member(mesh, [tip[0] - f.tx * .35, tip[1] - .08, tip[2] - f.tz * .35], [tip[0] + f.tx * .35, tip[1] - .08, tip[2] + f.tz * .35], [f.nx, 0, f.nz], .32, .14, colour, 'frame', true);
        member(mesh, [tip[0] - f.tx * .3, tip[1] - .17, tip[2] - f.tz * .3], [tip[0] + f.tx * .3, tip[1] - .17, tip[2] + f.tz * .3], [f.nx, 0, f.nz], .26, .03, WHITE, 'lamp');
      }
    }
  }
}

/** A round tube from `a` to `b`, `sides` faces round, smooth-shaded, its ends open (they meet something). */
function tube(mesh: MeshBuilder, a: P3, b: P3, ra: number, rb: number, colour: P3, slot: Slot = 'frame', sides = 12) {
  const d = unit(sub(b, a)), seed: P3 = Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0], u = unit(cross(d, seed)), v = unit(cross(d, u));
  const buffer = mesh.buffer(slot), base = buffer.positions.length / 3, length = Math.hypot(...sub(b, a));
  for (let k = 0; k <= sides; k++) {
    const angle = Math.PI * 2 * k / sides, c = Math.cos(angle), s = Math.sin(angle), n: P3 = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
    for (const [p, r, t] of [[a, ra, 0], [b, rb, length]] as [P3, number, number][]) {
      buffer.positions.push(p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r);
      buffer.normals.push(...n);
      buffer.uvs.push(k / sides * Math.PI * 2 * r, t);
      buffer.colors.push(...colour);
    }
  }
  for (let k = 0; k < sides; k++) { const p = base + k * 2; buffer.indices.push(p, p + 2, p + 1, p + 1, p + 2, p + 3); }
}

/** Positions of the piers within a stretch, from a pattern of span lengths scaled to fit it. */
function spans(from: number, to: number, pattern: number[]) {
  const total = pattern.reduce((a, b) => a + b, 0), scale = (to - from) / total, points = [from];
  for (const span of pattern) points.push(points[points.length - 1] + span * scale);
  return points;
}
/** As many equal spans of about `span` metres as fit. */
const even = (from: number, to: number, span: number) => spans(from, to, new Array(Math.max(1, Math.round((to - from) / span))).fill(1));

const middleOf = (f: Frame) => (f.lo + f.hi) / 2;

// ---- The bridges over the Rideau Canal. ----
// From the ice they are the landmarks, one every few hundred metres, and what is seen of them is their underside: the
// girders or arches, the supports at the canal's walls, the abutments. Supports stand at the banks, never in the lane,
// except where the bridge really has piers in the water (Bank Street's arches).

/** A frame turned to stand along the canal's wall: its across runs `skew` along the line for every metre. */
function askew(f: Frame, skew: number): Frame { return skew ? { ...f, nx: f.nx + skew * f.tx, nz: f.nz + skew * f.tz } : f; }
/** What stands in or beside the canal goes down below the winter's ice. */
const footOf = (f: Frame) => Math.min(f.foundation - 1.5, ICE - 1.2);
/** A block in a frame's terms: `a0` to `a1` along the line, `c0` to `c1` across it, `y0` to `y1`. */
function block(mesh: MeshBuilder, slot: Slot, f: Frame, a0: number, a1: number, c0: number, c1: number, y0: number, y1: number, colour: P3) {
  const ring: [number, number][] = [[a0, c0], [a1, c0], [a1, c1], [a0, c1]];
  prism(mesh, slot, ringAt(f, ring, y0), ringAt(f, ring, y1), colour);
}
/** Stretches of the line over water, [from, to] in metres along it. */
function wetRuns(line: Line): [number, number][] {
  const runs: [number, number][] = [], step = line.record.step;
  let start = -1;
  line.frames.forEach((f, i) => {
    const wet = f.water !== null;
    if (wet && start < 0) start = f.s;
    if ((!wet || i === line.frames.length - 1) && start >= 0) { runs.push([start, wet ? f.s : f.s - step]); start = -1; }
  });
  const merged: [number, number][] = [];
  for (const run of runs) { const last = merged[merged.length - 1]; if (last && run[0] - last[1] < 8) last[1] = run[1]; else merged.push([...run]); }
  return merged.filter(([a, b]) => b - a >= 8);
}
/**
 * Where a bridge's supports stand along a stretch of it: at both banks of whatever water it crosses (their middles
 * `set` metres behind the water's edge), and about every `span` metres over dry ground. `wet[i]` says whether the span
 * from support i to the next is the one over the water.
 */
function supports(line: Line, from: number, to: number, span: number, set = 1.2) {
  const step = line.record.step, piers = [from], wet: boolean[] = [];
  let at = from;
  for (const [a, b] of wetRuns(line)) {
    const start = Math.max(from, a - step / 2 - set), end = Math.min(to, b + step / 2 + set);
    if (end < from + 3 || start > to - 3) continue;
    if (start - at >= 5) { for (const cut of even(at, start, span).slice(1)) { piers.push(cut); wet.push(false); } at = start; }
    if (end - at < 3) continue;
    piers.push(end); wet.push(true); at = end;
  }
  if (to - at >= 5) for (const cut of even(at, to, span).slice(1)) { piers.push(cut); wet.push(false); }
  else if (piers.length > 1) piers[piers.length - 1] = to;
  return { piers, wet };
}
/** The longest stretch of a bridge that stands clear of the ground. */
const mainStretch = (line: Line, clear: number): [number, number] => line.aloft(clear).reduce((a, b) => b[1] - b[0] > a[1] - a[0] ? b : a, [0, line.length] as [number, number]);

/** A pier across under the deck from `lo` to `hi`: a wall with a cap, its ends square, round or pointed. */
function canalPier(mesh: MeshBuilder, f: Frame, lo: number, hi: number, top: number, thick: number, slot: Slot, colour: P3, nose: 'point' | 'round' | 'square' = 'square') {
  const foot = footOf(f), centre = (lo + hi) / 2, long = hi - lo, cap = slot === 'limestone' ? COPING : CONCRETE_DARK;
  const shaft = pierPlan(thick, long, nose, centre), low = ringAt(f, shaft, foot), high = ringAt(f, shaft, top - .5);
  if (slot === 'limestone') coursedPier(mesh, f, centre, low, high, colour);
  else prism(mesh, slot, low, high, colour);
  prism(mesh, slot, ringAt(f, pierPlan(thick + .4, long + .4, nose, centre), top - .5), ringAt(f, pierPlan(thick + .4, long + .4, nose, centre), top), cap);
}
/** A concrete bent: round columns across under a cap beam. */
function bent(mesh: MeshBuilder, f: Frame, lo: number, hi: number, top: number, thick = 1.1) {
  const foot = footOf(f), cap = 1.25, count = Math.max(2, Math.round((hi - lo) / 6.5) + 1);
  for (let k = 0; k < count; k++) {
    const c = lo + 1.1 + (hi - lo - 2.2) * k / (count - 1);
    const ring = Array.from({ length: 12 }, (_, n) => [Math.cos(n / 12 * Math.PI * 2) * thick / 2, c + Math.sin(n / 12 * Math.PI * 2) * thick / 2] as [number, number]);
    prism(mesh, 'concrete', ringAt(f, ring, foot), ringAt(f, ring, top - cap), CONCRETE);
  }
  block(mesh, 'concrete', f, -thick / 2 - .15, thick / 2 + .15, lo + .2, hi - .2, top - cap, top, CONCRETE_DARK);
}
/**
 * A solid under the deck from `from` to `to` along the line: across the `band`, from the slab's underside down by
 * `deep(s)`. A haunched beam, a box girder, or an arch with its spandrels filled, by what `deep` is.
 */
function under(mesh: MeshBuilder, line: Line, from: number, to: number, band: (f: Frame) => [number, number], deep: (s: number) => number, slot: Slot, colour: P3, slab = SLAB, soffit: P3 = colour, skew = 0) {
  const count = Math.max(1, Math.round((to - from) / 1.5));
  const ring = (s: number, d: number): P3[] => { const [lo, hi] = band(line.at(s)), l = line.at(s + skew * lo), h = line.at(s + skew * hi); return [pt(l, lo, -slab), pt(l, lo, -slab - d), pt(h, hi, -slab - d), pt(h, hi, -slab)]; };
  for (let i = 0; i < count; i++) {
    const s0 = from + (to - from) * i / count, s1 = from + (to - from) * (i + 1) / count, p = ring(s0, deep(s0)), q = ring(s1, deep(s1));
    const centre = lerp3(lerp3(p[0], p[2], .5), lerp3(q[0], q[2], .5), .5);
    for (let k = 0; k < 3; k++) face(mesh, slot, p[k], q[k], q[k + 1], p[k + 1], centre, k === 1 ? soffit : colour);
    if (line.record.id === 'bank' || slot === 'limestone') {
      for (const edge of [0,3]) {
        const toe=edge === 0 ? 1 : 2, sign=edge===0?-1:1;
        const at=line.at(s0), side: P3=[at.nx*sign,0,at.nz*sign], up: P3=[0,1,0];
        const pFoot=offset(p[toe],side,.085), qFoot=offset(q[toe],side,.085);
        const lift=Math.min(.35,deep(s0)*.68), nextLift=Math.min(.35,deep(s1)*.68);
        const pTop=offset(pFoot,up,lift), qTop=offset(qFoot,up,nextLift);
        const tone: P3=colour.map(value=>value*1.10) as P3;
        face(mesh,slot,pFoot,qFoot,qTop,pTop,centre,tone,[s0,0,s1,0,s1,nextLift,s0,lift]);
        face(mesh,slot,p[toe],q[toe],qFoot,pFoot,centre,soffit);
        face(mesh,slot,pTop,qTop,offset(qTop,side,-.085),offset(pTop,side,-.085),centre,tone);
      }
    }
    if (slot === 'frame' && i > 0 && i % 8 === 0) {
      for (let k = 0; k < 3; k++) {
        const normal=unit(cross(sub(q[k],p[k]),sub(p[k+1],p[k])));
        const out=sub(lerp3(p[k],p[k+1],.5),centre);
        const sign = normal[0]*out[0]+normal[1]*out[1]+normal[2]*out[2] < 0 ? -1 : 1;
        weldBead(mesh,p[k],p[k+1],[normal[0]*sign,normal[1]*sign,normal[2]*sign],colour);
      }
    }
  }
}
/** How far below the slab an arch's underside lies at `s`: `crown` at the middle of [a, b], `spring` at its ends. */
const archDeep = (s: number, a: number, b: number, crown: number, spring: number) => {
  const u = Math.min(1, Math.abs((s - (a + b) / 2) / ((b - a) / 2 || 1)));
  return crown + (spring - crown) * (.65 * (1 - Math.sqrt(1 - u * u)) + .35 * u * u);
};
/** How far below the slab an arch from `a` to `b` may spring: to just above the summer's water or the ground, and no more than `share` of its span. */
function springOf(line: Line, a: number, b: number, share: number, slab = SLAB) {
  const room = (s: number) => { const f = line.at(s); return f.y - slab - Math.max(f.bed + .5, f.water === null ? -Infinity : LEVEL + .8); };
  return Math.max(1.3, Math.min(room(a), room(b), (b - a) * share));
}
/** A steel deck arch from `a` to `b`: riveted ribs side by side, posts up to the stringers under the deck, ties between the ribs. */
function steelArch(mesh: MeshBuilder, line: Line, a: number, b: number, colour: P3, slab = SLAB, skew = 0) {
  const mid = line.at((a + b) / 2), lo = mid.lo + 1.2, hi = mid.hi - 1.2, ribs = Math.max(3, Math.round((hi - lo) / 3.4) + 1);
  const spring = springOf(line, a, b, .3, slab), RIB = .85, deep = (s: number) => archDeep(s, a, b, 1.05, spring), panels = Math.max(6, Math.round((b - a) / 3.2));
  const at = (s: number, c: number, lift: number) => pt(line.at(s + skew * c), c, -slab - deep(s) + lift);
  for (let k = 0; k < ribs; k++) {
    const c = lo + (hi - lo) * k / (ribs - 1);
    for (let i = 0; i < panels; i++) {
      const s0 = a + (b - a) * i / panels, s1 = a + (b - a) * (i + 1) / panels, f = line.at(s0), side: P3 = [f.nx, 0, f.nz];
      ibeam(mesh, at(s0,c,RIB), at(s1,c,RIB), [0,1,0], side, .46, RIB, colour);
      if ((k === 0 || k === ribs-1) && i % 2 === 1) {
        const n: P3 = k === 0 ? [-side[0],0,-side[2]] : side;
        spliceCover(mesh,offset(at(s0,c,RIB*.5),n,.015),[f.tx,0,f.tz],[0,1,0],n,.49,RIB*.78,colour,false);
      }
      member(mesh, pt(line.at(s0 + skew * c), c, -slab - .22), pt(line.at(s1 + skew * c), c, -slab - .22), side, .3, .4, colour);
      if (i > 0 && deep(s0) - RIB > .7) laced(mesh, at(s0, c, RIB), pt(line.at(s0 + skew * c), c, -slab - .42), side, .24, .3, colour, true);
    }
  }
  for (let i = 0; i <= panels; i++) {
    const s = a + (b - a) * i / panels, f = line.at(s), along: P3 = [f.tx, 0, f.tz];
    member(mesh, at(s, lo, RIB / 2), at(s, hi, RIB / 2), along, .16, .3, colour);
    if (i < panels && i % 2 === 0) for (let k = 0; k + 1 < ribs; k++) {
      const c0 = lo + (hi - lo) * k / (ribs - 1), c1 = lo + (hi - lo) * (k + 1) / (ribs - 1), s1 = a + (b - a) * (i + 1) / panels;
      member(mesh, at(s, c0, RIB / 2), at(s1, c1, RIB / 2), [0, 1, 0], .1, .1, colour);
    }
  }
}

const DESIGNS: Record<string, (mesh: MeshBuilder, line: Line) => void> = {
  /**
   * The Alexandra Bridge (1900): a pin-connected cantilever truss. From Nepean Point an anchor arm of 75 m, the main
   * span of 169 m (two cantilever arms of 47 m carrying a suspended span of 75 m), a second anchor arm, then simple
   * spans of 75 m and a shorter one, and girders on trestle bents into Hull. The top chord climbs to towers 29 m
   * high over the two main piers and the bottom chord dips under them. The roadway runs between the trusses; outside
   * them the floor beams carry a lane on the east and the boardwalk on the west.
   */
  alexandra(mesh, line) {
    const colour = rgb('#64737a'), steel = { chord: .9, post: .75, colour, rolledSteel: true };
    // The trusses stand between the boardwalk and the roadway, and between the roadway and the east lane, wherever
    // those lie (the mapped decks drift a metre or so along the bridge), steadied over 40 m.
    const raw = (s: number): [number, number] => {
      const decks = line.decks(s), roads = decks.filter(d => d[2] === 'road');
      if (roads.length < 2) return [-9.45, -3.35];
      return [roads[0][0] - .35, (roads[0][1] + roads[1][0]) / 2];
    };
    const sides = (s: number): [number, number] => { let a = 0, b = 0, n = 0; for (let k = -20; k <= 20; k += 4) { const [p, q] = raw(s + k); a += p; b += q; n++; } return [a / n, b / n]; };
    const P = [18, 93, 262, 337, 412, 487, 545].map(s => Math.min(s, line.length - 20));
    const tower = (s: number, at: number, rise: number, reach: number) => Math.max(0, 1 - Math.abs(s - at) / reach) * rise;
    // The cantilever unit, from the first pier to the fourth.
    const panelRise = [0,16.0,16.9,17.9,18.9,19.9,21.3,23.3,25.6,23.3,21.0,19.2,17.6,16.2,16.2,16.2,16.2,16.2];
    const height = (s: number) => panelRise[Math.round(Math.min(s - P[0], P[3] - s) * 34 / (P[3] - P[0]))];
    const sag = (s: number) => tower(s, P[1], 7.25, 37.5) + tower(s, P[2], 7.25, 37.5);
    const floor: [number, number] = [line.at(200).lo - .2, line.at(200).hi + .2];
    const pieces = 34;
    truss(mesh, line, { from: P[0], to: P[3], panels: pieces, sides, height, sag, alexandraCantilever: true, inclined: false, diagonals: 'towers', ...steel, floor, clear: 5.2 }, SLAB);
    for (let k = 3; k < 6; k++) {
      const from = P[k], to = P[k + 1], length = to - from;
      truss(mesh, line, { from, to, panels: Math.max(5, Math.round(length / 9.4)), sides, height: s => 8 + Math.sin(Math.PI * (s - from) / length) * (length > 70 ? 4.5 : 2.5), inclined: true, diagonals: 'pratt', ...steel, floor, clear: 5.2 }, SLAB);
    }
    // Girders on steel trestle bents for the rest of the way into Hull.
    if (line.length - P[6] > 8) {
      plateGirders(mesh, line, P[6], line.length - 2, 1.5, 3, colour, SLAB);
      for (const s of even(P[6], line.length - 2, 12).slice(1, -1)) {
        const f = line.at(s), top = f.y - SLAB - 1.5;
        if (top - f.bed < 2) continue;
        for (const c of [f.lo + 1.5, (f.lo + f.hi) / 2, f.hi - 1.5]) member(mesh, pt(f, c, -SLAB - 1.5), [pt(f, c, 0)[0], f.foundation - .5, pt(f, c, 0)[2]], [f.tx, 0, f.tz], .45, .45, colour);
        member(mesh, pt(f, f.lo + 1, -SLAB - 1.7), pt(f, f.hi - 1, -SLAB - 1.7), [f.tx, 0, f.tz], .4, .5, colour);
      }
    }
    P.forEach((s, i) => {
      const f = line.at(s), top = f.y - SLAB - steel.chord * 1.15 - sag(s), [a, b] = sides(s);
      if (i === 0) {
        // The deck's underside over the abutment, at its lowest from the bank to the first panel point.
        let under = Infinity;
        for (let back = 0; back <= s; back += 3) under = Math.min(under, line.at(back).y - SLAB - .06);
        abutment(mesh, f, middleOf(f), f.hi - f.lo + 1, top, 'limestone', STONE, -1, s + 4, under);
        return;
      }
      if (i === 6) return;
      const main = i === 1 || i === 2;
      const chordBottom = f.y - SLAB - steel.chord / 2 - sag(s) - (main ? .31 : steel.chord * .575);
      alexandraPier(mesh, f, (a + b) / 2, main ? 22 : 16, main ? 8 : 6, chordBottom - .62);
      for (const trussSide of [a,b]) bearing(mesh, f, trussSide, chordBottom);
    });
    lamps(mesh, line, P[0] + 4, P[6] - 4, 37.5, colour, 'heritage');
  },

  /**
   * The Chief William Commanda Bridge (1880, rebuilt 1926), the old Prince of Wales railway bridge, now a path: single
   * track Pratt through trusses on limestone piers with cutwaters, six spans over the south channel and seven over the
   * north, where the second last is half as long again.
   */
  commanda(mesh, line) {
    const colour = rgb('#69574c'), stretches = line.aloft(2.5);
    stretches.forEach(([from, to], n) => {
      const north = n === stretches.length - 1 && stretches.length > 1;
      const piers = north ? spans(from, to, [1, 1, 1, 1, 1, 1.7, 1]) : even(from, to, (to - from) / 6);
      for (let i = 0; i + 1 < piers.length; i++) {
        const s0 = piers[i] + .6, s1 = piers[i + 1] - .6, f = line.at((s0 + s1) / 2), lo = f.lo - .6, hi = f.hi + .6;
        truss(mesh, line, { from: s0, to: s1, panels: Math.max(5, Math.round((s1 - s0) / 7)), sides: () => [lo, hi], height: () => 7.6, rolledSteel: true, inclined: true, diagonals: 'pratt', chord: .55, post: .45, colour, floor: [lo - .3, hi + .3], clear: 4.5 }, .45);
      }
      piers.forEach((s, i) => {
        const f = line.at(s), top = f.y - 1.6;
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), 8, top, 'limestone', STONE, i === 0 ? -1 : 1);
        else {
          stonePier(mesh, f, middleOf(f), 9, 3.6, top);
          pierJacket(mesh, f, middleOf(f), top);
        }
      });
    });
  },

  /**
   * The Chaudière crossing: short girder spans on old stone piers across the falls and islands, and the Union Bridge,
   * a Pennsylvania through truss of 1919 with twelve panels and 73 m, over the last channel into Gatineau.
   */
  chaudiere(mesh, line) {
    const colour = rgb('#59605e'), girder = rgb('#6c706e');
    const end = line.length - 6, start = Math.max(0, end - 72.6);
    for (const [from, to] of line.aloft(2)) {
      const stop = Math.min(to, start - 1);
      if (stop - from > 6) {
        const piers = even(from, stop, 18);
        plateGirders(mesh, line, from, stop, 1.4, 2.6, girder, SLAB);
        piers.forEach((s, i) => { const f = line.at(s); if (i > 0 && i < piers.length - 1 && f.y - f.bed > 3) stonePier(mesh, f, middleOf(f), f.hi - f.lo + 1.5, 2.8, f.y - SLAB - 1.4); });
      }
    }
    const f = line.at((start + end) / 2), lo = f.lo - .5, hi = f.hi + .5;
    truss(mesh, line, { from: start, to: end, panels: 12, sides: () => [lo, hi], height: s => 8.5 + Math.sin(Math.PI * (s - start) / (end - start)) * 3, rolledSteel: true, inclined: true, diagonals: 'pratt', chord: .7, post: .55, colour, floor: [lo - .2, hi + .2], clear: 5 }, SLAB);
    for (const s of [start, end]) { const g = line.at(s); stonePier(mesh, g, (lo + hi) / 2, hi - lo + 2, 4, g.y - SLAB - .7 * 1.15); }
  },

  /** The Portage Bridge (1973): steel plate girders on concrete wall piers, over the river either side of Victoria Island. */
  portage(mesh, line) {
    const colour = rgb('#6f7473');
    for (const [from, to] of line.aloft(2.5)) {
      const piers = even(from, to, 45);
      plateGirders(mesh, line, from, to, 2.4, 2.8, colour, SLAB, s => { const d = Math.min(...piers.map(p => Math.abs(p - s))); return Math.max(0, 1 - d / 10) * .8; });
      piers.forEach((s, i) => {
        const f = line.at(s);
        if (f.y - f.bed < 3.5) return;
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo, f.y - SLAB - 2.4, 'concrete', CONCRETE, i === 0 ? -1 : 1);
        else for (const band of [[f.lo + 1, middleOf(f) - .5], [middleOf(f) + .5, f.hi - 1]]) wallPier(mesh, f, (band[0] + band[1]) / 2, band[1] - band[0] - 3, 1.8, f.y - SLAB - 2.4 - .8);
      });
      lamps(mesh, line, from + 6, to - 6, 32, rgb('#5d6264'), 'modern');
    }
  },

  /** The Champlain Bridge (1928): low deck plate girders of about 20 m on round-nosed concrete piers, from island to island. */
  champlain(mesh, line) {
    const colour = rgb('#5e6467');
    for (const [from, to] of line.aloft(2)) {
      const piers = even(from, to, 20);
      plateGirders(mesh, line, from, to, 1.5, 2.5, colour, SLAB);
      piers.forEach((s, i) => {
        const f = line.at(s);
        if (f.y - f.bed < 2.5) return;
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo, f.y - SLAB - 1.5, 'concrete', CONCRETE, i === 0 ? -1 : 1);
        else wallPier(mesh, f, middleOf(f), f.hi - f.lo - 2.5, 1.6, f.y - SLAB - 1.5 - .1);
      });
      lamps(mesh, line, from + 4, to - 4, 34, rgb('#55595b'), 'modern');
    }
  },

  /** The Macdonald-Cartier Bridge (1965): five continuous spans of steel box girder, 618 m, on hammerhead piers. */
  macdonald(mesh, line) {
    const colour = rgb('#8a8f91'), [from, to] = line.aloft(2.5).reduce((a, b) => b[1] - b[0] > a[1] - a[0] ? b : a);
    const piers = spans(from, to, [105, 136, 136, 136, 105]);
    const deep = (s: number) => { const d = Math.min(...piers.slice(1, -1).map(p => Math.abs(p - s))); return 3.6 + Math.max(0, 1 - d / 34) ** 2 * 2.6; };
    const mid = line.at((from + to) / 2), centre = middleOf(mid);
    boxGirders(mesh, line, from, to, [[mid.lo + 2.2, centre - 1], [centre + 1, mid.hi - 2.2]], deep, colour, SLAB);
    piers.forEach((s, i) => {
      const f = line.at(s);
      if (i === 0 || i === piers.length - 1) { abutment(mesh, f, middleOf(f), f.hi - f.lo, f.y - SLAB - 3.6, 'concrete', CONCRETE, i === 0 ? -1 : 1); return; }
      hammerPier(mesh, f, middleOf(f), f.hi - f.lo - 3, 3, f.y - SLAB - deep(s));
    });
    lamps(mesh, line, from + 6, to - 6, 36, rgb('#6b7072'), 'modern');
  },

  /**
   * Pìdàban (2025), the footbridge from Major's Hill Park to Kìwekì Point over the road down to the Alexandra Bridge: a
   * curved steel box girder, painted, on tubular Y-shaped columns, nearly level from the park's edge to the top of the
   * point's cliff, with stainless guardrails and a lit handrail. The girder is a trapezoid narrower than the deck, whose
   * edges are carried out to it on ribs. Its columns stand on the lawn either side of the dip below the park and either
   * side of the road (the road's span is about 34 m); each end rests on a concrete abutment where the ground comes up
   * to the girder.
   */
  pidaban(mesh, line) {
    const paint = rgb('#d6d4cc'), shade = rgb('#b9b7af'), steel = rgb('#c3c6c8'), DEPTH = .45, DEEP = 1.1;
    const under = (f: Frame) => f.y - DEPTH, bottom = (f: Frame) => under(f) - DEEP;
    // The girder runs between the abutments: where the ground has fallen away below its underside, and back to where it
    // comes up again at the point.
    let from = 0, to = line.length;
    while (from < line.length / 2 && bottom(line.at(from)) - line.at(from).bed < .4) from += 2;
    while (to > line.length / 2 && bottom(line.at(to)) - line.at(to).bed < .4) to -= 2;
    const box = (f: Frame) => { const m = middleOf(f), top = (f.hi - f.lo) / 2 - 1.15, low = top - .75; return { m, top, low }; };
    const step = 2, count = Math.max(1, Math.round((to - from) / step));
    for (let i = 0; i < count; i++) {
      const s0 = from + (to - from) * i / count, s1 = from + (to - from) * (i + 1) / count, f = line.at(s0), g = line.at(s1), a = box(f), b = box(g);
      const ring = (fr: Frame, k: { m: number; top: number; low: number }): P3[] => [pt(fr, k.m - k.top, -DEPTH), pt(fr, k.m - k.low, -DEPTH - DEEP), pt(fr, k.m + k.low, -DEPTH - DEEP), pt(fr, k.m + k.top, -DEPTH)];
      const p = ring(f, a), q = ring(g, b), centre = lerp3(lerp3(p[0], p[2], .5), lerp3(q[0], q[2], .5), .5);
      for (let k = 0; k < 3; k++) face(mesh, 'frame', p[k], q[k], q[k + 1], p[k + 1], centre, k === 1 ? shade : paint);
      // A rib under each cantilever every other piece, tapering from the web out to the deck's edge.
      if (i % 2 === 0) for (const side of [-1, 1]) {
        const web = pt(f, a.m + side * a.top, -DEPTH - .02), edge = pt(f, side < 0 ? f.lo + .2 : f.hi - .2, -DEPTH - .02), low = pt(f, a.m + side * (a.top - .1), -DEPTH - .55);
        const along: P3 = [f.tx * .09, 0, f.tz * .09];
        for (const o of [1, -1]) face(mesh, 'frame', [web[0] + along[0] * o, web[1], web[2] + along[2] * o], [edge[0] + along[0] * o, edge[1], edge[2] + along[2] * o], [edge[0] + along[0] * o, edge[1] - .12, edge[2] + along[2] * o], [low[0] + along[0] * o, low[1], low[2] + along[2] * o], [web[0] - along[0] * o * 5, web[1] - .2, web[2] - along[2] * o * 5], paint);
      }
    }
    // The girder's ends are closed.
    for (const s of [from, to]) {
      const f = line.at(s), k = box(f), o = s === from ? -1 : 1;
      face(mesh, 'frame', pt(f, k.m - k.top, -DEPTH), pt(f, k.m + k.top, -DEPTH), pt(f, k.m + k.low, -DEPTH - DEEP), pt(f, k.m - k.low, -DEPTH - DEEP), [f.x - f.tx * o, f.y - 1, f.z - f.tz * o], paint);
    }
    // The abutments, back under the deck to the bridge's ends.
    abutment(mesh, line.at(from), middleOf(line.at(from)), line.at(from).hi - line.at(from).lo - .3, under(line.at(from)) - .02, 'concrete', CONCRETE, -1, from + 1, under(line.at(from)) - .02);
    abutment(mesh, line.at(to), middleOf(line.at(to)), line.at(to).hi - line.at(to).lo - .3, under(line.at(to)) - .02, 'concrete', CONCRETE, 1, line.length - to + 1, under(line.at(to)) - .02);
    // The Y columns: a tube from a round footing that forks across the bridge to the girder's two bottom corners.
    for (const s of [48, 76, 104, 138]) {
      if (s <= from + 4 || s >= to - 4) continue;
      const f = line.at(s), k = box(f), floor = f.bed, top = bottom(f), tall = top - floor;
      if (tall < 1.5) continue;
      const fork = top - Math.min(3.2, tall * .45), foot = pt(f, k.m, 0), stem: P3 = [foot[0], fork, foot[2]];
      prism(mesh, 'concrete', ringAt(f, Array.from({ length: 10 }, (_, n) => [Math.cos(n / 10 * Math.PI * 2) * .75, k.m + Math.sin(n / 10 * Math.PI * 2) * .75] as [number, number]), floor - .6), ringAt(f, Array.from({ length: 10 }, (_, n) => [Math.cos(n / 10 * Math.PI * 2) * .7, k.m + Math.sin(n / 10 * Math.PI * 2) * .7] as [number, number]), floor + .25), CONCRETE_DARK);
      const socket=local(f,0,k.m,floor+.28);
      block(mesh,'frame',f,-.52,.52,k.m-.52,k.m+.52,floor+.24,floor+.29,shade);
      tube(mesh, offset(socket,[0,1,0],-.01),offset(socket,[0,1,0],.075),.405,.385,paint,'frame',16);
      tube(mesh, [foot[0], floor + .2, foot[2]], stem, .36, .4, paint);
      for (const side of [-1, 1]) {
        const head = pt(f, k.m + side * (k.low - .25), -DEPTH - DEEP + .05);
        tube(mesh, stem, head, .36, .24, paint);
      }
      // A knuckle where the arms leave the stem.
      tube(mesh, [stem[0], stem[1] - .05, stem[2]], [stem[0], stem[1] + .45, stem[2]], .4, .3, paint);
    }
    // Stainless guardrails along both edges: posts, five rails and a handrail with a strip of light under it.
    const POST = 1.5, posts = Math.max(2, Math.round(line.length / POST));
    for (const [edge, inward] of [[(f: Frame) => f.lo + .07, 1], [(f: Frame) => f.hi - .07, -1]] as [(f: Frame) => number, number][]) {
      for (let n = 0; n <= posts; n++) {
        const f = line.at(line.length * n / posts), base = pt(f, edge(f), .1);
        member(mesh, base, [base[0], base[1] + .97, base[2]], [f.tx, 0, f.tz], .05, .012 * 3, steel, 'bridgeStainless');
      }
      for (let i = 0; i < Math.round(line.length / 2); i++) {
        const s0 = line.length * i / Math.round(line.length / 2), s1 = line.length * (i + 1) / Math.round(line.length / 2), f = line.at(s0), g = line.at(s1);
        for (const lift of [.3, .48, .66, .84]) member(mesh, pt(f, edge(f), lift), pt(g, edge(g), lift), [0, 1, 0], .016, .016, steel, 'bridgeStainless');
        member(mesh, pt(f, edge(f), 1.08), pt(g, edge(g), 1.08), [f.nx, 0, f.nz], .07, .05, steel, 'bridgeStainless');
        // The light under the handrail, turned in to the walk.
        const a = pt(f, edge(f) + inward * .03, 1.045), b = pt(g, edge(g) + inward * .03, 1.045);
        mesh.quad('lamp', a, b, [b[0] + f.nx * inward * .025, b[1] - .012, b[2] + f.nz * inward * .025], [a[0] + f.nx * inward * .025, a[1] - .012, a[2] + f.nz * inward * .025], [f.nx * inward * .5, -.86, f.nz * inward * .5], [0, 0, 1, 0, 1, 1, 0, 1], WHITE);
      }
    }
  },

  /**
   * The Mackenzie King Bridge (1951): a long viaduct of steel plate girders on concrete bents, from Elgin Street over
   * the driveway, the canal and Colonel By Drive to the Rideau Centre.
   */
  mackenzie(mesh, line) {
    const steel = rgb('#5d6964'), DEEP = 1.7;
    for (const [from, to] of line.aloft(2.5)) {
      const { piers } = supports(line, from, to, 26, 1), skew = line.record.skew ?? 0;
      const haunch = (s: number) => Math.max(0, 1 - Math.min(...piers.map(p => Math.abs(p - s))) / 7) * .5;
      plateGirders(mesh, line, from, to, DEEP, 2.9, steel, SLAB, haunch, skew);
      piers.forEach((s, i) => {
        const f = line.at(s), top = f.y - SLAB - DEEP - .5;
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo, top, 'concrete', CONCRETE, i === 0 ? -1 : 1, 5, f.y - SLAB - .05);
        else bent(mesh, askew(f, skew), f.lo + .6, f.hi - .6, top);
      });
      lamps(mesh, line, from + 5, to - 5, 30, rgb('#4b5154'), 'modern');
    }
  },

  /**
   * The Laurier Avenue Bridge (1900, doubled in 2003): green steel arches over the canal between limestone piers,
   * girders on stone piers over the driveways either side.
   */
  laurier(mesh, line) {
    const green = rgb('#3d6b55');
    for (const [from, to] of line.aloft(2.5)) {
      const { piers, wet } = supports(line, from, to, 22, 1.5), skew = line.record.skew ?? 0;
      for (let i = 0; i + 1 < piers.length; i++) {
        if (wet[i]) steelArch(mesh, line, piers[i] + 1.3, piers[i + 1] - 1.3, green, SLAB, skew);
        else plateGirders(mesh, line, piers[i], piers[i + 1], 1.4, 2.6, green, SLAB, undefined, skew);
      }
      piers.forEach((s, i) => {
        const f = line.at(s), beside = wet[i] || wet[i - 1];
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo + .6, f.y - SLAB - (beside ? .05 : 1.4), 'limestone', STONE, i === 0 ? -1 : 1, 5, f.y - SLAB - .05);
        else canalPier(mesh, askew(f, skew), f.lo - .3, f.hi + .3, f.y - SLAB - (beside ? .04 : 1.4), 2.6, 'limestone', STONE);
      });
      lamps(mesh, line, from + 4, to - 4, 24, rgb('#2f4a3d'), 'heritage');
    }
  },

  /**
   * The Corktown Footbridge (2006): a slender painted steel girder from Somerset Street to the university, deepening
   * over two piers at the canal's walls.
   */
  corktown(mesh, line) {
    const paint = rgb('#cfd2d0'), shade = rgb('#a8acaa'), DEPTH = .45, [from, to] = mainStretch(line, 1.5);
    const { piers } = supports(line, from, to, 44, .8), inner = piers.slice(1, -1);
    const deep = (s: number) => .5 + Math.max(0, 1 - Math.min(1e9, ...inner.map(p => Math.abs(p - s))) / 13) ** 2 * 1.05;
    under(mesh, line, from, to, f => [middleOf(f) - 1.25, middleOf(f) + 1.25], deep, 'frame', paint, DEPTH, shade);
    for (let s = from + 1; s < to; s += 2.5) { const f = line.at(s); member(mesh, pt(f, f.lo + .1, -DEPTH - .1), pt(f, f.hi - .1, -DEPTH - .1), [f.tx, 0, f.tz], .1, .2, paint); }
    for (const s of inner) { const f = askew(line.at(s), line.record.skew ?? 0); canalPier(mesh, f, middleOf(f) - 1.15, middleOf(f) + 1.15, f.y - DEPTH - deep(s) + .03, .75, 'concrete', CONCRETE, 'round'); }
    for (const [s, toward] of [[from, -1], [to, 1]] as [number, number][]) { const f = line.at(s); abutment(mesh, f, middleOf(f), f.hi - f.lo, f.y - DEPTH - .05, 'concrete', CONCRETE, toward, 3, f.y - DEPTH - .05); }
  },

  /** The Queensway crossing carries two concrete beam bridges over the canal and driveways. */
  queensway(mesh, line) {
    const THICK = 1.5, DEEP = 2.1;
    for (const [from, to] of line.aloft(3)) {
      const { piers } = supports(line, from, to, 32, 1.2), skew = line.record.skew ?? 0;
      concreteGirders(mesh, line, from, to, () => DEEP, THICK, skew);
      piers.forEach((s, i) => {
        const f = line.at(s), top = f.y - THICK - DEEP;
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo, top, 'concrete', CONCRETE, i === 0 ? -1 : 1, 5, f.y - THICK - .05);
        else canalPier(mesh, askew(f, skew), f.lo + 2, f.hi - 2, top, 1.5, 'concrete', CONCRETE, 'round');
      });
    }
  },

  /**
   * The Pretoria Bridge (1917, rebuilt 1981): a lift bridge. The span over the canal is steel and rises between four
   * limestone towers under copper roofs; the approaches are stone.
   */
  pretoria(mesh, line) {
    const steel = rgb('#2f3b36'), copper = rgb('#5c8f7b'), dark = rgb('#1d2422'), [from, to] = mainStretch(line, 1.5);
    // The canal narrows under it: the lift span is 22 m, square to the bridge, and its piers stand in the water.
    const run = wetRuns(line).reduce((a, b) => b[1] - b[0] > a[1] - a[0] ? b : a, [(from + to) / 2 - 11, (from + to) / 2 + 11] as [number, number]), middle = line.record.lane ?? (run[0] + run[1]) / 2, lift = [middle - 12.7, middle + 12.7];
    const piers = [...(lift[0] - from >= 5 ? even(from, lift[0], 15) : [lift[0]]), ...(to - lift[1] >= 5 ? even(lift[1], to, 15) : [lift[1]])], wet = piers.map(s => s === lift[0]);
    for (let i = 0; i + 1 < piers.length; i++) {
      const a = piers[i], b = piers[i + 1];
      if (wet[i]) plateGirders(mesh, line, a + 1.5, b - 1.5, 1.5, 2.4, steel, SLAB);
      else under(mesh, line, a, b, f => [f.lo + .15, f.hi - .15], s => archDeep(s, a, b, .45, springOf(line, a, b, .32)), 'limestone', STONE, SLAB, STONE_DARK);
    }
    piers.forEach((s, i) => {
      const f = line.at(s), beside = wet[i] || wet[i - 1];
      if (!beside) {
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo + .4, f.y - SLAB - .05, 'limestone', STONE, i === 0 ? -1 : 1, 3, f.y - SLAB - .05);
        else canalPier(mesh, f, f.lo + .15, f.hi - .15, f.y - SLAB - .03, 1.8, 'limestone', STONE);
        return;
      }
      canalPier(mesh, f, f.lo - .2, f.hi + .2, f.y - SLAB - .04, 3, 'limestone', STONE);
      // A tower at each end of the pier, clear of the walk: a shaft with a belt at the deck, a cornice, and a roof.
      for (const c of [f.lo - 1.75, f.hi + 1.75]) {
        const H = 1.55, foot = footOf(f), deck = f.y, top = deck + 6.4;
        block(mesh, 'limestone', f, -H, H, c - H, c + H, foot, top, STONE);
        block(mesh, 'limestone', f, -H - .18, H + .18, c - H - .18, c + H + .18, deck - .2, deck + .25, COPING);
        block(mesh, 'limestone', f, -H - .3, H + .3, c - H - .3, c + H + .3, top, top + .4, COPING);
        const eave: [number, number][] = [[-H - .45, c - H - .45], [H + .45, c - H - .45], [H + .45, c + H + .45], [-H - .45, c + H + .45]], peak: [number, number][] = [[-.25, c - .25], [.25, c - .25], [.25, c + .25], [-.25, c + .25]];
        prism(mesh, 'bridgeCopper', ringAt(f, eave, top + .4), ringAt(f, peak, top + 2.5), copper);
        // A tall window in each face.
        for (const [da, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) block(mesh, 'frame', f, da * (H + .03) - (da ? .03 : .34), da * (H + .03) + (da ? .03 : .34), c + dc * (H + .03) - (dc ? .03 : .34), c + dc * (H + .03) + (dc ? .03 : .34), deck + 2.3, deck + 4.9, dark);
      }
    });
    lamps(mesh, line, from + 3, to - 3, 19, rgb('#27302c'), 'heritage');
  },

  /**
   * The Flora Footbridge (2019), from Fifth Avenue to Clegg Street: a steel box girder on concrete piers that open in
   * a V along the bridge at the canal's banks.
   */
  flora(mesh, line) {
    const paint = rgb('#b4b8b6'), shade = rgb('#929694'), DEPTH = .45, [from, to] = mainStretch(line, 1.5);
    const { piers, wet } = supports(line, from, to, 26, 3);
    const banks = piers.filter((_, i) => i > 0 && i < piers.length - 1 && (wet[i] || wet[i - 1]));
    const deep = (s: number) => .85 + Math.max(0, 1 - Math.min(1e9, ...banks.map(p => Math.abs(p - s))) / 16) ** 2 * .55;
    under(mesh, line, from, to, f => [middleOf(f) - 1.35, middleOf(f) + 1.35], deep, 'frame', paint, DEPTH, shade);
    for (let s = from + 1; s < to; s += 2.5) { const f = line.at(s); member(mesh, pt(f, f.lo + .1, -DEPTH - .1), pt(f, f.hi - .1, -DEPTH - .1), [f.tx, 0, f.tz], .1, .2, paint); }
    piers.forEach((s, i) => {
      const f = askew(line.at(s), i === 0 || i === piers.length - 1 ? 0 : line.record.skew ?? 0), m = middleOf(f);
      if (i === 0 || i === piers.length - 1) { abutment(mesh, f, m, f.hi - f.lo, f.y - DEPTH - .05, 'concrete', CONCRETE, i === 0 ? -1 : 1, 3, f.y - DEPTH - .05); return; }
      const foot = footOf(f), ground = Math.max(f.bed, foot + .5);
      if (!banks.includes(s)) { block(mesh, 'concrete', f, -.35, .35, m - 1, m + 1, foot, f.y - DEPTH - deep(s) + .02, CONCRETE); return; }
      const cap = Math.min(f.y-DEPTH-deep(s)-.9, Math.max(ground+.35, ICE+.45));
      const ellipse = (y: number, expand: number) => ringAt(f,Array.from({length:24},(_,i): [number,number] => {
        const angle=i*Math.PI/12;
        return [Math.cos(angle)*(2.35+expand),m+Math.sin(angle)*(1.95+expand)];
      }),y);
      prism(mesh,'concrete',ellipse(foot,0),ellipse(cap-.12,0),CONCRETE_DARK);
      prism(mesh,'concrete',ellipse(cap-.12,.075),ellipse(cap,.035),CONCRETE);
      const base = local(f, 0, m, cap-.04);
      for (const reach of [-5.5, 5.5]) { const g = line.at(s + reach), head = pt(g, middleOf(g), -DEPTH - deep(s + reach) + .05); member(mesh, base, head, [f.nx, 0, f.nz], 2.3, .62, CONCRETE, 'concrete', true); }
    });
  },

  /**
   * The Bank Street Bridge (1912): concrete arches, one after another, from Lansdowne over the driveway, the canal and
   * Colonel By Drive, with a pilaster on every pier and lamps along its balustrade.
   */
  bank(mesh, line) {
    const tone = rgb('#b5af9f'), dark = rgb('#958f80');
    for (const [from, to] of line.aloft(2.5)) {
      // The arches are 23 m, set out from the one the skateway passes under, which it passes under by its middle.
      const SPAN = 23, lane = line.record.lane, skew = line.record.skew ?? 0;
      let piers = even(from, to, (to - from) / Math.max(1, Math.round((to - from) / SPAN)));
      if (lane !== undefined && lane > from + SPAN && lane < to - SPAN) {
        piers = [from];
        for (let s = lane - SPAN / 2 - Math.floor((lane - SPAN / 2 - from) / SPAN) * SPAN; s < to; s += SPAN) if (s - from > 7 && to - s > 7) piers.push(s);
        piers.push(to);
      }
      for (let i = 0; i + 1 < piers.length; i++) {
        const a = piers[i] + 1.1, b = piers[i + 1] - 1.1, spring = springOf(line, a, b, .42);
        under(mesh, line, a, b, f => [f.lo + .25, f.hi - .25], s => archDeep(s, a, b, .55, spring), 'concrete', tone, SLAB, dark, skew);
      }
      piers.forEach((s, i) => {
        const f = askew(line.at(s), i === 0 || i === piers.length - 1 ? 0 : skew);
        if (i === 0 || i === piers.length - 1) { abutment(mesh, f, middleOf(f), f.hi - f.lo, f.y - SLAB - .05, 'concrete', tone, i === 0 ? -1 : 1, 4, f.y - SLAB - .05); return; }
        canalPier(mesh, f, f.lo + .25, f.hi - .25, f.y - SLAB - .03, 2.2, 'concrete', tone);
        for (const c of [f.lo + .1, f.hi - .1]) {
          block(mesh, 'concrete', f, -.85, .85, c - .4, c + .4, footOf(f), f.y + 1.2, tone);
          block(mesh, 'concrete', f, -1, 1, c - .55, c + .55, f.y + 1.2, f.y + 1.45, dark);
        }
      });
      lamps(mesh, line, from + 3, to - 3, 23, rgb('#2c3832'), 'heritage');
    }
  },

  /** The Bronson Avenue Bridge (1959): haunched concrete beams on wall piers at the canal's banks and either side of the drives. */
  bronson(mesh, line) {
    for (const [from, to] of line.aloft(2.5)) {
      const { piers } = supports(line, from, to, 27, 1.2), inner = piers.slice(1, -1);
      const deep = (s: number) => 1.05 + Math.max(0, 1 - Math.min(1e9, ...inner.map(p => Math.abs(p - s))) / 9) ** 2 * 1.15;
      concreteGirders(mesh, line, from, to, deep, SLAB);
      piers.forEach((s, i) => {
        const f = line.at(s);
        if (i === 0 || i === piers.length - 1) abutment(mesh, f, middleOf(f), f.hi - f.lo, f.y - SLAB - 1, 'concrete', CONCRETE, i === 0 ? -1 : 1, 5, f.y - SLAB - .05);
        else canalPier(mesh, askew(f, line.record.skew ?? 0), f.lo + 1.3, f.hi - 1.3, f.y - SLAB - deep(s) + .03, 1.3, 'concrete', CONCRETE, 'round');
      });
      lamps(mesh, line, from + 5, to - 5, 30, rgb('#55595b'), 'modern');
    }
  },
};

/** Draws one bridge into the builder. */
export function writeBridge(mesh: MeshBuilder, record: BridgeRecord, bedAt?: (x: number, z: number) => number | null) {
  DESIGNS[record.id]?.(mesh, new Line(record, bridgeFrames(record, bedAt)));
}

export function buildBridge(record: BridgeRecord, frames: Frame[]) {
  const mesh = new MeshBuilder();
  DESIGNS[record.id]?.(mesh, new Line(record, frames));
  return finishPiece(mesh);
}

/** What a builder holds, measured from its low corner (`x`, `z`), and how far it reaches from there. */
export function finishPiece(mesh: MeshBuilder) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  mesh.slots.forEach(buffer => { const p = buffer.positions.data; for (let i = 0; i < buffer.positions.length; i += 3) { minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]); minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]); } });
  if (!Number.isFinite(minX)) minX = maxX = minZ = maxZ = 0;
  const x = Math.floor(minX), z = Math.floor(minZ), slots = new Map<Slot, GeneratedSlot>();
  mesh.slots.forEach((buffer, slot) => {
    const positions = new Float32Array(buffer.positions.length), world = buffer.positions.data;
    for (let i = 0; i < positions.length; i += 3) { positions[i] = world[i] - x; positions[i + 1] = world[i + 1]; positions[i + 2] = world[i + 2] - z; }
    slots.set(slot, { positions, normals: buffer.normals.done(), uvs: buffer.uvs.done(), colors: buffer.colors.done(), indices: buffer.indices.done() });
  });
  return { slots, x, z, wide: Math.ceil(maxX) - x, deep: Math.ceil(maxZ) - z, triangles: mesh.triangles };
}
