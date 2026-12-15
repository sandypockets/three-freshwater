import type { Slot } from './types';
type P3 = [number, number, number];

export class Grow<T extends Float32Array | Float64Array | Uint32Array> {
  /** What has been written lies in the first `length` of this; it is replaced when it grows, so do not hold on to it. */
  data: T;
  length = 0;
  constructor(private readonly make: new (length: number) => T) { this.data = new make(96); }
  push(...values: number[]) {
    const count = values.length, end = this.length + count;
    if (end > this.data.length) { const grown = new this.make(Math.max(end, this.data.length * 2)); grown.set(this.data.subarray(0, this.length)); this.data = grown; }
    const data = this.data;
    for (let i = 0, at = this.length; i < count; i++) data[at + i] = values[i];
    this.length = end;
  }
  /** Makes room for `count` more values and says where they start: whoever asked writes them into `data`. */
  take(count: number) {
    const at = this.length, end = at + count;
    if (end > this.data.length) { const grown = new this.make(Math.max(end, this.data.length * 2)); grown.set(this.data.subarray(0, this.length)); this.data = grown; }
    this.length = end;
    return at;
  }
  /** A copy of what has been written. */
  done() { return this.data.slice(0, this.length) as T; }
}

export class SlotBuffer {
  /** In world coordinates, which single precision does not hold to the millimetre far from the centre. */
  positions = new Grow(Float64Array);
  normals = new Grow(Float32Array);
  uvs = new Grow(Float32Array);
  colors = new Grow(Float32Array);
  indices = new Grow(Uint32Array);
}

export class MeshBuilder {
  readonly slots = new Map<Slot, SlotBuffer>();

  buffer(slot: Slot) {
    let buffer = this.slots.get(slot);
    if (!buffer) this.slots.set(slot, buffer = new SlotBuffer());
    return buffer;
  }

  quad(slot: Slot, p0: P3, p1: P3, p2: P3, p3: P3, n: P3, uv: number[], color: P3) {
    const buffer = this.buffer(slot);
    const base = buffer.positions.length / 3;
    buffer.positions.push(...p0, ...p1, ...p2, ...p3);
    for (let i = 0; i < 4; i++) { buffer.normals.push(...n); buffer.colors.push(...color); }
    buffer.uvs.push(...uv);
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const facing = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (facing >= 0) buffer.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else buffer.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  tri(slot: Slot, p0: P3, p1: P3, p2: P3, n: P3, uv: number[], color: P3) {
    const buffer = this.buffer(slot);
    const base = buffer.positions.length / 3;
    buffer.positions.push(...p0, ...p1, ...p2);
    for (let i = 0; i < 3; i++) { buffer.normals.push(...n); buffer.colors.push(...color); }
    buffer.uvs.push(...uv);
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const facing = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (facing >= 0) buffer.indices.push(base, base + 1, base + 2);
    else buffer.indices.push(base, base + 2, base + 1);
  }

  get triangles() {
    let count = 0;
    this.slots.forEach(buffer => { count += buffer.indices.length / 3; });
    return count;
  }
}

export interface GeneratedSlot {
  sphere?: [number, number, number, number];
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}
