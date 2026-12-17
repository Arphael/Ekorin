// handoff §4.4 and §5: run a route against the frontend in target/ with the simulated API.
// Evidence is marked simulated: it proves what the frontend sends, receives and shows, not server rules.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError, commit, findWorkspace, frontendDir, readSource, type Io } from '../workspace.ts';
import { loadRoute } from './contract.ts';
import { runStep, validateSteps, type Steps } from '../steps.ts';
import { createSimulator, type Contract, type Seed } from '../../simulator/simulator.ts';
import { contractHash, isApproved } from '../../simulator/hash.ts';
import { attachSimulator } from '../../simulator/playwright.ts';
import { startDevServer, stopDevServer } from '../devserver.ts';

export async function verify(args: string[], io: Io): Promise<number> {
  const route = args[0];
  const ws = findWorkspace(io.cwd);
  const { dir, seedFile, contractFile } = loadRoute(ws, route);
  if (!existsSync(contractFile) || !existsSync(seedFile)) throw new CliError(`route ${route} needs api-contract.json and seed.json`);
  const contract: Contract = JSON.parse(readFileSync(contractFile, 'utf8'));
  const seed: Seed = JSON.parse(readFileSync(seedFile, 'utf8'));
  if (!isApproved(contract, seed)) throw new CliError(`the contract of ${route} is not approved (ekorin contract show ${route})`);
  const stepsFile = join(dir, 'steps.json');
  if (!existsSync(stepsFile)) throw new CliError(`missing ${stepsFile}`);
  const steps: Steps = JSON.parse(readFileSync(stepsFile, 'utf8'));
  const invalid = validateSteps(steps);
  if (invalid.length) throw new CliError(`invalid steps.json:\n- ${invalid.join('\n- ')}`);
  const source = readSource(ws);
  if (!source.dev) throw new CliError('no dev server command: run ekorin source again with --dev-command and --dev-url');

  const evidenceDir = join(dir, 'evidence');
  rmSync(evidenceDir, { recursive: true, force: true });
  mkdirSync(evidenceDir, { recursive: true });

  const { chromium } = await import('playwright');
  const server = await startDevServer(frontendDir(ws, source), source.dev.command, source.dev.url);
  const results: { id: string; status: 'passed' | 'failed' | 'skipped'; ok: boolean; error?: string; screenshot?: string }[] = [];
  const sim = createSimulator(contract, seed);
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await attachSimulator(page, sim);
    let failed = false;
    for (const [i, step] of steps.steps.entries()) {
      if (failed) { results.push({ id: step.id, status: 'skipped', ok: false }); continue; }
      const screenshot = `${String(i + 1).padStart(2, '0')}-${step.id}.png`;
      try {
        await runStep(page, step, source.dev.url);
        results.push({ id: step.id, status: 'passed', ok: true, screenshot });
      } catch (e) {
        failed = true;
        results.push({ id: step.id, status: 'failed', ok: false, error: (e as Error).message.split('\n')[0], screenshot });
      }
      await page.screenshot({ path: join(evidenceDir, screenshot) });
    }
  } finally {
    await browser?.close();
    stopDevServer(server);
  }

  const ok = results.every((r) => r.ok) && sim.failures.length === 0;
  const evidence = {
    format: 'ekorin.evidence/1', route, ok, simulated: true,
    sourceCommit: source.commit, contractHash: contractHash(contract, seed),
    steps: results, simulatorFailures: sim.failures,
  };
  writeFileSync(join(evidenceDir, 'verify.json'), JSON.stringify(evidence, null, 2) + '\n');
  commit(ws, `verify ${route}: ${ok ? 'pass' : 'fail'}`);

  for (const r of results) io.log(`${r.status === 'passed' ? 'ok  ' : r.status === 'failed' ? 'FAIL' : 'skip'} ${r.id}${r.error ? `: ${r.error}` : ''}`);
  for (const f of sim.failures) io.log(`simulator ${f.kind}: ${f.detail}`);
  io.log(`${route}: ${ok ? 'verified' : 'not verified'} (simulated API: proves what the frontend sends, receives and shows; not server rules)`);
  return ok ? 0 : 1;
}
