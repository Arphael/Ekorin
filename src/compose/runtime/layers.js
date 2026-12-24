// Layers (doc 02 §3b): a product element lifted out of the app and animated with keyframes. It is drawn
// in an overlay inside the projection document (so the app's fonts and images apply and it follows the
// camera) and its source element is hidden. live: a clone with its computed styles inlined; shape: the
// SVG of composition/shapes/<id>.json. Keyframe x and y are stage pixels; scale is about the center.
// In a stage scene the app is hidden and x, y say where the piece's center goes in the frame.
import { EASE, sample } from './motion.js';
import { rectOf, toSVG, vectorize, zoomOf } from './vectorize.js';

const KEYS = ['x', 'y', 'scale', 'opacity'];
const DEFAULT = { x: 0, y: 0, scale: 1, opacity: 1 };
const EXTRA = { blur: 0, reveal: 1, scroll: 0 }; // only in the pose of the layers that use them
const PAD = 40;
const SHADOWS = {
  soft: [[0, 0, 0, 'rgba(20,35,31,.06)', 1], [0, 1, 3, 'rgba(62,48,28,.07)'], [0, 14, 34, 'rgba(62,48,28,.07)'], [0, 50, 120, 'rgba(62,48,28,.12)']],
  studio: [[0, 0, 0, 'rgba(255,255,255,.08)', 1], [0, 2, 6, 'rgba(0,0,0,.35)'], [0, 18, 44, 'rgba(0,0,0,.32)'], [0, 60, 140, 'rgba(0,0,0,.45)']],
};

/** Pose of a keyframe that says nothing: in place, or centered in the frame of a stage scene. */
export const restOf = (stage, width, height) => (stage ? { ...DEFAULT, x: width / 2, y: height / 2 } : DEFAULT);

/** The layer's keyframes with its delay applied. */
export const keysOf = (layer) => (layer.delay ? layer.keyframes.map((k) => ({ ...k, t: k.t + layer.delay })) : layer.keyframes);

/** Layers from back to front: by `order`, then as listed. */
export const paintOrder = (layers) => [...layers].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/** Two keyframes with the same pose (missing values are the defaults). */
export function same(a, b, rest = DEFAULT) {
  const d = { ...rest, ...EXTRA };
  return Object.keys(d).every((k) => (a[k] ?? d[k]) === (b[k] ?? d[k]));
}

/** False while the layer moves between two keyframes that differ (a transition: never checked). */
export function settled(keyframes, t, rest = DEFAULT) {
  const kf = [...keyframes].sort((a, b) => a.t - b.t);
  for (let i = 0; i < kf.length - 1; i++) if (kf[i].t < t && t < kf[i + 1].t && !same(kf[i], kf[i + 1], rest)) return false;
  return true;
}

/** The layer's transform at t: held before the first keyframe and after the last. */
export function pose(keyframes, t, rest = DEFAULT) {
  const extra = Object.keys(EXTRA).filter((k) => keyframes.some((f) => f[k] !== undefined));
  const base = { ...rest, ...Object.fromEntries(extra.map((k) => [k, EXTRA[k]])) };
  const kf = [...keyframes].sort((a, b) => a.t - b.t).map((k) => ({ ...base, ...k }));
  return kf.length ? sample(kf, [...KEYS, ...extra], t) : base;
}

