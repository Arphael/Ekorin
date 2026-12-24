// Composition runtime (doc 02, decisions of 2026-12-16). seek(t) brings the projection iframe to time t:
// a product scene loads the app at its route's first goto, applies the steps before fromStep at once,
// then applies each timeline action at its time. The camera, cursor and captions are pure functions of t
// (the cursor is measured on the DOM at t). The app's API is answered by window.__ekorinSim.
import { createSimulator } from '/__ekorin/simulator.js';
import { drawLayers, hideApp, imagesOf, layerTexts, takePiece, vectorizeSource } from './layers.js';
import { EASE, sample } from './motion.js';

const SETTLE_MS = 500, PRE_STEP_MS = 300, POLL_MS = 100, POLL_MAX = 100, MOVE_S = 0.5, PULSE_S = 0.4;

const getJson = async (p) => {
  const r = await fetch(p, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
  return r.json();
};

const tl = await getJson('/__ekorin/composition/timeline.json');
const { width: W, height: H } = tl.video;
const [PW, PH] = tl.projection.viewport;
const BASE = tl.projection.scale;
// The camera may pan past the page's edge by up to the safe margin on that side (the stage shows there),
// so what an app pins to its edges can still be framed inside the safe area. No safe area: no margin.
const SAFE = await fetch('/__ekorin/safe-area.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
const NO_MARGIN = { l: 0, t: 0, r: 0, b: 0 };
const SAFE_MARGIN = SAFE ? { l: SAFE.left, t: SAFE.top, r: W - SAFE.right, b: H - SAFE.bottom } : NO_MARGIN;

const routes = {};
async function loadRoutes() {
  for (const name of new Set(tl.scenes.filter((s) => s.kind === 'product').map((s) => s.route))) {
    if (routes[name]) continue;
    const contract = await getJson(`/__ekorin/routes/${name}/api-contract.json`);
    routes[name] = {
      contract,
      seed: await getJson(`/__ekorin/routes/${name}/${contract.seed}`),
      steps: (await getJson(`/__ekorin/routes/${name}/steps.json`)).steps,
    };
  }
}
await loadRoutes();

// Layers (doc 02 §3b) and the shape files of those in shape mode.
let LAYERS = tl.tracks.layers ?? [];
const shapes = {};
async function loadShapes() {
  LAYERS = tl.tracks.layers ?? [];
  for (const l of LAYERS.filter((l) => l.mode === 'shape')) shapes[l.id] = await getJson(`/__ekorin/composition/shapes/${l.id}.json`);
}
await loadShapes();
const overrides = {}; // set by ekorin layer convert while it compares live and shape

// Ekorin's font (fonts.css), loaded before the first frame, and the film's own (video.fonts), from the
// workspace; titles use the first of these.
await document.fonts.load('600 20px "Ekorin Inter"', 'a\u0142');
const loaded = new Set();
async function loadFonts() {
  const fonts = tl.video.fonts ?? [];
  for (const f of fonts) {
    const key = JSON.stringify(f);
    if (loaded.has(key)) continue;
    document.fonts.add(await new FontFace(f.family, `url("/__ekorin/${f.src}")`, { weight: String(f.weight ?? 'normal') }).load());
    loaded.add(key);
  }
  if (fonts.length) captionsEl.style.setProperty('--title-font', `"${fonts[0].family}"`);
}

// ---------- stage ----------
const stage = document.getElementById('stage');
const proj = document.getElementById('proj');
const frame = document.getElementById('projection');
const cursorEl = document.getElementById('cursor');
const captionsEl = document.getElementById('captions');
stage.style.width = `${W}px`;
stage.style.height = `${H}px`;
stage.style.setProperty('--stage-short', `${Math.min(W, H)}px`);
captionBands();
await loadFonts();

// Where captions go (doc 02 §7): inside the safe area, clear of its cut-outs. Near the bottom (or the top,
// for style "top"), a wide cut-out (a title bar) moves the band past it; a narrow one (an action column)
// narrows it on that side. Without a safe area the band keeps the default margins of stage.css.
function captionBands() {
  if (!SAFE || (!SAFE.left && !SAFE.top && SAFE.right >= W && SAFE.bottom >= H && !SAFE.exclude?.length)) return;
  const gap = Math.min(W, H) * 0.02, reach = H * 0.2;
  const band = (atBottom) => {
    let l = SAFE.left, r = SAFE.right, edge = atBottom ? SAFE.bottom : SAFE.top;
    for (let changed = true; changed;) {
      changed = false;
      for (const c of SAFE.exclude ?? []) {
        const near = atBottom ? c.y0 < edge && c.y1 > edge - reach : c.y1 > edge && c.y0 < edge + reach;
        if (!near || c.x1 <= l || c.x0 >= r) continue;
        if (c.x1 - c.x0 < W * 0.35) { if ((c.x0 + c.x1) / 2 < W / 2) l = c.x1; else r = c.x0; }
        else edge = atBottom ? c.y0 : c.y1;
        changed = true;
      }
    }
    return { l: l + gap, r: W - r + gap, edge: atBottom ? H - edge + gap : edge + gap };
  };
  const b = band(true), t = band(false);
  for (const [k, v] of Object.entries({ '--cap-left': b.l, '--cap-right': b.r, '--cap-bottom': b.edge, '--cap-top-left': t.l, '--cap-top-right': t.r, '--cap-top': t.edge }))
    captionsEl.style.setProperty(k, `${v}px`);
}
const CURSOR = Math.round(Math.min(W, H) * 0.035);
cursorEl.setAttribute('width', String(CURSOR * 2));
cursorEl.setAttribute('height', String(CURSOR * 2));
cursorEl.innerHTML = `<circle id="pulse" cx="0" cy="0" r="0" fill="none" stroke="#fff" stroke-width="${CURSOR / 8}" opacity="0"/>`
  + `<path d="M0 0 L0 ${CURSOR} L${CURSOR * 0.28} ${CURSOR * 0.75} L${CURSOR * 0.5} ${CURSOR * 1.2} L${CURSOR * 0.65} ${CURSOR * 1.13} L${CURSOR * 0.44} ${CURSOR * 0.68} L${CURSOR * 0.78} ${CURSOR * 0.68} Z"`
  + ` fill="#111" stroke="#fff" stroke-width="${CURSOR / 14}" stroke-linejoin="round"/>`;
const pulse = cursorEl.querySelector('#pulse');
// Free scenes (doc 02 §3b) are shown in their own iframe over the whole stage.
const sceneFrame = document.createElement('iframe');
sceneFrame.id = 'scene';
sceneFrame.title = 'free scene';
Object.assign(sceneFrame.style, { position: 'absolute', left: '0', top: '0', width: `${W}px`, height: `${H}px`, border: '0', visibility: 'hidden' });
proj.after(sceneFrame);

// ---------- pure functions of t ----------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
let camKf = [...tl.tracks.camera].sort((a, b) => a.t - b.t);

function camera(t) {
  return camKf.length ? sample(camKf, ['x', 'y', 'zoom'], t) : { x: 0.5, y: 0.5, zoom: 1 };
}

// The iframe is sized viewport x scale and its <html> gets CSS zoom (doc 02 §5); the camera layer translates.
// The margin the camera may pan into shows the page's own background, not the stage's dark one.
function pageColor() {
  const d = frame.contentDocument;
  for (const el of [d?.body, d?.documentElement]) {
    const c = el && getComputedStyle(el).backgroundColor;
    if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c;
  }
  return '';
}
function layout(t, staged) {
  const MARGIN = staged ? NO_MARGIN : SAFE_MARGIN; // a piece must not be cut at the edge of the projection
  const c = camera(t);
  const s = BASE * c.zoom;
  const w = PW * s, h = PH * s;
  const tx = w <= W ? (W - w) / 2 : clamp(W / 2 - c.x * w, W - w - MARGIN.r, MARGIN.l);
  const ty = h <= H ? (H - h) / 2 : clamp(H / 2 - c.y * h, H - h - MARGIN.b, MARGIN.t);
  proj.style.transform = `translate(${tx}px, ${ty}px)`;
  stage.style.backgroundColor = pageColor();
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  applyZoom(s);
  return { s, tx, ty };
}

// Stage scenes: the film's own background, light and grain behind the projection, which then shows only
// its pieces. Built the first time one is needed.
let backdrop = null;
let spare = null; // the backdrop a transition leaves behind, reused by the next scene
function newBackdrop() {
  const el = document.createElement('div');
  el.className = 'backdrop';
  el.append(document.createElement('div'), grainCanvas());
  proj.before(el);
  return el;
}
// How a light fades, in % of its radius and of its color: eased, so that its edge is not seen.
const FALLOFF = [[0, 100], [25, 74], [50, 40], [75, 13], [100, 0]];
function drawStage(scene, t) {
  const on = !!scene?.stage && !Object.keys(overrides).length; // layer convert compares inside the app
  if (on || backdrop) {
    frame.style.background = on ? 'transparent' : '';
    // An iframe whose color scheme differs from its page's gets an opaque background.
    frame.style.colorScheme = on ? getComputedStyle(frame.contentDocument.documentElement).colorScheme : '';
    hideApp(frame.contentDocument, on);
  }
  if (backdrop) backdrop.style.display = on ? '' : 'none';
  if (!on) return false;
  const { background, light, grain } = scene.stage;
  backdrop ??= newBackdrop();
  const [glow, noise] = backdrop.children;
  if (!CSS.supports('background', background)) throw new Error(`${scene.id}: stage.background is not valid CSS: ${background}`);
  backdrop.style.background = background;
  noise.style.opacity = String(grain ?? 0);
  glow.style.display = light ? '' : 'none';
  if (light) {
    const p = sample(light.keyframes.map((k) => ({ x: 0.5, y: 0.5, opacity: 1, ...k })), ['x', 'y', 'opacity'], t);
    const r = light.size * Math.max(W, H);
    Object.assign(glow.style, { width: `${2 * r}px`, height: `${2 * r}px`, opacity: String(p.opacity),
      background: `radial-gradient(closest-side, ${FALLOFF.map(([at, n]) => `color-mix(in srgb, ${light.color} ${n}%, transparent) ${at}%`)})`, transform: `translate(${p.x * W - r}px, ${p.y * H - r}px)` });
  }
  return true;
}

// Fine grain keeps the slow gradients from banding in 8 bits. The same in every worker.
function grainCanvas() {
  const tile = new OffscreenCanvas(256, 256), g = tile.getContext('2d'), data = g.createImageData(256, 256);
  let s = 0x2f6e2b1;
  for (let i = 0; i < data.data.length; i += 4) {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    data.data.fill(s >>> 24, i, i + 3);
    data.data[i + 3] = 255;
  }
  g.putImageData(data, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  c.fillStyle = c.createPattern(tile, 'repeat');
  c.fillRect(0, 0, W, H);
  return canvas;
}

let currentZoom = BASE;
function applyZoom(s) {
  currentZoom = s;
  const html = frame.contentDocument?.documentElement;
  if (html) html.style.zoom = String(s);
}

// ---------- steps inside the projection ----------
const selectorOf = (target) => (target.startsWith('testid=') ? `[data-testid="${target.slice(7)}"]` : target);
const doc = () => (state?.free ? sceneFrame.contentDocument : frame.contentDocument);
const win = () => frame.contentWindow;
const find = (target) => doc().querySelector(selectorOf(target));

function setValue(el, value, events) {
  const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
  desc.set.call(el, value); // native setter, so React notices the change
  for (const type of events) el.dispatchEvent(new (win().Event)(type, { bubbles: true }));
}

/** Where a real click leaves the focus: in a field, or in nothing that would show its ring. */
function pressOn(el) {
  const field = el.closest('input:not([type=checkbox], [type=radio], [type=button], [type=submit]), textarea, select');
  if (field) field.focus();
  else el.ownerDocument.activeElement?.blur();
  el.click();
}

function applyDo(step) {
  const el = step.target ? find(step.target) : null;
  if (step.target && !el) throw new Error(`step ${step.id}: ${step.target} not found`);
  switch (step.do) {
    case 'click': pressOn(el); break;
    case 'fill': el.focus(); setValue(el, step.value, step.typing ? ['input'] : ['input', 'change']); break;
    case 'check': if (!el.checked) pressOn(el); break;
    case 'select': setValue(el, step.value, ['input', 'change']); break;
    case 'scroll': break; // the projection shows the whole viewport: the camera does the move
    default: throw new Error(`step ${step.id}: ${step.do} is applied by the runtime`);
  }
}

function holds(step) {
  const v = step.value ?? '';
  const el = step.target ? find(step.target) : null;
  switch (step.expect) {
    case 'text': return !!el && el.innerText.trim() === v;
    case 'contains': return !!el && el.innerText.includes(v);
    case 'visible': return !!el && el.getClientRects().length > 0;
    case 'count': return doc().querySelectorAll(selectorOf(step.target)).length === Number(v);
    case 'url': return new RegExp(v).test(win().location.href);
  }
  return false;
}

// ---------- projection time ----------
// ms: position on the scene's projection timeline (pre-steps first, then the scene). docOffset: ms at
// which the current projection document loaded; its virtual clock reads ms - docOffset.
let state = null;
let docOffset = 0;

async function advance(ms) {
  state.ms = ms;
  await win().__ek.advanceTo(ms - docOffset);
}

// In Studio's viewer the keys belong to Studio, also when the focus is in here: a replayed fill focuses the
// app's field, which keeps it so that the frame looks as in the film.
const inStudio = new URLSearchParams(location.search).has('studio');
function keysToStudio(w) {
  if (!inStudio) return;
  w.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    const { key, code, ctrlKey, metaKey, shiftKey, altKey } = e;
    const free = parent.document.body.dispatchEvent(new parent.KeyboardEvent('keydown', { key, code, ctrlKey, metaKey, shiftKey, altKey, bubbles: true, cancelable: true }));
    e.stopImmediatePropagation();
    if (!free || !(ctrlKey || metaKey || /^(Tab|F\d+)$/.test(key))) e.preventDefault(); // nothing is typed in the app
  }, true);
}
keysToStudio(window);

function loadDoc(url) {
  // The page that had the focus goes away, and its successor cannot pass the keys on until it has loaded.
  if (inStudio && parent.document.activeElement?.contentWindow === window) parent.document.activeElement.blur();
  return new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
    if (url) win().location.replace(url);
    else win().location.reload();
  }).then(async () => {
    if (!win().__ek) throw new Error('the projection page has no Ekorin clock (is it served through the Ekorin server?)');
    keysToStudio(win());
    applyZoom(currentZoom);
    await win().__ek.loaded;
    docOffset = state.ms;
  });
}

