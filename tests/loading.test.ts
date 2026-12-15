import assert from 'node:assert/strict';
import test from 'node:test';
import { trackRiverDownloads } from '../examples/loading.ts';
import { assetRoot } from '../src/shared/assetRoot.ts';
import { download } from '../src/shared/download.ts';

test('the rising waterline tracks packed bytes even when the server decodes gzip', async t => {
  const progress: number[] = [];
  const stop = trackRiverDownloads(value => progress.push(value), {
    'depth.gz': { packed: 20, unpacked: 400 },
    'model.gz': { packed: 80, unpacked: 120 },
  });
  t.after(stop);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const decoded = url.endsWith('depth.gz');
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(decoded ? 200 : 40));
        controller.enqueue(new Uint8Array(decoded ? 200 : 40));
        controller.close();
      },
    });
    return new Response(body, { headers: decoded ? { 'Content-Encoding': 'gzip' } : {} });
  });

  await download(assetRoot + '/depth.gz');
  await download(assetRoot + '/depth.gz');
  await download(assetRoot + '/other.gz');
  assert.deepEqual(progress, [0.1, 0.2]);
  await download(assetRoot + '/model.gz');
  assert.deepEqual(progress, [0.1, 0.2, 0.6, 1]);
});
