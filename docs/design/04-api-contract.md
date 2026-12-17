# 04 - Simulated API contract

Status: draft for approval. Scope: the format of `routes/<route>/api-contract.json` and `seed.json`, how the agent infers a contract when no specification exists, and how the simulator answers requests during route verification.

## 1. Goals and limits

1. Ekorin only runs the frontend. Every API call made while a route is verified is intercepted by Playwright (`page.route`) and answered by the simulator from the contract plus the seed.
2. The contract must be **small enough to approve from one table in the conversation** and **strict enough to fail loudly**: a request that matches no endpoint fails the verification. It is never passed to a real network.
3. Evidence that depends on the contract is marked `simulated`. It proves that the frontend sends, receives and shows data correctly. It does not prove server rules or persistence (handoff §5.6, §9.3).
4. Out of scope for v1: WebSockets, SSE, GraphQL, file uploads, auth flows, and absolute URLs to third-party hosts. These hosts are blocked and reported (§7.4).

## 2. Files

```text
routes/<route>/
  api-contract.json   endpoints, matching rules, effects
  seed.json           initial simulated state: named collections of records
```

### 2.1 `seed.json`

```json
{
  "collections": {
    "gear": [ { "id": "g-006", "name": "Corvex 35mm f/1.8", "category": "lenses", "pricePerDay": 38, "available": true } ],
    "categories": [ { "id": "lenses", "label": "Lenses" } ],
    "selections": []
  }
}
```

1. A collection is an array of objects with a string key field (`id` by default; an endpoint can name another field with `key`).
2. The data is fictional and written by the agent from the frontend's types and from what the route needs to show. Real data from the target app's repository is never copied (handoff §4.5: fictional data).
3. The seed is shared by every endpoint of the route. The simulator loads a deep copy at the start of each verification run.

## 3. `api-contract.json` format

```json
{
  "format": "ekorin.api-contract/1",
  "source": "inferred",
  "sourceCommit": "4f2c9e1",
  "approved": false,
  "approvedHash": null,
  "baseUrl": "/api",
  "seed": "seed.json",
  "endpoints": [ ]
}
```

| Field | Meaning |
| --- | --- |
| `format` | Schema version. The CLI rejects unknown versions. |
| `source` | `inferred`, `openapi` or `manual`. |
| `sourceCommit` | The resolved commit of the target app the contract was built from. |
| `approved`, `approvedHash` | See §6. |
| `baseUrl` | Prefix that marks a request as an API request. Requests under it must match an endpoint. |
| `seed` | Seed file, relative to the contract. |

### 3.1 Endpoint

```json
{
  "id": "save-selection",
  "method": "POST",
  "path": "/selections",
  "effect": { "kind": "create", "collection": "selections", "idTemplate": "sel-{n}", "idStart": 101 },
  "request": { "example": { "name": "Street kit", "lines": [ { "gearId": "g-006", "qty": 1 } ] } },
  "response": { "status": 201, "body": "{ id }", "example": { "id": "sel-101" } },
  "cases": []
}
```

1. `id`: stable, unique in the contract. Evidence and diffs refer to endpoints by `id`.
2. `path`: relative to `baseUrl`, with `:name` parameters. Matching rules are in §5.
3. `request.example` and `response.example` are shown in the approval table and used as documentation and type checks (§5.4). Returned data comes from `effect`, not from `example`, unless the effect is `fixed`.
4. `response.body` says how the effect result is shaped: `"record"`, `"list"`, `"{ id }"`, `"empty"`, or `"{ <key> }"` to wrap a list in an object (gear B returns `{ items }`). Default: `record` for single-record effects, `list` for `list`.

### 3.2 Effects

The handoff's `reads` / `writes` are kept as the summary the approval table shows. In the file they become one `effect` object with a closed set of kinds:

