import { ShapeUtils, Vector2 } from 'three';
import type { MeshBuilder } from '../shared/generate';
import type { Ground } from '../shared/types';

type Pt = [number, number];
const cross = (a: Pt, b: Pt, p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

/** Water is flat, so each body is written once as a whole polygon at its level. */
export function writeWater(mesh: MeshBuilder, ground: Ground) {
  const { xs, zs } = ground, minX = xs[0], maxX = xs[xs.length - 1], minZ = Math.min(zs[0], zs[zs.length - 1]), maxZ = Math.max(zs[0], zs[zs.length - 1]);
  for (const surface of ground.surfaces) {
    if (surface.level === undefined) continue;
    const ring = surface.rings[0] as Pt[];
    if (!ring.some(p => p[0] >= minX && p[0] <= maxX && p[1] >= minZ && p[1] <= maxZ)) continue;
    const buffer = mesh.buffer('water'), base = buffer.positions.length / 3, points = surface.rings.flat();
    // (The canal's water is marked in its colour, which no water material reads: the viewer moves it down to the winter's
    // ice. A lock chamber that is drained for the winter carries 2 there, then its summer's level and its winter's.)
    for (const [x, z] of points) { buffer.positions.push(x, surface.level, z); buffer.normals.push(0, 1, 0); buffer.uvs.push(x, z); if (surface.canal) buffer.colors.push(0, 1, 1); else if (surface.drained !== undefined) buffer.colors.push(2, surface.level, surface.drained); else buffer.colors.push(1, 1, 1); }
    for (const face of ShapeUtils.triangulateShape(surface.rings[0].map(p => new Vector2(p[0], p[1])), surface.rings.slice(1).map(hole => hole.map(p => new Vector2(p[0], p[1]))))) {
      const [p, q, r] = face.map(index => points[index] as Pt);
      buffer.indices.push(...(cross(p, q, r) > 0 ? [base + face[0], base + face[2], base + face[1]] : [base + face[0], base + face[1], base + face[2]]));
    }
  }
}
