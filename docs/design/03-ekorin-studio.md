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
2. Undo/redo: in-memory stack of inverse operations (lost on close; durable history is git).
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

## 6. Tests

- **Unit:** operations and their inverse, `diffTimeline`, conflict detection, stable serialization (byte-for-byte round trip).
- **E2E (12.4):** a script edits `timeline.json` (text of `cap-1` and time of `cam-2`) using the same save function as Studio, checks for a `studio`-authored commit, asks the simulated agent for a non-conflicting change (another caption), re-renders `v002` and verifies both edits are in the cut's `source/`.
- **Conflict case:** the agent tries to change `cap-1` → the CLI returns a conflict exit code and writes nothing.
- **Manual checklist before each release:** open real Studio, edit a caption, a camera keyframe, a cursor point and the music trim; save; confirm the `studio` commit and that the render reflects all four changes.

## 7. Resolved decisions

1. Studio UI in React + Vite with its own design system (§5b).
2. Studio does not create new product scenes, but reuses verified scenes and adds free scenes.
3. Conflicts at element-id level.
4. Undo/redo in memory; persistent history in git.
5. Server on `127.0.0.1:47817` with fallback to a free port and a per-session token in cookie + header.
