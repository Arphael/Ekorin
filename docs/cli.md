# Ekorin CLI

Status: development. Run from a clone with `npm install` then `npm link` (puts `ekorin` on your PATH), or `node bin/ekorin.mjs <command>`. The package is `private` until a JS build exists: Node does not strip TypeScript types inside `node_modules`.

| Command | What it does |
| --- | --- |
| `ekorin init <project> [--dir <path>]` | Creates the campaign workspace (default `~/ekorin/<project>/`) from `templates/workspace/`, with a local git repo: no remote, commits by `agent <agent@ekorin.local>`. |
| `ekorin source <repo> <ref> [--package <path>] [--dev-command <cmd>] [--dev-url <url>]` | Resolves `<ref>` to a commit and extracts the frontend with `git archive` into `target/` (in a monorepo: the package plus root manifests and lockfiles). Writes `target/.ekorin-source.json`. The repository is only read. Running it again empties `target/` first. |
| `ekorin brief check [--render]` | Validates the YAML of `brief.md` (handoff §10): known fields only, types and allowed values, resolution matching the format, workspace files that exist, audio listed in `audio/LICENSES.md`, decision keys that name real fields. Render-affecting fields without a `confirmed` or `delegated` decision are listed as pending; with `--render` they fail the check. `ekorin source` writes `source.repo`, `ref` and `commit` into the brief, keeping its comments. |
| `ekorin install` | Installs `target/` dependencies with the command the lockfile implies (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`, else `npm install`). Runs the repository's install scripts. |
| `ekorin contract infer <route>` | Drafts `routes/<route>/api-contract.json` from the source and `routes/<route>/seed.json` (doc 04 §7), prints the approval table and the review list. |
| `ekorin contract show <route>` | Approval table, seed summary and approval status. |
| `ekorin contract approve <route>` | Approves by content hash of contract plus seed (doc 04 §6). |
| `ekorin verify <route>` | Needs an approved contract and `routes/<route>/steps.json`. Starts the dev server in `target/`, opens Chromium, answers `/api` from the simulator and runs the steps. Writes `routes/<route>/evidence/verify.json` (`simulated: true`) and one screenshot per step, then commits. Exit code 1 when a step or the simulator fails. |
| `ekorin compose <route> [--force]` | Writes `composition/timeline.json` (doc 02 §12) from the route's steps and the brief (format, resolution, fps, duration), plus `index.html` and `styles.css` (caption colors from `brand.colors`) when missing. Refuses to replace an existing timeline without `--force`. |
| `ekorin preview [--port <n>]` | Starts the dev server and Ekorin's server and prints the composition URL (`?preview` adds play and scrub controls and the safe zone overlay of `ekorin check`). Ctrl+C stops both. |
| `ekorin render --preview [--fps <n>] [--workers <n>] [--name <x>]` | Renders the composition (begin-frame capture, parallel workers, FFmpeg) to `film/previews/<name>.mp4` and `<name>.frames.sha256`. Needs a valid timeline and approved contracts. Without `--preview` it refuses: versioned cuts are made by `ekorin cut`. |
| `ekorin check` | Runs the doc 02 §7 checks (present, overflow, clipping, safe zone, minimum size, contrast) on the composition's keyframes. Exit 1 if any fails. |
| `ekorin cut [--workers <n>]` | Versioned cut `film/vNNN/` (`film.mp4`, `frames.sha256`, `keyframes/`, `report.json`, `storyboard.md`, `source/`). Refuses when the brief has errors or pending render decisions, a route's evidence is missing, failed or stale (source commit or contract changed), an important caption has no evidence, or any check fails. Never overwrites a cut; updates `film/versions.json` and commits `cut vNNN`. |
| `ekorin examples export <name> <dir> [--route a\|b\|c\|all]` | Exports an example app as a git repo with its route branches and tags (doc 01 §4). |

## steps.json (`ekorin.steps/1`)

```json
{
  "format": "ekorin.steps/1",
  "steps": [
    { "id": "open", "do": "goto", "value": "/" },
    { "id": "search", "do": "fill", "target": "testid=search", "value": "lens" },
    { "id": "six-results", "expect": "text", "target": "testid=result-count", "value": "6 items" },
    { "id": "saved", "expect": "url", "value": "/selections/sel-101$" }
  ]
}
```

- `do`: `goto` (value: path), `reload`, `click`, `fill`, `check`, `select`.
- `expect`: `text` (exact, trimmed), `contains`, `visible`, `count`, `url` (regular expression). Expectations retry for up to 5 s.
- `target`: `testid=<data-testid>` or a CSS selector. The first failing step stops the run; the rest are marked `skipped`.
