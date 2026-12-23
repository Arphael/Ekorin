# Design 03 · Ekorin Studio

Status: **approved** (decisions resolved on 2026-12-16). References: handoff sections 7, 8.1, 9.2 and 12.4. Depends on the doc 02 format.

## 1. v1 scope

| Area (7.1) | Included | Out of v1 |
| --- | --- | --- |
| a. Playback | play/pause, seek by click or drag on the ruler, ±1 frame step, undo/redo | variable speed, region loop |
| b. Captions and timing | edit text and style (from a list of styles defined in `styles.css`), move and trim clips, mark `important` | free CSS editor, new caption templates |
| c. Camera | add/move/delete zoom and pan keyframes by dragging a frame over the projection; easing per keyframe | 3D camera, rotation |
| d. Cursor | move path points (change `target` by picking an element in the projection), timing of each point (= speed), clicks | custom cursors |
| e. Audio | position, trim (`in`/`out`), gain, fades for music and voice; waveform | advanced multitrack mixing, effects |
| f. Safe zone | overlay of the active preset's usable area or intersection | editing presets from the UI |
| g. Scenes | reuse already verified scenes (from this film or from another workspace route with current evidence): duplicate, reorder, insert; add `free` scenes from templates | create new `product` scenes |
| h. Layers and shapes | lift an element to a layer and animate it; convert it to free shape when editing its appearance (doc 02 §3b), with a warning if the change is content | free vector drawing from scratch |

Not included: creating new product scenes or actions (they require evidence; the agent creates them), importing media not in `assets/`/`audio/`, final render (run with `ekorin render`; Studio only requests previews).

## 2. Architecture

```text
ekorin studio [workspace]
  └─ local server (Node, node:http) on 127.0.0.1:47817 (if busy, the next free one; `--port` pins it)
       ├─ serves the Studio UI (static build, React + Vite)
       ├─ serves composition/ and projection/dist/ on the same origin
       ├─ API: GET/PUT /studio/timeline, POST /studio/save, GET /studio/status,
       │        POST /studio/preview, GET /studio/events (SSE)
       └─ watches composition/ (fs.watch) → "changed-on-disk" event
```

- The preview is `composition/index.html` itself in an iframe; the UI calls the runtime's `seek(t)` (doc 02). Playback = a **real** `requestAnimationFrame` loop in the UI calling `seek` with elapsed time; if a `seek` takes longer than one frame, frames are skipped (preview favors real time; the render does not).
- Preview audio: Web Audio with the same track parameters; it does not go through the virtual clock.
- Listens on `127.0.0.1` only. 32-byte random token per session: the CLI opens `http://127.0.0.1:47817/?t=<token>`, the UI moves it into an `HttpOnly; SameSite=Strict` cookie and strips it from the URL. Every write request requires the cookie and the `X-Ekorin-Token` header; foreign `Origin`s are rejected. This prevents another website open in the browser from writing to the workspace.

## 3. Editing model

1. In-memory state = parsed `timeline.json`. Each edit is an **operation** with an element id: `{ op: "update", id: "cap-1", patch: { text: "..." } }`, `add`, `remove`.
2. Undo/redo: in-memory stack of inverse operations (lost on close; durable history is git: the film's own, never Ekorin's repository).
3. Live validation with the same JSON Schema and reference validators as the CLI; an invalid edit is not applied.
4. **Save** (Ctrl+S or button): writes `timeline.json` in a stable format (sorted keys, 2 spaces, one element per line in tracks for clean diffs) and creates a local commit:
   - author and committer `studio <studio@ekorin.local>` (set through `GIT_AUTHOR_*`/`GIT_COMMITTER_*` variables, independent of global config);
   - generated message: `studio: edit cap-1 text; move cam-2 3.2s→3.6s`;
   - only adds files from `composition/` (and `assets/` if a logo was set).
5. Optional autosave to the draft `composition/.studio-draft.json` (git-ignored) every 10 s; no commit.

## 4. Coexisting with the agent (7.3-7.4)

**Agent changes while Studio is open:** the watcher detects that `timeline.json` changed on disk with an `agent`-authored commit. Studio:

