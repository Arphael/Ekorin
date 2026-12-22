// brief.md (handoff §10): YAML front matter validated by the CLI, Markdown body kept as is.
// Every render-affecting field needs a decision; a missing one counts as pending (§9.6 blocks the render).
import { parse, parseDocument } from 'yaml';

export interface Brief { data: unknown; body: string; yamlError?: string; hasFrontMatter: boolean }
export interface BriefContext { exists(path: string): boolean; licensed: Set<string> }
export interface BriefResult { errors: string[]; warnings: string[]; pending: string[] }

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parseBrief(text: string): Brief {
  const m = text.match(FRONT);
  if (!m) return { data: null, body: text, hasFrontMatter: false };
  const body = text.slice(m[0].length);
  try { return { data: parse(m[1]), body, hasFrontMatter: true }; }
  catch (e) { return { data: null, body, hasFrontMatter: true, yamlError: (e as Error).message.split('\n')[0] }; }
}

// ---------- schema ----------

type Check = (v: unknown) => string | null; // returns the expected shape on failure
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const PLATFORMS = ['tiktok', 'reels', 'shorts', 'youtube', 'instagram-feed', 'linkedin', 'x'];
const FORMATS: Record<string, [number, number]> = { '9:16': [9, 16], '16:9': [16, 9], '1:1': [1, 1], '4:5': [4, 5] };

const str: Check = (v) => (typeof v === 'string' && v.trim() ? null : 'a non-empty string');
const oneOf = (...xs: (string | number)[]): Check => (v) => (xs.includes(v as string) ? null : `one of ${xs.join(', ')}`);
const listOf = (item: Check, what: string): Check => (v) => (Array.isArray(v) && v.every((x) => !item(x)) ? null : `a list of ${what}`);
const name: Check = (v) => (typeof v === 'string' && NAME.test(v) ? null : 'lowercase letters, digits and dashes');
const path: Check = str;

const SCHEMA: Record<string, Check> = {
  'schema': oneOf('ekorin.brief/1'),
  'project': name,
  'source.repo': str, 'source.ref': str, 'source.commit': str,
  'campaign.goal': str, 'campaign.audience': str,
  'campaign.platforms': listOf(oneOf(...PLATFORMS), PLATFORMS.join(' | ')),
  'campaign.placement': oneOf('organic', 'ad'),
  'video.format': oneOf(...Object.keys(FORMATS)),
  'video.resolution': (v) => (Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n >= 240 && n <= 4096) ? null : '[width, height] in pixels'),
  'video.fps': oneOf(24, 25, 30, 50, 60),
  'video.duration_s': (v) => (typeof v === 'number' && v > 0 && v <= 180 ? null : 'seconds between 1 and 180'),
  'video.language': (v) => (typeof v === 'string' && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(v) ? null : 'a language code such as en or es-MX'),
  'video.safe_zone': oneOf('auto', 'none'),
  'style.references': listOf(str, 'strings'),
  'style.pace': oneOf('slow', 'medium', 'fast'),
  'style.camera': oneOf('static', 'guided-zoom'),
  'style.cursor': oneOf('visible', 'hidden'),
  'style.captions': (v) => (typeof v === 'boolean' ? null : 'true or false'),
  'brand.colors': listOf((c) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? null : 'x'), 'hex colors such as "#1F3A8A"'),
  'brand.logo': path, 'brand.cta': str,
  'audio.music': path, 'audio.voice': path,
  'review.interview': oneOf('detailed', 'brief', 'off'),
  'routes': listOf(name, 'route names'),
};
const GROUPS = new Set(['source', 'campaign', 'video', 'style', 'brand', 'audio', 'review']);
const REQUIRED = new Set(['schema', 'project']);
const FILES = ['brand.logo', 'audio.music', 'audio.voice'];

/** Fields whose value changes the rendered film: each needs a confirmed or delegated decision. */
export const RENDER_FIELDS = [
  'campaign.platforms', 'video.format', 'video.resolution', 'video.fps', 'video.duration_s', 'video.language',
  'video.safe_zone', 'style.pace', 'style.camera', 'style.cursor', 'style.captions', 'brand.colors', 'brand.logo',
  'brand.cta', 'audio.music', 'audio.voice', 'routes',
];
const DECIDABLE = new Set(Object.keys(SCHEMA).filter((k) => !REQUIRED.has(k) && !k.startsWith('source.')));
const STATES = new Set(['confirmed', 'delegated', 'pending']);

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const get = (data: Record<string, unknown>, p: string) => p.split('.').reduce<unknown>((o, k) => (isMap(o) ? o[k] : undefined), data);
const empty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && !v.length);

