# Prototype results (doc 02 §8)

Date: 2026-12-16. Machine: Windows 11 (10.0.26300), Node 24.11, Chromium headless shell 160.0.8195.19 (Playwright), FFmpeg 9.0.2.
Code: `prototype/`. Run `npm run experiments` for the criteria and `node scripts/stress.mjs` (after a build) for the determinism stress test.
Composition: 1080×1920, 30 fps, 5 s (150 frames), two same-origin iframes:
- Vue: a counter with a CSS animation and a CSS transition, plus a product card with a photo, two gradients, a shadow, an inline SVG icon and multi-line text.
- React: `setInterval`, WAAPI, `Date` and `Math.random`.

## Results against the success criteria

| # | Criterion | Result | Status |
| --- | --- | --- | --- |
| 1 | `seek(t)` in random order gives the same PNG as sequential | 0 of 150 frames differ when all 150 are rendered in shuffled order, with 72 backward seeks among them | met |
| 2 | Two renders → identical hashes (same machine) | 20 consecutive full renders, each encoding an MP4 in parallel: all 150 frames identical in every run | met |
| 3 | Cross-OS difference measured | Not measured. Out of scope for this project: only Windows is tested here | deferred |
| 4 | Text at max zoom without blur | Sharp at 6.25× total scale (2.5 fit × 2.5 camera) in both camera modes, checked visually at full resolution | met |
| 5 | Cost per frame < 150 ms at 1080×1920 | One page: 79-121 ms/frame; 144-179 ms/frame while FFmpeg encodes in parallel (varies with machine load). Full parallel pipeline (browsers + in-order FFmpeg): 131-140 ms/frame with 2 browsers, 98-112 ms/frame with 4; without encoding, 57 and 47 ms/frame. Frame hashes and the MP4 bytes are identical to the sequential render | met (2 or more browsers) |
| 6 | Card → shapes, SSIM ≥ 0.99 vs. original | SSIM 0.995. 10 shapes: rects with radius, border, shadow and linear gradient; one text shape per rendered line; a rounded `object-fit` image; an inline SVG | met |

## Decisions the prototype settles

1. **Capture through begin-frame control, not `page.screenshot()`.**
   - Chromium is launched with `--deterministic-mode --enable-begin-frame-control --run-all-compositor-stages-before-draw --disable-threaded-animation --disable-checker-imaging`.
   - Every frame is produced with `HeadlessExperimental.beginFrame({ screenshot })`.
   - With `page.screenshot()`, 2-10 frames of 150 differed between runs.
2. **No frames are drawn while seeking, and each capture starts with fresh layers.**
   - The renderer draws exactly two frames per captured frame:
     1. one with the projection hidden (`visibility: hidden`), which drops its compositor layers;
     2. the screenshot frame.
   - Cause: Chromium picks the raster scale of an animated layer from the frames it drew before. As a result:
     - when the renderer drew frames during seeks, their number depended on timing, and frame 40 differed in 17 of 19 renders;
     - without those frames, frame 40 was stable, but reaching it in sequence gave a different image than jumping to it.
   - With the reset, sequential, random-order and repeated renders all match.
3. **Backward seeks use a standby iframe, not a reload on the critical path.**
   - Each projection slot holds two iframes:
     - the active one;
     - a hidden one, already loaded at t = 0 and kept at scale 1.
   - A backward seek swaps them, plays forward from 0 to t, and reloads the old iframe in the background.
   - Seek only, capture excluded: 52 ms on average and 85 ms at most, over 72 backward seeks in a shuffled render. Before, a reload took up to ~600 ms.
4. **Camera with CSS `zoom` inside the iframe, not `transform: scale()`.**
   - Both are sharp.
   - With `transform`, animated layers under the scaled ancestor rasterize with small differences (≤3 levels) that depend on render history.
   - Measuring code must divide client rects by the zoom (the vectorizer does this).
