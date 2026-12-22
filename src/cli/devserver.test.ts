// Where a project's dev server answers, read from its files (deferred-cli).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devUrlOf } from './devserver.ts';

const at = (command: string, deps: Record<string, string> = {}, viteConfig = '', scripts: Record<string, string> = {}) =>
  devUrlOf(command, { scripts, devDependencies: deps }, viteConfig);

test('the port of the command wins, also through npm run', () => {
  assert.equal(at('npx vite --port 4000', { vite: '7' }, 'export default { server: { port: 3001 } }').url, 'http://localhost:4000');
  assert.equal(at('npx next dev -p 3100', { next: '15' }).url, 'http://localhost:3100');
  assert.equal(at('npm run dev', { vite: '7' }, '', { dev: 'cross-env PORT=8123 vite --port=8124' }).url, 'http://localhost:8124');
  assert.equal(at('npm run dev', {}, '', { dev: 'PORT=8123 node server.js' }).url, 'http://localhost:8123');
});

test('then server.port of the vite config, not the preview or a proxy', () => {
  const config = `export default defineConfig({
    preview: { port: 9000 }, // server: { port: 1 }
    server: { proxy: { '/api': { target: 'http://localhost:3999', port: 7 } }, port: 5174, strictPort: true } })`;
  assert.deepEqual(at('npm run dev', { vite: '7' }, config), { url: 'http://localhost:5174', from: 'server.port of the vite config' });
  assert.equal(at('npm run dev', { vite: '7' }, 'export default { preview: { port: 9000 } }').url, 'http://localhost:5173');
  assert.equal(at('npm run dev', { vite: '7' }, 'export default { server: { port: Number(process.env.PORT) } }').from, null, 'a port it cannot read is not guessed');
});

test('then the default of the framework; without a clue it says so', () => {
  const port = (dep: string) => at('npm run dev', { [dep]: '1' }).url.split(':')[2];
  assert.deepEqual(['vite', 'next', 'nuxt', 'astro', '@angular/cli', 'react-scripts', '@vue/cli-service'].map(port), ['5173', '3000', '3000', '4321', '4200', '3000', '8080']);
  assert.equal(at('npm run dev', { astro: '5', vite: '7' }).url, 'http://localhost:4321', 'a framework on top of vite has its own port');
  assert.deepEqual(at('npm run dev'), { url: 'http://localhost:5173', from: null });
});
