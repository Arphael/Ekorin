// Draft a contract from a frontend's source (doc 04 §7).
// Usage: node src/inference/cli.ts <srcDir> <seed.json> [--traffic requests.json] [--commit sha] [--out api-contract.json]
// Writes the draft (stdout or --out) and prints the review list to stderr. The draft is never approved.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { draftContract, refineWithTraffic, scanSource, type SourceFile } from './infer.ts';

const SKIP = new Set(['node_modules', 'dist', '.git']);
function sources(root: string, dir = root): SourceFile[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return SKIP.has(name) ? [] : sources(root, p);
    return /\.(ts|tsx|js|jsx|mjs|vue|svelte)$/.test(name) && !/\.(test|spec)\./.test(name)
      ? [{ file: relative(root, p).replaceAll('\\', '/'), text: readFileSync(p, 'utf8') }] : [];
  });
}

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const traffic = opt('--traffic'), commit = opt('--commit'), out = opt('--out');
const [srcDir, seedFile] = args;
if (!srcDir || !seedFile) {
  console.error('usage: cli.ts <srcDir> <seed.json> [--traffic requests.json] [--commit sha] [--out api-contract.json]');
  process.exit(2);
}

const seed = JSON.parse(readFileSync(seedFile, 'utf8'));
let { contract, review } = draftContract(scanSource(sources(srcDir)), seed, { sourceCommit: commit ?? null });
if (traffic) {
  ({ contract, review } = refineWithTraffic(contract, JSON.parse(readFileSync(traffic, 'utf8')), review));
}
const json = JSON.stringify(contract, null, 2) + '\n';
if (out) writeFileSync(out, json); else process.stdout.write(json);
console.error(review.length ? `Review (${review.length}):\n- ${review.join('\n- ')}` : 'Review: nothing flagged');