- with no unsaved edits → reloads and shows a notice with the commit summary;
- with unsaved edits → merge by id (below); on conflict, an "Agent changed X, you changed X" panel to choose mine / theirs per element.

**Before the agent changes anything** (skill rule, implemented as `ekorin compose diff --since-agent`):

1. Find the last `agent`-authored commit.
2. Compute the **semantic, by-id** diff of `timeline.json` from that commit to `HEAD` (+ uncommitted Studio changes, which Studio is asked to save first).
3. The agent applies its changes **as operations on the current state**, never regenerating the file.
4. **Conflict** = the agent wants to modify or delete an id whose content changed in `studio` commits since its last commit, or an id Studio deleted. On conflict: stop and ask the user, showing both values. No conflict: apply and commit as `agent`.

The semantic diff is a pure function (`diffTimeline(a, b) → ops[]`) shared by Studio and the CLI, with tests.

## 5. Interface (sketch)

```text
┌──────────────────────────────────────────────────────────────┐
│ Ekorin Studio · weekly-schedule  [Safe zone ▾] [Preview] [Save]│
├───────────────┬──────────────────────────────┬───────────────┤
│ Scenes        │                              │ Inspector     │
│  sc-build     │     preview (9:16)           │  (selected    │
│  sc-student   │     + camera frame           │   element:    │
│  sc-review    │     + cursor path            │   text,       │
│               │     + safe zone              │   style,      │
│               │                              │   timing,     │
│               │                              │   easing)     │
├───────────────┴──────────────────────────────┴───────────────┤
│ ◀ ▶ ⏸ 00:03.20 / 00:30.00                                    │
│ Camera   ◆────◆──────────◆                                    │
│ Cursor   ●──●───●(click)                                      │
│ Captions [Clashes are flagged]   [Saved]                      │
│ Audio    ▁▂▅▇▅▃▂▁▁▂▅▇▅▃▂                                      │
└──────────────────────────────────────────────────────────────┘
```

- Legibility checks (doc 02 §7) can be run from Studio on the current frame and are marked on the timeline.
- Captions with `evidence` show a link lock; changing their text asks to confirm it claims no more than the evidence (criterion 9.3; the actual check is done by the agent).

## 5b. Studio visual design

Goal: Studio should feel like a professional editor, not a form. The composition remains HTML; this only affects the Studio UI.

- **Interaction references** (ideas only, no copied brands or assets): desktop and web video and motion editors. Common patterns to adopt: neutral dark theme so it does not compete with the content, time ruler with wheel zoom, collapsible tracks, always-visible playhead, contextual inspector, standard keyboard shortcuts (space, J/K/L, ←/→ per frame, Ctrl+Z/Shift+Ctrl+Z).
- **Own design system** as CSS tokens (`studio/src/tokens.css`): 10-step gray scale, one accent color, colors per track type (camera, cursor, captions, audio, layers), bundled UI typeface plus a monospace one for times, spacing in multiples of 4 px, restrained radii and shadows.
- **Own React components** without a heavy UI library: `Timeline` (canvas for tracks, DOM for the inspector), `Viewer`, `Inspector`, `ScenesPanel`, `Toolbar`. Accessible primitives (menus, dialogs) from a light headless library if needed.
- **Quality**: short UI animations (120-200 ms), designed empty and error states, visible focus, AA contrast.
- **Review**: before closing v1, a design pass with the project's design gate and versioned reference screenshots in `studio/docs/screens/`.

## 5c. As built (core, phase B)