const urlOf = (step) => new URL(step.value, location.origin).href;

async function navigate(step) {
  await loadDoc(step.do === 'goto' ? urlOf(step) : null);
}

async function enterScene(scene) {
  const r = routes[scene.route];
  window.__ekorinSim = createSimulator(r.contract, r.seed); // fresh API state for every replay
  const from = r.steps.findIndex((s) => s.id === scene.fromStep);
  state = { scene, ms: 0, applied: 0, base: 0, held: {} };
  docOffset = 0;
  await loadDoc(urlOf(r.steps[0]));
  for (const step of r.steps.slice(1, from)) {
    if (step.do === 'goto' || step.do === 'reload') await navigate(step);
    else if (step.do) applyDo(step);
    if (step.do) { await advance(state.ms + PRE_STEP_MS); continue; }
    let n = 0;
    while (!holds(step)) {
      if (++n > POLL_MAX) throw new Error(`step ${step.id} (${step.expect}) did not hold before the scene`);
      await advance(state.ms + POLL_MS);
    }
  }
  await advance(state.ms + SETTLE_MS);
  state.base = state.ms;
}

const stepById = (route, ref) => routes[route].steps.find((s) => `routes/${route}/steps.json#${s.id}` === ref);
const sceneAt = (t) => tl.scenes.find((s) => t >= s.start && t < s.end) ?? tl.scenes[tl.scenes.length - 1];
// What happens in a scene, in order: its steps, a typed fill as one step per letter spread over its seconds,
// and the instants whose state a layer holds (after a step at the same time).
const eventsOf = (scene) => [...tl.tracks.actions.filter((a) => a.t >= scene.start && a.t < scene.end).sort((a, b) => a.t - b.t).flatMap((a) => {
  const step = stepById(scene.route, a.step);
  if (!a.type) return [{ t: a.t, step }];
  const letters = [...step.value];
  return letters.map((_, i) => ({ t: a.t + (a.type * (i + 1)) / letters.length,
    step: { ...step, value: letters.slice(0, i + 1).join(''), typing: i < letters.length - 1 } }));
}), ...LAYERS.filter((l) => l.scene === scene.id && l.hold !== undefined).map((layer) => ({ t: layer.hold, layer }))].sort((a, b) => a.t - b.t);

