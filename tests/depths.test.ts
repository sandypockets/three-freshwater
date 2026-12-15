import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildGrid } from '../scripts/build-depths.mjs';
import { DiveWater, diveSites } from '../src/water/diveWaters.ts';

const masks = new URL('../data/water-masks.json', import.meta.url);
const { regions } = JSON.parse(readFileSync(masks, 'utf8'));

for (const region of regions) {
  test(`${region.name} has a reproducible bed and usable dive sites`, () => {
    const file = new URL(`../public/assets/freshwater/dive-${region.name}.bin.gz`, import.meta.url);
    const bytes = gunzipSync(readFileSync(file));
    const generated = buildGrid(region);
    assert.ok(generated.equals(bytes), 'Regenerate the grids with npm run depths');
    assert.equal(bytes.length, 20 + 2 * region.width * region.height);
    const water = new DiveWater(region.name, Uint8Array.from(bytes).buffer);
    assert.equal(water.depth(region.x - 1, region.z), 0);
    const sites = diveSites.filter(site => site.water === region.name);
    assert.ok(sites.length);
    for (const site of sites) {
      const points = [[site.x, site.z], site.waterlineAt, site.floatAt, site.pierView?.at];
      for (const point of points) {
        if (!point) continue;
        const depth = water.depth(point[0], point[1]);
        assert.ok(depth > 1.2 && depth < 16, `${site.name} at ${point} has ${depth} m of water`);
      }
    }
  });
}

test('the bank stays shallow and land stays dry', () => {
  const rows = Array.from({ length: 31 }, () => [1, 30]);
  const region = { name: 'river', x: 0, z: 0, width: 31, height: 31, cell: 4, rows };
  const water = new DiveWater('river', Uint8Array.from(buildGrid(region)).buffer);
  assert.equal(water.depth(0, 60), 0);
  assert.ok(water.depth(4, 60) > 0);
  assert.ok(water.depth(4, 60) < water.depth(60, 60));
});