- **Core** (`src/studio/core.ts`): three operations, `update {id, set, unset?}` (also `@video`, `@projection`), `add {collection, element, index?}`, `remove {id}`, each with its inverse; `History` keeps undo/redo in memory. `serialize` writes sorted keys, 2-space indent and one element per line in `scenes` and every track, so git diffs stay per element.
- **Agent** (`ekorin compose diff --since-agent [--json]`, `ekorin compose apply <ops.json>`): the base is the last `agent` commit; an op on an id that changed since then, or an `add` of an existing id, is a conflict: exit 3, prints the current and proposed values, writes nothing.
- **Server** (`ekorin studio [--port]`, `127.0.0.1:47817` with fallback): `/studio/?t=<token>` sets an HttpOnly SameSite=Strict cookie and redirects; writes need the `x-ekorin-token` header and a same-origin (or absent) Origin. API: `GET state`, `GET events` (SSE `changed-on-disk` from a file watcher, own saves ignored), `POST validate`, `POST save {base, timeline}` (merge when the disk changed; 409 with the conflicts, 422 with validation errors, else a `studio` commit).
- **UI** (`studio/`, React + Vite, built into `studio/dist`): toolbar, scenes, viewer (the composition at `?studio`, same `seek(t)`), inspector, timeline that opens fitted to the film. Shortcuts: Space, J/K/L, arrows, C (caption), M (camera key), Delete, Ctrl+Z / Ctrl+Shift+Z, Ctrl+S, Esc. Camera keys are panned by dragging the preview and zoomed with the wheel; cursor targets are picked by clicking the app.

- **Scenes (phase C, `src/studio/edit.ts`):** a scene owns a block of film time, from its start to the next scene's start, and the camera keys, cursor points, actions, captions and layers that start in it. Moving a scene up or down lays the blocks back to back; duplicating a product scene inserts a copy with new ids right after it; "Scene after current" inserts the initial composition of another route (only if its evidence is current, the cut's own rule) or a free scene from a template (`intro`, `text`, `outro`; its file is written at once and committed with the next save). Inserting makes the film longer; audio keeps its film time. Each of these is one undo step.
- **Audio (phase C):** "+ Audio" adds a file of `audio/` at the playhead (files without a row in `audio/LICENSES.md` are marked and block saving, as in the CLI). Clips show their waveform; dragging an edge trims the source (`in`/`out`); gain and fades are in the inspector. Playback mixes the clips with Web Audio using the render's parameters (`mixFilter`).
- **Layers (phase C):** "Lift layer", then a click on the preview, adds a live layer of the product scene at the playhead (slow since §5d). The inspector edits its keyframes. "Convert to shape" runs `ekorin layer convert` on the saved timeline, so it is disabled while there are unsaved changes. A shape layer's texts and fills are edited in place and saved as a `studio` commit. A content change shows the blocker that `ekorin cut` would show; the layer's `confirmed` note or its evidence clears it.
- **Checks (phase C):** "Check" runs the doc 02 §7 checks on the editor's timeline, saved or not, and puts a mark on the ruler at each keyframe: green passes, amber warns, red fails. Hovering a mark lists what failed, and clicking it seeks there. Marks hide as soon as the timeline changes.
- **Confirmations** use Studio's own dialog (the evidence lock on captions).

## 5d. As built: premium tools (2026-12-22)

The fields are those of doc 02 §17. The operations are pure functions in `src/studio/edit.ts`; each edit is one undo step.

- **Move and scale:** select a layer or a title, drag it in the preview to move it and drag its corner to scale it. It sticks to the center of the frame and to the edges of the safe area, with guides; Alt turns that off. With the playhead on a keyframe only that keyframe changes; between keyframes, the whole piece moves and keeps its motion. No keyframe is created by dragging.
- **Titles:** "+ Title" adds one at the playhead, inside the safe area and in a color that suits its scene. The "Title" box of a caption turns it into a title and back. The inspector edits position, size, alignment, color, entrance, exit and motion.
- **Scenes:** the inspector edits the length, "Transition in", and for product scenes the background (`none`, `dark`, `light`, or its own CSS), the grain and the color of the light. Dragging the end of a scene on the timeline also changes its length. What follows shifts and the light stretches; a scene cannot get shorter than its content. A dissolve is drawn as a wedge at the start of its scene.
- **Background on and off:** pieces keep their positions, converted between offsets and places in the frame. Removing it is refused while a layer uses `hold`, `morph`, `width` or `fade`.
- **Lift layer** is slow by default: a 2.4 s rise over the app. In a stage scene the preview shows the app until an element is chosen, and the piece comes into focus at the center in 1.6 s.
- **Keyframes:** every curve, `blur`, and "Key n" to move the playhead there. Layers also have shadow and order.
- **Moving, duplicating or inserting scenes** also shifts `hold`, `morph` and the light, and removes a transition that is no longer valid.
- **Checks:** the new warnings appear on the ruler like the others.
- **Only in `timeline.json`:** `proof` of captions, `type` of actions and `video.fonts`. Studio keeps them. The rest of what was here is now edited in Studio (§5e).

