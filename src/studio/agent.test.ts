// Doc 03 §4 and §6: Studio and the agent edit the same timeline through operations by id.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli/main.ts';
import { commit } from '../cli/workspace.ts';
import { applyAll, serialize } from './core.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-agent-'));
const ws = join(work, 'ws');
after(() => rmSync(work, { recursive: true, force: true }));
async function cli(...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd: ws, log: (s) => out.push(s), error: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const log = () => execFileSync('git', ['-C', ws, 'log', '--format=%an|%s', '-3'], { encoding: 'utf8' }).trim().split('\n');

test('studio edits, then the agent applies non-conflicting ops and stops on a conflict', async () => {
  assert.equal(await run(['init', 'agent-test', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  mkdirSync(join(ws, 'routes', 'route-a'), { recursive: true });
  writeFileSync(join(ws, 'routes', 'route-a', 'steps.json'), JSON.stringify({ format: 'ekorin.steps/1', steps: [
    { id: 'open', do: 'goto', value: '/' }, { id: 'search', do: 'fill', target: 'testid=search', value: 'lens' },
  ] }));
  assert.equal((await cli('compose', 'route-a')).code, 0);
  const file = join(ws, 'composition', 'timeline.json');
  const text = readFileSync(file, 'utf8');
  assert.equal(serialize(JSON.parse(text)), text, 'compose writes the stable format');

  // The agent adds two captions, then Studio edits one of them and moves the camera.
  writeFileSync(join(work, 'add.json'), JSON.stringify([
    { op: 'add', collection: 'captions', element: { id: 'cap-1', start: 0.5, end: 2, text: 'Find any lens' } },
    { op: 'add', collection: 'captions', element: { id: 'cap-2', start: 2, end: 3, text: 'Fast' } },
  ]));
  const added = await cli('compose', 'apply', join(work, 'add.json'));
  assert.equal(added.code, 0, added.err);
  assert.equal(added.out, 'agent: add cap-1; add cap-2');
  const tl = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, serialize(applyAll(tl, [{ op: 'update', id: 'cap-1', set: { text: 'Any lens in a second' } }, { op: 'update', id: 'cam-01', set: { zoom: 1.2 } }]).timeline));
  commit(ws, 'studio: edit cap-1 text; edit cam-01 zoom', { author: 'studio', paths: ['composition'] });

  const diff = await cli('compose', 'diff', '--since-agent');
  assert.match(diff.out, /^since agent: edit cam-01 zoom 1→1\.2; edit cap-1 text "Find any lens"→"Any lens in a second"/);
  assert.match(diff.out, /commit: studio studio: edit cap-1 text/);
  const json = JSON.parse((await cli('compose', 'diff', '--since-agent', '--json')).out);
  assert.deepEqual(json.ops.map((o: { id: string }) => o.id), ['cam-01', 'cap-1']);

  // Conflict: cap-1 changed in Studio since the agent's last commit. Exit 3, nothing written.
  const before = readFileSync(file, 'utf8');
  writeFileSync(join(work, 'bad.json'), JSON.stringify([{ op: 'update', id: 'cap-2', set: { end: 3.2 } }, { op: 'update', id: 'cap-1', set: { text: 'Agent text' } }]));
  const bad = await cli('compose', 'apply', join(work, 'bad.json'));
  assert.equal(bad.code, 3);
  assert.match(bad.err, /- cap-1 \(update\)\n {4}now: {6}\{"end":2,"id":"cap-1","start":0\.5,"text":"Any lens in a second"\}/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(log()[0], 'studio|studio: edit cap-1 text; edit cam-01 zoom');

  // No conflict: another caption. (Once the agent commits, it has seen Studio's edits: they become its base.)
  writeFileSync(join(work, 'ok.json'), JSON.stringify({ ops: [{ op: 'update', id: 'cap-2', set: { text: 'Faster' } }] }));
  const ok = await cli('compose', 'apply', join(work, 'ok.json'));
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(log().slice(0, 2), ['agent|agent: edit cap-2 text "Fast"→"Faster"', 'studio|studio: edit cap-1 text; edit cam-01 zoom']);

  // Replacing an element in one batch (remove, then add with the same id) is not a conflict.
  writeFileSync(join(work, 'replace.json'), JSON.stringify([{ op: 'remove', id: 'cap-2' }, { op: 'add', collection: 'captions', element: { id: 'cap-2', start: 2, end: 3, text: 'Replaced' } }]));
  const replaced = await cli('compose', 'apply', join(work, 'replace.json'));
  assert.equal(replaced.code, 0, replaced.err);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).tracks.captions.find((c: { id: string }) => c.id === 'cap-2').text, 'Replaced');

  // Invalid result: rejected with the validation errors.
  writeFileSync(join(work, 'invalid.json'), JSON.stringify([{ op: 'update', id: 'cap-2', set: { end: 99 } }]));
  assert.match((await cli('compose', 'apply', join(work, 'invalid.json'))).err, /cap-2: start\/end must be ordered and inside the video/);
});
