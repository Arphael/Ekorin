import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from './main.ts';
import { extractTar } from './tar.ts';
import { installCommand } from './commands/install.ts';
import { isApproved } from '../simulator/hash.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(join(tmpdir(), 'ekorin-cli-'));
after(() => rmSync(work, { recursive: true, force: true }));

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd, log: (s) => out.push(s), error: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

// A target app: the exported gear example (route tags included).
const gearRepo = join(work, 'gear-repo');
execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'gear-catalog-vue', gearRepo, '--route', 'a']);

test('init creates the workspace with a local git repo and no remote', async () => {
  const dir = join(work, 'ws-init');
  const r = await cli(work, 'init', 'launch-ad', '--dir', dir);
  assert.equal(r.code, 0, r.err);
  for (const f of ['brief.md', '.gitignore', 'audio/LICENSES.md', 'film/versions.json', 'routes/.gitkeep'])
    assert.ok(existsSync(join(dir, f)), f);
  assert.match(readFileSync(join(dir, 'brief.md'), 'utf8'), /launch-ad/);
  assert.equal(git(dir, 'remote'), '');
  assert.equal(git(dir, 'log', '--format=%an <%ae>'), 'agent <agent@ekorin.local>');
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('brief check: a new workspace is valid with every render decision pending', async () => {
  const dir = join(work, 'ws-brief');
  await cli(work, 'init', 'brief-test', '--dir', dir);
  const r = await cli(dir, 'brief', 'check');
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /Pending \(17\)/);
  const render = await cli(dir, 'brief', 'check', '--render');
  assert.equal(render.code, 1);
  assert.match(render.out, /blocks the render/);

  const brief = join(dir, 'brief.md');
  writeFileSync(brief, readFileSync(brief, 'utf8').replace('  fps: null', '  fps: 29').replace('decisions: {}', 'decisions:\n  audio.music: confirmed'));
  const bad = await cli(dir, 'brief', 'check');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /video.fps/);
  assert.match(bad.out, /audio.music is confirmed but empty/);

  // Audio is licensed by a row in audio/LICENSES.md (handoff §9.5).
  writeFileSync(brief, readFileSync(brief, 'utf8').replace('  fps: 29', '  fps: 30').replace('  music: null', '  music: audio/track.mp3'));
  writeFileSync(join(dir, 'audio', 'track.mp3'), '');
  assert.match((await cli(dir, 'brief', 'check')).out, /no row in audio\/LICENSES.md/);
  writeFileSync(join(dir, 'audio', 'LICENSES.md'), readFileSync(join(dir, 'audio', 'LICENSES.md'), 'utf8') + '| track.mp3 | Own recording | CC0 |\n');
  assert.equal((await cli(dir, 'brief', 'check')).code, 0);
});

test('init refuses a bad name and a non-empty directory', async () => {
  assert.equal((await cli(work, 'init', 'Bad Name', '--dir', join(work, 'x'))).code, 1);
  const dir = join(work, 'busy');
  mkdirSync(dir);
  writeFileSync(join(dir, 'f'), '');
  const r = await cli(work, 'init', 'busy', '--dir', dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /not empty/);
});

test('unknown command and missing workspace fail with a message', async () => {
  assert.match((await cli(work, 'nope')).err, /unknown command/);
  assert.match((await cli(work, 'contract', 'show', 'route-a')).err, /not inside an Ekorin workspace/);
});

