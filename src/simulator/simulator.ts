// Simulated API (doc 04): answers frontend requests from an approved contract plus a seed.
// No Node imports: Ekorin's local server also serves this file, types stripped, to the composition page.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Rec = Record<string, Json>;

export interface Seed { collections: Record<string, Rec[]> }

export type Filter =
  | { param: string; op: 'eq' | 'lte' | 'gte' | 'lt' | 'gt'; field: string; type?: 'string' | 'number' | 'boolean' }
  | { param: string; op: 'in'; field: string; split?: string }
  | { param: string; op: 'contains'; fields: string[] };

export type Effect =
  | { kind: 'list'; collection: string; filter?: Filter[]; sort?: { by: string } }
  | { kind: 'get' | 'upsert' | 'patch' | 'delete'; collection: string; param?: string; key?: string }
  | { kind: 'create'; collection: string; key?: string; idTemplate?: string; idStart?: number }
  | { kind: 'fixed' };

export interface Case {
  id: string;
  when: { params?: Record<string, string>; query?: Record<string, string>; body?: Json };
  response: { status: number; example?: Json };
}

export interface Endpoint {
  id: string;
  method: string;
  path: string;
  effect: Effect;
  /** query: extra accepted query parameter names (for effects without filters, such as fixed). */
  request?: { example?: Json; query?: string[] };
  response?: { status?: number; body?: string; example?: Json };
  cases?: Case[];
  delayMs?: number;
}

export interface Contract {
  format: string;
  source: 'inferred' | 'openapi' | 'manual';
  sourceCommit: string | null;
  approved: boolean;
  approvedHash: string | null;
  baseUrl: string;
  seed: string;
  endpoints: Endpoint[];
}

export type FailureKind = 'unmatched-request' | 'unmatched-query' | 'request-shape';
export interface Failure { kind: FailureKind; method: string; url: string; endpoint?: string; detail: string }

export interface SimRequest { method: string; url: string; body?: unknown }
export interface SimResponse {
  status: number;
  body?: unknown;
  passthrough?: boolean;
  failure?: Failure;
  endpoint?: string;
  delayMs?: number;
}

const FORMAT = 'ekorin.api-contract/1';
const clone = <T>(v: T): T => structuredClone(v);
const segs = (p: string) => p.split('/').filter(Boolean);
const isParam = (s: string) => s.startsWith(':');

// ---------- validation ----------

export function validateContract(c: Contract): string[] {
  const errors: string[] = [];
  if (c.format !== FORMAT) errors.push(`unknown format ${c.format}, expected ${FORMAT}`);
  const ids = new Set<string>();
  c.endpoints.forEach((e, i) => {
    if (ids.has(e.id)) errors.push(`duplicate id ${e.id}`);
    ids.add(e.id);
    for (const o of c.endpoints.slice(i + 1)) {
      if (o.method !== e.method) continue;
      const a = segs(e.path), b = segs(o.path);
      if (a.length === b.length && a.every((s, k) => s === b[k] || (isParam(s) && isParam(b[k]))))
        errors.push(`ambiguous endpoints ${e.id} and ${o.id}`);
    }
  });
  return errors;
}


// ---------- matching helpers ----------

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const p = segs(pattern), a = segs(path);
  if (p.length !== a.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (isParam(p[i])) params[p[i].slice(1)] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return params;
}

/** Partial-example match: objects by subset; each listed array element must match some actual element. */
function subset(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected))
    return Array.isArray(actual) && expected.every((e) => actual.some((a) => subset(e, a)));
  if (expected && typeof expected === 'object')
    return !!actual && typeof actual === 'object' && !Array.isArray(actual)
      && Object.entries(expected).every(([k, v]) => subset(v, (actual as Rec)[k]));
  return expected === actual;
}

/** Shape check against the example: same JSON types, no extra keys; missing keys are allowed. */
function shapeError(example: unknown, actual: unknown, at = 'body'): string | null {
  if (example === null || example === undefined) return null;
  if (Array.isArray(example)) {
    if (!Array.isArray(actual)) return `${at} should be an array`;
    if (!example.length) return null;
    for (let i = 0; i < actual.length; i++) {
      const e = shapeError(example[0], actual[i], `${at}[${i}]`);
      if (e) return e;
    }
    return null;
  }
  if (typeof example === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return `${at} should be an object`;
    for (const [k, v] of Object.entries(actual)) {
      if (!(k in example)) return `${at}.${k} is not in the contract`;
      const e = shapeError((example as Rec)[k], v, `${at}.${k}`);
      if (e) return e;
    }
    return null;
  }
  return typeof actual === typeof example ? null : `${at} should be ${typeof example}`;
}

function coerce(raw: string, type?: string): Json {
  if (type === 'number') return Number(raw);
  if (type === 'boolean') return raw === 'true';
  return raw;
}

function applyFilter(rows: Rec[], f: Filter, raw: string): Rec[] {
  switch (f.op) {
    case 'contains': {
      const needle = raw.toLowerCase();
      return rows.filter((r) => f.fields.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)));
    }
    case 'in': {
      const set = new Set(f.split ? raw.split(f.split) : [raw]);
      return rows.filter((r) => set.has(String(r[f.field])));
    }
    default: {
      const v = coerce(raw, f.type) as number | string | boolean;
      const cmp = { eq: (a: Json) => a === v, lte: (a: Json) => (a as number) <= (v as number),
        gte: (a: Json) => (a as number) >= (v as number), lt: (a: Json) => (a as number) < (v as number),
        gt: (a: Json) => (a as number) > (v as number) }[f.op];
      return rows.filter((r) => cmp(r[f.field]));
    }
  }
}

