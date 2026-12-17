// Contract inference (doc 04 §7): a static scan of the frontend's API calls, a draft contract built
// from the scan plus the seed, and a refinement from requests recorded while the route steps run.
// The result is a draft for the agent: `review` lists every guess the agent must check or complete.
import type { Contract, Endpoint, Filter, Seed } from '../simulator/simulator.ts';

export interface QueryParam { name: string; list: boolean }
export interface ApiCall {
  method: string;
  path: string;            // relative to baseUrl, with :params
  query: QueryParam[];
  bodyKeys: string[] | null; // null: no body, or a body whose keys the scan cannot see
  site: string;            // file:line of the first call site
}
export interface SourceFile { file: string; text: string }
export interface RecordedRequest { method: string; url: string; body?: unknown }

// ---------- static scan ----------

type Part = { lit: string } | { expr: string };

/** Reads a string or template literal starting at `i` (the quote). Returns its parts and end index. */
function readLiteral(text: string, i: number): { parts: Part[]; end: number } {
  const q = text[i];
  const parts: Part[] = [];
  let lit = '';
  let j = i + 1;
  while (j < text.length && text[j] !== q) {
    if (text[j] === '\\') { lit += text[j + 1]; j += 2; continue; }
    if (q === '`' && text[j] === '$' && text[j + 1] === '{') {
      if (lit) parts.push({ lit });
      lit = '';
      let depth = 1, k = j + 2;
      while (k < text.length && depth) {
        if (text[k] === '{') depth++;
        else if (text[k] === '}') depth--;
        else if (text[k] === '`') k = readLiteral(text, k).end; // nested template
        k++;
      }
      parts.push({ expr: text.slice(j + 2, k - 1) });
      j = k;
      continue;
    }
    lit += text[j++];
  }
  if (lit) parts.push({ lit });
  return { parts, end: j };
}

