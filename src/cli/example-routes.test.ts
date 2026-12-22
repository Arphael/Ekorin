// The steps.json of the example apps: every route of v1.0 passes ekorin verify on the simulated API.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from './main.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(join(tmpdir(), 'ekorin-routes-'));
const links: string[] = [];
const unlink = (link: string) => { if (process.platform === 'win32') spawnSync('cmd', ['/c', 'rmdir', link]); else rmSync(link, { force: true }); };
after(() => { links.forEach(unlink); rmSync(work, { recursive: true, force: true }); });

// Each app has its own port, so the two run at the same time.
test('routes A, B and C of both examples verify', { concurrency: true }, async (t) => {
  await Promise.all(['gear-catalog-vue', 'weekly-schedule-react'].map((app) => t.test(app, async () => {
    const example = join(ROOT, 'examples', app), repo = join(work, `${app}-repo`), ws = join(work, app), link = join(ws, 'target', 'node_modules');
    const out: string[] = [];
    const cli = (cwd: string, ...argv: string[]) => run(argv, { cwd, log: (s) => out.push(s), error: (s) => out.push(s) });
    execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), app, repo]);
    assert.equal(await cli(work, 'init', 'routes', '--dir', ws), 0, out.join('\n'));
    links.push(link);
    for (const r of ['route-a', 'route-b', 'route-c']) {
      unlink(link);
      assert.equal(await cli(ws, 'source', repo, `${r}/v1.0`, '--dev-command', 'npx vite'), 0, out.join('\n'));
      if (process.platform === 'win32') spawnSync('cmd', ['/c', 'mklink', '/J', link, join(example, 'node_modules')]);
      else execFileSync('ln', ['-s', join(example, 'node_modules'), link]);
      mkdirSync(join(ws, 'routes', r), { recursive: true });
      cpSync(join(example, 'contracts', r, 'v1.0'), join(ws, 'routes', r), { recursive: true });
      assert.equal(await cli(ws, 'contract', 'approve', r), 0, out.join('\n'));
      out.length = 0;
      assert.equal(await cli(ws, 'verify', r), 0, `${app} ${r}\n${out.join('\n')}`);
    }
  })));
});