// A deep clone whose every element carries its computed style, so it looks the same outside its parents.
// `hide` marks the elements that wait for their second (see showWaiting).
function styledClone(d, el, hide = []) {
  const copy = el.cloneNode(true);
  const from = [el, ...el.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
  from.forEach((src, i) => {
    const cs = d.defaultView.getComputedStyle(src);
    let css = '';
    for (const p of cs) css += `${p}:${cs.getPropertyValue(p)};`;
    to[i].setAttribute('style', `${css}transition:none;animation:none;`);
    if ('value' in src && typeof src.value === 'string') to[i].value = src.value;
    for (const h of hide) if (src.matches(h.source)) to[i].dataset.ekWait = String(Math.max(h.until, Number(to[i].dataset.ekWait ?? h.until)));
    to[i].removeAttribute('id');
    to[i].removeAttribute('data-testid'); // the app's selectors keep finding only the real element
  });
  return copy;
}

const TOP = ':modal, :popover-open';

/** Hides the app (its pieces are drawn next to its body) or shows it again. Its own state is not touched. */
export function hideApp(d, on) {
  const style = d.getElementById('ek-stage');
  if (!on) { style?.remove(); return; }
  if (style) return;
  const el = d.createElement('style');
  el.id = 'ek-stage';
  // Dialogs and popovers are painted above the page whatever the opacity of the body.
  el.textContent = `html, body { background: transparent !important; }
body, body :is(${TOP}), body ::backdrop { opacity: 0 !important; transition: none !important; animation: none !important; }`;
  d.head.append(el);
}

/** Markup as nodes that run nothing. A shape file comes with the workspace and is drawn inside the app's page. */
function inert(d, markup) {
  const { content } = Object.assign(d.createElement('template'), { innerHTML: markup }); // parsed, not yet live
  for (const el of content.querySelectorAll('*')) {
    if (/^(script|iframe|frame|object|embed|base|link|meta)$/i.test(el.localName) || /^(on|(xlink:)?href$)/i.test(el.getAttribute('attributeName') ?? '')) { el.remove(); continue; }
    for (const { name, value } of [...el.attributes])
      if (/^on/i.test(name) || /^javascript:/i.test(value.replace(/[\u0000-\u0020]/g, ''))) el.removeAttribute(name);
  }
  return content;
}

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

/**
 * A layer's source element as it is now, ready to be drawn: its content and its box in app pixels. null when
 * the app does not show it. A `width` lays it out at that width for the copy only.
 */
export function takePiece(d, layer, mode = layer.mode, shape = null, staged = false) {
  const el = d.querySelector(layer.source);
  if (!el) return null;
  const own = el.getAttribute('style');
  const force = (name, value) => el.style.setProperty(name, value, 'important');
  if (layer.width) for (const [k, v] of [['transition', 'none'], ['width', `${layer.width}px`], ['min-width', '0'], ['max-width', 'none'], ['flex', 'none'], ['box-sizing', 'border-box']]) force(k, v);
  try {
    const r = rectOf(d, el);
    if (!r.width && !r.height) return null;
    const cs = d.defaultView.getComputedStyle(el);
    const piece = { left: r.left, top: r.top, width: r.width, height: r.height, radius: cs.borderRadius, fill: cs.backgroundColor, el };
    if (mode === 'shape') {
      if (!shape) throw new Error(`layer ${layer.id}: no shape file`);
      const svg = d.createElement('div');
      svg.style.cssText = `position:absolute;left:${-PAD}px;top:${-PAD}px;`;
      svg.append(inert(d, toSVG(shape, PAD)));
      piece.node = svg;
    } else {
      const copy = styledClone(d, el, layer.hide);
      copy.style.position = 'absolute'; copy.style.left = '0'; copy.style.top = '0'; copy.style.margin = '0';
      copy.style.visibility = 'visible';
      if (staged && el.matches(TOP)) copy.style.opacity = '1'; // hidden by hideApp, not by the app
      piece.node = copy;
    }
    return piece;
  } finally {
    if (layer.width) {
      // Back to its own width before its transitions are, so that nothing animates in the app.
      for (const name of ['width', 'min-width', 'max-width', 'flex', 'box-sizing']) el.style.removeProperty(name);
      if (own) { el.setAttribute('style', own); force('transition', 'none'); }
      void el.offsetWidth;
      if (own === null) el.removeAttribute('style'); else el.setAttribute('style', own);
    }
  }
}

const cropOf = (layer) => ({ top: 0, right: 0, bottom: 0, left: 0, ...layer.crop });
const radiusOf = (layer, piece) => (layer.radius === undefined ? piece.radius : `${layer.radius}px`);
const shadowOf = (layer, s) => (layer.shadow ? SHADOWS[layer.shadow].map(([x, y, blur, color, spread = 0]) => `${x / s}px ${y / s}px ${blur / s}px ${spread / s}px ${color}`).join(',') : '');
/** Size of a piece once cropped. */
function sizeOf(layer, piece) {
  const c = cropOf(layer);
  return { width: Math.max(0, piece.width - c.left - c.right), height: Math.max(0, piece.height - c.top - c.bottom) };
}

// The elements of a piece that are not to be seen yet.
function showWaiting(node, t) {
  for (const el of node.querySelectorAll('[data-ek-wait]')) {
    el.dataset.ekOwn ??= el.style.opacity;
    el.style.opacity = t < Number(el.dataset.ekWait) ? '0' : el.dataset.ekOwn;
  }
}

// Puts a piece's content in `box` (already of its size), with its crop, corners and background. scroll: app pixels its content has moved up.
function fill(d, box, layer, piece, t, scroll = 0) {
  if (layer.hide) showWaiting(piece.node, t);
  let inside = box;
  if (layer.crop || layer.radius !== undefined || layer.background || scroll) {
    inside = d.createElement('div');
    inside.style.cssText = `position:absolute;inset:0;overflow:hidden;border-radius:${radiusOf(layer, piece)};`;
    if (layer.background) inside.style.background = layer.background;
    box.append(inside);
    if (layer.crop || scroll) {
      const c = cropOf(layer), moved = d.createElement('div');
      moved.style.cssText = `position:absolute;left:${-c.left}px;top:${-c.top}px;width:${piece.width}px;height:${piece.height}px;${scroll ? `transform:translateY(${-scroll}px);` : ''}`;
      inside.append(moved);
      inside = moved;
      box.dataset.ekCrop = '';
    }
  }
  inside.append(piece.node);
}

// Shadow, blur, reveal and fade of a drawn piece. s: stage pixels per app pixel.
function dress(box, layer, piece, p, s) {
  if (layer.shadow) { box.style.borderRadius = radiusOf(layer, piece); box.style.boxShadow = shadowOf(layer, s); }
  if (layer.fade) box.style.maskImage = `linear-gradient(#000 ${(1 - layer.fade) * 100}%, transparent)`;
  if (p.blur) box.style.filter = `blur(${p.blur / s}px)`;
  if (p.reveal !== undefined && p.reveal < 1) {
    // Only the side being revealed is cut; the others leave room for the shadow, once there is something to see.
    const cut = `${(1 - p.reveal) * 100}%`, open = p.reveal > 0 ? `${-400 / s}px` : '0px';
    const from = layer.revealFrom ?? 'left';
    box.style.clipPath = `inset(${from === 'bottom' ? cut : open} ${from === 'left' ? cut : open} ${from === 'top' ? cut : open} ${from === 'right' ? cut : open})`;
  }
}

/** When a layer is drawn as itself: from the end of its own morph to the start of the one that takes it over. */
export function ownTime(layers, layer) {
  return [layer.morph?.end ?? -Infinity, layers.find((l) => l.morph?.from === layer.id)?.morph.start ?? Infinity];
}

// One piece turning into another: a card whose box, corners, color, shadow and fade go from a's to b's. b's content
// comes in over a's, aligned at the top, and a's leaves once covered, so a shared picture never washes out.
// With swap it does so halfway in two or three frames: two texts are not read at once and the piece is never empty. a and b: { layer, piece, p, at }.
function drawMorph(d, a, b, t, s) {
  const { start, end, ease, swap, align } = b.layer.morph;
  const time = (t - start) / (end - start), q = (EASE[ease] ?? EASE.cinematic)(time);
  const mix = (x, y) => x + (y - x) * q;
  const [sa, sb] = [a, b].map(({ layer, piece, p }) => { const z = sizeOf(layer, piece); return { ...z, w: z.width * p.scale, h: z.height * p.scale }; });
  const w = mix(sa.w, sb.w), h = mix(sa.h, sb.h);
  const corner = ({ layer, piece, p }) => (parseFloat(radiusOf(layer, piece)) || 0) * p.scale;
  const color = ({ layer, piece }) => (layer.background && CSS.supports('color', layer.background) ? layer.background : piece.fill ?? TRANSPARENT);
  const radius = `${mix(corner(a), corner(b))}px`;
  const box = d.createElement('div');
  box.dataset.ekMorph = b.layer.id;
  // Placed by a transform: left and top would snap to whole pixels.
  box.style.cssText = `position:absolute;left:0;top:0;transform:translate(${mix(a.at.x, b.at.x) - w / 2}px, ${mix(a.at.y, b.at.y) - h / 2}px);width:${w}px;height:${h}px;`
    + `opacity:${mix(a.p.opacity, b.p.opacity)};`;
  // A faded piece shows no shadow (its mask cuts it): the shadow leaves or comes in on its own.
  const shade = d.createElement('div'), casts = ({ layer }) => (layer.shadow && !layer.fade ? 1 : 0);
  shade.style.cssText = `position:absolute;inset:0;border-radius:${radius};opacity:${mix(casts(a), casts(b))};`
    + `box-shadow:${shadowOf(b.layer.shadow ? b.layer : a.layer, s) || 'none'};`;
  box.append(shade);
  const clip = d.createElement('div');
  clip.style.cssText = `position:absolute;inset:0;overflow:hidden;border-radius:${radius};background:color-mix(in srgb, ${color(b)} ${q * 100}%, ${color(a)});`;
  const fade = mix(a.layer.fade ?? 0, b.layer.fade ?? 0);
  if (fade) clip.style.maskImage = `linear-gradient(#000 ${(1 - fade) * 100}%, transparent)`;
  box.append(clip);
  const smooth = (x) => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };
  const shown = swap ? [q < 0.53 ? 1 : 0, smooth((q - 0.47) / 0.06)] : [1 - smooth((q - 0.65) / 0.3), smooth((q - 0.25) / 0.4)];
  for (const [side, size, opacity] of [[a, sa, shown[0]], [b, sb, shown[1]]]) {
    const content = d.createElement('div');
    content.dataset.ekSide = '';
    content.style.cssText = `position:absolute;left:0;top:0;width:${size.width}px;height:${size.height}px;transform-origin:0 0;`
      + `transform:translateY(${align === 'bottom' ? h - size.height * (w / size.width) : 0}px) scale(${w / size.width});opacity:${opacity};`;
    fill(d, content, side.layer, side.piece, t, side.p.scroll);
    if (side === a) { clip.append(content); continue; }
    // b covers the whole box, also under its content while a taller piece shrinks to its size.
    const cover = d.createElement('div');
    cover.style.cssText = `position:absolute;inset:0;background:${color(b)};opacity:${opacity};`;
    content.style.opacity = '1';
    cover.append(content);
    clip.append(cover);
  }
  return box;
}