const IGNORED_IDS = new Set(['encodeURIComponent', 'String', 'Number', 'map', 'join', 'toString']);
function paramName(expr: string): string {
  const ids = (expr.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((x) => !IGNORED_IDS.has(x));
  return ids[ids.length - 1] ?? 'param';
}

/** The top-level statement around `index`: from the previous column-0 declaration to the next one. */
function statementAt(text: string, index: number): string {
  const starts = [...text.matchAll(/^(?:export |function |const |let |async |class )/gm)].map((m) => m.index!);
  const from = Math.max(0, ...starts.filter((s) => s <= index));
  const to = starts.find((s) => s > index) ?? text.length;
  return text.slice(from, to);
}

function addQuery(list: QueryParam[], q: QueryParam) {
  const found = list.find((x) => x.name === q.name);
  if (found) found.list ||= q.list; else list.push(q);
}

export function scanSource(files: SourceFile[], baseUrl = '/api'): ApiCall[] {
  const calls = new Map<string, ApiCall>();
  const base = baseUrl.replace(/\/$/, '');
  for (const { file, text } of files) {
    // Helpers that build a RequestInit with a fixed method, e.g. const put = (b) => ({ method: 'PUT', ... })
    const helpers = new Map<string, string>();
    for (const m of text.matchAll(/(?:const|function)\s+(\w+)\s*=?[^;]*?method:\s*['"](\w+)['"]/g)) helpers.set(m[1], m[2].toUpperCase());

    const start = new RegExp(`(['"\`])${base.replace(/[/]/g, '\\/')}(?=[/?'"\`$])`, 'g');
    for (const m of text.matchAll(start)) {
      const { parts } = readLiteral(text, m.index!);
      let path = '';
      let inQuery = false;
      let suffixExpr = false;
      const query: QueryParam[] = [];
      for (const part of parts) {
        if ('lit' in part) {
          let lit = part.lit;
          if (!inQuery && lit.includes('?')) { path += lit.slice(0, lit.indexOf('?')); lit = lit.slice(lit.indexOf('?') + 1); inQuery = true; }
          if (inQuery) { for (const [, name] of lit.matchAll(/(?:^|&)(\w+)=/g)) addQuery(query, { name, list: false }); }
          else path += lit;
        } else if (inQuery) {
          const last = query[query.length - 1];
          if (last && /\.join\(\s*['"],['"]\s*\)/.test(part.expr)) last.list = true;
        } else if (path.endsWith('/')) {
          path += `:${paramName(part.expr)}`;
        } else {
          suffixExpr = true; // e.g. `${qs ? `?${qs}` : ''}`: the query comes from URLSearchParams
        }
      }
      const stmt = statementAt(text, m.index!);
      if (suffixExpr || !inQuery) {
        for (const [, name, value] of stmt.matchAll(/\.(?:set|append)\(\s*['"](\w+)['"]\s*,([^;\n]*)/g))
          addQuery(query, { name, list: /\.join\(/.test(value) });
      }
      let method = stmt.match(/method:\s*['"](\w+)['"]/)?.[1]?.toUpperCase();
      let opaque = false;
      if (!method) for (const [name, verb] of helpers) if (new RegExp(`\\b${name}\\(`).test(stmt)) { method = verb; opaque = true; }
      method ??= 'GET';
      const literalBody = opaque ? null : stmt.match(/JSON\.stringify\(\s*\{([^}]*)\}\s*\)/)?.[1];
      const bodyKeys = method === 'GET' || literalBody == null ? null
        : literalBody.split(',').map((s) => s.trim().match(/^([\w$]+)/)?.[1]).filter((k): k is string => !!k);

      const rel = path.slice(base.length) || '/';
      const id = `${method} ${rel}`;
      const site = `${file}:${text.slice(0, m.index!).split('\n').length}`;
      const prev = calls.get(id);
      if (!prev) { calls.set(id, { method, path: rel, query, bodyKeys, site }); continue; }
      for (const q of query) addQuery(prev.query, q);
      if (bodyKeys) prev.bodyKeys = [...new Set([...(prev.bodyKeys ?? []), ...bodyKeys])];
    }
  }
  return [...calls.values()];
}

// ---------- draft ----------

const SEARCH_PARAMS = new Set(['q', 'search', 'query', 'term']);
const isParamSeg = (s: string) => s.startsWith(':');
const segs = (p: string) => p.split('/').filter(Boolean);

function filterFor(q: QueryParam, rows: Record<string, unknown>[]): Filter | null {
  const sample = rows[0] ?? {};
  const fields = Object.keys(sample);
  const typeOf = (f: string) => typeof sample[f] as 'string' | 'number' | 'boolean';
  if (SEARCH_PARAMS.has(q.name)) {
    return { param: q.name, op: 'contains', fields: fields.includes('name') ? ['name'] : fields.filter((f) => typeOf(f) === 'string') };
  }
  const range = q.name.match(/^(max|min)(\w+)$/i);
  if (range) {
    const stem = range[2].toLowerCase();
    const field = fields.find((f) => f.toLowerCase().includes(stem) && typeOf(f) === 'number');
    if (field) return { param: q.name, op: range[1].toLowerCase() === 'max' ? 'lte' : 'gte', field, type: 'number' };
  }
  if (fields.includes(q.name)) {
    if (q.list) return { param: q.name, op: 'in', field: q.name, split: ',' };
    const t = typeOf(q.name);
    return { param: q.name, op: 'eq', field: q.name, ...(t === 'number' || t === 'boolean' ? { type: t } : {}) };
  }
  if (q.name.endsWith('s') && fields.includes(q.name.slice(0, -1))) return { param: q.name, op: 'in', field: q.name.slice(0, -1), split: ',' };
  return null;
}

function keyOf(rows: Record<string, unknown>[]): string | undefined {
  if (!rows.length || 'id' in rows[0]) return undefined;
  return Object.keys(rows[0]).find((f) => typeof rows[0][f] === 'string' && new Set(rows.map((r) => r[f])).size === rows.length);
}

function idPrefix(rows: Record<string, unknown>[], collection: string): string {
  const m = String(rows[0]?.id ?? '').match(/^([A-Za-z]+-)/);
  return m ? m[1] : `${collection.slice(0, 3)}-`;
}

export function draftContract(calls: ApiCall[], seed: Seed, opts: { baseUrl?: string; sourceCommit?: string | null } = {}) {
  const review: string[] = [];
  const usedIds = new Set<string>();
  const endpoints: Endpoint[] = [];

  for (const call of calls) {
    const s = segs(call.path);
    const hasParam = s.length > 0 && isParamSeg(s[s.length - 1]);
    const resource = [...s].reverse().find((x) => !isParamSeg(x)) ?? 'root';
    const rows = seed.collections[resource] as Record<string, unknown>[] | undefined;
    const label = `${call.method} ${call.path}`;
    const key = rows ? keyOf(rows) : undefined;
    const withKey = key ? { key } : {};
    let effect: Endpoint['effect'] = { kind: 'fixed' };
    if (rows) {
      if (call.method === 'GET') effect = hasParam ? { kind: 'get', collection: resource, ...withKey } : { kind: 'list', collection: resource, ...withKey };
      else if (call.method === 'POST' && !hasParam)
        effect = { kind: 'create', collection: resource, idTemplate: `${idPrefix(rows, resource)}{n}`, idStart: 1 };
      else if (hasParam && call.method === 'PUT') effect = { kind: 'upsert', collection: resource, ...withKey };
      else if (hasParam && call.method === 'PATCH') effect = { kind: 'patch', collection: resource, ...withKey };
      else if (hasParam && call.method === 'DELETE') effect = { kind: 'delete', collection: resource, ...withKey };
    }

    const extraQuery: string[] = [];
    if (effect.kind === 'list') {
      const filter: Filter[] = [];
      for (const q of call.query) {
        const f = filterFor(q, rows!);
        if (f) filter.push(f);
        else { extraQuery.push(q.name); review.push(`${label}: query parameter ${q.name} matches no seed field; accepted but ignored`); }
      }
      if (filter.length) effect.filter = filter;
    } else {
      extraQuery.push(...call.query.map((q) => q.name));
    }

    if (effect.kind === 'fixed')
      review.push(`${label}: no seed collection "${resource}", so it is fixed (the server computes the answer): write response.example and one case per situation the route reaches`);
    if (effect.kind === 'create')
      review.push(`${label}: check the id format of created ${resource} (draft: ${effect.idTemplate} from ${effect.idStart})`);
    if (['create', 'upsert', 'patch', 'delete'].includes(effect.kind))
      review.push(`${label}: server rules (validation, conflicts) are not inferred; add a case for each error status the route shows`);
    if (call.method !== 'GET' && call.method !== 'DELETE' && call.bodyKeys === null)
      review.push(`${label}: request body shape not visible in the source; take it from recorded traffic`);

    const verb = { list: 'list', get: 'get', create: 'create', upsert: 'put', patch: 'patch', delete: 'delete', fixed: call.method.toLowerCase() }[effect.kind];
    let id = `${verb}-${resource}`;
    for (let n = 2; usedIds.has(id); n++) id = `${verb}-${resource}-${n}`;
    usedIds.add(id);

    const request: Endpoint['request'] = {};
    if (call.bodyKeys) request.example = Object.fromEntries(call.bodyKeys.map((k) => [k, null]));
    if (extraQuery.length) request.query = extraQuery;
    endpoints.push({ id, method: call.method, path: call.path, effect, ...(Object.keys(request).length ? { request } : {}) });
  }

  // Literal segments before parameters, so the validator never sees /x/:id ahead of /x/literal.
  endpoints.sort((a, b) => segs(a.path).filter(isParamSeg).length - segs(b.path).filter(isParamSeg).length);

  const contract: Contract = {
    format: 'ekorin.api-contract/1', source: 'inferred', sourceCommit: opts.sourceCommit ?? null,
    approved: false, approvedHash: null, baseUrl: opts.baseUrl ?? '/api', seed: 'seed.json', endpoints,
  };
  return { contract, review };
}

// ---------- refinement from recorded traffic ----------

function matches(pattern: string, path: string): boolean {
  const p = segs(pattern), a = segs(path);
  return p.length === a.length && p.every((s, i) => isParamSeg(s) || s === a[i]);
}

const hasOnlyNulls = (v: unknown) => !!v && typeof v === 'object' && Object.values(v).every((x) => x === null);

/** `review` is the draft's list: items that the traffic resolved (request bodies) are dropped from it. */
export function refineWithTraffic(draft: Contract, records: RecordedRequest[], draftReview: string[] = []) {
  const contract = structuredClone(draft);
  const review: string[] = [];
  const base = contract.baseUrl.replace(/\/$/, '');
  for (const r of records) {
    const url = new URL(r.url, 'http://ekorin.invalid');
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) continue;
    const path = url.pathname.slice(base.length) || '/';
    const method = r.method.toUpperCase();
    const queryNames = [...new Set(url.searchParams.keys())];
    let e = contract.endpoints.find((x) => x.method === method && matches(x.path, path));
    if (!e) {
      const generic = '/' + segs(path).map((s) => (/\d/.test(s) ? ':id' : s)).join('/');
      e = contract.endpoints.find((x) => x.method === method && x.path === generic);
      if (!e) {
        e = { id: `${method.toLowerCase()}-${segs(generic).filter((s) => !isParamSeg(s)).pop() ?? 'root'}-recorded`,
          method, path: generic, effect: { kind: 'fixed' } };
        contract.endpoints.push(e);
        review.push(`${method} ${generic}: recorded while the steps ran but not found by the scan; fixed until reviewed`);
      }
    }
    const declared = new Set([...(e.effect.kind === 'list' ? (e.effect.filter ?? []).map((f) => f.param) : []), ...(e.request?.query ?? [])]);
    const missing = queryNames.filter((q) => !declared.has(q));
    if (missing.length) e.request = { ...e.request, query: [...(e.request?.query ?? []), ...missing] };
    if (r.body !== undefined && (e.request?.example === undefined || hasOnlyNulls(e.request.example)))
      e.request = { ...e.request, example: structuredClone(r.body) as Endpoint['request'] extends { example?: infer X } ? X : never };
  }
  contract.endpoints.sort((a, b) => segs(a.path).filter(isParamSeg).length - segs(b.path).filter(isParamSeg).length);
  const filled = new Set(contract.endpoints.filter((e) => e.request?.example !== undefined && !hasOnlyNulls(e.request.example))
    .map((e) => `${e.method} ${e.path}:`));
  const kept = draftReview.filter((r) => !(r.includes('request body shape not visible') && filled.has(r.slice(0, r.indexOf(': ') + 1))));
  return { contract, review: [...kept, ...review] };
}
