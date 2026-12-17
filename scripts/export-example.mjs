#!/usr/bin/env node
// Provisional `ekorin examples export` (doc 01 §4) until the Ekorin CLI exists.
// Usage: node scripts/export-example.mjs <name> <dir> [--route a|b|c|all]
//
// Copies examples/<name> without history/ into <dir>, commits it on main and, per route, creates the
// branch route-x with tags route-x/v1.0 and route-x/v1.1 from the patches in history/. main stays at
// route-a/v1.0. Author and dates are fixed, so every export has the same commit ids.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const EXAMPLES = resolve(import.meta.dirname, '..', 'examples');
const ROUTES = ['a', 'b', 'c'];
// contracts/, sim/ and playwright.sim.config.ts are Ekorin's reference fixtures (doc 04 §9), not part of the app.
const SKIP = new Set(['history', 'contracts', 'sim', 'playwright.sim.config.ts', 'node_modules', 'dist', 'test-results', 'playwright-report']);
const AUTHOR = { name: 'ekorin-examples', email: 'examples@ekorin.invalid' };
const DATE = '2026-01-15T10:00:00Z';

function fail(message) {
  console.error(`export-example: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const [name, dir, ...rest] = argv;
  let route = 'all';
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--route') route = rest[++i];
    else fail(`unknown option ${rest[i]}`);
  }
  if (!name || !dir) fail('usage: export-example.mjs <name> <dir> [--route a|b|c|all]');
  if (route !== 'all' && !ROUTES.includes(route)) fail(`--route must be a, b, c or all (got ${route})`);
  return { name, dir: resolve(dir), routes: route === 'all' ? ROUTES : [route] };
}

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: AUTHOR.name, GIT_AUTHOR_EMAIL: AUTHOR.email, GIT_AUTHOR_DATE: DATE,
  GIT_COMMITTER_NAME: AUTHOR.name, GIT_COMMITTER_EMAIL: AUTHOR.email, GIT_COMMITTER_DATE: DATE,
};

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env });
  if (r.status !== 0) fail(`git ${args.join(' ')} failed:\n${r.stderr}`);
  return r.stdout.trim();
}

function exportExample({ name, dir, routes }) {
  const src = join(EXAMPLES, name);
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(join(src, 'package.json'))) fail(`unknown example "${name}"`);
  if (existsSync(dir) && readdirSync(dir).length) fail(`target directory is not empty: ${dir}`);

  cpSync(src, dir, {
    recursive: true,
    filter: (path) => {
      const parts = relative(src, path).split(sep);
      return !SKIP.has(parts[0]) && !(parts[0] === 'server' && parts[1] === '.data');
    },
  });

  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `${name}: base app (route A v1.0)`);
  const history = join(src, 'history');

  for (const r of routes) {
    const branch = `route-${r}`;
    git(dir, 'checkout', '-q', '-b', branch, 'main');
    if (r !== 'a') {
      git(dir, 'apply', '--whitespace=nowarn', join(history, `${branch}.patch`));
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', `${name}: route ${r.toUpperCase()} v1.0`);
    }
    git(dir, 'tag', `${branch}/v1.0`);
    git(dir, 'apply', '--whitespace=nowarn', join(history, `${branch}.v1.1.patch`));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', `${name}: route ${r.toUpperCase()} v1.1`);
    git(dir, 'tag', `${branch}/v1.1`);
  }
  git(dir, 'checkout', '-q', 'main');
  console.log(`Exported ${name} to ${dir} (routes: ${routes.join(', ')})`);
}

exportExample(parseArgs(process.argv.slice(2)));
