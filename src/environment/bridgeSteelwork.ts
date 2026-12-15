import type { MeshBuilder } from '../shared/generate';
import { cross, sub, unit, lerp3, offset, type P3 } from './bridgeVectors';

type UV = [number, number];
const up: P3 = [0, 1, 0];
const scale = (p: P3, f: number): P3 => [p[0] * f, p[1] * f, p[2] * f];
const dot = (p: P3, q: P3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const around = (centre: P3, x: P3, y: P3, u: number, v: number) => offset(offset(centre, x, u), y, v);

const spliceDome = [
  [1, 0, 0.2],
  [0.76, 0.48, 0.65],
  [0.37, 0.7, 0.88],
];
const boltHead = [
  [1, 0, 0.2],
  [1, 0.52, 0.32],
  [0.83, 0.66, 0.96],
];
const smallDome = [[1, 0, 0.44]];

function rivetButton(
  mesh: MeshBuilder,
  seat: P3,
  x: P3,
  y: P3,
  normal: P3,
  radius: number,
  colour: P3,
  head: 'splice' | 'small' | 'bolt' = 'small',
) {
  const buffer = mesh.buffer('rivetedSteel');
  const start = buffer.positions.length / 3;
  const segments = head === 'bolt' ? 6 : head === 'splice' ? 10 : 7;
  const rings = head === 'bolt' ? boltHead : head === 'splice' ? spliceDome : smallDome;
  const forward = dot(cross(x, y), normal) > 0;
  for (const [r, h, rise] of rings) {
    for (let i = 0; i < segments; i++) {
      const t = (i * Math.PI * 2) / segments,
        u = r * Math.cos(t),
        v = r * Math.sin(t);
      buffer.positions.push(...offset(around(seat, x, y, u * radius, v * radius), normal, h * radius));
      buffer.normals.push(...unit(around(scale(normal, rise), x, y, u, v)));
      buffer.colors.push(...colour);
      buffer.uvs.push(u, v);
    }
  }
  const tip = start + segments * rings.length;
  buffer.positions.push(...offset(seat, normal, (head === 'splice' ? 0.76 : 0.66) * radius));
  buffer.normals.push(...normal);
  buffer.colors.push(...colour);
  buffer.uvs.push(0, 0);
  const triangle = (a: number, b: number, c: number) => buffer.indices.push(a, forward ? b : c, forward ? c : b);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    for (let row = 0; row < rings.length - 1; row++) {
      const a = start + row * segments + i,
        b = start + row * segments + j;
      triangle(a, b, a + segments);
      triangle(b, b + segments, a + segments);
    }
    triangle(tip - segments + i, tip - segments + j, tip);
  }
}

export function rivetedPlate(mesh: MeshBuilder, joint: P3, side: P3, halfWidth: number, colour: P3) {
  const x: P3 = [-side[2], 0, side[0]];
  const columns = [-0.36, 0.36],
    rows = [-0.52, -0.28, 0.28, 0.52],
    radius = 0.044;
  const outline: UV[] = [
    [-0.48, -0.65],
    [0.48, -0.65],
    [0.48, 0.65],
    [-0.48, 0.65],
  ];
  for (const sign of [-1, 1]) {
    const n = scale(side, sign),
      face = offset(joint, n, halfWidth + 0.034);
    const point = (u: number, v: number) => around(face, x, up, u, v);
    for (let i = 0; i < 4; i++) {
      const a = point(...outline[i]),
        b = point(...outline[(i + 1) % 4]);
      const outward = unit(sub(lerp3(a, b, 0.5), face));
      mesh.quad(
        'frame',
        a,
        b,
        offset(b, n, -0.068),
        offset(a, n, -0.068),
        outward,
        [0, 0, 1, 0, 1, 0.068, 0, 0.068],
        colour,
      );
    }
    for (const [i, u] of columns.entries())
      for (const [j, v] of rows.entries()) {
        const loX = i === 0 ? -0.48 : 0,
          hiX = i === 0 ? 0 : 0.48;
        const loY = j === 0 ? -0.65 : (rows[j - 1] + v) * 0.5,
          hiY = j === rows.length - 1 ? 0.65 : (rows[j + 1] + v) * 0.5;
        const coords: UV[] = [
          [loX, loY],
          [hiX, loY],
          [hiX, hiY],
          [loX, hiY],
        ];
        mesh.quad(
          'rivetedSteel',
          point(loX, loY),
          point(hiX, loY),
          point(hiX, hiY),
          point(loX, hiY),
          n,
          coords.flatMap(([a, b]) => [(a - u) / radius, (b - v) / radius]),
          colour,
        );
        rivetButton(mesh, point(u, v), x, up, n, radius, colour, 'splice');
      }
  }
}

