// ekorin scene new: on a 9:16 film for TikTok and Reels the templates pass the checks as they come.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './main.ts';
import { INDEX_HTML } from './commands/compose.ts';
import { runChecks } from '../checks/run.ts';
import { sceneTexts } from '../compose/scenes.ts';
import { startCompositionServer } from '../compose/server.ts';
import type { Timeline } from '../compose/timeline.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-scene-'));
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

test('intro and outro as created stay inside the safe area of TikTok and Reels', { timeout: 120_000 }, async (t) => {
  const ws = join(work, 'ws'), quiet = { log() {}, error: (s: string) => assert.fail(s) };
  assert.equal(await run(['init', 'weekly-schedule-maker', '--dir', ws], { cwd: work, ...quiet }), 0);
  const brief = join(ws, 'brief.md');
  writeFileSync(brief, readFileSync(brief, 'utf8').replace('platforms: null', 'platforms: [tiktok, reels]'));
  const timeline: Timeline = { schema: 'ekorin.timeline/1', video: { width: 1080, height: 1920, fps: 30, duration: 6 }, projection: { viewport: [540, 960], scale: 2 },
    scenes: [{ id: 'intro', kind: 'free', start: 0, end: 3 }, { id: 'outro', kind: 'free', start: 3, end: 6 }],
    tracks: { camera: [{ id: 'cam-01', t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }], cursor: [], actions: [], captions: [], audio: [] } };
  const file = (p: string) => join(ws, 'composition', p);
  mkdirSync(file(''), { recursive: true });
  writeFileSync(file('timeline.json'), JSON.stringify(timeline));
  writeFileSync(file('index.html'), INDEX_HTML);
  writeFileSync(file('styles.css'), '');
  for (const id of ['intro', 'outro']) assert.equal(await run(['scene', 'new', id, id], { cwd: ws, ...quiet }), 0);

  const dev = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head></head><body></body></html>'));
  await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
  const server = await startCompositionServer({ workspace: ws, devUrl: `http://127.0.0.1:${(dev.address() as { port: number }).port}` });
  t.after(async () => { await server.close(); dev.closeAllConnections(); dev.close(); });
  const result = await runChecks({ url: `${server.url}/__ekorin/composition/index.html`, timeline, routes: {}, brief: { platforms: ['tiktok', 'reels'] },
    sceneTexts: Object.fromEntries(['intro', 'outro'].map((id) => [id, sceneTexts(readFileSync(file(`scenes/${id}.html`), 'utf8'))])) });
  const bad = result.keyframes.flatMap((k) => k.checks.filter((c) => c.result !== 'pass').map((c) => `${k.t} ${c.check} ${c.target}: ${c.measured}`));
  assert.deepEqual(bad, []);
  assert.ok(result.keyframes.flatMap((k) => k.checks).some((c) => c.check === 'safe-zone'), 'the texts were measured');
});