test('source extracts the frontend at the resolved commit without touching the repo', async () => {
  const ws = join(work, 'ws-source');
  await cli(work, 'init', 'src-test', '--dir', ws);
  const before = [git(gearRepo, 'status', '--porcelain'), git(gearRepo, 'for-each-ref'), git(gearRepo, 'rev-parse', 'HEAD')];
  const r = await cli(ws, 'source', gearRepo, 'route-a/v1.1');
  assert.equal(r.code, 0, r.err);
  const info = JSON.parse(readFileSync(join(ws, 'target', '.ekorin-source.json'), 'utf8'));
  assert.equal(info.commit, git(gearRepo, 'rev-parse', 'route-a/v1.1^{commit}'));
  assert.equal(info.ref, 'route-a/v1.1');
  assert.deepEqual(info.dev, { command: 'npm run dev', url: 'http://localhost:5173' });
  assert.match(readFileSync(join(ws, 'target', 'src', 'api.ts'), 'utf8'), /days/);
  assert.deepEqual([git(gearRepo, 'status', '--porcelain'), git(gearRepo, 'for-each-ref'), git(gearRepo, 'rev-parse', 'HEAD')], before);
  assert.equal(git(ws, 'status', '--porcelain'), '', 'target/ is ignored and the brief change is committed');
  const brief = readFileSync(join(ws, 'brief.md'), 'utf8');
  assert.match(brief, new RegExp(`commit: ${info.commit}`));
  assert.match(brief, /ref: route-a\/v1.1/);
  assert.equal(git(ws, 'log', '-1', '--format=%s'), `source route-a/v1.1 ${info.commit.slice(0, 7)}`);

  // Changing the version empties target/ first.
  writeFileSync(join(ws, 'target', 'stray.txt'), 'x');
  assert.doesNotMatch(r.out, /ekorin install/);
  assert.match(r.out, /5173 \(server\.port of the vite config\)/);
  mkdirSync(join(ws, 'target', 'node_modules', 'x'), { recursive: true });
  const again = await cli(ws, 'source', gearRepo, 'route-a/v1.0');
  assert.equal(again.code, 0);
  assert.match(again.out, /target\/node_modules was removed.*ekorin install/);
  assert.ok(!existsSync(join(ws, 'target', 'stray.txt')));
  assert.doesNotMatch(readFileSync(join(ws, 'target', 'src', 'api.ts'), 'utf8'), /days/);
  assert.match((await cli(ws, 'source', gearRepo, 'no-such-ref')).err, /cannot resolve/);
  assert.match((await cli(ws, 'source', gearRepo, '--output=x')).err, /invalid ref|Unknown option|unknown/i);
  assert.match((await cli(ws, 'source', gearRepo, '--', '-x')).err, /invalid ref/);
});

test('source in a monorepo extracts the package plus root manifests', async () => {
  const repo = join(work, 'mono');
  mkdirSync(join(repo, 'packages', 'web', 'src'), { recursive: true });
  mkdirSync(join(repo, 'packages', 'api'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), '{"workspaces":["packages/*"]}');
  writeFileSync(join(repo, 'package-lock.json'), '{}');
  writeFileSync(join(repo, 'packages', 'web', 'package.json'), '{"scripts":{}}');
  writeFileSync(join(repo, 'packages', 'web', 'src', 'main.ts'), 'x');
  writeFileSync(join(repo, 'packages', 'api', 'server.ts'), 'secret');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git(repo, 'add', '-A');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'm');
  const ws = join(work, 'ws-mono');
  await cli(work, 'init', 'mono', '--dir', ws);
  const r = await cli(ws, 'source', repo, 'main', '--package', 'packages/web', '--dev-url', 'http://localhost:3000');
  assert.equal(r.code, 0, r.err);
  const info = JSON.parse(readFileSync(join(ws, 'target', '.ekorin-source.json'), 'utf8'));
  assert.deepEqual(info.paths, ['packages/web', 'package.json', 'package-lock.json']);
  assert.equal(info.dev, null, 'no dev script detected');
  assert.ok(existsSync(join(ws, 'target', 'packages', 'web', 'src', 'main.ts')));
  assert.ok(!existsSync(join(ws, 'target', 'packages', 'api')));
});

test('tar extractor handles long paths from git archive', () => {
  const repo = join(work, 'long');
  const deep = join(repo, 'a'.repeat(60), 'b'.repeat(60));
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'c'.repeat(40) + '.txt'), 'hello');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git(repo, 'add', '-A');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'm');
  const tar = execFileSync('git', ['-C', repo, 'archive', '--format=tar', 'HEAD'], { maxBuffer: 1 << 26 });
  const out = join(work, 'long-out');
  extractTar(tar, out);
  assert.equal(readFileSync(join(out, 'a'.repeat(60), 'b'.repeat(60), 'c'.repeat(40) + '.txt'), 'utf8'), 'hello');
  assert.throws(() => extractTar(Buffer.concat([tarEntry('../evil', 'x'), Buffer.alloc(1024)]), out), /outside/);
});