export function rolledChannel(mesh: MeshBuilder, a: P3, b: P3, x: P3, y: P3, width: number, depth: number, colour: P3) {
  const w = width * 0.5,
    h = depth * 0.5,
    lip = Math.min(0.026, depth * 0.19),
    toe = lip * 0.45;
  const section: UV[] = [
    [-w + toe, h],
    [w - toe, h],
    [w, h - toe],
    [w, -h + toe],
    [w - toe, -h],
    [w - lip, -h],
    [w - lip * 1.3, h - lip * 1.8],
    [w - lip * 2, h - lip],
    [-w + lip * 2, h - lip],
    [-w + lip * 1.3, h - lip * 1.8],
    [-w + lip, -h],
    [-w + toe, -h],
    [-w, -h + toe],
    [-w, h - toe],
  ];
  const length = Math.hypot(...sub(b, a));
  for (let i = 0; i < section.length; i++) {
    const [u, v] = section[i],
      [uu, vv] = section[(i + 1) % section.length];
    const outward = unit(around([0, 0, 0], x, y, v - vv, uu - u));
    const shadow = i >= 5 && i <= 9 ? 0.67 : i === 0 ? 1 : 0.87;
    mesh.quad(
      'frame',
      around(a, x, y, u, v),
      around(b, x, y, u, v),
      around(b, x, y, uu, vv),
      around(a, x, y, uu, vv),
      outward,
      [0, 0, length, 0, length, Math.hypot(uu - u, vv - v), 0, Math.hypot(uu - u, vv - v)],
      scale(colour, shadow),
    );
  }
}

function fastenedFace(
  mesh: MeshBuilder,
  corners: [P3, P3, P3, P3],
  seat: P3,
  x: P3,
  y: P3,
  normal: P3,
  radius: number,
  colour: P3,
) {
  const uv = corners.flatMap((p) => {
    const delta = sub(p, seat);
    return [dot(delta, x) / radius, dot(delta, y) / radius];
  });
  mesh.quad('rivetedSteel', ...corners, normal, uv, colour);
}

export function connectionAngle(mesh: MeshBuilder, corner: P3, along: P3, across: P3, colour: P3) {
  const thickness = 0.014;
  for (const [leg, normal, drop] of [
    [along, across, 0.48],
    [across, along, 0.93],
  ] as [P3, P3, number][]) {
    const origin = offset(corner, normal, thickness);
    const width = 0.15,
      rows = drop > 0.6 ? 4 : 2;
    const lower = offset(origin, up, -drop);
    const edge = offset(origin, leg, width),
      toe = offset(lower, leg, width);
    mesh.quad(
      'frame',
      edge,
      toe,
      offset(toe, normal, -thickness),
      offset(edge, normal, -thickness),
      leg,
      [0, 0, drop, 0, drop, thickness, 0, thickness],
      colour,
    );
    for (let i = 0; i < rows; i++) {
      const high = offset(origin, up, (-drop * i) / rows),
        low = offset(origin, up, (-drop * (i + 1)) / rows);
      const seat = offset(lerp3(high, low, 0.5), leg, width * 0.55);
      fastenedFace(
        mesh,
        [high, low, offset(low, leg, width), offset(high, leg, width)],
        seat,
        leg,
        up,
        normal,
        0.029,
        colour,
      );
      rivetButton(mesh, seat, leg, up, normal, 0.029, colour);
    }
  }
}

export function lateralGusset(mesh: MeshBuilder, joint: P3, nextChord: P3, opposite: P3, colour: P3) {
  const x = unit(sub(nextChord, joint)),
    y = unit(sub(opposite, joint));
  let normal = unit(cross(x, y));
  if (normal[1] > 0) normal = scale(normal, -1);
  const origin = offset(joint, normal, 0.141);
  const vertices = [
    around(origin, x, y, -0.2, -0.24),
    around(origin, x, y, 1.13, -0.24),
    around(origin, x, y, -0.2, 0.98),
  ];
  const middle = lerp3(lerp3(vertices[0], vertices[1], 0.5), vertices[2], 1 / 3);
  for (let i = 0; i < 3; i++) {
    const a = vertices[i],
      b = vertices[(i + 1) % 3],
      prev = vertices[(i + 2) % 3];
    const seat = lerp3(a, middle, 0.39),
      edge = unit(sub(lerp3(a, b, 0.5), middle));
    fastenedFace(mesh, [a, lerp3(a, b, 0.5), middle, lerp3(a, prev, 0.5)], seat, x, y, normal, 0.039, colour);
    rivetButton(mesh, seat, x, y, normal, 0.039, colour);
    mesh.quad(
      'frame',
      a,
      b,
      offset(b, normal, -0.045),
      offset(a, normal, -0.045),
      edge,
      [0, 0, 1, 0, 1, 0.045, 0, 0.045],
      colour,
    );
  }
  mesh.tri(
    'frame',
    offset(vertices[0], normal, -0.045),
    offset(vertices[1], normal, -0.045),
    offset(vertices[2], normal, -0.045),
    scale(normal, -1),
    [0, 0, 1, 0, 0, 1],
    colour,
  );
}

