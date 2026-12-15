import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

function distanceToBank({ width, height, cell, rows }) {
  const distance = new Float64Array(width * height);
  for (const [row, spans] of rows.entries()) {
    const offset = row * width;
    for (let i = 0; i < spans.length; i += 2) {
      distance.fill(Infinity, offset + spans[i], offset + spans[i + 1]);
    }
  }

  const diagonal = Math.SQRT2 * cell;
  for (const step of [1, -1]) {
    for (let i = step > 0 ? 0 : distance.length - 1; i >= 0 && i < distance.length; i += step) {
      if (!distance[i]) continue;
      const side = i - step;
      const above = i - step * width;
      const col = i % width;
      const atEdge = col === 0 || col === width - 1;
      if (atEdge || above < 0 || above >= distance.length) {
        distance[i] = cell;
        continue;
      }
      const across = Math.min(distance[above - 1], distance[above + 1]);
      distance[i] = Math.min(distance[i], cell + Math.min(distance[side], distance[above]), diagonal + across);
    }
  }
  return distance;
}

function bedDepth(name, x, z, bank) {
  const shoals = Math.sin(x / 72 + Math.sin(z / 44)) * Math.cos(z / 58 - x / 240);
  const channel = Math.sin(z / 154 + Math.sin(x / 212));
  if (name === 'canal') {
    return 0.65 + (1.8 + 0.24 * shoals) * Math.tanh(bank / 6) + 2.5 * Math.tanh(bank / 100);
  }
  const lake = name === 'deschenes';
  const basin = lake ? 10 + 3 * channel : 8.5 + 1.8 * channel;
  const slope = Math.tanh(bank / (lake ? 110 : 58));
  return 0.18 + (basin + 1.2 * shoals) * slope;
}

export function buildGrid(region) {
  const { name, x, z, width, height, cell } = region;
  const distances = distanceToBank(region);
  const bytes = Buffer.alloc(20 + distances.length * 2);
  [x, z, width, height, cell].forEach((value, i) => bytes.writeInt32LE(value, i * 4));
  for (const [i, bank] of distances.entries()) {
    if (!bank) continue;
    const depth = bedDepth(name, x + (i % width) * cell, z + Math.floor(i / width) * cell, bank);
    bytes.writeUInt16LE(Math.round(depth * 100), 20 + i * 2);
  }
  return bytes;
}

if (import.meta.main) {
  const masks = new URL('../data/water-masks.json', import.meta.url);
  const { regions } = JSON.parse(await readFile(masks, 'utf8'));
  for (const region of regions) {
    const { name, width, height, cell } = region;
    const path = new URL(`../public/assets/freshwater/dive-${name}.bin.gz`, import.meta.url);
    await writeFile(path, gzipSync(buildGrid(region), { level: 9 }));
    console.log(`${name} · ${width} × ${height} · ${cell} m cells`);
  }
}