// ---------- cursor and captions ----------
let curKf = [...tl.tracks.cursor].sort((a, b) => a.t - b.t);

function measure(selector, frameBox) {
  const el = doc()?.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  // Rect units depend on how the engine reports zoomed elements: scale them by the visible iframe width
  // over the root's reported width, so the result is in stage pixels either way.
  const k = frameBox.w / doc().documentElement.getBoundingClientRect().width;
  return { x: frameBox.x + (r.left + r.width / 2) * k, y: frameBox.y + (r.top + r.height / 2) * k };
}

function drawCursor(t, frameBox) {
  const targets = curKf.filter((k) => k.target);
  const first = targets[0];
  if (!first || t < first.t - MOVE_S) { cursorEl.style.visibility = 'hidden'; return; }
  let prev = null, next = null;
  for (const k of targets) { if (k.t <= t) prev = k; else { next = k; break; } }
  const from = prev ? measure(prev.target, frameBox) : null;
  const to = next ? measure(next.target, frameBox) : null;
  let pos = from ?? to;
  if (from && to && t > next.t - MOVE_S) pos = {
    x: from.x + (to.x - from.x) * EASE.inOutCubic((t - (next.t - MOVE_S)) / MOVE_S),
    y: from.y + (to.y - from.y) * EASE.inOutCubic((t - (next.t - MOVE_S)) / MOVE_S),
  };
  if (!pos) { cursorEl.style.visibility = 'hidden'; return; }
  cursorEl.style.visibility = 'visible';
  cursorEl.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  const click = [...curKf].reverse().find((k) => k.click && k.t <= t && t - k.t < PULSE_S);
  const p = click ? (t - click.t) / PULSE_S : 1;
  pulse.setAttribute('r', String(CURSOR * (0.3 + p)));
  pulse.setAttribute('opacity', String(click ? 1 - p : 0));
}

