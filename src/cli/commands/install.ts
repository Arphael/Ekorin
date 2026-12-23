// handoff §4.3: install the extraction's dependencies inside target/. This runs the repository's
// install scripts, which is why the agent asks for approval before calling it (--ignore-scripts skips them).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { ENV_HINT, projectEnv } from '../env.ts';
import { CliError, findWorkspace, frontendDir, readSource, type Io } from '../workspace.ts';

const LOCKS: [string, string][] = [
  ['package-lock.json', 'npm ci'],
  ['npm-shrinkwrap.json', 'npm ci'],
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
  ['yarn.lock', 'yarn install --frozen-lockfile'],
];

/** `yarnLock`: its text, because Yarn 2 and later have another option to skip scripts. */
export function installCommand(files: string[], opts: { ignoreScripts?: boolean; yarnLock?: string } = {}): string {
  const cmd = LOCKS.find(([f]) => files.includes(f))?.[1] ?? 'npm install';
  if (!opts.ignoreScripts) return cmd;
  return `${cmd} ${cmd.startsWith('yarn') && /^__metadata:/m.test(opts.yarnLock ?? '') ? '--mode=skip-build' : '--ignore-scripts'}`;
}

export function install(args: string[], io: Io): number {
  const { values } = parseArgs({ args, allowPositionals: true, options: { 'ignore-scripts': { type: 'boolean', default: false } } });
  const ignoreScripts = values['ignore-scripts'];
  const ws = findWorkspace(io.cwd);
  const s = readSource(ws);
  // The lockfile sits in the package or, in a monorepo, at the extraction root.
  const dir = [frontendDir(ws, s), join(ws, 'target')].find((d) => LOCKS.some(([f]) => existsSync(join(d, f)))) ?? frontendDir(ws, s);
  const yarn = join(dir, 'yarn.lock');
  const cmd = installCommand(readdirSync(dir), { ignoreScripts, yarnLock: existsSync(yarn) ? readFileSync(yarn, 'utf8') : '' });
  io.log(`Installing in ${dir}: ${cmd}\n(${ignoreScripts ? 'Install scripts are skipped: a dependency that needs one may not work.' : "This runs the repository's install scripts."})`);
  const r = spawnSync(cmd, { cwd: dir, env: projectEnv(), shell: true, stdio: 'inherit' });
  if (r.status !== 0) throw new CliError(`${cmd} exited with ${r.status}\n${ENV_HINT}`);
  return 0;
}
