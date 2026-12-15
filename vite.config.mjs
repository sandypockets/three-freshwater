import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { encodeGrid } from './src/shared/gridCompression.ts';
import { defineConfig } from 'vite';

const demoAssets = [
  'dive-river.bin.gz', 'setpieces.json', 'dive-quays.json',
  'textures/*', 'underwater/*',
];

function demoAsset(path, source) {
  if (path === 'dive-river.bin.gz') return gzipSync(encodeGrid(gunzipSync(source), 2, 1), { level: 9 });
  if (path === 'underwater/ripple-spectrum.bin.gz') return gzipSync(encodeGrid(gunzipSync(source), 4, 96), { level: 9 });
  return source;
}

function demoBundle() {
  const cwd = 'public/assets/freshwater';
  const hash = createHash('sha256');
  const assets = globSync(demoAssets, { cwd }).map(path => path.replaceAll('\\', '/')).sort().map(path => {
    const source = demoAsset(path, readFileSync(`${cwd}/${path}`));
    hash.update(JSON.stringify([path, source.length])).update(source);
    return { path, source };
  });
  return { root: `assets/freshwater/${hash.digest('hex').slice(0, 16)}`, assets };
}

export default defineConfig(({ mode, command }) => {
  const demo = mode === 'demo' && command === 'build' ? demoBundle() : null;
  return {
    base: command === 'build' && !demo ? './' : '/',
    define: demo ? { __FRESHWATER_ASSET_ROOT__: JSON.stringify('/' + demo.root) } : {},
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