// Pictures of titles, decoded before any frame is taken.
const pictures = new Map();
async function loadPictures() {
  await Promise.all(tl.tracks.captions.filter((c) => c.image && !pictures.has(c.image)).map(async (c) => {
    const img = new Image();
    img.src = `/__ekorin/assets/${c.image.replace(/^assets\//, '').split('/').map(encodeURIComponent).join('/')}`;
    await img.decode();
    pictures.set(c.image, img);
  }));
}

function drawCaptions(t) {
  const active = tl.tracks.captions.filter((c) => t >= c.start && t < c.end);
  if (captionsEl.dataset.ids !== active.map((c) => c.id).join()) {
    captionsEl.replaceChildren(...active.map((c) => {
      const el = document.createElement('div');
      el.className = `caption ${c.style ?? ''}`;
      el.dataset.caption = c.id;
      const picture = pictures.get(c.image);
      if (picture) { picture.alt = c.text; el.replaceChildren(picture); } else el.textContent = c.text;
      return el;
    }));
    captionsEl.dataset.ids = active.map((c) => c.id).join();
  }
  for (const c of active) if (c.style === 'title') drawTitle(captionsEl.querySelector(`[data-caption="${c.id}"]`), c, t);
}

// A title is placed by its top and its left edge, center or right edge (align), without a box. It comes in
// over `enter` seconds and leaves over `exit`, always by fading; by motion, it also rises as it comes, or goes in and
// out of focus.
function drawTitle(el, c, t) {
  const size = c.size * Math.min(W, H), align = c.align ?? 'left', motion = c.motion ?? 'rise';
  const into = c.enter ? EASE.outQuint(clamp((t - c.start) / c.enter, 0, 1)) : 1;
  const out = c.exit ? EASE.inOutCubic(clamp((t - (c.end - c.exit)) / c.exit, 0, 1)) : 0;
  const dy = motion === 'rise' ? 0.34 * (1 - into) * size : 0;
  const blur = motion === 'blur' ? 0.2 * (1 - into + out) * size : 0;
  Object.assign(el.style, {
    left: `${c.x * W}px`, top: `${c.y * H}px`, fontSize: `${size}px`, textAlign: align, fontWeight: String(c.weight ?? 600),
    letterSpacing: c.tracking === undefined ? '' : `${c.tracking}em`,
    color: c.color ?? '', opacity: String(into * (1 - out)), filter: blur ? `blur(${blur}px)` : '',
    transform: `translate(${align === 'center' ? '-50%' : align === 'right' ? '-100%' : '0'}, ${dy}px)${c.drift ? ` scale(${1 + c.drift * ((t - c.start) / (c.end - c.start))})` : ''}`,
    transformOrigin: `${align} center`,
  });
}

// ---------- free scenes ----------
async function enterFree(scene) {
  state = { scene, free: true };
  await new Promise((resolve, reject) => {
    sceneFrame.addEventListener('load', resolve, { once: true });
    sceneFrame.addEventListener('error', reject, { once: true });
    sceneFrame.src = `/__ekorin/composition/scenes/${scene.id}.html`;
  });
  keysToStudio(sceneFrame.contentWindow);
  const d = sceneFrame.contentDocument;
  d.documentElement.getBoundingClientRect(); // a font starts to load when the text is laid out
  await d.fonts.ready;
  await Promise.all([...d.images].map((i) => i.decode().catch(() => {})));
}

// Every CSS animation, transition and WAAPI animation is paused at the scene's local time.
function seekFree(local) {
  for (const a of sceneFrame.contentDocument.getAnimations()) { a.pause(); a.currentTime = local * 1000; }
}