| Kind | Table shows | Behaviour |
| --- | --- | --- |
| `list` | reads `<c>` | Returns the collection, after `filter` (§4) and an optional `sort`. |
| `get` | reads `<c>` | Finds the record whose key equals the path parameter (`param`, default the last one). Missing record -> `404`. |
| `create` | writes `<c>` | Adds the request body as a new record with the next generated id. Returns the record or `{ id }`. |
| `upsert` | writes `<c>` | Stores the body under the key from the path parameter. Replaces it if it exists. |
| `patch` | writes `<c>` | Shallow-merges the body into an existing record. Missing record -> `404`. |
| `delete` | writes `<c>` | Removes the record. Returns `204`. |
| `fixed` | returns example | Returns `response.example` as is and does not touch state. For computed endpoints (compare, suggestions) whose server logic Ekorin cannot reproduce. |

1. State lives in memory for the whole verification run, so a write followed by a reload returns what was written (handoff §5.5).
2. A `create` with `idTemplate` produces deterministic ids (`sel-101`, `sel-102`, ...) so evidence is the same on every run.
3. There are no scripted effects. Anything that needs code goes to `fixed` or `cases`. This keeps the contract reviewable and the simulator free of code from the target app.

### 3.3 Cases (status codes and computed answers)

`cases` is an ordered list of overrides tried before `effect`. The first case whose `when` matches wins:

```json
"cases": [
  { "id": "clash", "when": { "body": { "choices": [ { "groupId": "PHY-110-B" } ] } },
    "response": { "status": 409, "example": { "error": "Schedule has clashes", "conflicts": ["MAT-101-A / PHY-110-B"] } } }
]
```

1. `when` can test `params`, `query` and `body`. A matcher is a partial example: objects match by subset, and arrays match when each listed element matches some element of the actual array.
2. A case returns its `response.example` and applies no effect, unless it declares its own `effect`.
3. Cases model the error paths the route shows (409, 422, 400). They are examples, not rules. The approval table lists them as "on <condition> -> <status>", so the user sees that the server rule is assumed, not reproduced.

## 4. Query parameters: generic filters with an example fallback

This settles the open point in doc 01 §1.4. The recommendation is **declarative generic filters**, with example-based `cases` only for what the filter set cannot express.

```json
{
  "id": "search-gear", "method": "GET", "path": "/gear",
  "effect": { "kind": "list", "collection": "gear",
    "filter": [
      { "param": "q",         "op": "contains", "fields": ["name"] },
      { "param": "category",  "op": "in",       "field": "category", "split": "," },
      { "param": "maxPrice",  "op": "lte",      "field": "pricePerDay", "type": "number" },
      { "param": "available", "op": "eq",       "field": "available", "type": "boolean" }
    ] }
}
```

1. Operators: `eq`, `in`, `contains` (case-insensitive, any of `fields`), `lte`, `gte`, `lt`, `gt`. A filter whose parameter is missing or empty is skipped. All present filters are combined with AND.
2. Sort, when present: `{ "sort": { "param": "sort", "fields": { "price": "pricePerDay" } } }`, or a fixed `{ "by": "name" }`.
3. A query parameter that the endpoint does not declare fails the request as `unmatched-query`. This prevents silent wrong answers when the frontend sends something the contract ignores.
4. Why not purely example-based: the gear route combines 4 filters. Examples would need one case per combination the steps reach, and any change to the steps (or to v1.1) would break the contract. Generic filters answer every combination from the seed, and the result is still checkable. Step 4 of route A expects 4 results for `category=lenses&available=true`; that count comes from the seed, not from a written example.
5. Pagination (`page`, `limit`, `offset`) is a declared filter kind, `{ "op": "page", "pageParam": "page", "sizeParam": "limit" }`, applied after the other filters. It is not used by the example apps.

## 5. Request matching