/**
 * Draws `layers` at t in document d and resolves once their images are decoded. shapes: id -> shape file.
 * frame, in stage scenes only: { width, height, viewport, scale, held }, to place the pieces in the frame;
 * held: pieces taken at their `hold` time, by layer id.
 */
export async function drawLayers(d, layers, t, shapes, overrides = {}, frame = null) {
  d.getElementById('ek-layers')?.remove();
  for (const el of d.querySelectorAll('[data-ek-layer-source]')) { el.style.visibility = ''; el.removeAttribute('data-ek-layer-source'); }
  if (!layers.length) return;
  const host = d.createElement('div');
  host.id = 'ek-layers';
  host.style.cssText = `position:${frame ? 'fixed' : 'absolute'};left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647;`;
  const z = zoomOf(d);
  const s = frame ? frame.scale : z; // the camera of a stage scene also magnifies shadows and blur
  const rest = restOf(frame, frame?.width, frame?.height);
  const sources = [];
  const pieceOf = (layer, mode) => frame?.held[layer.id] ?? takePiece(d, layer, mode, overrides[layer.id]?.shape ?? shapes[layer.id], !!frame);
  // The center of a piece of a stage scene, in app pixels.
  const place = (p) => ({ x: (p.x - (frame.width - frame.viewport[0] * s) / 2) / s, y: (p.y - (frame.height - frame.viewport[1] * s) / 2) / s });
  const side = (layer) => {
    const piece = pieceOf(layer, layer.mode);
    if (!piece) throw new Error(`layer ${layer.id}: ${layer.source} is not in the app during its morph at ${t} s`);
    const p = pose(keysOf(layer), t, rest);
    return { layer, piece, p, at: place(p) };
  };
  for (const layer of paintOrder(layers)) {
    if (frame) {
      const [from, to] = ownTime(layers, layer);
      if (layer.morph && t > layer.morph.start && t < layer.morph.end) {
        host.append(drawMorph(d, side(layers.find((l) => l.id === layer.morph.from)), side(layer), t, s));
        continue;
      }
      if (t < from || t > to) continue;
    }
    const mode = overrides[layer.id]?.mode ?? layer.mode;
    if (mode === 'off') continue; // the element as the app draws it (fidelity guard)
    const piece = pieceOf(layer, mode);
    if (!piece) continue;
    const inPlace = !!overrides[layer.id]; // overrides compare in place, as the app draws it
    const p = inPlace ? { ...DEFAULT } : pose(keysOf(layer), t, rest);
    const look = inPlace ? {} : layer;
    const c = cropOf(look), { width, height } = sizeOf(look, piece);
    const at = frame && place(p);
    const left = frame ? at.x - width / 2 : piece.left + d.defaultView.scrollX / z + c.left;
    const top = frame ? at.y - height / 2 : piece.top + d.defaultView.scrollY / z + c.top;
    // Placed by a transform: left and top would snap to whole pixels, and a slow drift would advance in jumps.
    const move = `translate(${left + (frame ? 0 : p.x / z)}px, ${top + (frame ? 0 : p.y / z)}px)`;
    const box = d.createElement('div');
    box.dataset.ekLayer = layer.id;
    box.style.cssText = `position:absolute;left:0;top:0;`
      + `width:${width}px;height:${height}px;transform-origin:center;opacity:${p.opacity};`
      + `transform:${move} scale(${p.scale});`;
    box.dataset.ekScale = String(p.scale);
    box.dataset.ekOpacity = String(p.opacity);
    if (p.blur) box.dataset.ekBlur = String(p.blur);
    if (p.scroll) box.dataset.ekScroll = String(p.scroll);
    if (p.reveal !== undefined && p.reveal < 1) box.dataset.ekReveal = `${look.revealFrom ?? 'left'} ${p.reveal}`;
    fill(d, box, look, piece, t, p.scroll);
    dress(box, look, piece, p, s * p.scale); // shadows and blur do not grow with the piece
    host.append(box);
    sources.push(piece.el);
  }
  if (frame) d.documentElement.append(host); // outside the body, which is hidden
  else for (const el of sources) { el.style.visibility = 'hidden'; el.setAttribute('data-ek-layer-source', ''); }
  if (!frame) d.body.append(host);
  await imagesOf(host);
}