function showFree(on) {
  sceneFrame.style.visibility = on ? 'visible' : 'hidden';
  proj.style.visibility = on ? 'hidden' : '';
}

// ---------- seek ----------
async function seek(t) {
  t = clamp(t, 0, tl.video.duration);
  const scene = sceneAt(t);
  const { transition } = scene;
  const p = transition ? (t - scene.start) / transition.duration : 1;
  if (leaving?.id !== scene.id) leaving = null;
  if (p < 1 && !leaving) {
    // The last frame of the scene before stays as it was; that scene is replayed if it is not at hand.
    const prev = tl.scenes[tl.scenes.indexOf(scene) - 1];
    await show(prev, prev.end - 1 / tl.video.fps);
    leaving = { id: scene.id, from: prev };
    if (prev.kind === 'product' && scene.kind === 'product') {
      leaving.host = doc().getElementById('ek-layers');
      leaving.host?.remove();
      [backdrop, spare] = [spare, backdrop];
      state = null;
    }
  }
  await show(scene, t);
  await dissolve(scene, p);
}

// ---------- transitions ----------
// The scene that leaves (leaving) fades over or under the one that comes in: a free scene is always on top of
// the projection; between two stages, the pieces of the first move to the page of the second.
let leaving = null;
async function dissolve(scene, p) {
  const on = p < 1, q = on ? EASE.inOutCubic(p) : 1;
  const stages = on && leaving.from.kind === 'product' && scene.kind === 'product';
  sceneFrame.style.opacity = '';
  if (spare) { spare.style.display = stages ? '' : 'none'; spare.style.opacity = stages ? String(1 - q) : ''; }
  if (scene.kind === 'product') frame.contentDocument.getElementById('ek-out')?.remove();
  if (!on) return;
  if (!stages) {
    sceneFrame.style.visibility = 'visible';
    proj.style.visibility = '';
    sceneFrame.style.opacity = String(scene.kind === 'free' ? q : 1 - q);
    cursorEl.style.visibility = 'hidden';
    return;
  }
  backdrop.after(spare);
  const coming = doc().getElementById('ek-layers');
  if (coming) coming.style.opacity = String(q);
  if (!leaving.host) return;
  leaving.host.id = 'ek-out';
  leaving.host.style.opacity = String(1 - q);
  if (coming) coming.before(leaving.host); else doc().documentElement.append(leaving.host);
  await painted(leaving.host);
}

// A piece taken from another page of the app may need its fonts and images again.
async function painted(host) {
  void host.offsetHeight;
  await host.ownerDocument.fonts.ready;
  await imagesOf(host);
}

async function show(scene, t) {
  const local = t - scene.start;
  if (scene.kind === 'free') {
    if (!state || state.scene.id !== scene.id) await enterFree(scene);
    seekFree(local);
    showFree(true);
    lastBox = { x: 0, y: 0, w: W, s: 1 };
    cursorEl.style.visibility = 'hidden';
    drawCaptions(t);
    return;
  }
  if (state?.free) state = null;
  showFree(false);
  if (!state || state.scene.id !== scene.id || state.base + local * 1000 < state.ms) await enterScene(scene);
  state.scene = scene;
  const actions = eventsOf(scene);
  while (state.applied < actions.length && actions[state.applied].t - scene.start <= local) {
    const a = actions[state.applied];
    const at = state.base + (a.t - scene.start) * 1000;
    if (at > state.ms) await advance(at);
    const { step, layer } = a;
    if (layer) {
      await win().__ek.ready();
      state.held[layer.id] = takePiece(doc(), layer, layer.mode, shapes[layer.id], true);
      if (!state.held[layer.id]) throw new Error(`layer ${layer.id}: ${layer.source} is not in the app at its hold time (${layer.hold} s)`);
    } else if (step.do === 'goto' || step.do === 'reload') await navigate(step);
    else applyDo(step);
    state.applied++;
  }
  const target = state.base + local * 1000;
  if (target > state.ms) await advance(target);
  const staged = drawStage(scene, t);
  const { s, tx, ty } = layout(t, staged);
  lastBox = { x: tx, y: ty, w: PW * s, s };
  await win().__ek.ready();
  await drawLayers(doc(), LAYERS.filter((l) => l.scene === scene.id), t, shapes, overrides,
    staged ? { width: W, height: H, viewport: [PW, PH], scale: BASE, held: state.held } : null);
  if (staged && Object.keys(state.held).length) await painted(doc().getElementById('ek-layers'));
  if (staged) cursorEl.style.visibility = 'hidden'; // it points at the app, which is not shown
  else drawCursor(t, lastBox);
  drawCaptions(t);
}

// ---------- inspection for the automatic checks (doc 02 §7) ----------
let lastBox = { x: 0, y: 0, w: PW * BASE, s: BASE };

function describe(el, kind, id, toStage, scale) {
  const r = el?.getBoundingClientRect();
  if (!el || !r || (!r.width && !r.height)) return { kind, id, exists: false };
  const cs = el.ownerDocument.defaultView.getComputedStyle(el);
  const css = parseFloat(cs.fontSize);
  // Overflow is an HTML box notion; SVG text of shape layers has none. A title's box grows with its text
  // (only its tight line height is exceeded); leaving the frame is the clipping check.
  const title = kind === 'caption' && el.classList.contains('title');
  const clips = !title && el.namespaceURI === 'http://www.w3.org/1999/xhtml' && el.clientWidth > 0 && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  return {
    kind, id, exists: true, rect: toStage(r), fontPx: css * scale, cssFontPx: css,
    bold: parseInt(cs.fontWeight, 10) >= 700, color: cs.color, overflow: clips, title, lines: inkLines(el).map(toStage),
    text: shownText(el).slice(0, 80),
    // Borders are not what the text sits on: the contrast samples inside them.
    inset: ['Top', 'Right', 'Bottom', 'Left'].map((s) => (parseFloat(cs[`border${s}Width`]) || 0) * scale),
  };
}

