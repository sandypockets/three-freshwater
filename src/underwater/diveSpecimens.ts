import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { wetMaterial, type DiveTextureLoader } from './diveMaterials';

import type { Species } from './diveSpecies';

const plates: Record<Species, { crop: number[]; width: number; sections: number[][] }> = {
  perch: {
    crop: [32, 59, 491, 277],
    width: 0.52,
    sections: [
      [96, 169, 203],
      [116, 169, 200],
      [146, 158, 203],
      [190, 139, 208],
      [238, 120, 221],
      [291, 116, 232],
      [335, 115, 236],
      [361, 119, 236],
      [397, 139, 232],
      [432, 159, 224],
      [460, 175, 216],
      [479, 186, 207],
      [487, 197, 199],
    ],
  },
  shiner: {
    crop: [119, 73, 419, 197],
    width: 0.47,
    sections: [
      [166, 126, 156],
      [181, 130, 151],
      [204, 126, 155],
      [236, 119, 162],
      [271, 107, 168],
      [302, 103, 170],
      [332, 107, 169],
      [361, 116, 164],
      [389, 128, 159],
      [409, 137, 151],
      [416, 144, 146],
    ],
  },
  pike: {
    crop: [20, 124, 439, 265],
    width: 0.58,
    sections: [
      [96, 198, 210],
      [114, 200, 217],
      [141, 200, 241],
      [166, 199, 247],
      [202, 193, 247],
      [247, 186, 244],
      [281, 183, 241],
      [309, 185, 237],
      [339, 189, 236],
      [367, 192, 227],
      [389, 201, 222],
      [417, 207, 219],
      [433, 209, 215],
      [436, 212, 213],
    ],
  },
};

export function fishSpecimens(load: DiveTextureLoader) {
  return { perch: specimen('perch', load), shiner: specimen('shiner', load), pike: specimen('pike', load) };
}

function specimen(kind: Species, load: DiveTextureLoader) {
  const {
      crop: [left, top, right, bottom],
      sections,
      width,
    } = plates[kind],
    length = right - left;
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const middle = (sections[0][1] + sections[0][2]) / 2;
  function vertex(x: number, y: number, z: number) {
    positions.push((x - left) / length - 0.5, (middle - y) / length, z / length);
    uv.push((x - left) / length, 1 - (y - top) / (bottom - top));
    return positions.length / 3 - 1;
  }
  const sides = 24;
  for (let i = 0; i < sections.length; i++) {
    const [x, upper, lower] = sections[i],
      radius = (lower - upper) / 2;
    for (let j = 0; j < sides; j++) {
      const angle = (j * Math.PI * 2) / sides;
      vertex(x, (upper + lower) / 2 - radius * Math.cos(angle), width * radius * Math.sin(angle));
      if (i > 0) {
        const a = (i - 1) * sides + j,
          b = (i - 1) * sides + ((j + 1) % sides);
        indices.push(a, b, a + sides, b, b + sides, a + sides);
      }
    }
  }
  const start = positions.length / 3,
    spans = 48;
  for (let i = 0; i <= spans; i++) {
    const x = left + (length * i) / spans;
    vertex(x, top, 0);
    vertex(x, bottom, 0);
    if (i) {
      const a = start + (i - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const texture = load(`${assetRoot}/underwater/${kind}.webp`);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = wetMaterial(
    {
      map: texture,
      color: kind === 'perch' ? 0xc0bc9e : 0xc8c4b3,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.66,
      metalness: 0.018,
    },
    `
    float t=clamp((.26-position.x)/.76,0.,1.);
    float seed=instanceMatrix[0][0]*123.;
    transformed.z+=sin(diveTime*${kind === 'pike' ? '4.1' : kind === 'perch' ? '6.8' : '9.7'}-t*5.5+seed)*t*t*.108;
  `,
  );
  return { g, material };
}
