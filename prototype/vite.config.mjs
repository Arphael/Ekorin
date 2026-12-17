import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const src = resolve(import.meta.dirname, 'src');

export default defineConfig({
  root: src,
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        composition: resolve(src, 'composition/index.html'),
        vue: resolve(src, 'vue/index.html'),
        react: resolve(src, 'react/index.html'),
      },
    },
  },
});