/** Resolves once the images inside a drawn element are decoded. */
export const imagesOf = (host) => Promise.all([...host.querySelectorAll('img, image')].map((i) => (i.decode ? i.decode().catch(() => {}) : new Promise((r) => {
  i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 2000);
}))));

/** The text elements of a drawn layer, in paint order (shadow copies left out). */
export function layerTexts(d, id) {
  const box = d.querySelector(`[data-ek-layer="${id}"]`);
  if (!box) return [];
  const own = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  // Cropped away: not on screen, so nothing to read.
  const area = box.getBoundingClientRect();
  const shown = (el) => {
    if (!('ekCrop' in box.dataset)) return true;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    return x > area.left && x < area.right && y > area.top && y < area.bottom;
  };
  const waiting = (el) => { const w = el.closest('[data-ek-wait]'); return !!w && w.style.opacity === '0'; };
  return [...box.querySelectorAll('*')].filter((el) => shown(el) && !waiting(el) && (el.localName === 'text' ? !el.hasAttribute('data-ek-shadow') : el.namespaceURI === 'http://www.w3.org/1999/xhtml' && own(el)));
}

/** Shapes of a layer's source element as it is now (the source is shown again while measuring). */
export function vectorizeSource(d, source) {
  const el = d.querySelector(source);
  if (!el) throw new Error(`${source} is not in the projection`);
  return vectorize(d, el);
}