function tarEntry(name: string, body: string): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0);
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
  h.write('00000000000\0', 136); h.write('0', 156); h.write('ustar\0', 257); h.write('00', 263);
  h.write('        ', 148);
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  const data = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  data.write(body);
  return Buffer.concat([h, data]);
}

test('installCommand follows the lockfile', () => {
  assert.equal(installCommand(['package.json', 'package-lock.json']), 'npm ci');
  assert.equal(installCommand(['pnpm-lock.yaml']), 'pnpm install --frozen-lockfile');
  assert.equal(installCommand(['yarn.lock']), 'yarn install --frozen-lockfile');
  assert.equal(installCommand(['package.json']), 'npm install');
  const skip = (file: string, yarnLock = '') => installCommand([file], { ignoreScripts: true, yarnLock });
  assert.equal(skip('package-lock.json'), 'npm ci --ignore-scripts');
  assert.equal(skip('pnpm-lock.yaml'), 'pnpm install --frozen-lockfile --ignore-scripts');
  assert.equal(skip('yarn.lock', '# yarn lockfile v1\n'), 'yarn install --frozen-lockfile --ignore-scripts');
  assert.equal(skip('yarn.lock', '__metadata:\n  version: 8\n'), 'yarn install --frozen-lockfile --mode=skip-build');
});

test('contract infer, show and approve', async () => {
  const ws = join(work, 'ws-contract');
  await cli(work, 'init', 'contract-test', '--dir', ws);
  await cli(ws, 'source', gearRepo, 'route-a/v1.0');
  assert.match((await cli(ws, 'contract', 'infer', 'route-a')).err, /seed\.json/);

  mkdirSync(join(ws, 'routes', 'route-a'), { recursive: true });
  cpSync(join(ROOT, 'examples', 'gear-catalog-vue', 'contracts', 'route-a', 'v1.0', 'seed.json'), join(ws, 'routes', 'route-a', 'seed.json'));
  const inf = await cli(ws, 'contract', 'infer', 'route-a');
  assert.equal(inf.code, 0, inf.err);
  assert.match(inf.out, /POST \/selections: check the id format/);
  const file = join(ws, 'routes', 'route-a', 'api-contract.json');
  const contract = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(contract.endpoints.length, 5);
  assert.equal(contract.sourceCommit, git(gearRepo, 'rev-parse', 'route-a/v1.0^{commit}'));
  assert.equal(git(ws, 'log', '-1', '--format=%s'), 'contract infer route-a');

  const show = await cli(ws, 'contract', 'show', 'route-a');
  assert.match(show.out, /\| GET \| \/gear \| gear filtered by q, category, maxPrice, available \| - \|/);
  assert.match(show.out, /\| POST \| \/selections \| the new selections record \| adds to selections \|/);
  assert.match(show.out, /gear: 24 records/);
  assert.match(show.out, /not approved/);

  assert.match((await cli(ws, 'verify', 'route-a')).err, /not approved/);

  assert.equal((await cli(ws, 'contract', 'approve', 'route-a')).code, 0);
  const seed = JSON.parse(readFileSync(join(ws, 'routes', 'route-a', 'seed.json'), 'utf8'));
  assert.ok(isApproved(JSON.parse(readFileSync(file, 'utf8')), seed));
  assert.equal(git(ws, 'log', '-1', '--format=%s'), 'contract approve route-a');

  seed.collections.gear.pop();
  writeFileSync(join(ws, 'routes', 'route-a', 'seed.json'), JSON.stringify(seed));
  assert.match((await cli(ws, 'contract', 'show', 'route-a')).out, /approval no longer matches/);
});
