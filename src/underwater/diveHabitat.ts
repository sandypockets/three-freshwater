import type { AddDiveInstances } from './diveInstances';
import * as THREE from 'three';
import { wetMaterial, type bedTextures } from './diveMaterials';
import type { DiveWater } from '../water/diveWaters';

const fraction = (n: number) => n - Math.floor(n);
const noise = (i: number, j: number, k = 0) => fraction(Math.sin(i * 98.21 + j * 55.73 + k * 32.71) * 43758.5453);
const tau = Math.PI * 2;

function plant(pondweed: boolean) {
  const pos: number[] = [],
    color: number[] = [],
    index: number[] = [];
  const dark = new THREE.Color('#344623'),
    olive = new THREE.Color(pondweed ? '#829c47' : '#91ae58'),
    light = new THREE.Color('#bad16d');
  const tone = new THREE.Color();
  function ribbon(a: number, height: number, spread: number, base: number[], width: number, leaf: boolean) {
    const k = pos.length / 3,
      segments = leaf ? 4 : 8;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments,
        curl = a + t * 0.92,
        bend = spread * t ** 1.6;
      const x = base[0] + Math.cos(curl) * bend,
        z = base[2] + Math.sin(curl) * bend,
        y = base[1] + height * (t - 0.17 * t * t);
      const half =
        width * (leaf ? Math.sin(Math.PI * t) ** 0.7 + 0.015 : (1 - t ** 3) * (0.6 + 0.4 * Math.sin(Math.PI * t)) + 0.005);
      for (const side of [-1, 0, 1]) {
        pos.push(x - Math.sin(curl) * side * half, y + (side === 0 ? 0.002 : 0), z + Math.cos(curl) * side * half);
        tone
          .copy(dark)
          .lerp(olive, 0.12 + 0.82 * t)
          .lerp(light, side === 0 ? 0.19 : 0.025);
        color.push(tone.r, tone.g, tone.b);
      }
      if (i) {
        const b = k + i * 3;
        index.push(b - 3, b, b - 2, b - 2, b, b + 1, b - 2, b + 1, b - 1, b - 1, b + 1, b + 2);
      }
    }
  }
  if (pondweed) {
    for (let stem = 0; stem < 3; stem++) {
      const a = stem * 2.4,
        h = 0.64 + noise(stem, 1) * 0.64,
        b = 0.1 + noise(stem, 3) * 0.17;
      ribbon(a, h, b, [0, 0, 0], 0.007, false);
      for (let pair = 1; pair < 10; pair++) {
        const t = pair / 12,
          curl = a + t * 0.92,
          radius = b * t ** 1.6;
        const base = [Math.cos(curl) * radius, h * (t - 0.17 * t * t), Math.sin(curl) * radius];
        for (let j = 0; j < 2; j++)
          ribbon(a + pair * 2.4 + j * Math.PI, 0.11 * (1 - t * 0.6), 0.13 * (1 - t * 0.4), base, 0.022, true);
      }
    }
  } else
    for (let i = 0; i < 9; i++)
      ribbon(i * 2.4, 0.45 + noise(i, 4) * 0.65, 0.17 + noise(i, 7) * 0.35, [0, 0, 0], 0.013 + noise(i, 9) * 0.014, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function stone() {
  const g = new THREE.IcosahedronGeometry(1, 1),
    points = g.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i),
      y = points.getY(i),
      z = points.getZ(i);
    const r = 0.92 + 0.12 * Math.sin(x * 3.2 + y * 2.6) * Math.cos(z * 3 + x);
    points.setXYZ(i, x * r, y * r + 0.05 * Math.sin(z * 5), z * r);
  }
  g.computeVertexNormals();
  return g;
}

