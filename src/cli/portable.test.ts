// A film can be moved or cloned: nothing it versions names this machine, and its app comes back from the project's bundle.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './main.ts';
import { git as workspaceGit, readSource } from './workspace.ts';
import { repoLabel } from './repo.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-portable-'));
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const git = (dir: string, ...args: string[]) => workspaceGit(dir, args).trim(); // a film's own history or an app's repository
async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = [];
  const code = await run(argv, { cwd, log: (s) => out.push(s), error: (s) => out.push(s) });
  return { code, out: out.join('\n') };
}
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

function app(dir: string) {
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"scripts":{"dev":"vite --port 4100"}}\n');
  writeFileSync(join(dir, 'src', 'main.ts'), 'one\ntwo\n');
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'config', 'core.autocrlf', 'false');
  commitApp(dir, 'first');
  git(dir, 'tag', 'v1');
}
function commitApp(dir: string, message: string) {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', message);
}
const bundle = (repo: string) => git(repo, 'bundle', 'create', '-q', `${repo}.bundle`, 'HEAD', '--all');

test('a repository is named by its remote without credentials, or by its folder', () => {
  const folder = join(work, 'some-app');
  assert.equal(repoLabel('https://user:token@github.com/acme/app.git?x=token', folder), 'https://github.com/acme/app.git');
  assert.equal(repoLabel('ssh://git:pw@host/acme/app.git', folder), 'ssh://host/acme/app.git');
  assert.equal(repoLabel('git@github.com:acme/app.git', folder), 'git@github.com:acme/app.git');
  for (const local of ['', 'C:\\Users\\me\\app', '/home/me/app', '../app', 'file:///C:/Users/me/app']) assert.equal(repoLabel(local, folder), 'some-app', local);
});

test('a film in a project is moved, loses its repo and gets the same app back from the bundle', async () => {
  const project = join(work, 'acme'), repo = join(project, 'repo'), film = join(project, 'films', 'launch');
  app(repo);
  const commit = git(repo, 'rev-parse', 'HEAD');
  await cli(work, 'init', 'launch', '--dir', film);
  const noBundle = await cli(film, 'source', repo, 'v1');
  assert.equal(noBundle.code, 0, noBundle.out);
  assert.match(noBundle.out, /repo\.bundle.*does not have/, 'without its bundle another machine cannot restore the app');
  bundle(repo);
  const r = await cli(film, 'source', repo, 'v1');
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /does not have/);

  const info = json(join(film, 'source.json'));
  assert.deepEqual([info.repo, info.ref, info.commit, info.package, info.dev.url], ['../../repo', 'v1', commit, '.', 'http://localhost:4100']);
  assert.match(readFileSync(join(film, 'brief.md'), 'utf8'), /repo: \.\.\/\.\.\/repo\n/);
  assert.equal(git(film, 'status', '--porcelain'), '');
  for (const f of git(film, 'ls-files').split('\n')) assert.ok(!/ekorin-portable-|Users/.test(readFileSync(join(film, f), 'utf8')), `${f} names this machine`);

  // The tag moves on in the working copy; the film keeps its commit.
  const moved = join(work, 'elsewhere'), there = join(moved, 'films', 'launch');
  renameSync(project, moved);
  rmSync(join(moved, 'repo'), { recursive: true, force: true });
  rmSync(join(there, 'target'), { recursive: true, force: true });
  assert.throws(() => readSource(there), /ekorin source --restore/);
  const head = git(there, 'rev-parse', 'HEAD');
  writeFileSync(join(there, 'notes.txt'), 'mine');
  // Whatever the user's git does with line endings, the files are those of the commit.
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'true' });
  try {
    const back = await cli(there, 'source', '--restore');
    assert.equal(back.code, 0, back.out);
  } finally { for (const k of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[k]; }
  assert.equal(readFileSync(join(there, 'target', 'src', 'main.ts'), 'utf8'), 'one\ntwo\n');
  assert.equal(readSource(there).commit, commit);
  assert.deepEqual([git(there, 'rev-parse', 'HEAD'), git(there, 'status', '--porcelain')], [head, '?? notes.txt'], 'restoring commits nothing');

  // Already there: an installed app is not thrown away.
  mkdirSync(join(there, 'target', 'node_modules'));
  assert.match((await cli(there, 'source', '--restore')).out, /already/);
  assert.ok(existsSync(join(there, 'target', 'node_modules')));
});

test('the app in target/ must be the one the film asks for', async () => {
  const repo = join(work, 'outside'), film = join(work, 'film-outside');
  app(repo);
  git(repo, 'remote', 'add', 'origin', 'https://me:secret@example.com/acme/outside.git');
  await cli(work, 'init', 'outside', '--dir', film);
  assert.equal((await cli(film, 'source', repo, 'v1')).code, 0);
  assert.equal(json(join(film, 'source.json')).repo, 'https://example.com/acme/outside.git');
  const first = git(film, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'src', 'main.ts'), 'three\n');
  commitApp(repo, 'second');
  assert.equal((await cli(film, 'source', repo, 'main')).code, 0);
  git(film, 'checkout', '-q', first); // an older version of the film
  assert.throws(() => readSource(film), /ekorin source --restore/);
  assert.match((await cli(film, 'source', '--restore')).out, /ekorin source --restore <repo>/, 'a repo outside the project has to be given');
  assert.equal((await cli(film, 'source', '--restore', repo)).code, 0);
  assert.equal(readFileSync(join(film, 'target', 'src', 'main.ts'), 'utf8'), 'one\ntwo\n');
  const other = join(work, 'other');
  app(other); writeFileSync(join(other, 'x'), 'x'); 
  rmSync(join(film, 'target'), { recursive: true, force: true });
  git(other, 'checkout', '-q', '--orphan', 'x'); commitApp(other, 'unrelated'); git(other, 'tag', '-d', 'v1'); git(other, 'branch', '-D', 'main');
  git(other, 'reflog', 'expire', '--expire=now', '--all'); git(other, 'gc', '-q', '--prune=now');
  assert.match((await cli(film, 'source', '--restore', other)).out, /does not have commit/);
});

test('a film made before source.json still works', () => {
  const film = join(work, 'old');
  mkdirSync(join(film, 'target'), { recursive: true });
  writeFileSync(join(film, 'target', '.ekorin-source.json'), JSON.stringify({ repo: 'C:\\x', ref: 'v1', commit: 'abc', package: '.', paths: ['.'], dev: null }));
  assert.equal(readSource(film).commit, 'abc');
});