5. **`postMessage` stays.** It gives the same frames as the direct call and keeps the runtime decoupled.
6. **Chromium flags:** `--force-color-profile=srgb --disable-gpu --font-render-hinting=none --disable-lcd-text`, plus the five begin-frame flags above.
7. **Fonts:** bundled through `@fontsource` (Inter); no system fonts are involved.
8. **PNG encoding with `optimizeForSpeed: true`.**
   - Encoding the PNG dominated the cost per frame. Measured per frame:

     | Step | Time |
     | --- | --- |
     | Seek | 13 ms |
     | Layer reset frame | 9 ms |
     | Raster | 26 ms |
     | Default PNG encode | 226 ms |
     | Fast PNG encode (`optimizeForSpeed`) | 78 ms |

   - The output is still lossless and deterministic.
   - Content that compresses badly, such as large gradients, makes the default encoder much slower.
9. **Parallel render: one browser per worker, interleaved frames, one FFmpeg fed in order** (`renderParallel` in `scripts/lib.mjs`).
   - Frame f goes to worker f mod P, so each worker only seeks forward.
   - A reorder buffer writes PNGs to FFmpeg in frame order. It held at most 4-10 frames.
   - The MP4 is byte-identical to the sequential render's MP4, across repeated runs.
   - One browser per worker: under begin-frame control, pages sharing one browser sometimes returned a frame without a screenshot.

## Virtual clock: rules learned (now in `clock.js`)

1. **Pin animations at birth.**
   - A `MutationObserver` calls the sweep on every DOM change.
   - `getAnimations()` forces the style update that creates CSS animations and transitions, and the sweep pauses them at the current virtual time.
   - Without this, under CPU load an animation could finish in real time before the first seek.
2. **Move animations to the timer's time before running the timer.** When a seek jumps over several timers, each callback must see animations already at its instant. Otherwise a new CSS transition starts from a stale value.
3. **Virtualize `MessageChannel`.** React's scheduler uses it; it runs on the virtual queue at the current instant.
4. **Yield a real macrotask after each timer,** so framework microtasks (Vue's `nextTick`, React commits) flush at that virtual instant.
5. **Ready** means all of:
   - images decoded;
   - layout forced, which starts pending font loads;
   - `document.fonts.ready`;
   - two quiet rounds without DOM mutations or due timers.

## Vectorizer (`src/shared/vectorize.js`)

| Content | Becomes |
| --- | --- |
| Multi-line text | One `text` shape per rendered line. Words are grouped by line box; the baseline comes from a zero-size marker. |
| `linear-gradient` backgrounds (angle or `to <side>`, stops with or without positions) | SVG `linearGradient` in user space, following CSS gradient-line geometry. The shadow goes on the first painted rect. |
| `<img>` | `image` shape with `object-fit` mapped to `preserveAspectRatio` and a rounded clip. `showShapes` waits until the images load. |

## Open items

- **Cross-OS:** deferred and out of scope for this project.
- **Encoding cost:** with encoding, the gain from 2 to 4 browsers is modest, because libx264 (`-preset medium`) competes for the same 8 cores. Worker count and preset need tuning per machine, for example workers = cores / 2.
- **Backward scrubbing in quick succession:** the standby iframe needs a reload (~300-500 ms) before it can serve the next backward seek. In the shuffled render, backward seeks took 57 ms on average and 90-212 ms at most, depending on whether the reload had finished. Fast continuous scrubbing backward in Studio may wait for it.
- **Vectorizer scope:** per-side borders, radial gradients, several backgrounds or shadows, and text with mixed inline styles inside one text node are not covered.

## Artifacts (git-ignored, regenerate with the scripts)

`prototype/out/` contains:
- `film.mp4`, `frames.sha256` and `results.json`;
- camera crops `cam-*.png`;
- vectorization crops `card-live.png` / `card-shapes.png`, and `card-shapes.json`;
- `stress/results.json`. Differing frame pairs are saved there as `<frame>-run<k>.png` when they occur.
