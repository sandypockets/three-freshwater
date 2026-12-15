import { globSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const demoAssets = [
  'dive-river.bin.gz', 'setpieces.json', 'dive-quays.json',
  'textures/*', 'underwater/*',
];

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: 'freshwater-notices',
    apply: 'build',
    generateBundle() {
      const files = ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'data/water-masks.json'];
      if (mode === 'demo') files.push('docs/media/waterline-preview.gif', 'docs/media/waterline-preview.jpg');
      for (const fileName of files) {
        const source = readFileSync(new URL(fileName, import.meta.url));
        this.emitFile({ type: 'asset', fileName, source });
      }
      if (mode === 'demo') {
        const cwd = 'public/assets/freshwater';
        for (const asset of globSync(demoAssets, { cwd })) {
          const fileName = `assets/freshwater/${asset.replaceAll('\\', '/')}`;
          this.emitFile({ type: 'asset', fileName, source: readFileSync(`public/${fileName}`) });
        }
      }
    },
  }],
  build: mode === 'demo' ? { outDir: 'dist-demo', copyPublicDir: false } : {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'three-freshwater' },
    rolldownOptions: { external: [/^three(?:\/|$)/, 'three-mesh-bvh'] },
  },
}));
