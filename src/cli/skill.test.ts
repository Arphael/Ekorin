// The skill for agents (skill/ekorin): ekorin skill install, and that everything it cites exists.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { USAGE, run } from './main.ts';
import { validateSteps } from './steps.ts';
import { validateStory } from '../compose/story.ts';
import { copyProblems } from '../kit/kit.ts';
import { parseBrief, validateBrief } from '../brief/brief.ts';

const SKILL = resolve(import.meta.dirname, '..', '..', 'skill', 'ekorin');
const work = mkdtempSync(join(tmpdir(), 'ekorin-skill-')), home = join(work, 'home');
const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = process.env.USERPROFILE = home;
mkdirSync(home);
after(() => {
  for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
async function cli(...argv: string[]) {
  const out: string[] = [];
  const code = await run(['skill', ...argv], { cwd: work, log: (s) => out.push(s), error: (s) => out.push(s) });
  return { code, out: out.join('\n') };
}
const filesOf = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replaceAll('\\', '/')).sort();
const read = (...p: string[]) => readFileSync(join(...p), 'utf8');

test('skill install copies the skill where each agent looks for it', async () => {
  const project = join(work, 'app');
  mkdirSync(project);
  for (const [args, dir] of [
    [['claude'], join(home, '.claude', 'skills', 'ekorin')], [['codex'], join(home, '.agents', 'skills', 'ekorin')],
    [['claude', '--project', 'app'], join(project, '.claude', 'skills', 'ekorin')], [['codex', '--project', 'app'], join(project, '.agents', 'skills', 'ekorin')],
  ] as const) {
    const r = await cli('install', ...args);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.out.includes(dir), r.out);
    assert.deepEqual(filesOf(dir), [...filesOf(SKILL), 'ekorin.json'].sort());
    for (const f of filesOf(SKILL)) assert.equal(read(dir, f), read(SKILL, f), f);
    assert.ok(existsSync(join(JSON.parse(read(dir, 'ekorin.json')).home, 'bin', 'ekorin.mjs')), 'it says where Ekorin is');
  }
});

test('skill install updates its own copy, and leaves a modified one alone without --force', async () => {
  const dir = join(home, '.claude', 'skills', 'ekorin'), file = join(dir, 'SKILL.md');
  // An older version nobody touched: its record says what was installed.
  const { createHash } = await import('node:crypto');
  const record = JSON.parse(read(dir, 'ekorin.json'));
  writeFileSync(file, 'old');
  writeFileSync(join(dir, 'gone.md'), 'old');
  for (const f of ['SKILL.md', 'gone.md']) record.files[f] = createHash('sha256').update('old').digest('hex');
  writeFileSync(join(dir, 'ekorin.json'), JSON.stringify(record));
  assert.equal((await cli('install', 'claude')).code, 0);
  assert.equal(read(file), read(SKILL, 'SKILL.md'));
  assert.ok(!existsSync(join(dir, 'gone.md')), 'a file the skill no longer has');

  writeFileSync(file, 'mine');
  writeFileSync(join(dir, 'notes.md'), 'mine too');
  const no = await cli('install', 'claude');
  assert.equal(no.code, 1);
  assert.match(no.out, /SKILL\.md.*--force/s);
  assert.equal(read(file), 'mine');
  assert.equal((await cli('install', 'claude', '--force')).code, 0);
  assert.equal(read(file), read(SKILL, 'SKILL.md'));
  assert.equal(read(dir, 'notes.md'), 'mine too', 'files that are not the skill stay');

  // Without a record, whatever is there is someone else's.
  rmSync(join(dir, 'ekorin.json'));
  writeFileSync(file, 'theirs');
  assert.equal((await cli('install', 'claude')).code, 1);
  assert.equal(read(file), 'theirs');
});

