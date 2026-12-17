// handoff §4.3: install the extraction's dependencies inside target/. This runs the repository's
// install scripts, which is why the agent asks for approval before calling it.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { CliError, findWorkspace, frontendDir, readSource, type Io } from '../workspace.ts';

const LOCKS: [string, string][] = [
  ['package-lock.json', 'npm ci'],
  ['npm-shrinkwrap.json', 'npm ci'],
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
  ['yarn.lock', 'yarn install --frozen-lockfile'],
];

export function installCommand(files: string[]): string {
  return LOCKS.find(([f]) => files.includes(f))?.[1] ?? 'npm install';
}

export function install(_args: string[], io: Io): number {
  const ws = findWorkspace(io.cwd);
  const s = readSource(ws);
  // The lockfile sits in the package or, in a monorepo, at the extraction root.
  const dir = [frontendDir(ws, s), join(ws, 'target')].find((d) => LOCKS.some(([f]) => existsSync(join(d, f)))) ?? frontendDir(ws, s);
  const cmd = installCommand(readdirSync(dir));
  io.log(`Installing in ${dir}: ${cmd}\n(This runs the repository's install scripts.)`);
  const r = spawnSync(cmd, { cwd: dir, shell: true, stdio: 'inherit' });
  if (r.status !== 0) throw new CliError(`${cmd} exited with ${r.status}`);
  return 0;
}