export function validateBrief(brief: Brief, ctx: BriefContext): BriefResult {
  const errors: string[] = [], warnings: string[] = [];
  if (!brief.hasFrontMatter) return { errors: ['brief.md has no YAML front matter (--- ... ---)'], warnings, pending: [] };
  if (brief.yamlError) return { errors: [`invalid YAML: ${brief.yamlError}`], warnings, pending: [] };
  if (!isMap(brief.data)) return { errors: ['the front matter must be a YAML map'], warnings, pending: [] };
  const data = brief.data;

  // Unknown fields, then each known field.
  for (const [k, v] of Object.entries(data)) {
    if (k === 'decisions') continue;
    if (GROUPS.has(k)) {
      if (v !== null && !isMap(v)) { errors.push(`${k} must be a map`); continue; }
      for (const sub of Object.keys(v ?? {})) if (!SCHEMA[`${k}.${sub}`]) errors.push(`unknown field ${k}.${sub}`);
    } else if (!SCHEMA[k]) errors.push(`unknown field ${k}`);
  }
  for (const [field, check] of Object.entries(SCHEMA)) {
    const v = get(data, field);
    if (v === null || v === undefined) { if (REQUIRED.has(field)) errors.push(`${field} is required`); continue; }
    const want = check(v);
    if (want) errors.push(`${field}: expected ${want}, got ${JSON.stringify(v)}`);
  }

  const format = get(data, 'video.format') as string, res = get(data, 'video.resolution') as number[];
  if (FORMATS[format] && Array.isArray(res) && !SCHEMA['video.resolution'](res)) {
    const [a, b] = FORMATS[format];
    if (res[0] * b !== res[1] * a) errors.push(`video.resolution ${res.join('x')} does not match video.format ${format}`);
  }

  for (const field of FILES) {
    const v = get(data, field);
    if (typeof v !== 'string' || !v.trim()) continue;
    const rel = v.replace(/\\/g, '/');
    if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.split('/').includes('..')) { errors.push(`${field}: ${v} must be a path inside the workspace`); continue; }
    if (!ctx.exists(rel)) errors.push(`${field}: ${v} not found in the workspace`);
    else if (field.startsWith('audio.') && !ctx.licensed.has(rel)) errors.push(`${field}: ${v} has no row in audio/LICENSES.md (origin and license)`);
  }
  for (const r of (Array.isArray(data.routes) ? data.routes : []))
    if (typeof r === 'string' && NAME.test(r) && !ctx.exists(`routes/${r}`)) warnings.push(`routes: ${r} has no routes/${r}/ folder yet`);

  // Decisions.
  const decisions = data.decisions ?? {};
  if (!isMap(decisions)) errors.push('decisions must be a map of field -> confirmed | delegated | pending');
  const state: Record<string, string> = {};
  for (const [k, v] of Object.entries(isMap(decisions) ? decisions : {})) {
    if (!DECIDABLE.has(k)) { errors.push(`decisions: unknown field ${k}`); continue; }
    if (!STATES.has(v as string)) { errors.push(`decisions.${k}: expected confirmed, delegated or pending, got ${JSON.stringify(v)}`); continue; }
    state[k] = v as string;
    if (v === 'confirmed' && empty(get(data, k))) errors.push(`${k} is confirmed but empty`);
  }
  const pending = RENDER_FIELDS.filter((f) => (state[f] ?? 'pending') === 'pending');
  return { errors, warnings, pending };
}

/** Fields of the front matter set to new values. Comments and body survive. */
function setInBrief(text: string, values: [string[], string][]): string {
  const m = text.match(FRONT);
  if (!m) return text;
  const doc = parseDocument(m[1]);
  if (doc.errors.length) return text;
  for (const [path, v] of values) doc.setIn(path, v);
  return `---\n${doc.toString().trimEnd()}\n---\n${text.slice(m[0].length)}`;
}

/** handoff §8.4: keep the requested ref and resolved commit in the brief. */
export const setSourceInBrief = (text: string, source: { repo: string; ref: string; commit: string }) =>
  setInBrief(text, Object.entries(source).map(([k, v]) => [['source', k], v]));

/** A decision to take again, for example after the format changed. */
export const reopenDecision = (text: string, field: string) => setInBrief(text, [[['decisions', field], 'pending']]);
