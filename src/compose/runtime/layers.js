// Layers (doc 02 §3b): a product element lifted out of the app and animated with keyframes. It is drawn
// in an overlay inside the projection document (so the app's fonts and images apply and it follows the
// camera) and its source element is hidden. live: a clone with its computed styles inlined; shape: the
// SVG of composition/shapes/<id>.json. Keyframe x and y are stage pixels; scale is about the center.
import { rectOf, toSVG, vectorize, zoomOf } from './vectorize.js';

const EASE = {
  linear: (p) => p,
  inOutCubic: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  outQuint: (p) => 1 - Math.pow(1 - p, 5),
};
const KEYS = ['x', 'y', 'scale', 'opacity'];
const DEFAULT = { x: 0, y: 0, scale: 1, opacity: 1 };
const PAD = 40;

/** Two keyframes with the same pose (missing values are the defaults). */
export const same = (a, b) => KEYS.every((k) => (a[k] ?? DEFAULT[k]) === (b[k] ?? DEFAULT[k]));

/** False while the layer moves between two keyframes that differ (a transition: never checked). */
export function settled(keyframes, t) {
  const kf = [...keyframes].sort((a, b) => a.t - b.t);
  for (let i = 0; i < kf.length - 1; i++) if (kf[i].t < t && t < kf[i + 1].t && !same(kf[i], kf[i + 1])) return false;
  return true;
}

/** The layer's transform at t: held before the first keyframe and after the last. */
export function pose(keyframes, t) {
  const kf = [...keyframes].sort((a, b) => a.t - b.t).map((k) => ({ ...DEFAULT, ...k }));
  if (!kf.length) return { ...DEFAULT };
  if (t <= kf[0].t) return kf[0];
  for (let i = 0; i < kf.length - 1; i++) {
    const a = kf[i], b = kf[i + 1];
    if (t <= b.t) {
      const p = (EASE[b.ease] ?? EASE.linear)((t - a.t) / (b.t - a.t));
      return Object.fromEntries(KEYS.map((k) => [k, a[k] + (b[k] - a[k]) * p]));
    }
  }
  return kf[kf.length - 1];
}

// A deep clone whose every element carries its computed style, so it looks the same outside its parents.
function styledClone(d, el) {
  const copy = el.cloneNode(true);
  const from = [el, ...el.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
  from.forEach((src, i) => {
    const cs = d.defaultView.getComputedStyle(src);
    let css = '';
    for (const p of cs) css += `${p}:${cs.getPropertyValue(p)};`;
    to[i].setAttribute('style', `${css}transition:none;animation:none;`);
    if ('value' in src && typeof src.value === 'string') to[i].value = src.value;
    to[i].removeAttribute('id');
    to[i].removeAttribute('data-testid'); // the app's selectors keep finding only the real element
  });
  return copy;
}

/** Draws `layers` at t in document d and resolves once their images are decoded. shapes: id -> shape file. */
export async function drawLayers(d, layers, t, shapes, overrides = {}) {
  d.getElementById('ek-layers')?.remove();
  for (const el of d.querySelectorAll('[data-ek-layer-source]')) { el.style.visibility = ''; el.removeAttribute('data-ek-layer-source'); }
  if (!layers.length) return;
  const host = d.createElement('div');
  host.id = 'ek-layers';
  host.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647;';
  const z = zoomOf(d);
  const sources = [];
  for (const layer of layers) {
    const el = d.querySelector(layer.source);
    if (!el) continue;
    const r = rectOf(d, el);
    if (!r.width && !r.height) continue;
    const mode = overrides[layer.id]?.mode ?? layer.mode;
    if (mode === 'off') continue; // the element as the app draws it (fidelity guard)
    const p = overrides[layer.id] ? { ...DEFAULT } : pose(layer.keyframes ?? [], t); // overrides compare in place
    const box = d.createElement('div');
    box.dataset.ekLayer = layer.id;
    box.style.cssText = `position:absolute;left:${r.left + d.defaultView.scrollX}px;top:${r.top + d.defaultView.scrollY}px;`
      + `width:${r.width}px;height:${r.height}px;transform-origin:center;opacity:${p.opacity};`
      + `transform:translate(${p.x / z}px, ${p.y / z}px) scale(${p.scale});`;
    box.dataset.ekScale = String(p.scale);
    box.dataset.ekOpacity = String(p.opacity);
    if (mode === 'shape') {
      const doc = overrides[layer.id]?.shape ?? shapes[layer.id];
      if (!doc) throw new Error(`layer ${layer.id}: no shape file`);
      const svg = d.createElement('div');
      svg.style.cssText = `position:absolute;left:${-PAD}px;top:${-PAD}px;`;
      svg.innerHTML = toSVG(doc, PAD);
      box.append(svg);
    } else {
      const copy = styledClone(d, el);
      copy.style.position = 'absolute'; copy.style.left = '0'; copy.style.top = '0'; copy.style.margin = '0';
      copy.style.visibility = 'visible';
      box.append(copy);
    }
    host.append(box);
    sources.push(el);
  }
  for (const el of sources) { el.style.visibility = 'hidden'; el.setAttribute('data-ek-layer-source', ''); }
  d.body.append(host);
  await Promise.all([...host.querySelectorAll('img, image')].map((i) => (i.decode ? i.decode().catch(() => {}) : new Promise((r) => {
    i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 2000);
  }))));
}

/** The text elements of a drawn layer, in paint order (shadow copies left out). */
export function layerTexts(d, id) {
  const box = d.querySelector(`[data-ek-layer="${id}"]`);
  if (!box) return [];
  const own = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  return [...box.querySelectorAll('*')].filter((el) => (el.localName === 'text' ? !el.hasAttribute('data-ek-shadow') : el.namespaceURI === 'http://www.w3.org/1999/xhtml' && own(el)));
}

/** Shapes of a layer's source element as it is now (the source is shown again while measuring). */
export function vectorizeSource(d, source) {
  const el = d.querySelector(source);
  if (!el) throw new Error(`${source} is not in the projection`);
  return vectorize(d, el);
}