function shapeBody(e: Endpoint, value: unknown): unknown {
  const body = e.response?.body;
  if (body === 'empty') return undefined;
  if (body === '{ id }') return { id: (value as Rec).id };
  const wrap = body?.match(/^\{ (\w+) \}$/);
  if (wrap) return { [wrap[1]]: value };
  return value;
}

// ---------- simulator ----------

export function createSimulator(contract: Contract, seed: Seed) {
  const errors = validateContract(contract);
  if (errors.length) throw new Error(`invalid contract: ${errors.join('; ')}`);
  const state: Record<string, Rec[]> = clone(seed.collections);
  const counters: Record<string, number> = {};
  const failures: Failure[] = [];
  const requests: SimRequest[] = []; // every API request, for inference from traffic (doc 04 §7.2)
  const base = contract.baseUrl.replace(/\/$/, '');

  const fail = (kind: FailureKind, req: SimRequest, detail: string, endpoint?: string): SimResponse => {
    const failure = { kind, method: req.method, url: req.url, endpoint, detail };
    failures.push(failure);
    return { status: 500, body: { error: `ekorin simulator: ${kind}: ${detail}` }, failure, endpoint };
  };

  function runEffect(e: Endpoint, params: Record<string, string>, query: URLSearchParams, body: unknown): SimResponse {
    const ok = (status: number, value: unknown): SimResponse =>
      ({ status: e.response?.status ?? status, body: shapeBody(e, value), endpoint: e.id, delayMs: e.delayMs });
    const fx = e.effect;
    if (fx.kind === 'fixed') return { status: e.response?.status ?? 200, body: clone(e.response?.example), endpoint: e.id, delayMs: e.delayMs };
    const rows = (state[fx.collection] ??= []);
    const key = 'key' in fx && fx.key ? fx.key : 'id';
    const notFound: SimResponse = { status: 404, body: { error: 'not found' }, endpoint: e.id };

    if (fx.kind === 'list') {
      let out = rows;
      for (const f of fx.filter ?? []) {
        const raw = query.get(f.param);
        if (raw !== null && raw.trim() !== '') out = applyFilter(out, f, raw.trim());
      }
      if (fx.sort) out = [...out].sort((a, b) => String(a[fx.sort!.by]).localeCompare(String(b[fx.sort!.by])));
      return ok(200, clone(out));
    }
    if (fx.kind === 'create') {
      const n = counters[fx.collection] = (counters[fx.collection] ?? (fx.idStart ?? 1) - 1) + 1;
      const rec = { [key]: (fx.idTemplate ?? '{n}').replace('{n}', String(n)), ...(body as Rec) } as Rec;
      rows.push(rec);
      return ok(201, clone(rec));
    }
    const names = Object.keys(params);
    const id = params[fx.param ?? names[names.length - 1]];
    const idx = rows.findIndex((r) => String(r[key]) === id);
    switch (fx.kind) {
      case 'get': return idx < 0 ? notFound : ok(200, clone(rows[idx]));
      case 'upsert': {
        const rec = { [key]: id, ...(body as Rec) } as Rec;
        if (idx < 0) rows.push(rec); else rows[idx] = rec;
        return ok(200, clone(rec));
      }
      case 'patch':
        if (idx < 0) return notFound;
        rows[idx] = { ...rows[idx], ...(body as Rec), [key]: rows[idx][key] };
        return ok(200, clone(rows[idx]));
      case 'delete':
        if (idx < 0) return notFound;
        rows.splice(idx, 1);
        return { status: e.response?.status ?? 204, endpoint: e.id };
    }
  }

  function handle(req: SimRequest): SimResponse {
    const url = new URL(req.url, 'http://ekorin.invalid');
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return { status: 0, passthrough: true };
    const path = url.pathname.slice(base.length) || '/';
    const method = req.method.toUpperCase();
    requests.push({ method, url: req.url, ...(req.body !== undefined ? { body: structuredClone(req.body) } : {}) });

    // Most literal segments first, so /gear/compare beats /gear/:id regardless of file order.
    let best: { e: Endpoint; params: Record<string, string>; literals: number } | null = null;
    for (const e of contract.endpoints) {
      if (e.method !== method) continue;
      const params = matchPath(e.path, path);
      if (!params) continue;
      const literals = segs(e.path).filter((s) => !isParam(s)).length;
      if (!best || literals > best.literals) best = { e, params, literals };
    }
    if (!best) return fail('unmatched-request', req, `${method} ${path} is not in the contract`);
    const { e, params } = best;

    const declared = new Set(e.effect.kind === 'list' ? (e.effect.filter ?? []).map((f) => f.param) : []);
    for (const c of e.cases ?? []) for (const k of Object.keys(c.when.query ?? {})) declared.add(k);
    for (const k of e.request?.query ?? []) declared.add(k);
    for (const k of url.searchParams.keys())
      if (!declared.has(k)) return fail('unmatched-query', req, `query parameter ${k} is not declared`, e.id);

    if (req.body !== undefined && e.request?.example !== undefined) {
      const err = shapeError(e.request.example, req.body);
      if (err) return fail('request-shape', req, err, e.id);
    }

    const query = Object.fromEntries(url.searchParams);
    const hit = (e.cases ?? []).find((c) =>
      subset(c.when.params ?? {}, params) && subset(c.when.query ?? {}, query)
      && (c.when.body === undefined || subset(c.when.body, req.body)));
    if (hit) return { status: hit.response.status, body: clone(hit.response.example), endpoint: `${e.id}#${hit.id}`, delayMs: e.delayMs };

    return runEffect(e, params, url.searchParams, req.body);
  }

  return { handle, failures, requests, state };
}
