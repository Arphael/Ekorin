// Determinism stress test: RUNS full renders, each encoding an MP4 in parallel (the load under
// which frame 40 once differed). Every run is compared with run 0; differing frames are saved
// as out/stress/<frame>-run0.png and <frame>-run<k>.png. Writes out/stress/results.json.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { ARGS, CAM, N, OUT, serve, open, renderSequence } from './lib.mjs';

const RUNS = Number(process.env.RUNS || 20);
const DIR = join(OUT, 'stress');
await mkdir(DIR, { recursive: true });

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ARGS });
const results = { cam: CAM, runs: RUNS, frames: N, mismatches: [], msPerFrame: [] };

try {
  let ref = null;
  const refPng = new Map();
  for (let k = 0; k < RUNS; k++) {
    const c = await open(browser, base, `mode=message&cam=${CAM}`);
    const pngs = new Map();
    const r = await renderSequence(c, join(DIR, 'film.mp4'), (f, png) => { (k === 0 ? refPng : pngs).set(f, png); });
    await c.close();
    results.msPerFrame.push(r.msPerFrame);
    if (k === 0) { ref = r.hashes; continue; }
    const bad = r.hashes.map((h, i) => (h === ref[i] ? -1 : i)).filter((i) => i >= 0);
    for (const f of bad) {
      results.mismatches.push({ run: k, frame: f });
      await writeFile(join(DIR, `${f}-run0.png`), refPng.get(f));
      await writeFile(join(DIR, `${f}-run${k}.png`), pngs.get(f));
    }
    console.log(`run ${k}: ${bad.length ? 'MISMATCH ' + bad.join(',') : 'identical'} (${r.msPerFrame} ms/frame)`);
  }
} finally {
  await browser.close();
  server.close();
}

await writeFile(join(DIR, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ ...results, msPerFrame: undefined }, null, 2));
