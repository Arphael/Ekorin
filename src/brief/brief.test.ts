import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrief, validateBrief, setSourceInBrief, RENDER_FIELDS } from './brief.ts';

const VALID = `---
schema: ekorin.brief/1
project: weekly-schedule
source:
  repo: ../weekly-schedule-react
  ref: v1.0
  commit: null            # resolved by the CLI
campaign:
  goal: Show how fast a conflict-free weekly schedule is built
  audience: University students
  platforms: [tiktok, reels]
  placement: organic      # organic | ad
video:
  format: "9:16"
  resolution: [1080, 1920]
  fps: 30
  duration_s: 30
  language: en
  safe_zone: auto
style:
  references: []
  pace: fast
  camera: guided-zoom
  cursor: visible
  captions: true
brand:
  colors: ["#1F3A8A", "#F5F5F4"]
  logo: assets/logo.svg
  cta: Build yours in 30 seconds
audio:
  music: audio/track.mp3
  voice: null
review:
  interview: detailed
routes: [route-a]
decisions:
  video.format: confirmed
  video.duration_s: confirmed
  style.pace: delegated
  audio.music: pending
---

# Notes

Editorial reasoning stays here.
`;

const files = new Set(['assets/logo.svg', 'audio/track.mp3', 'routes/route-a']);
const ctx = { exists: (p: string) => files.has(p), licensed: new Set(['audio/track.mp3']) };
const check = (text: string, c = ctx) => validateBrief(parseBrief(text), c);
const edit = (from: string, to: string) => { assert.ok(VALID.includes(from), from); return VALID.replace(from, to); };

test('the handoff example is valid; unlisted render fields are pending', () => {
  const r = check(VALID);
  assert.deepEqual(r.errors, []);
  assert.ok(r.pending.includes('audio.music'), 'explicit pending');
  assert.ok(r.pending.includes('video.fps'), 'missing from decisions -> pending');
  assert.ok(!r.pending.includes('video.format'));
  assert.ok(!r.pending.includes('style.pace'), 'delegated is not pending');
  assert.equal(r.pending.length, RENDER_FIELDS.length - 3);
});

test('body and front matter are split; a missing front matter is an error', () => {
  const b = parseBrief(VALID);
  assert.match(b.body, /Editorial reasoning/);
  assert.equal((b.data as { project: string }).project, 'weekly-schedule');
  assert.match(check('# just notes').errors.join(), /front matter/);
  assert.match(check('---\nschema: [unclosed\n---\n').errors.join(), /YAML/);
});

test('types and enums are checked', () => {
  const cases: [string, string, RegExp][] = [
    ['schema: ekorin.brief/1', 'schema: ekorin.brief/2', /schema/],
    ['placement: organic', 'placement: boosted', /campaign.placement/],
    ['platforms: [tiktok, reels]', 'platforms: [myspace]', /campaign.platforms/],
    ['fps: 30', 'fps: 29', /video.fps/],
    ['duration_s: 30', 'duration_s: -4', /video.duration_s/],
    ['format: "9:16"', 'format: "3:2"', /video.format/],
    ['resolution: [1080, 1920]', 'resolution: [1920, 1080]', /video.resolution.*9:16/],
    ['pace: fast', 'pace: warp', /style.pace/],
    ['captions: true', 'captions: "yes"', /style.captions/],
    ['colors: ["#1F3A8A", "#F5F5F4"]', 'colors: [blue]', /brand.colors/],
    ['interview: detailed', 'interview: long', /review.interview/],
    ['routes: [route-a]', 'routes: [Route A]', /routes/],
    ['project: weekly-schedule', 'project: Weekly Schedule', /project/],
    ['language: en', 'language: english', /video.language/],
  ];
  for (const [from, to, msg] of cases) assert.match(check(edit(from, to)).errors.join('\n'), msg, to);
});

test('unknown fields are rejected', () => {
  assert.match(check(edit('  fps: 30', '  fps: 30\n  bitrate: 8M')).errors.join(), /unknown field video.bitrate/);
});

test('decision keys must name existing fields and use known states', () => {
  assert.match(check(edit('  style.pace: delegated', '  style.speed: delegated')).errors.join(), /decisions: unknown field style.speed/);
  assert.match(check(edit('  style.pace: delegated', '  style.pace: maybe')).errors.join(), /decisions.style.pace/);
  assert.match(check(edit('  style.pace: delegated', '  style: confirmed')).errors.join(), /decisions: unknown field style/);
});

test('a confirmed field cannot be empty', () => {
  assert.match(check(edit('  audio.music: pending', '  audio.voice: confirmed')).errors.join(), /audio.voice is confirmed but empty/);
});

test('files must exist in the workspace and audio needs a license row', () => {
  assert.match(check(VALID, { ...ctx, exists: (p) => p !== 'assets/logo.svg' && files.has(p) }).errors.join(), /brand.logo.*not found/);
  assert.match(check(VALID, { ...ctx, licensed: new Set() }).errors.join(), /audio.music.*LICENSES.md/);
  assert.match(check(edit('logo: assets/logo.svg', 'logo: ../outside.svg')).errors.join(), /brand.logo.*inside the workspace/);
  assert.match(check(VALID, { ...ctx, exists: (p) => p !== 'routes/route-a' && files.has(p) }).warnings.join(), /route-a/);
});

test('setSourceInBrief writes repo, ref and commit and keeps comments and body', () => {
  const out = setSourceInBrief(VALID, { repo: 'C:/x/repo', ref: 'v1.1', commit: 'abc123' });
  const b = parseBrief(out);
  assert.deepEqual((b.data as { source: object }).source, { repo: 'C:/x/repo', ref: 'v1.1', commit: 'abc123' });
  assert.match(out, /# organic \| ad/);
  assert.match(out, /Editorial reasoning stays here/);
  assert.equal(setSourceInBrief('# no yaml yet', { repo: 'r', ref: 'v', commit: 'c' }), '# no yaml yet');
});
