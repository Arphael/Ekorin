# Ekorin CLI

Status: development, on Windows. Needs Node 24 or later and Git; `npm run setup` in a clone installs the rest inside Ekorin's folder. Then `npm link` puts `ekorin` on your PATH, or use `node bin/ekorin.mjs <command>`. The package is `private` until a JS build exists: Node does not strip TypeScript types inside `node_modules`.

| Command | What it does |
| --- | --- |
| `ekorin setup` | Installs in `.tools/` (about 730 MB, ignored by Git) FFmpeg 9.0.2, whose download must match a fixed SHA-256, and the Chromium of the installed Playwright version. What is already there is kept. Ends with `ekorin doctor`. `npm run setup` runs `npm ci --omit=dev` first: what only building Studio needs is left out. |
| `ekorin doctor` | Starts Git, FFmpeg and Chromium and says which are missing and how to get them. Exit 1 if any is. Ekorin does not use the FFmpeg on your PATH or Playwright's shared browsers. |
| `ekorin init <project>/<film> [--dir <path>]` | Creates a film in `projects/<project>/films/<film>/` from `templates/workspace/`, with its own local history: no remote, commits by `agent <agent@ekorin.local>`. With `--dir`, in that folder. See [Films and their zip](#films-and-their-zip). |
| `ekorin source <repo> <ref> [--package <path>] [--dev-command <cmd>] [--dev-url <url>]` | `<repo>` is a folder or a `.bundle` file. Resolves `<ref>` to a commit and extracts the frontend with `git archive` into `target/` (in a monorepo: the package plus root manifests and lockfiles). Writes `source.json`, versioned with the film: commit, package, dev server and the repository's name, which is a relative path if it is in the film's project (`<project>/films/<film>`) and otherwise its remote without credentials or its folder's name. Warns if the project's `<repo>.bundle` lacks the commit. The repository is only read. Running it again empties `target/` first, `node_modules` included, and says so: run `ekorin install` again. Without `--dev-url` the port comes from the dev command (`--port`, `-p`, `PORT=`), then `server.port` of the vite config, then the default of the framework; with no clue it assumes 5173 and warns. |
| `ekorin source --restore [<repo>]` | Fills `target/` again with the commit in `source.json`, from the project's repository or its `.bundle`; a repository outside the project has to be given. Commits nothing, and leaves `target/` alone if it already has that commit. Commands that run the app ask for this when `target/` is missing or has another commit. |
| `ekorin brief check [--render]` | Validates the YAML of `brief.md`: known fields only, types and allowed values, resolution matching the format, workspace files that exist, audio listed in `audio/LICENSES.md`, decision keys that name real fields. Render-affecting fields without a `confirmed` or `delegated` decision are listed as pending; with `--render` they fail the check. `ekorin source` writes `source.repo`, `ref` and `commit` into the brief, keeping its comments. |
| `ekorin install [--ignore-scripts]` | Installs `target/` dependencies with the command the lockfile implies (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`, else `npm install`). Runs the repository's install scripts; `--ignore-scripts` skips them, and a dependency that needs one may then not work. See [Running someone else's project](#running-someone-elses-project). |
| `ekorin contract infer <route>` | Drafts `routes/<route>/api-contract.json` from the source and `routes/<route>/seed.json` (doc 04 §7), prints the approval table and the review list. |
| `ekorin contract show <route>` | Approval table, seed summary and approval status. |
| `ekorin contract approve <route>` | Approves by content hash of contract plus seed (doc 04 §6). |
| `ekorin verify <route>` | Needs an approved contract and `routes/<route>/steps.json`. Starts the dev server in `target/`, opens Chromium, answers `/api` from the simulator and runs the steps. Writes `routes/<route>/evidence/verify.json` (`simulated: true`) and one screenshot per step, then commits. Exit code 1 when a step or the simulator fails. |
| `ekorin compose <route> [--force]` | Writes `composition/timeline.json` (doc 02 §12) from the route's steps and the brief (format, resolution, fps, duration), plus `index.html` and `styles.css` (caption colors from `brand.colors`) when missing. Refuses to replace an existing timeline without `--force`. |
| `ekorin compose <route> --template <launch\|spotlight\|steps> [--force]` | Makes a finished film from `composition/story.json`. Opens the app, measures each piece and places it with its title inside the safe area. See [Stories and templates](#stories-and-templates). |
| `ekorin compose reframe` | After `video.format` changes in the brief, takes the timeline to the new frame: scenes, times, texts and actions stay, the camera goes back to the whole app, pieces keep their share of the frame and shrink to fit. Lists what to frame again and leaves `style.camera` pending, which blocks `cut`. Until it runs, `preview`, `studio`, `render`, `check` and `cut` refuse. Needs a committed timeline. |
| `ekorin scene new <intro\|text\|outro> <id>` | Writes `composition/scenes/<id>.html` from a template filled from the brief, with its content inside the safe area of the brief's platforms once there is a timeline; add `{ "id", "kind": "free", "start", "end" }` to the timeline's `scenes` to show it. Rules: doc 02 §15. |
| `ekorin layer convert <id>` | Converts a `live` layer of `tracks.layers` to editable shapes in `composition/shapes/<id>.json`, only if they match the element (SSIM >= 0.99). Text and image edits then need `evidence` or `confirmed` on the layer before a cut. Doc 02 §16. |
| `ekorin preview [--port <n>]` | Starts the dev server and Ekorin's server and prints the composition URL (`?preview` adds play and scrub controls and the safe zone overlay of `ekorin check`). Ctrl+C stops both. |
| `ekorin render --preview [--fps <n>] [--workers <n>] [--name <x>]` | Renders the composition (begin-frame capture, parallel workers, FFmpeg) to `film/previews/<name>.mp4` and `<name>.frames.sha256`. Needs a valid timeline and approved contracts. Without `--preview` it refuses: versioned cuts are made by `ekorin cut`. Ends with the review questions (`review.interview`) and warns if the brief's music or voice is not in the film. |
| `ekorin compose diff --since-agent [--json]` | Lists the timeline elements changed since the agent's last commit (by Studio or by hand), by id. |
| `ekorin compose apply <ops.json>` | Applies agent operations (`update`, `add`, `remove`) to the timeline and commits as `agent`. Exit 3 and nothing written if an op touches an element changed since the agent's last commit; the current and proposed values are printed. |
| `ekorin studio [--port <n>]` | Opens Ekorin Studio on `127.0.0.1:47817` (next free port if taken; `--port` pins it) and prints the URL with its session token. Saves are local commits authored `studio`. Pieces and titles are dragged and scaled in the preview; scene length, transitions, backgrounds, light, pieces and title styles are edited in the inspector; Moments shows a frame of each title. Doc 03 §5d and §5e. |
| `ekorin check` | Runs the doc 02 §7 checks (present, overflow, clipping, safe zone, minimum size, contrast) on the composition's keyframes, including the texts of layers at rest. Exit 1 if any fails; occlusion by a layer is listed as a warning (or `intended` with the layer's `overlap`) and never fails. A title crossing other text fails; captions over pieces, abrupt movements, texts too short to read and claims shown before their `proof` are warnings (doc 02 §17), and so is what spoils the finish: hurried or still pieces, cut texts, unclear changes, long stretches without a title and a small closing title (doc 02 §18). |
| `ekorin cut [--workers <n>]` | Versioned cut `film/vNNN/` (`film.mp4` with the mixed `audio` track, `frames.sha256`, `keyframes/`, `report.json`, `storyboard.md`, `source/`). Refuses when the brief has errors or pending render decisions, a route's evidence is missing, failed or stale (source commit or contract changed), an important caption has no evidence, or any check fails. Never overwrites a cut; updates `film/versions.json` and commits `cut vNNN`. Ends with the review questions, like `render`. |
| `ekorin history` | Adds to `HISTORY.md` the cuts it does not describe yet: date and what changed since the one before. `ekorin cut` does it too. |
| `ekorin kit` | Campaign pieces of the last cut, in `film/vNNN/kit/`: `cover.png`, a still per moment, subtitles (`captions.srt`, `captions.vtt`), `loop.mp4` (6 to 8 s, without sound) and `copy.md`. Warns that the subtitles do not have what `audio.voice` says. See [Campaign pieces](#campaign-pieces). |
| `ekorin variant <film> --format <9:16\|16:9\|1:1\|4:5> [--platforms <a,b>] [--template <name>]` | A new film next to this one, from the same story in another frame: composed again in the app, not cropped. Copies the installed app. What was changed by hand in the composition does not come along. Leaves the format pending in its brief. For a film without a story, use `compose reframe`. |
| `ekorin skill install <claude\|codex> [--project <folder>] [--force]` | Copies `skill/ekorin/` to `.claude/skills/` or `.agents/skills/`, in your user folder or in the one given. Run it again after updating or moving Ekorin. A copy with changes of yours is kept unless `--force`. |
| `ekorin pack` | Zip of the film with its last cut, in `projects/<project>/<project>-<film>-vNNN.zip`. Needs a cut. Warns if the composition has changed since. See [Films and their zip](#films-and-their-zip). |
| `ekorin examples export <name> <dir> [--route a\|b\|c\|all]` | Exports an example app as a git repo with its route branches and tags (doc 01 §4). |

## Stories and templates

`composition/story.json` says what the film tells, without coordinates:

```json
{
  "format": "ekorin.story/1",
  "route": "route-a",
  "look": "dark",
  "opening": { "title": "Your kit,\nconsidered.", "piece": "testid=gear-g-001" },
  "moments": [
    { "title": "Find it.", "after": "search-lens", "piece": "testid=gear-g-007" },
    { "title": "Choose it.", "after": "otterlens-two", "piece": ".drawer-actions", "plays": true }
  ],
  "closing": { "title": "Gear Catalog", "call": "Plan your next shoot" }
}
```

`after` is a step of the route, and `piece` an element that is on screen after it, or a list of up to three. With `plays`, the last action happens in sight. The other fields, and how to choose the pieces, are in [skill/ekorin/references/story.md](../skill/ekorin/references/story.md).

| Template | For | Moments |
| --- | --- | --- |
| `launch` | Presenting a product | 2 to 5 |
| `spotlight` | One feature, 12 to 20 s | 1 or 2 |
| `steps` | A short tutorial with numbered titles | 2 to 5 |

A template needs `video.format` in `brief.md` (`9:16`, `16:9`, `1:1` or `4:5`). Of the rest of the brief, it follows `campaign.platforms` for the safe area, `style.pace`, `style.captions`, `video.duration_s`, `brand.colors`, `brand.logo`, `brand.cta`, `audio.music` and `audio.voice`. It warns of what it could not do, such as a text that would be too small. `--force` replaces the timeline, with what was edited in Studio.

`audio.voice` is a recording of yours: Ekorin does not make voices. It is heard from the start, with the music 14 dB lower, and is cut at the end of the film if it is longer, with a warning. Both files need a row in `audio/LICENSES.md`.

| Fields of `brief.md` | What reads them |
| --- | --- |
| `campaign.platforms`, `video.format`, `resolution`, `fps`, `duration_s`, `safe_zone`, `brand.colors` | Any film; the platforms also decide the texts of `ekorin kit` |
| `brand.logo`, `brand.cta` | A film from a template and `ekorin scene new` |
| `style.pace`, `style.captions`, `audio.music`, `audio.voice` | A film from a template. Without one, add the sound in Studio |
| `review.interview` | `render --preview` and `cut`: `detailed` asks title by title, `brief` two questions, `off` none |
| `campaign.goal`, `audience`, `placement`, `video.language`, `style.references`, `style.camera`, `style.cursor` | No command: they guide whoever writes the story and the posts |

## Campaign pieces

The first `ekorin kit` leaves `copy.md` in the film's folder, with a section for each network of `campaign.platforms`. Once written, `ekorin kit` again checks it and puts it in the kit. It refuses a text over the network's published limits, a film whose length the network does not accept, and a claim about the product that does not name a verified step of that cut. `ekorin pack` includes the kit.

## Films and their zip

Ekorin's Git ignores the films in `projects/<project>/films/<film>/`. Each one keeps its own history, with every save of Studio, the agent and the CLI, in its `.history/`. (A film elsewhere keeps it in `.git`, as any repository.)

`ekorin pack` makes the zip to deliver a film or to go on with it elsewhere. It holds what can be edited, `HISTORY.md`, the last cut with its MP4 and the app's `.bundle`. It leaves out the local history, captures, previews, `target/` and earlier cuts. The bundle has the app's code and its whole history: think twice before sharing the zip of a private one.

To open it, extract it in Ekorin's `projects/` folder. From the film's folder, `ekorin source --restore` and `ekorin install` bring the app back; the first command starts a new local history.

## Running someone else's project

`install` and the commands that start the dev server (`verify`, `preview`, `studio`, `render`, `check`, `cut`, `layer convert`) run the project's code with your permissions.

- **Environment:** that code gets only the basic variables (system paths, user and temporary folders, language, proxy, Node version managers), not the tokens in your environment. If the project needs others, name them in `EKORIN_PASS_ENV` before running Ekorin, separated by commas: `EKORIN_PASS_ENV=NPM_TOKEN,API_URL`. Proxy variables are passed as they are, with their password if they have one.
- **Packages:** an app with dependencies does not start until `ekorin install` has put them in `target/`; otherwise Node would use those of a folder above, Ekorin's included.
- **Install scripts:** `ekorin install --ignore-scripts` does not run them, but the repository's package manager configuration still applies, and the project's code runs when the dev server starts.
- **What this does not do:** the code can still read your files and use the network. Open a repository you do not trust in a virtual machine or container.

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

- `do`: `goto` (value: path), `reload`, `click`, `fill`, `check`, `select`, `scroll` (brings the target into view and changes nothing: in the film, its own keyframe and camera move).
- `expect`: `text` (exact, trimmed), `contains`, `visible`, `count`, `url` (regular expression). Expectations retry for up to 5 s.
- `target`: `testid=<data-testid>` or a CSS selector. The first failing step stops the run; the rest are marked `skipped`.