export function createHabitat(addInstances: AddDiveInstances, textures: ReturnType<typeof bedTextures>) {
  const plantMat = wetMaterial(
    { side: THREE.DoubleSide, vertexColors: true, roughness: 0.72 },
    `
    float phase=instanceMatrix[3].x*.53+instanceMatrix[3].z*.31;
    transformed.x+=position.y*position.y*(.065+.09*sin(diveTime*1.2+phase+position.y));
    transformed.z+=position.y*position.y*.05*cos(diveTime*.75+phase);
  `,
  );
  const mineral = wetMaterial({
    map: textures.rock,
    normalMap: textures.relief,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.91,
  });
  const make = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
    const mesh = new THREE.InstancedMesh(g, m, n);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    addInstances(mesh, m === plantMat ? 0.3 : 0);
    return mesh;
  };
  const rocks = make(stone(), mineral, 2500),
    grass = make(plant(false), plantMat, 1600),
    herbs = make(plant(true), plantMat, 300);
  const pose = new THREE.Object3D(),
    tone = new THREE.Color();
  return (water: DiveWater, x: number, z: number) => {
    for (const mesh of [rocks, grass, herbs]) mesh.count = 0;
    function place(
      mesh: THREE.InstancedMesh,
      px: number,
      py: number,
      pz: number,
      angle: number,
      sx: number,
      sy: number,
      sz: number,
      tilt = 0,
    ) {
      if (mesh.count === mesh.instanceMatrix.count) return;
      pose.position.set(px, py, pz);
      pose.rotation.set(0, angle, tilt);
      pose.scale.set(sx, sy, sz);
      pose.updateMatrix();
      mesh.setMatrixAt(mesh.count++, pose.matrix);
    }
    const spacing = 2.7;
    for (let i = Math.floor(x / spacing) - 15; i <= Math.floor(x / spacing) + 15; i++)
      for (let j = Math.floor(z / spacing) - 15; j <= Math.floor(z / spacing) + 15; j++) {
        const px = (i + noise(i, j, 1)) * spacing,
          pz = (j + noise(i, j, 2)) * spacing,
          deep = water.depth(px, pz);
        if (deep < 0.35) continue;
        const field = 0.5 + 0.5 * Math.sin(px * 0.17 + Math.cos(pz * 0.23) * 1.5) * Math.cos(pz * 0.19),
          roll = noise(i, j, 3);
        const n = 2 + Math.floor(noise(i, j, 4) * 3);
        for (let k = 0; k < n; k++) {
          const rx = px + noise(i, j, k + 10) - 0.5,
            rz = pz + noise(i, j, k + 30) - 0.5;
          const size = 0.03 + noise(i, j, k + 40) ** 4 * (k === 0 && roll > 0.77 ? 0.93 : 0.27),
            before = rocks.count;
          place(
            rocks,
            rx,
            water.bed(rx, rz) + size * 0.075,
            rz,
            noise(i, j, k + 60) * tau,
            size * 1.4,
            size * (0.38 + roll * 0.4),
            size,
            0.17 * roll,
          );
          if (before !== rocks.count)
            rocks.setColorAt(before, tone.setHSL(0.11 + roll * 0.12, 0.07 + roll * 0.09, 0.46 + noise(i, j, k + 50) * 0.28));
        }
        if (deep < 10 && field + roll * 0.47 > 0.64 + deep * 0.032) {
          for (let k = 0; k < 2 + Math.floor(roll * 6); k++) {
            const sx = px + noise(i, j, 80 + k) * 1.5 - 0.75,
              sz = pz + noise(i, j, 95 + k) * 1.5 - 0.75,
              d = water.depth(sx, sz);
            const size = Math.min(d * 0.6, 0.34 + 0.93 * noise(i, j, 111 + k));
            if (d > 0.38)
              place(
                k === 0 && roll > 0.61 ? herbs : grass,
                sx,
                water.bed(sx, sz) - 0.05,
                sz,
                noise(i, j, 130 + k) * tau,
                size,
                size,
                size,
              );
          }
        }
      }
    for (const mesh of [rocks, grass, herbs]) mesh.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  };
}
