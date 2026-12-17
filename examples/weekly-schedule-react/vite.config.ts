import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = `http://127.0.0.1:${process.env.API_PORT || 8788}`;

export default defineConfig({
  plugins: [react()],
  server: { port: 5174, strictPort: true, proxy: { '/api': API } },
  test: { include: ['server/**/*.test.mjs', 'src/**/*.test.ts'] },
});
