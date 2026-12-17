#!/usr/bin/env node
// Runs each route's own E2E, at every exported tag, against its reference contract (doc 04 §10.2).
// Only Vite runs; its /api proxy reaches src/simulator/serve.ts instead of the example's API server.
// Usage: node scripts/verify-contracts.mjs [--infer] [app ...]   (default: both example apps)
// --infer: instead of the reference contract, serve the contract inferred from the tag's src/ (with the
// reference seed), record the requests, refine the draft from them and print what the agent must review.
// Failing tests are expected there: cases and id formats are the agent's part (doc 04 §7).
// Needs examples/<app>/node_modules (npm install in each app) and Playwright's Chromium.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SERVE = join(ROOT, 'src', 'simulator', 'serve.ts');
const INFER = join(ROOT, 'src', 'inference', 'cli.ts');
const argv = process.argv.slice(2);
const inferMode = argv.includes('--infer');
const APPS = {
  'gear-catalog-vue': { web: 5173, api: 8787 },
  'weekly-schedule-react': { web: 5174, api: 8788 },
};
const TAGS = ['a', 'b', 'c'].flatMap((r) => ['v1.0', 'v1.1'].map((v) => ({ route: `route-${r}`, version: v })));

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', ...opts });
const js = (p) => JSON.stringify(p.replaceAll('\\', '/'));

function verifyApp(app) {
  const { web, api } = APPS[app];
  const src = join(ROOT, 'examples', app);
  if (!existsSync(join(src, 'node_modules'))) throw new Error(`${app}: run npm install in examples/${app} first`);
  const work = mkdtempSync(join(tmpdir(), `ekorin-contracts-${app}-`));
  const dir = join(work, 'repo');
  const results = [];
  try {
    const exp = run('node', [join(ROOT, 'scripts', 'export-example.mjs'), app, dir]);
    if (exp.status !== 0) throw new Error(exp.stderr);
    if (process.platform === 'win32') run('cmd', ['/c', 'mklink', '/J', join(dir, 'node_modules'), join(src, 'node_modules')]);
    else run('ln', ['-s', join(src, 'node_modules'), join(dir, 'node_modules')]);

    for (const { route, version } of TAGS) {
      const refDir = join(src, 'contracts', route, version);
      const report = join(work, `${route}-${version}.failures.json`);
      const traffic = join(work, `${route}-${version}.requests.json`);
      run('git', ['-C', dir, 'checkout', '-q', `${route}/${version}`]);
      let contract = join(refDir, 'api-contract.json');
      if (inferMode) {
        const draftDir = join(work, `${route}-${version}`);
        mkdirSync(draftDir, { recursive: true });
        copyFileSync(join(refDir, 'seed.json'), join(draftDir, 'seed.json'));
        contract = join(draftDir, 'api-contract.json');
        const inf = run('node', [INFER, join(dir, 'src'), join(draftDir, 'seed.json'), '--out', contract]);
        if (inf.status !== 0) throw new Error(inf.stderr);
      }
      writeFileSync(join(dir, 'playwright.sim.config.mjs'), `import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'e2e', workers: 1, reporter: 'line',
  use: { baseURL: 'http://localhost:${web}', viewport: { width: 1920, height: 1080 } },
  webServer: [
    { command: ${js(`node "${SERVE}" "${contract}" ${api} "${report}" "${traffic}"`)}, port: ${api}, reuseExistingServer: false },
    { command: 'npx vite', url: 'http://localhost:${web}', reuseExistingServer: false, timeout: 60000,
      env: { API_PORT: '${api}' } },
  ],
});
`);
      const pw = run('npx', ['playwright', 'test', `e2e/${route}.spec.ts`, '-c', 'playwright.sim.config.mjs'], { cwd: dir });
      const out = pw.stdout + pw.stderr;
      const failures = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : [{ kind: 'no-report' }];
      const passed = out.match(/(\d+) passed/)?.[1] ?? '0';
      const failed = out.match(/(\d+) failed/)?.[1] ?? '0';
      if (inferMode) {
        const ref = run('node', [INFER, join(dir, 'src'), join(refDir, 'seed.json'), '--traffic', traffic, '--out', join(work, 'refined.json')]);
        const recorded = existsSync(traffic) ? JSON.parse(readFileSync(traffic, 'utf8')).length : 0;
        console.log(`---- ${app} ${route}/${version} (inferred): ${passed} passed, ${failed} failed, ${failures.length} simulator failures, ${recorded} requests recorded`);
        console.log(ref.stderr.trim());
        results.push({ ok: true });
        continue;
      }
      const ok = pw.status === 0 && failures.length === 0;
      results.push({ tag: `${route}/${version}`, passed, failed, simFailures: failures.length, ok });
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${app} ${route}/${version}: ${passed} passed, ${failed} failed, ${failures.length} simulator failures`);
      if (!ok) console.log(out.split('\n').slice(-40).join('\n'), JSON.stringify(failures, null, 2));
    }
  } finally {
    if (process.platform === 'win32') run('cmd', ['/c', 'rmdir', join(dir, 'node_modules')]);
    else rmSync(join(dir, 'node_modules'), { force: true });
    rmSync(work, { recursive: true, force: true });
  }
  return results;
}

const named = argv.filter((a) => a !== '--infer');
const apps = named.length ? named : Object.keys(APPS);
const all = apps.flatMap((a) => {
  if (!APPS[a]) throw new Error(`unknown app ${a}`);
  return verifyApp(a);
});
process.exit(all.every((r) => r.ok) ? 0 : 1);