## 5e. As built: finishing tools (2026-12-23)

The fields are those of doc 02 §17 and §18.

| Tool | Where | What it does |
| --- | --- | --- |
| Piece | Inspector, with a layer selected | Crop, corners, width, backing, fade, delay, reveal side and hold. "Hold here" holds the state at the playhead. "Hide something inside…" picks an element in the app; it stays hidden until the end of the scene unless its second is changed |
| Turn into… | Under Piece, in a stage scene | Picks an element of the app: a new layer comes out of the selected one from the playhead on (1.6 s, `swap`), in the same place. The first layer gets a `hold` at that second unless it has one. The new layer shows the fields of its `morph`; "Undo the link" removes it |
| Speed, Add drift | Above Keyframes | Pixels per second with the limit of `calm`. "Add drift" makes the piece move slowly, up and closer, through the still stretch around the playhead |
| Style | Inspector, with a title selected | `opening`, `moment`, `brand` or `call`: size, weight, spacing, drift, motion and times. Place and color stay. Tall frames have their own sizes |
| Moments | Toolbar | A frame of each title side by side, with the safe area, the center and the `x` of the title. A click goes to that title. If the workspace has `style/<title id>.png`, that approved frame is shown next to it |
| Light, Background only | Inspector, with a stage scene selected | Color, size and keyframes of the light. "Background only" hides pieces and texts in the preview, not in the film |

- **Marks without running anything:** `calm`, `stillness`, `message` and `brand` appear on the ruler after each edit. "Check" adds the rest, until the next edit.
- **Lanes:** captions, layers and audio clips that overlap in time are drawn one under another, so each can be selected.
- **Moments** come from `POST /studio/api/moments`, which opens the editor's timeline, saved or not, in a separate Chromium.

## 6. Tests

- **Unit:** operations and their inverse, `diffTimeline`, conflict detection, stable serialization (byte-for-byte round trip).
- **E2E (12.4):** a script edits `timeline.json` (text of `cap-1` and time of `cam-2`) using the same save function as Studio, checks for a `studio`-authored commit, asks the simulated agent for a non-conflicting change (another caption), re-renders `v002` and verifies both edits are in the cut's `source/`.
- **UI (`src/studio/ui.test.ts`):** Chromium on gear route A, in two parts.
  - Phase B: edit a caption in the inspector and see it in the preview; Ctrl+S gives a `studio` commit with the described message; a camera key panned by dragging and undone; an agent change arriving with a notice.
  - Phase C: audio added with its waveform; a scene duplicated, an intro inserted from its template and moved first, then saved; checks marked on the ruler; a layer lifted from the preview, converted and its text edited, showing the content warning.
  - Premium tools: a piece dragged and scaled, a title moved, scene length, transition and background, and lifting from a stage scene.
- **UI (`src/studio/ui-finish.test.ts`):** the tools of §5e on the weekly example, with its own ports, so it can run at the same time as `ui.test.ts`.
- **E2E 12.4 (`src/cli/cut.test.ts`):** as described above, through Studio's own save endpoint. It includes the conflict case and cut `v002`.
- **Conflict case:** the agent tries to change `cap-1` → the CLI returns a conflict exit code and writes nothing.
- **Manual checklist before each release:** open real Studio, edit a caption, a camera keyframe, a cursor point and the music trim; save; confirm the `studio` commit and that the render reflects all four changes.

## 7. Resolved decisions

1. Studio UI in React + Vite with its own design system (§5b).
2. Studio does not create new product scenes, but reuses verified scenes and adds free scenes.
3. Conflicts at element-id level.
4. Undo/redo in memory; persistent history in git.
5. Server on `127.0.0.1:47817` with fallback to a free port and a per-session token in cookie + header.