1. Only requests whose URL path starts with `baseUrl` on the frontend's own origin are API requests. Static assets and the dev server's module requests are passed through untouched.
2. Endpoints are tried in file order. Literal segments beat parameters (`/gear/compare` before `/gear/:id`). The inferer orders endpoints this way, and the CLI validator rejects two endpoints that can match the same request.
3. Method and path must match. Then `cases`, then `effect`.
4. **Type check.** The request body is checked against the shape of `request.example` (key names and JSON types, recursively; extra keys fail). A mismatch fails the request as `request-shape`, so a frontend change that adds a field (v1.1 `days`) surfaces as a contract diff instead of passing silently.
5. Responses go out as JSON with the declared status, plus a fixed `content-type`. There is no simulated latency by default. A per-endpoint `delayMs` exists for routes that need to film a loading state.

## 6. Approval

1. The agent presents a table with one row per endpoint and case:

   | Method | Path | Returns | Changes |
   | --- | --- | --- | --- |
   | GET | /gear | gear filtered by q, category, maxPrice, available | - |
   | POST | /selections | `{ id }` | adds to selections (ids sel-101...) |
   | PUT | /schedules/:id | on clash with PHY-110-B -> 409 | - |

   It adds a seed summary: collections, record counts and the records the steps rely on.
2. On approval, `approved` becomes `true` and `approvedHash` stores the SHA-256 of the canonical JSON of the contract (without the two approval fields) plus `seed.json`.
3. Before each verification run the CLI recomputes the hash. If it differs, it treats the contract as unapproved and verifies no route (handoff §5.4). So any edit by the agent or by hand needs a new approval.

## 7. Inference (no specification available)

Inference is done by the agent with CLI support. It uses only the extraction in `target/` and the running frontend; no backend is ever started.

1. **Static pass.** Find every network call site: `fetch`, `axios`, `ky`, `XMLHttpRequest` wrappers, and API modules (in the example apps, `src/api.ts` holds every call). For each call record method, path template, query parameters, body and the TypeScript types of request and response. The output is a list of candidate endpoints with types.
2. **Dynamic pass.** Run the route's steps against the frontend in **record mode**. The simulator answers known candidates from a provisional contract, and logs any request under `baseUrl` that no candidate matches. It answers those with `501`, and the step that triggered it is marked as blocked. This catches calls the static pass missed (built URLs, third-party wrappers).
3. **Seed.** Write fictional records that satisfy the response types and every expectation in `expectations.json` (counts, names, totals). The agent checks each expectation against the seed before it presents the contract.
4. **Third-party hosts.** Requests to other origins (analytics, maps, fonts CDNs) are blocked and listed. The approval message names them so the user knows what the film will not show.
5. **Effects.** Choose the kind from the method and from how the frontend uses the response (a GET with an id parameter -> `get`; a POST whose response id is used to navigate -> `create`). When the server clearly computes something the frontend only displays, use `fixed` plus cases, and say so in the table.
6. **With a specification** (`source: openapi`): convert paths, methods, schemas and examples. Effects are still proposed by the agent, because OpenAPI does not describe state. The dynamic pass still runs, so endpoints the frontend actually uses are kept and unused ones are dropped.

### 7.1 As built

1. `src/inference/infer.ts`: `scanSource` (string and template literals under `baseUrl`; `${...}` after `/` becomes `:param`; query names from `?a=` and from `URLSearchParams.set/append` in the same statement, `list` when the value is `.join(',')`; method from `method:` or from a helper that fixes it; body keys from `JSON.stringify({ ... })`, otherwise unknown). `draftContract` picks the effect from the method and whether the last literal segment names a seed collection (otherwise `fixed`), and the filters from the seed fields (`q`/`search` -> `contains` on `name`; `maxX`/`minX` -> `lte`/`gte` on the number field containing X; a field name -> `eq` or `in`; a plural of a field -> `in`). `refineWithTraffic` fills request bodies and query names from recorded requests and adds endpoints the scan missed as `fixed`.
2. Every guess goes to the review list: fixed endpoints (need examples and cases), id formats of `create`, server rules of every write (need error cases), and bodies not visible in the source until traffic resolves them.
3. CLI: `node src/inference/cli.ts <srcDir> <seed.json> [--traffic requests.json] [--commit sha] [--out file]`. `src/simulator/serve.ts` records the requests (4th argument). `node scripts/verify-contracts.mjs --infer` runs the whole loop at every tag of the example apps.
4. Result on the example apps: the inferred contracts match the 12 reference contracts by method, path, effect kind and filters (`src/inference/fixtures.test.ts`). Served as is, they produce 0 unmatched requests. The tests that fail are exactly the flagged items: `sel-101`, the examples of `/compare` and `/suggestions`, the 409 case.
5. Format addition: `request.query` lists accepted query parameters for endpoints without filters (a `fixed` endpoint such as `GET /compare`).