test('skill install refuses what it cannot do', async () => {
  assert.match((await cli()).out, /usage/);
  assert.match((await cli('install', 'other')).out, /claude\|codex/);
  assert.match((await cli('install', 'claude', '--project', 'nowhere')).out, /does not exist/);
  const project = join(work, 'linked'), elsewhere = join(work, 'elsewhere');
  mkdirSync(join(project, '.claude', 'skills'), { recursive: true });
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(project, '.claude', 'skills', 'ekorin'), 'junction');
  assert.match((await cli('install', 'claude', '--project', 'linked', '--force')).out, /link/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

// ---------- what the skill says ----------
const texts = () => filesOf(SKILL).map((f) => [f, read(SKILL, f).replace(/\r\n/g, '\n')] as const);
const blocks = (text: string, lang: string) => [...text.matchAll(new RegExp('^```' + lang + '\\n([\\s\\S]*?)^```', 'gm'))].map((m) => m[1]);

test('SKILL.md follows the Agent Skills format, and its references exist', () => {
  const text = read(SKILL, 'SKILL.md').replace(/\r\n/g, '\n'), { data } = parseBrief(text) as { data: { name: string; description: string } };
  assert.equal(data.name, 'ekorin');
  assert.ok(data.description.length > 0 && data.description.length <= 1024);
  assert.ok(text.split('\n').length < 500);
  const named = [...text.matchAll(/references\/[a-z]+\.md/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(named)].sort(), filesOf(SKILL).filter((f) => f.startsWith('references/')));
});

test('every command, option and brief field that the skill cites exists', () => {
  const fields = new Set([...read(SKILL, '..', '..', 'src', 'brief', 'brief.ts').matchAll(/'([a-z]+\.[a-z_]+)':/g)].map((m) => m[1]));
  for (const [file, text] of texts()) {
    const cited = [...text.matchAll(/`ekorin ([a-z][^`\n]*)`/g), ...blocks(text, 'sh').flatMap((b) => [...b.matchAll(/^ekorin ([a-z].*)$/gm)])].map((m) => m[1].replace(/ +#.*$/, ''));
    for (const c of cited) {
      const [name, sub] = c.split(' '), lines = USAGE.split(/\n(?= {2}[a-z])/).filter((l) => l.trim().startsWith(`${name} `)).join('\n');
      assert.ok(lines, `${file}: ekorin ${c}`);
      for (const [o] of c.matchAll(/--[a-z-]+/g)) assert.ok(lines.includes(o), `${file}: ${o} in ekorin ${c}`);
      if (['brief', 'contract', 'scene', 'layer', 'examples', 'skill'].includes(name) && sub) assert.match(lines, new RegExp(`${name} ([a-z]+\\|)*${sub}\\b`), `${file}: ekorin ${c}`);
    }
    for (const [, f] of text.matchAll(/`((?:campaign|video|style|brand|audio|source|review)\.(?!json)[a-z_]+)`/g)) assert.ok(fields.has(f), `${file}: ${f}`);
  }
});

test('the examples of the skill are valid', () => {
  const read1 = (f: string) => read(SKILL, 'references', f).replace(/\r\n/g, '\n');
  const json = texts().flatMap(([, t]) => blocks(t, 'json')).map((b) => JSON.parse(b));
  const steps = json.find((j) => j.format === 'ekorin.steps/1'), story = json.find((j) => j.format === 'ekorin.story/1');
  assert.deepEqual(validateSteps(steps), []);
  assert.deepEqual(validateStory(story, steps), []);
  const [brief] = blocks(read1('interview.md'), 'yaml');
  const r = validateBrief(parseBrief(`---\n${brief}---\n`), { exists: () => true, licensed: new Set() });
  assert.deepEqual([r.errors, r.pending], [[], []]);
  const [copy] = blocks(read1('campaign.md'), 'markdown');
  assert.deepEqual(copyProblems(copy, { platforms: ['youtube', 'x'], seconds: 30, evidence: { [story.route]: steps.steps.map((s: { id: string }) => s.id) } }), []);
});

test('the skill explains every check, and only those there are', () => {
  const visual = read(SKILL, 'references', 'visual.md'), src = ['checks', 'finish', 'run'].map((f) => read(SKILL, '..', '..', 'src', 'checks', `${f}.ts`)).join('\n');
  const names = new Set([...src.matchAll(/(?:check: |res\(|warn\([^,]+, |warning\([^,]+, |note\([^,]+, )'([a-z-]+)'/g)].map((m) => m[1]));
  assert.ok(names.size > 12, [...names].join());
  for (const n of names) assert.ok(visual.includes(`\`${n}\``), n);
  for (const [, row] of visual.matchAll(/^\| (`[a-z-]+`(?:, `[a-z-]+`)*) \|/gm)) for (const [, n] of row.matchAll(/`([a-z-]+)`/g)) assert.ok(names.has(n), `${n} is not a check`);
});