// The ink of each line of an element's text (its client rects also hold the empty space above and below the letters).
function inkLines(el) {
  const d = el.ownerDocument, out = [];
  if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') return out;
  const g = d.createElement('canvas').getContext('2d');
  const walk = d.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = d.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent.trim()) continue;
    g.font = d.defaultView.getComputedStyle(n.parentElement).font;
    const m = g.measureText(n.textContent), full = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const top = (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) / full, bottom = (m.fontBoundingBoxDescent - m.actualBoundingBoxDescent) / full;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width) out.push({ left: r.left, top: r.top + r.height * top, width: r.width, height: r.height * (1 - top - bottom) });
  }
  return out;
}

// What a viewer reads in an element: a field shows its value or else its placeholder; a checkbox, radio,
// range, color or file input shows no text, and neither does a container whose picture fills more than a
// quarter of it (a product card): doc 02 §7 then checks only its box; its texts are checked as targets.
const NO_TEXT = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);
const MEDIA = 'img, picture, svg, canvas, video';
function shownText(el) {
  if (el.localName === 'input' && NO_TEXT.has(el.type)) return '';
  const box = el.getBoundingClientRect();
  const area = box.width * box.height;
  for (const m of el.querySelectorAll(MEDIA)) {
    const r = m.getBoundingClientRect();
    if (area && r.width * r.height > area / 4) return '';
  }
  if (el.localName === 'input' || el.localName === 'textarea') return (el.value || el.placeholder || '').trim();
  if (el.localName === 'select') return (el.selectedOptions?.[0]?.textContent ?? '').trim();
  return (el.innerText ?? el.textContent ?? '').trim();
}

// Layer texts are keyed layer:<id>:<n> (n in paint order); their size includes the pose's scale and
// their color the layer's opacity, so the contrast is of what the viewer sees.
function layerItem(key, fromFrame) {
  const [, id, n] = key.split(':');
  const el = layerTexts(doc(), id)[Number(n)];
  const box = doc().querySelector(`[data-ek-layer="${id}"]`);
  const scale = Number(box?.dataset.ekScale ?? 1), opacity = Number(box?.dataset.ekOpacity ?? 1);
  const m = describe(el, 'layer', key, fromFrame, lastBox.s * scale);
  if (!m.exists) return m;
  const cs = el.ownerDocument.defaultView.getComputedStyle(el);
  const color = el.localName === 'text' ? cs.fill : cs.color;
  const c = color.match(/rgba?\(([^,]+),([^,]+),([^,)]+)(?:,([^)]+))?\)/);
  if (c) m.color = `rgba(${c[1]},${c[2]},${c[3]},${(c[4] === undefined ? 1 : Number(c[4])) * opacity})`;
  m.text = (el.textContent ?? '').trim().slice(0, 80);
  m.label = `layer ${id} "${m.text}"`;
  return m;
}
const layerKeys = (ids) => ids.flatMap((id) => layerTexts(doc(), id).map((_, n) => `layer:${id}:${n}`));

function inspect({ selectors = [], captions = [], layers = [] }) {
  const k = lastBox.w / doc().documentElement.getBoundingClientRect().width;
  const fromFrame = (r) => ({ x: lastBox.x + r.left * k, y: lastBox.y + r.top * k, w: r.width * k, h: r.height * k });
  const stageBox = stage.getBoundingClientRect();
  const fromStage = (r) => ({ x: r.left - stageBox.left, y: r.top - stageBox.top, w: r.width, h: r.height });
  return [
    ...selectors.map((sel) => describe(doc().querySelector(sel), 'projection', sel, fromFrame, lastBox.s)),
    ...captions.map((id) => describe(captionsEl.querySelector(`[data-caption="${id}"]`), 'caption', id, fromStage, 1)),
    ...layerKeys(layers).map((key) => layerItem(key, fromFrame)),
  ];
}

