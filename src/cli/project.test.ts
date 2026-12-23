// Films inside Ekorin (projects/<project>/films/<film>): their detailed history stays local, Ekorin's Git
// gets the final result and HISTORY.md, and nothing commits to Ekorin but the user.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './main.ts';
import { appDir, commit, findWorkspace, git as filmGit } from './workspace.ts';
import { writeHistory, writeProjectIgnore } from './project.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-project-'));
const outer = join(work, 'ekorin'), projects = join(outer, 'projects');
process.env.EKORIN_PROJECTS = projects;
after(() => { delete process.env.EKORIN_PROJECTS; rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = [];
  const code = await run(argv, { cwd, log: (s) => out.push(s), error: (s) => out.push(s) });
  return { code, out: out.join('\n') };
}
mkdirSync(projects, { recursive: true });
execFileSync('git', ['init', '-q', '-b', 'main', outer]);
writeFileSync(join(outer, 'README.md'), 'x');
git(outer, 'add', '-A'); git(outer, 'commit', '-qm', 'ekorin');
const HEAD = git(outer, 'rev-parse', 'HEAD');
const film = (name: string) => join(projects, 'acme', 'films', name);
const put = (dir: string, files: string[]) => { for (const f of files) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), f); } };

test('init <project>/<film> creates the film in projects/, and its commits stay in the film', async () => {
  for (const name of ['launch', 'teaser']) assert.equal((await cli(work, 'init', `acme/${name}`)).code, 0);
  assert.equal(findWorkspace(join(film('launch'), 'routes')), film('launch'));
  assert.ok(!existsSync(join(film('launch'), '.git')));
  assert.equal(filmGit(film('launch'), ['log', '--format=%an %s']).trim(), 'agent init launch');
  writeFileSync(join(film('launch'), 'composition', 'timeline.json'), '{}');
  commit(film('launch'), 'studio: add cap-1', { author: 'studio' });
  assert.equal(filmGit(film('launch'), ['log', '-1', '--format=%an %s']).trim(), 'studio studio: add cap-1');
  assert.equal(filmGit(film('launch'), ['status', '--porcelain']), '');
  assert.equal(filmGit(film('teaser'), ['rev-list', '--count', 'HEAD']).trim(), '1');
  assert.equal(git(outer, 'rev-parse', 'HEAD'), HEAD);
  assert.equal(git(outer, 'diff', '--cached', '--name-only'), '');
  const r = await cli(work, 'init', 'alone');
  assert.equal(r.code, 1);
  assert.match(r.out, /<project>\/<film>.*--dir/);
  assert.match((await cli(work, 'init', '../x/y')).out, /lowercase/);
});

test("Ekorin's Git sees the last cut without captures; the local history keeps every cut but the MP4s", () => {
  const dir = film('launch');
  put(dir, ['v001', 'v002'].flatMap((v) => [`film/${v}/film.mp4`, `film/${v}/report.json`, `film/${v}/keyframes/01.png`]).concat('film/last-failed-checks/01.png', 'film/previews/a.mp4', 'target/app.js', 'routes/a/evidence/01-open.png', 'routes/a/evidence/verify.json'));
  writeFileSync(join(dir, 'film', 'versions.json'), JSON.stringify({ cuts: [], latestVerified: 'v002' }));
  writeProjectIgnore(dir);
  const seen = git(outer, 'ls-files', '-o', '--exclude-standard').split('\n').filter((f) => /films\/launch\/(film|target|routes\/a|\.history)/.test(f)).map((f) => f.split('launch/')[1]);
  assert.deepEqual(seen, ['film/v002/film.mp4', 'film/v002/report.json', 'film/versions.json', 'routes/a/evidence/verify.json']);
  commit(dir, 'cut v002');
  const kept = filmGit(dir, ['ls-files']).split('\n');
  assert.ok(kept.includes('film/v001/keyframes/01.png'));
  assert.ok(!kept.some((f) => f.endsWith('.mp4') || f.startsWith('.history')));
});

test('HISTORY.md describes each cut, and a clone goes on from it', async () => {
  const dir = join(projects, 'acme', 'films', 'told');
  assert.equal((await cli(work, 'init', 'acme/told')).code, 0);
  const step = (message: string, author: 'agent' | 'studio' = 'agent') => { writeFileSync(join(dir, 'notes.txt'), message); commit(dir, message, { author }); };
  step('agent: add cam-02'); step('before cut'); step('cut v001'); step('studio: edit cap-01 text', 'studio');
  writeHistory(dir, 'v002');
  const text = readFileSync(join(dir, 'HISTORY.md'), 'utf8');
  assert.match(text, /## v001 · \d{4}-\d\d-\d\d\n\n- init told\n- agent: add cam-02\n\n## v002 · \d{4}-\d\d-\d\d\n\n- studio: edit cap-01 text\n$/);
  writeHistory(dir, 'v002');
  assert.equal(readFileSync(join(dir, 'HISTORY.md'), 'utf8'), text, 'a cut is described once');

  // Another machine: what Ekorin's Git carries, without .history.
  const clone = join(work, 'clone', 'projects', 'acme', 'films', 'told');
  cpSync(dir, clone, { recursive: true, filter: (f) => !f.endsWith('.history') });
  assert.equal(findWorkspace(clone), clone);
  assert.equal(filmGit(clone, ['rev-list', '--count', 'HEAD']).trim(), '1');
  assert.equal(filmGit(clone, ['status', '--porcelain']), '');
  writeFileSync(join(clone, 'notes.txt'), 'new'); commit(clone, 'agent: add cam-03');
  writeHistory(clone, 'v003');
  assert.match(readFileSync(join(clone, 'HISTORY.md'), 'utf8'), /## v002[\s\S]*## v003 · [\d-]+\n\n- agent: add cam-03\n$/);
});

test('an app that is not installed does not start with the packages of a folder above', () => {
  const dir = film('teaser'), target = join(dir, 'target');
  const info = { package: 'web' } as never;
  mkdirSync(join(target, 'web'), { recursive: true });
  mkdirSync(join(outer, 'node_modules', 'vite'), { recursive: true });
  const pkg = (o: object) => writeFileSync(join(target, 'web', 'package.json'), JSON.stringify(o));
  pkg({ devDependencies: { vite: '7' } });
  assert.throws(() => appDir(dir, info), /ekorin install/);
  mkdirSync(join(target, 'node_modules')); // a monorepo installs at its root
  assert.equal(appDir(dir, info), join(target, 'web'));
  rmSync(join(target, 'node_modules'), { recursive: true });
  pkg({ scripts: { dev: 'node server.js' } });
  assert.equal(appDir(dir, info), join(target, 'web'), 'an app without dependencies has nothing to install');
});