export function laceStrap(
  mesh: MeshBuilder,
  a: P3,
  b: P3,
  normal: P3,
  width: number,
  colour: P3,
  outerLap: boolean,
  first: boolean,
  last: boolean,
) {
  const d = unit(sub(b, a)),
    across = unit(cross(normal, d));
  const x = unit(cross(Math.abs(normal[1]) > 0.98 ? [0, 0, 1] : up, normal)),
    y = unit(cross(normal, x));
  const radius = width * 0.255,
    h = width * 0.5,
    thick = 0.023;
  const flatA = offset(a, normal, thick * 0.5),
    flatB = offset(b, normal, thick * 0.5),
    mid = lerp3(flatA, flatB, 0.5);
  const ends = [offset(flatA, d, -h * 0.68), mid, offset(flatB, d, h * 0.68)];
  for (let i = 0; i < 2; i++) {
    const seat = i === 0 ? flatA : flatB,
      p0 = ends[i],
      p1 = ends[i + 1];
    const front = [offset(p0, across, -h), offset(p1, across, -h), offset(p1, across, h), offset(p0, across, h)] as [
      P3,
      P3,
      P3,
      P3,
    ];
    fastenedFace(mesh, front, seat, x, y, normal, radius, colour);
  }
  const corners = [
    offset(ends[0], across, -h),
    offset(ends[2], across, -h),
    offset(ends[2], across, h),
    offset(ends[0], across, h),
  ] as [P3, P3, P3, P3];
  const back = corners.map((p) => offset(p, normal, -thick)) as [P3, P3, P3, P3];
  mesh.quad('frame', ...back, scale(normal, -1), [0, 0, 1, 0, 1, width, 0, width], scale(colour, 0.76));
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    mesh.quad(
      'frame',
      corners[i],
      corners[j],
      back[j],
      back[i],
      unit(cross(sub(corners[j], corners[i]), normal)),
      [0, 0, 1, 0, 1, thick, 0, thick],
      colour,
    );
  }
  if (outerLap || first) rivetButton(mesh, flatA, x, y, normal, radius, colour);
  if (outerLap || last) rivetButton(mesh, flatB, x, y, normal, radius, colour);
}

export function spliceCover(
  mesh: MeshBuilder,
  joint: P3,
  along: P3,
  upright: P3,
  normal: P3,
  width: number,
  height: number,
  colour: P3,
  bolted = true,
) {
  const seat = offset(joint, normal, 0.024);
  const half = width / 2,
    rise = height / 2,
    radius = Math.min(0.037, width * 0.092);
  const rows = Math.max(2, Math.min(5, Math.round(height / 0.23)));
  const point = (u: number, v: number) => around(seat, along, upright, u, v);
  const corners = [point(-half, -rise), point(half, -rise), point(half, rise), point(-half, rise)];
  const sides = [scale(upright, -1), along, upright, scale(along, -1)];
  for (let i = 0; i < 4; i++) {
    const a = corners[i],
      b = corners[(i + 1) % 4];
    mesh.quad(
      'frame',
      a,
      b,
      offset(b, normal, -0.026),
      offset(a, normal, -0.026),
      sides[i],
      [0, 0, 1, 0, 1, 0.026, 0, 0.026],
      colour,
    );
  }
  for (const col of [-1, 1])
    for (let r = 0; r < rows; r++) {
      const u = col * half * 0.52,
        v0 = -rise + (r * height) / rows,
        v1 = v0 + height / rows;
      const left = col < 0 ? -half : 0,
        right = left + half;
      const centre = point(u, (v0 + v1) * 0.5);
      fastenedFace(
        mesh,
        [point(left, v0), point(right, v0), point(right, v1), point(left, v1)],
        centre,
        along,
        upright,
        normal,
        radius,
        colour,
      );
      rivetButton(mesh, centre, along, upright, normal, radius, colour, bolted ? 'bolt' : 'small');
    }
}

export function weldBead(mesh: MeshBuilder, a: P3, b: P3, normal: P3, colour: P3) {
  const across = unit(cross(normal, sub(b, a)));
  for (const side of [-1, 1]) {
    const bevel = unit(offset(normal, across, side * 0.72));
    mesh.quad(
      'frame',
      offset(a, across, side * 0.015),
      offset(b, across, side * 0.015),
      offset(b, normal, 0.009),
      offset(a, normal, 0.009),
      bevel,
      [0, 0, 1, 0, 1, 0.018, 0, 0.018],
      colour,
    );
  }
}
