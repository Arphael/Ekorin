# Routes: data, contract and steps

A route is one path through the app that shows what the film tells. It lives in `routes/<route>/` (lowercase letters, digits and dashes). Write it in this order: seed, contract, steps, verify.

## 1. seed.json: fictional data

Collections of records, as the API would return them. Read the types and components first.

```json
{ "collections": {
  "gear": [
    { "id": "g-007", "name": "Otterlens 35mm f/1.4", "category": "lenses", "pricePerDay": 45, "available": true },
    { "id": "g-012", "name": "Brightwell Panel 60", "category": "lighting", "pricePerDay": 28, "available": true }
  ],
  "selections": []
} }
```

- Invent it. Never copy real people, customers or brands, nor data from the repository.
- It is seen on screen: believable names, consistent totals, enough records for a list to look real, short names that fit their cards.
- A string key identifies each record: `id`, unless the endpoint gives another in `key`. Collections that start empty go too.
- Images: use those the app has. A path that does not exist leaves a hole in the film.

## 2. api-contract.json: what the server answers

`ekorin contract infer <route>` drafts it from the source and the seed, and prints a review list. Go through every item: the draft guesses. Running `infer` again replaces your changes.

Each endpoint has `id`, `method`, `path` (without `/api`), `effect`, `request.example`, `response` and `cases`. Effects:

| `effect.kind` | Does |
| --- | --- |
| `list` | returns the collection, after `filter` and `sort` |
| `get`, `patch`, `delete`, `upsert` | one record, by the parameter of the path |
| `create` | adds the body; `idTemplate` (`"sel-{n}"`) and `idStart` fix the ids |
| `fixed` | returns `response.example` as it is: for what the server computes |

- A filter is `{ "param", "op", "field" }`, with `op` one of `eq`, `in`, `contains` (with `fields`), `lte`, `gte`, `lt`, `gt`, and `"type": "number"` or `"boolean"` when the value is not text.
- `cases` are tried first, for errors: `{ "id": "clash", "when": { "body": {...} }, "response": { "status": 409, "example": {...} } }`. `when` matches part of the body, `params` or `query`.
- `response.body` is `record`, `list`, `{ id }`, `empty`, or `{ items }` to wrap a list.
- A request nobody declared, an unknown query parameter or a body of another shape fails the verification. That is on purpose: complete the contract.

Show the user the table of `ekorin contract show <route>` and say in plain words what is assumed, above all in `fixed` and `cases`. After their yes, `ekorin contract approve <route>`. Any later change to the contract or the seed needs a new approval.

## 3. steps.json: the path

```json
{
  "format": "ekorin.steps/1",
  "steps": [
    { "id": "open", "do": "goto", "value": "/" },
    { "id": "all-items", "expect": "text", "target": "testid=result-count", "value": "24 items" },
    { "id": "search-lens", "do": "fill", "target": "testid=search", "value": "lens" },
    { "id": "six-lenses", "expect": "text", "target": "testid=result-count", "value": "6 items" },
    { "id": "open-otterlens", "do": "click", "target": "testid=gear-g-007" },
    { "id": "add", "do": "click", "target": "testid=add-to-selection" },
    { "id": "in-selection", "expect": "contains", "target": "testid=selection", "value": "Otterlens" }
  ]
}
```

- `do`: `goto`, `reload`, `click`, `fill`, `check`, `select`, `scroll`. `expect`: `text` (exact), `contains`, `visible`, `count`, `url` (regular expression). Each step has one of the two. `fill` also sets a range slider, and `count` accepts 0, to prove that something is not there.
- The first step is a `goto`.
- `target` is `testid=<data-testid>` or a CSS selector that finds one element. Prefer test ids, then ids and stable classes; avoid positions and generated classes. A selector that finds several acts on the first. The two forms do not mix: for something inside a test id, write `[data-testid="gear-g-007"] .badge`.
- **After every action, expect its result.** Those expectations are the evidence: a title may only say what one of them checks.
- `id` says what happened: stories and posts cite it.
- Only what the film needs: five to twenty steps.

## 4. Verify

`ekorin verify <route>` runs the steps in the real app and leaves a screenshot of each in `routes/<route>/evidence/`. Look at them: they show what you can use in the story, and whether the data looks good. Tell the user that the API was simulated.