// What a viewer sees of each piece of a stage scene right now, also in the middle of a morph (src/checks/finish.ts).
function look() {
  const d = doc(), k = lastBox.w / d.documentElement.getBoundingClientRect().width;
  const toFrame = (r) => ({ x: lastBox.x + r.left * k, y: lastBox.y + r.top * k, w: r.width * k, h: r.height * k });
  const styleOf = (el) => d.defaultView.getComputedStyle(el);
  const pieces = [...(d.getElementById('ek-layers')?.children ?? [])].map((box) => {
    const r = box.getBoundingClientRect(), own = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    const [from, reveal] = (box.dataset.ekReveal ?? 'left 1').split(' ');
    if (from === 'left') own.right = own.left + r.width * reveal;
    if (from === 'right') own.left = own.right - r.width * reveal;
    if (from === 'top') own.bottom = own.top + r.height * reveal;
    if (from === 'bottom') own.top = own.bottom - r.height * reveal;
    const sides = [...box.querySelectorAll('[data-ek-side]')], texts = [];
    for (const el of box.querySelectorAll('*')) {
      const field = el.localName === 'input' && !NO_TEXT.has(el.type);
      const text = field ? (el.value || el.placeholder).trim() : [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      if (!text) continue;
      let opacity = 1;
      const clip = { ...own };
      for (let e = el; e && e !== d.documentElement; e = e.parentElement) {
        const cs = styleOf(e);
        opacity *= Number(cs.opacity);
        if (e !== el && e !== box && cs.overflow !== 'visible' && box.contains(e)) {
          const c = e.getBoundingClientRect();
          Object.assign(clip, { left: Math.max(clip.left, c.left), top: Math.max(clip.top, c.top), right: Math.min(clip.right, c.right), bottom: Math.min(clip.bottom, c.bottom) });
        }
        if (e === box) break;
      }
      if (opacity < 0.02) continue;
      const lines = field ? [el.getBoundingClientRect()] : inkLines(el);
      const all = lines.reduce((n, l) => n + l.width * l.height, 0);
      const seen = lines.reduce((n, l) => n + Math.max(0, Math.min(clip.right, l.left + l.width) - Math.max(clip.left, l.left)) * Math.max(0, Math.min(clip.bottom, l.top + l.height) - Math.max(clip.top, l.top)), 0);
      if (all && seen) texts.push({ text: text.slice(0, 60), opacity, shown: seen / all, lines: lines.map(toFrame), side: Math.max(0, sides.findIndex((s) => s.contains(el))) });
    }
    return { id: box.dataset.ekLayer ?? box.dataset.ekMorph, morph: !!box.dataset.ekMorph, opacity: Number(styleOf(box).opacity), blur: Number(box.dataset.ekBlur ?? 0), scroll: Number(box.dataset.ekScroll ?? 0),
      box: toFrame({ ...own, width: own.right - own.left, height: own.bottom - own.top }), texts };
  });
  const titles = [...captionsEl.querySelectorAll('.caption')].map((e) => ({ id: e.dataset.caption, opacity: Number(getComputedStyle(e).opacity) }));
  return { scene: state?.scene.stage ? state.scene.id : null, pieces, titles };
}

// Text made transparent (layout unchanged) so a capture shows only what is behind it: without the layers
// above it, which would be read as its background.
const HIDE = '[data-ek-hide], [data-ek-hide] *, [data-ek-hide]::placeholder, [data-ek-hide] *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; fill: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; }';
function textHidden(on, { selectors = [], captions = [], layers = [] }) {
  for (const d of [document, doc()]) {
    if (!d.getElementById('ek-hide')) { const st = d.createElement('style'); st.id = 'ek-hide'; st.textContent = HIDE; d.head.append(st); }
  }
  const els = [...selectors.map((s) => doc().querySelector(s)), ...captions.map((id) => captionsEl.querySelector(`[data-caption="${id}"]`)),
    ...layers.map((key) => { const [, id, n] = key.split(':'); return layerTexts(doc(), id)[Number(n)]; })];
  for (const el of els) if (el) el.toggleAttribute('data-ek-hide', on);
  const above = [...(doc().getElementById('ek-layers')?.children ?? [])];
  for (const key of layers) while (above.length && above.shift().dataset.ekLayer !== key.split(':')[1]);
  if (selectors.length || layers.length) for (const box of above) box.style.display = on ? 'none' : '';
  cursorEl.style.display = on ? 'none' : '';
}

/** RGB samples (at most ~4000) of a PNG passed as base64. */
async function samplePixels(b64) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const g = canvas.getContext('2d');
  g.drawImage(bmp, 0, 0);
  const { data } = g.getImageData(0, 0, bmp.width, bmp.height);
  const step = Math.max(1, Math.floor(Math.sqrt((bmp.width * bmp.height) / 4000)));
  const out = [];
  for (let y = 0; y < bmp.height; y += step)
    for (let x = 0; x < bmp.width; x += step) { const i = (y * bmp.width + x) * 4; out.push([data[i], data[i + 1], data[i + 2]]); }
  return out;
}

// ---------- Ekorin Studio ----------
// A new timeline from Studio's editor, without reloading the page (the video size needs a reload).
// Scenes or actions that change make the next seek replay the scene; everything else is a function of t.
async function update(next) {
  const held = (x) => (x.tracks.layers ?? []).filter((l) => l.hold !== undefined).map((l) => [l.id, l.scene, l.source, l.mode, l.hold, l.width, l.hide]);
  const replay = JSON.stringify([tl.scenes, tl.tracks.actions, held(tl)]) !== JSON.stringify([next.scenes, next.tracks.actions, held(next)]);
  leaving = null;
  for (const k of Object.keys(tl)) delete tl[k];
  Object.assign(tl, structuredClone(next));
  await loadRoutes();
  await loadShapes();
  await loadFonts();
  await loadPictures();
  camKf = [...tl.tracks.camera].sort((a, b) => a.t - b.t);
  curKf = [...tl.tracks.cursor].sort((a, b) => a.t - b.t);
  delete captionsEl.dataset.ids; // drawn again, also when none is left
  if (replay) state = null;
}

// The element of the projection under a stage point, as a selector (data-testid first), for the cursor.
function pick(x, y) {
  if (state?.free) return null;
  const k = lastBox.w / doc().documentElement.getBoundingClientRect().width;
  let el = doc().elementFromPoint((x - lastBox.x) / k, (y - lastBox.y) / k);
  if (!el) return null;
  const testid = el.closest('[data-testid]');
  if (testid) return `[data-testid="${testid.getAttribute('data-testid')}"]`;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const path = [];
  for (; el && el !== doc().body; el = el.parentElement) {
    const i = [...el.parentElement.children].filter((c) => c.localName === el.localName).indexOf(el) + 1;
    path.unshift(`${el.localName}:nth-of-type(${i})`);
  }
  return `body > ${path.join(' > ')}`;
}

// Seeks are serialized: a new one waits for the previous to finish.
let queue = Promise.resolve();
const serialSeek = (t) => (queue = queue.then(() => seek(t)));
queue = loadPictures();
const init = serialSeek(0).then(() => document.fonts.ready);

