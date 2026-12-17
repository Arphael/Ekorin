import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const API = `http://127.0.0.1:${process.env.API_PORT || 8787}`;

export default defineConfig({
  plugins: [vue()],
  server: { port: 5173, strictPort: true, proxy: { '/api': API } },
  test: { include: ['server/**/*.test.mjs', 'src/**/*.test.ts'] },
});