## 8. Routes and source versions

1. The contract is per route, because each route reaches different endpoints (doc 01 §4: every route adds an endpoint or a state).
2. On a source version change (handoff §8.4), the agent re-runs inference on the new commit and shows a **contract diff by endpoint `id`**: added, removed, and changed request shape, effect or cases. The seed is kept and only extended. The new contract is unapproved until the user accepts the diff.
3. Example: gear route A from v1.0 to v1.1 adds `days` to the POST `/selections` body. The diff shows one changed request shape. With the old contract, the type check of §5.4 fails on step 9 instead of passing silently.

## 9. Mapping to the example apps

| App / route | Endpoint | Effect |
| --- | --- | --- |
| gear A | GET /categories | list categories |
| gear A | GET /gear | list gear + 4 filters |
| gear A | GET /gear/:id | get gear |
| gear A | POST /selections | create selections, `sel-{n}` from 101 |
| gear A | GET /selections/:id | get selections |
| gear B | GET /compare?ids= | `fixed`: the server adds `specKeys`; one case per compared set, case 400 with one id |
| gear C | GET /kits | list kits |
| schedule A | GET /subjects | list subjects |
| schedule A | GET, PUT /students/:id | get / upsert students |
| schedule A | GET, PUT /schedules/:id | get / upsert schedules; case 409 on clash |
| schedule B | POST /suggestions | `fixed` + case 422 when nothing fits |
| schedule C | GET, PUT /schedules/:id | same as A; the seeded s-1187 is the record being edited |

These contracts are written by hand as test fixtures under `examples/<app>/contracts/<route>/<version>/` (left out of the export). `node scripts/verify-contracts.mjs` exports each app and runs every tag's own `e2e/<route>.spec.ts` with only Vite, its `/api` proxy pointing at `src/simulator/serve.ts`; `examples/<app>/sim/` runs the route on them with only Vite (`npx playwright test -c playwright.sim.config.ts`). The E2E test compares the inferred ones against them (§10).

## 10. Testing

1. Unit tests for the simulator: matching order, each effect, every filter operator, cases, `unmatched-query`, `request-shape`, the hash check.
2. Fixture test: for each of the 6 routes and both versions, verify the route with the hand-written contract, and confirm that a write followed by a reload shows the written data.
3. Inference test: infer the contract for each route and compare it with the fixture by endpoint `id`, method, path and effect kind. Examples and seed values may differ. The fixture's expectations must still pass with the inferred seed.
4. The E2E test of handoff §12 uses the inferred contract with the approval given through the answers file.

## 11. Decisions pending approval

1. **Generic filters with an example fallback (§4)** instead of purely example-based responses. Recommended.
2. **Computed endpoints as `fixed` + cases (§3.2, §3.3)**: no scripted effects. In the example apps this affects gear B `GET /compare` (the server adds `specKeys`) and schedule B `POST /suggestions`.
3. **Strict failure** on unmatched requests, undeclared query parameters and body shape mismatches (§5). Recommended: it is what makes the v1.1 change visible.
4. **Approval by content hash (§6)**, so any edit to the contract or seed needs a new approval.
5. **Hand-written fixture contracts** in `examples/` as the reference for the inference test (§9, §10).
