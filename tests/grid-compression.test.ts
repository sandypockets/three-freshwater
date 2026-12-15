import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeGrid, encodeGrid } from '../src/shared/gridCompression.ts';

for (const [file, channels, stride] of [
  ['dive-river.bin.gz', 2, 1],
  ['underwater/ripple-spectrum.bin.gz', 4, 96],
] as const) {
  test(`${file} compresses losslessly and loads in both formats`, () => {
    const archive = readFileSync(new URL('../public/assets/freshwater/' + file, import.meta.url));
    const original = gunzipSync(archive);
    const plain = Uint8Array.from(original).buffer;
    assert.equal(decodeGrid(plain), plain);
    const packed = gzipSync(encodeGrid(original, channels, stride), { level: 9 });
    assert.ok(packed.length < archive.length);
    const restored = decodeGrid(Uint8Array.from(gunzipSync(packed)).buffer);
    assert.ok(Buffer.from(restored).equals(original));
  });
}

test('invalid grid dimensions and truncated payloads are rejected', () => {
  const data = new Uint8Array(12);
  assert.throws(() => encodeGrid(data, 0, 1));
  assert.throws(() => encodeGrid(data, 4, 4));
  const packed = encodeGrid(data, 4, 2);
  assert.throws(() => decodeGrid(packed.slice(0, -1).buffer));
  assert.throws(() => decodeGrid(packed.slice(0, 4).buffer));
});
