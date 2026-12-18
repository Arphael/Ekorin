// Ekorin Studio UI (doc 03 §5b). Built into studio/dist (committed), served by ekorin studio at /studio/.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({
  root,
  base: '/studio/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: { fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
});
