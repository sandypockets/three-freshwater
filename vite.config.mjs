import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { encodeGrid } from './src/shared/gridCompression.ts';
import { defineConfig } from 'vite';

const assetDirectory = 'public/assets/freshwater';
const demoAssets = [
  'dive-river.bin.gz', 'setpieces.json', 'dive-quays.json',
  'textures/*', 'underwater/*',
];

function demoAsset(path, source) {
  if (path === 'dive-river.bin.gz') return gzipSync(encodeGrid(gunzipSync(source), 2, 1), { level: 9 });
  if (path === 'underwater/ripple-spectrum.bin.gz') return gzipSync(encodeGrid(gunzipSync(source), 4, 96), { level: 9 });
  return source;
}

function assetPaths() {
  return globSync(demoAssets, { cwd: assetDirectory }).map(path => path.replaceAll('\\', '/')).sort();
}

function demoBundle() {
  const hash = createHash('sha256');
  const assets = assetPaths().map(path => {
    const source = demoAsset(path, readFileSync(`${assetDirectory}/${path}`));
    hash.update(JSON.stringify([path, source.length])).update(source);
    return { path, source };
  });
  return { root: `assets/freshwater/${hash.digest('hex').slice(0, 16)}`, assets };
}

function packedSizes(demo) {
  const sizes = {};
  const files = demo?.assets ?? assetPaths().map(path => ({ path }));
  for (const { path, source } of files) {
    if (!path.endsWith('.gz')) continue;
    const file = source ?? readFileSync(`${assetDirectory}/${path}`);
    sizes[path] = { packed: file.length, unpacked: file.readUInt32LE(file.length - 4) };
  }
  return sizes;
}

export default defineConfig(({ mode, command }) => {
  const demo = mode === 'demo' && command === 'build' ? demoBundle() : null;
  const define = {};
  if (demo) define.__FRESHWATER_ASSET_ROOT__ = JSON.stringify('/' + demo.root);
  if (demo || command === 'serve') define.__FRESHWATER_PACKED_SIZES__ = JSON.stringify(packedSizes(demo));
  return {
    base: command === 'build' && !demo ? './' : '/',
    define,
    plugins: [{
      name: 'freshwater-notices',
      apply: 'build',
      generateBundle() {
        const files = ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'data/water-masks.json'];
        if (demo) files.push('docs/media/bridge-from-below.gif');
        for (const fileName of files) {
          const source = readFileSync(new URL(fileName, import.meta.url));
          this.emitFile({ type: 'asset', fileName, source });
        }
        if (demo) {
          for (const { path, source } of demo.assets) {
            this.emitFile({ type: 'asset', fileName: `${demo.root}/${path}`, source });
          }
        }
      },
    }],
    build: mode === 'demo' ? { outDir: 'dist-demo', copyPublicDir: false } : {
      lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'three-freshwater' },
      rolldownOptions: { external: [/^three(?:\/|$)/, 'three-mesh-bvh'] },
    },
  };
});