window.__ekc = {
  init, seek: serialSeek, duration: tl.video.duration, fps: tl.video.fps,
  failures: () => window.__ekorinSim?.failures ?? [],
  inspect, look, textHidden, samplePixels,
  update: (next) => (queue = queue.then(() => update(next))),
  pick,
  safeZone: (on) => { const z = document.getElementById('safe-zone'); if (z) z.hidden = !on; },
  // ekorin layer convert: shapes of a layer's source now, a temporary mode, and the layer's stage box.
  vectorizeLayer: (id) => vectorizeSource(doc(), LAYERS.find((l) => l.id === id).source),
  layerMode: (id, mode, shape) => { overrides[id] = { mode, shape }; },
  // Selectors whose element is the layer's source, inside it or around it: the layer stands for them.
  related: (id, selectors) => {
    const layer = LAYERS.find((l) => l.id === id);
    const src = layer ? doc().querySelector(layer.source) : null;
    return src ? selectors.filter((s) => { const el = doc().querySelector(s); return el && (el === src || src.contains(el) || el.contains(src)); }) : [];
  },
  // Studio's direct edits: a title's box in stage pixels (the stage may be scaled), and the safe area.
  captionBox: (id) => {
    const el = captionsEl.querySelector(`[data-caption="${id}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect(), k = W / s.width;
    return { x: (r.left - s.left) * k, y: (r.top - s.top) * k, w: r.width * k, h: r.height * k };
  },
  safeArea: SAFE,
  layerBox: (id) => {
    const el = doc().querySelector(`[data-ek-layer="${id}"], [data-ek-morph="${id}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect(), k = lastBox.w / doc().documentElement.getBoundingClientRect().width;
    return { x: lastBox.x + r.left * k, y: lastBox.y + r.top * k, w: r.width * k, h: r.height * k };
  },
};

// ---------- preview controls (?preview) and Studio's viewer (?studio) ----------
const params = new URLSearchParams(location.search);
if (params.has('studio')) {
  // Studio drives seek itself; the stage fills the frame it is given and shows the safe zone.
  const fit = () => { stage.style.transform = `scale(${Math.min(innerWidth / W, innerHeight / H)})`; };
  fit();
  addEventListener('resize', fit);
  safeOverlay();
}
if (params.has('preview')) {
  const fit = () => {
    const k = Math.min(innerWidth / W, (innerHeight - 52) / H);
    stage.style.transform = `scale(${k})`;
  };
  fit();
  addEventListener('resize', fit);
  const bar = document.createElement('div');
  bar.id = 'controls';
  bar.innerHTML = '<button id="play">Play</button><input id="scrub" type="range" min="0" step="any"><span id="time"></span>' +
    '<label><input id="safe-toggle" type="checkbox" checked> Safe zone <span id="safe-name"></span></label>';
  document.body.append(bar);
  const play = bar.querySelector('#play'), scrub = bar.querySelector('#scrub'), time = bar.querySelector('#time');
  scrub.max = String(tl.video.duration);
  let playing = false, t = 0;
  const show = async (x) => { t = x; scrub.value = String(x); time.textContent = `${x.toFixed(2)} / ${tl.video.duration} s`; await serialSeek(x); };
  scrub.addEventListener('input', () => { playing = false; play.textContent = 'Play'; show(Number(scrub.value)); });
  play.addEventListener('click', async () => {
    playing = !playing;
    play.textContent = playing ? 'Pause' : 'Play';
    if (t >= tl.video.duration) t = 0;
    let wall = performance.now(), start = t;
    while (playing && t < tl.video.duration) {
      await show(Math.min(tl.video.duration, start + (performance.now() - wall) / 1000));
      await new Promise((r) => requestAnimationFrame(r));
    }
    playing = false; play.textContent = 'Play';
  });
  init.then(() => show(0));

  safeOverlay().then((a) => {
    if (!a) return;
    const box = document.getElementById('safe-zone');
    bar.querySelector('#safe-name').textContent = `(${a.preset})`;
    bar.querySelector('#safe-name').title = a.sources.join('\n');
    bar.querySelector('#safe-toggle').addEventListener('change', (e) => { box.hidden = !e.target.checked; });
  });
}

// Safe zone overlay: preview and Studio only, never in a render (doc 02 §7). Same area as ekorin check.
function safeOverlay() {
  return fetch('/__ekorin/safe-area.json').then((r) => (r.ok ? r.json() : null)).then((a) => {
    if (!a) return null;
    // One canvas shades everything outside the safe shape, so overlapping cut-outs darken once.
    const box = document.createElement('div');
    box.id = 'safe-zone';
    const shade = document.createElement('canvas');
    shade.width = W; shade.height = H;
    const g = shade.getContext('2d');
    g.fillRect(0, 0, W, H);
    g.clearRect(a.left, a.top, a.right - a.left, a.bottom - a.top);
    for (const x of a.exclude) g.fillRect(x.x0, x.y0, x.x1 - x.x0, x.y1 - x.y0);
    box.append(shade);
    // Dashed outlines: the box and each cut-out clipped to it.
    const line = (x0, y0, x1, y1) => {
      const d = document.createElement('div');
      d.className = 'safe-line';
      Object.assign(d.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
      box.append(d);
    };
    line(a.left, a.top, a.right, a.bottom);
    for (const x of a.exclude) {
      const x0 = Math.max(x.x0, a.left), y0 = Math.max(x.y0, a.top), x1 = Math.min(x.x1, a.right), y1 = Math.min(x.y1, a.bottom);
      if (x1 > x0 && y1 > y0) line(x0, y0, x1, y1);
    }
    stage.append(box);
    return a;
  });
}
