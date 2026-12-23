// The target project runs with the user's permissions, but not with the secrets in their environment.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectEnv } from './env.ts';
import { startDevServer, stopDevServer } from './devserver.ts';
import { run } from './main.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-env-'));
const ours = { EKORIN_T_SECRET: 'hidden', EKORIN_T_ALLOWED: 'shown', EKORIN_PASS_ENV: 'EKORIN_T_ALLOWED' };
Object.assign(process.env, ours);
after(() => {
  for (const k of Object.keys(ours)) delete process.env[k];
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('only the basic variables and the ones the user names are passed', () => {
  assert.deepEqual(projectEnv({ Path: 'p', HOME: 'h', https_proxy: 'x', LC_ALL: 'C', NPM_TOKEN: 't', AWS_SECRET_ACCESS_KEY: 's', npm_config__authToken: 'a' }),
    { Path: 'p', HOME: 'h', https_proxy: 'x', LC_ALL: 'C' });
  assert.deepEqual(projectEnv({ PATH: 'p', NPM_TOKEN: 't', API_URL: 'u', OTHER: 'o', EKORIN_PASS_ENV: ' NPM_TOKEN, API_URL,MISSING,' }),
    { PATH: 'p', NPM_TOKEN: 't', API_URL: 'u' });
});

test('the dev server does not see the other variables', async () => {
  const port = await new Promise<number>((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => r(port)); }); });
  const dir = join(work, 'dev');
  mkdirSync(dir);
  writeFileSync(join(dir, 'server.mjs'), `import { createServer } from 'node:http';
createServer((q, s) => s.end(JSON.stringify([process.env.EKORIN_T_SECRET ?? null, process.env.EKORIN_T_ALLOWED ?? null]))).listen(${port}, '127.0.0.1');`);
  const url = `http://127.0.0.1:${port}`;
  const child = await startDevServer(dir, 'node server.mjs', url);
  try { assert.deepEqual(await (await fetch(url)).json(), [null, 'shown']); } finally { stopDevServer(child); }
});

test('install: scripts get the same variables; --ignore-scripts runs none', async () => {
  const ws = join(work, 'ws'), target = join(ws, 'target'), seen = join(target, 'seen.json');
  mkdirSync(join(ws, '.git'), { recursive: true });
  mkdirSync(target);
  writeFileSync(join(ws, 'brief.md'), '');
  writeFileSync(join(target, '.ekorin-source.json'), JSON.stringify({ package: '.' }));
  writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0', scripts: { postinstall: 'node seen.mjs' } }));
  writeFileSync(join(target, 'seen.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync('seen.json', JSON.stringify([process.env.EKORIN_T_SECRET ?? null, process.env.EKORIN_T_ALLOWED ?? null]));`);
  const log: string[] = [];
  const io = { cwd: ws, log: (s: string) => { log.push(s); }, error: (s: string) => { log.push(s); } };
  assert.equal(await run(['install', '--ignore-scripts'], io), 0, log.join('\n'));
  assert.equal(existsSync(seen), false);
  assert.doesNotMatch(log.join('\n'), /runs the repository's install scripts/i);
  assert.equal(await run(['install'], io), 0, log.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(seen, 'utf8')), [null, 'shown']);
});
