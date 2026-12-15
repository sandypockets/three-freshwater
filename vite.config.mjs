import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'freshwater-notices',
    apply: 'build',
    generateBundle() {
      for (const fileName of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'data/water-masks.json']) {
        const source = readFileSync(new URL(fileName, import.meta.url));
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  }],
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'three-freshwater' },
    rolldownOptions: { external: [/^three(?:\/|$)/, 'three-mesh-bvh'] },
  },
});
