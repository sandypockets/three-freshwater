import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'vite';
import { sceneTextures } from '../src/underwater/diveTextures.ts';

test('the production page can paint moving water before the first script arrives', async () => {
  const result = await build({ mode: 'demo', logLevel: 'silent', build: { write: false } });
  const { output } = Array.isArray(result) ? result[0] : result;
  const page = output.find(file => file.fileName === 'index.html');
  assert.ok(page && page.type === 'asset');
  const html = String(page.source);
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/);
  assert.match(html, /<style>[\s\S]*data:image\/svg\+xml[\s\S]*@keyframes drift/);
  assert.match(html, /<link rel="modulepreload" href="\/assets\/river-/);
});

test('scene textures wait for both the riverbed and fish before reporting ready', async () => {
  const bed = Promise.withResolvers<HTMLImageElement>();
  const fish = Promise.withResolvers<HTMLImageElement>();
  const requested = new Set<string>();
  const scene = sceneTextures(url => {
    assert.ok(!requested.has(url));
    requested.add(url);
    return url.endsWith('.webp') ? fish.promise : bed.promise;
  });
  let ready = false;
  void scene.ready.then(() => { ready = true; });
  const gravel = {} as HTMLImageElement;
  bed.resolve(gravel);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scene.textures.gravel.image, gravel);
  assert.equal(ready, false);
  const perch = {} as HTMLImageElement;
  fish.resolve(perch);
  await scene.ready;
  assert.equal(scene.specimens.perch.material.map?.image, perch);
  assert.equal(ready, true);
});
