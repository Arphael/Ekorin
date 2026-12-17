// doc 04 §6-§7: infer the route's contract, show the approval table, approve by content hash.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CliError, commit, findWorkspace, frontendDir, readSource, routeDir, type Io } from '../workspace.ts';
import { draftContract, scanSource, type SourceFile } from '../../inference/infer.ts';
import type { Contract, Endpoint, Seed } from '../../simulator/simulator.ts';
import { contractHash, isApproved } from '../../simulator/hash.ts';

const SKIP = new Set(['node_modules', 'dist', '.git', 'build']);
function sources(root: string, dir = root): SourceFile[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return SKIP.has(name) ? [] : sources(root, p);
    return /\.(ts|tsx|js|jsx|mjs|vue|svelte)$/.test(name) && !/\.(test|spec)\./.test(name)
      ? [{ file: relative(root, p).replaceAll('\\', '/'), text: readFileSync(p, 'utf8') }] : [];
  });
}

export function loadRoute(ws: string, route: string | undefined) {
  const dir = routeDir(ws, route);
  const seedFile = join(dir, 'seed.json');
  const contractFile = join(dir, 'api-contract.json');
  return { dir, seedFile, contractFile };
}

function readJson<T>(file: string, what: string): T {
  if (!existsSync(file)) throw new CliError(`missing ${what}: ${file}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

function returns(e: Endpoint): string {
  const fx = e.effect;
  if (fx.kind === 'list') {
    const params = [...(fx.filter ?? []).map((f) => f.param)];
    return params.length ? `${fx.collection} filtered by ${params.join(', ')}` : `all ${fx.collection}`;
  }
  if (fx.kind === 'fixed') return 'fixed example';
  if (e.response?.body && e.response.body !== 'record') return e.response.body;
  if (fx.kind === 'create') return `the new ${fx.collection} record`;
  return fx.kind === 'delete' ? 'nothing (204)' : `one ${fx.collection} record`;
}

function changes(e: Endpoint): string {
  const fx = e.effect;
  switch (fx.kind) {
    case 'create': return `adds to ${fx.collection}`;
    case 'upsert': return `stores in ${fx.collection}`;
    case 'patch': return `updates ${fx.collection}`;
    case 'delete': return `removes from ${fx.collection}`;
    default: return '-';
  }
}

export function approvalTable(contract: Contract, seed: Seed): string {
  const rows = ['| Method | Path | Returns | Changes |', '| --- | --- | --- | --- |'];
  for (const e of contract.endpoints) {
    rows.push(`| ${e.method} | ${e.path} | ${returns(e)} | ${changes(e)} |`);
    for (const c of e.cases ?? []) rows.push(`| ${e.method} | ${e.path} | on ${c.id} -> ${c.response.status} | - |`);
  }
  const summary = Object.entries(seed.collections).map(([k, v]) => `- ${k}: ${v.length} records`);
  const status = isApproved(contract, seed) ? 'approved'
    : contract.approved ? 'approval no longer matches the contract and seed: approve again' : 'not approved';
  return [...rows, '', 'Seed:', ...summary, '', `Status: ${status}`].join('\n');
}

export function contract(args: string[], io: Io): number {
  const [action, route] = args;
  const ws = findWorkspace(io.cwd);
  const { seedFile, contractFile } = loadRoute(ws, route);
  const seed = readJson<Seed>(seedFile, 'seed (write routes/<route>/seed.json with fictional data first)');

  if (action === 'infer') {
    const s = readSource(ws);
    const base = frontendDir(ws, s);
    const srcDir = existsSync(join(base, 'src')) ? join(base, 'src') : base;
    const { contract: draft, review } = draftContract(scanSource(sources(srcDir)), seed, { sourceCommit: s.commit });
    writeFileSync(contractFile, JSON.stringify(draft, null, 2) + '\n');
    commit(ws, `contract infer ${route}`);
    io.log(approvalTable(draft, seed));
    io.log(review.length ? `\nReview (${review.length}):\n- ${review.join('\n- ')}` : '\nReview: nothing flagged');
    return 0;
  }
  const current = readJson<Contract>(contractFile, 'contract (run ekorin contract infer first)');
  if (action === 'show') { io.log(approvalTable(current, seed)); return 0; }
  if (action === 'approve') {
    const approved = { ...current, approved: true, approvedHash: contractHash(current, seed) };
    writeFileSync(contractFile, JSON.stringify(approved, null, 2) + '\n');
    commit(ws, `contract approve ${route}`);
    io.log(`Approved ${route} (${approved.approvedHash.slice(0, 12)}). Any edit to the contract or seed needs a new approval.`);
    return 0;
  }
  throw new CliError('usage: ekorin contract infer|show|approve <route>');
}
