import type { AddDiveInstances } from './diveInstances';
import * as THREE from 'three';
import { wetMaterial } from './diveMaterials';
import { diveSites, type DiveWater } from '../water/diveWaters';

const unit = (n: number) => THREE.MathUtils.euclideanModulo(Math.sin(n * 53.283) * 41723.15, 1);

function featheryLeaf() {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.lineCap = 'round';
  c.fillStyle = '#697e4c';
  c.fillRect(0, 0, 8, 128);
  for (let j = 1; j < 10; j++) {
    const t = j / 11,
      x = 51 + 3 * Math.sin(t * 2),
      y = 121 - 112 * t;
    const spread = 32 * (1 - t * 0.65) * Math.sin(Math.PI * (0.13 + 0.78 * t));
    for (const sign of [-1, 1]) {
      c.strokeStyle = j % 3 ? '#9baf69' : '#bcc383';
      c.lineWidth = 3.3 - t;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + sign * spread * 0.52, y - 7, x + sign * spread, y - 24 + t * 9);
      c.stroke();
      for (let k = 1; k < 4; k++) {
        const a = k / 4;
        c.lineWidth = 1.8;
        c.beginPath();
        c.moveTo(x + sign * spread * a, y - a * (24 - t * 9));
        c.lineTo(x + sign * (spread * a + 4), y - a * (24 - t * 9) - 9);
        c.stroke();
      }
    }
  }
  c.strokeStyle = '#98a864';
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(51, 123);
  c.quadraticCurveTo(58, 55, 53, 7);
  c.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function crown() {
  const vertices: number[] = [],
    uv: number[] = [],
    col: number[] = [],
    indices: number[] = [];
  function point(x: number, y: number, z: number, u: number, v: number, tone: number) {
    vertices.push(x, y, z);
    uv.push(u, v);
    col.push(0.83 * tone, tone, 0.74 * tone);
  }
  function strip(previous: number, next: number) {
    indices.push(previous, previous + 1, next, next, previous + 1, next + 1);
  }
  for (let shoot = 0; shoot < 5; shoot++) {
    const a = shoot * 2.39996,
      h = 0.52 + 0.62 * unit(shoot + 71),
      bend = 0.16 + 0.37 * unit(shoot + 8);
    const stem = (t: number) => [
      Math.cos(a) * bend * t * t + 0.035 * Math.sin(4 * t + a),
      h * t,
      Math.sin(a) * bend * t * t,
    ];
    const base = vertices.length / 3;
    for (let node = 0; node <= 7; node++) {
      const t = node / 7,
        [x, y, z] = stem(t);
      for (const side of [-1, 1]) point(x + side * 0.003, y, z + side * 0.002, 0.035, 0.5, 0.53 + 0.42 * t);
      if (node) strip(base + 2 * node - 2, base + 2 * node);
    }
    for (let node = 2; node < 8; node++) {
      const t = node / 8,
        [x, y, z] = stem(t),
        reach = 0.115 * (1.28 - t * 0.67);
      for (let leaf = 0; leaf < 4; leaf++) {
        const angle = a + node * 1.57 + leaf * 1.56,
          ca = Math.cos(angle),
          sa = Math.sin(angle),
          first = vertices.length / 3;
        for (let j = 0; j <= 2; j++) {
          const f = j / 2,
            w = 0.033 * (1.1 - 0.32 * t),
            span = f * reach;
          for (const side of [-1, 1])
            point(
              x + ca * span - sa * w * side,
              y + span * (0.27 + f * 0.53),
              z + sa * span + ca * w * side,
              side < 0 ? 0.12 : 1,
              f,
              0.49 + 0.35 * t + 0.16 * f,
            );
          if (j) strip(first + 2 * j - 2, first + 2 * j);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
export function createWeedBeds(addInstances: AddDiveInstances) {
  const material = wetMaterial(
    {
      map: featheryLeaf(),
      color: 0xc1c793,
      alphaTest: 0.22,
      alphaToCoverage: true,
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.85,
    },
    `
    float phase=instanceMatrix[3].x*.41+instanceMatrix[3].z*.66;
    transformed.x+=position.y*position.y*(.10+.115*sin(diveTime*.95+phase+position.y*.7));
    transformed.z+=position.y*position.y*.095*cos(diveTime*.72+phase);`,
  );
  const plants = new THREE.InstancedMesh(crown(), material, 600),
    pose = new THREE.Object3D();
  plants.count = 0;
  plants.receiveShadow = true;
  addInstances(plants, 0.4);
  return (water: DiveWater, x: number, z: number) => {
    plants.count = 0;
    function patch(px: number, pz: number, seed: number, radius: number, height: number, n: number) {
      for (let k = 0; k < n && plants.count < 600; k++) {
        const a = unit(seed + k * 11) * 6.283,
          r = radius * Math.sqrt(unit(seed + k * 3 + 22));
        const wx = px + Math.cos(a) * r,
          wz = pz + Math.sin(a) * r,
          depth = water.depth(wx, wz);
        if (depth < 0.55 || depth > 8.4) continue;
        const size = Math.min(height * (0.5 + 0.58 * unit(seed + k * 7 + 8)) * (1.12 - (r / radius) * 0.33), depth * 0.73);
        pose.position.set(wx, water.surface - depth - 0.035, wz);
        pose.rotation.y = a;
        pose.scale.set(size, size, size);
        pose.updateMatrix();
        plants.setMatrixAt(plants.count++, pose.matrix);
      }
    }
    for (const [i, s] of diveSites.entries()) {
      if (water.id !== s.water || Math.hypot(s.x - x, s.z - z) > 38) continue;
      const fx = Math.cos(s.heading),
        fz = Math.sin(s.heading);
      for (const [a, b, r, h, n] of [
        [3.4, -1.9, 1.5, 1.25, 8],
        [6.7, 2.7, 2.2, 1.65, 13],
        [11.8, -1.6, 3, 1.8, 17],
        [-3.4, 3, 2.1, 1.35, 7],
      ]) {
        patch(s.x + fx * a - fz * b, s.z + fz * a + fx * b, i * 36 + a * 4, r, h, n);
      }
    }
    const step = 7;
    for (let i = Math.floor(x / step) - 4; i <= Math.floor(x / step) + 4; i++)
      for (let j = Math.floor(z / step) - 4; j <= Math.floor(z / step) + 4; j++) {
        const id = i * 71 + j * 1391,
          roll = unit(id),
          px = (i + unit(id + 3)) * step,
          pz = (j + unit(id + 19)) * step;
        if (roll < (water.id === 'canal' ? 0.48 : 0.68) || Math.hypot(px - x, pz - z) > 32) continue;
        patch(px, pz, id, 2.4, water.id === 'canal' ? 1.42 : 1.06, 2 + Math.floor(roll * 4));
      }
    plants.instanceMatrix.needsUpdate = true;
  };
}
