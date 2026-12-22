// DOM element -> tree of editable shapes -> SVG (doc 02 §3b, §16; layer-fidelity). Started from the
// prototype (prototype/src/shared/vectorize.js); measures inside a given document, in CSS px (the
// projection's <html> zoom is divided out). Shapes:
//   rect  { x, y, w, h, radii[tl,tr,br,bl] of [rx,ry], fill, backgrounds[], border{top,right,bottom,left}, shadows[], outline }
//   text  { x, y (baseline), text, fontFamily, fontSize, fontWeight, fontStyle, fill, letterSpacing, decoration, shadows[] }
//   image { x, y, w, h (drawn box), href, clip { x, y, w, h, radii } }
//   svg   { x, y, w, h, markup }
//   group { opacity?, transform?, clip?, children[] }
// What it cannot draw is listed in `unsupported`; the fidelity guard (SSIM) decides.
const px = (v) => parseFloat(v) || 0;
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const SKIP = new Set(['script', 'style', 'template', 'noscript', 'head', 'title', 'meta', 'link']);
const UNSUPPORTED_TAGS = new Set(['video', 'iframe', 'object', 'embed', 'audio']);

export const zoomOf = (d) => parseFloat(d.documentElement.style.zoom) || 1;
export function rectOf(d, target) {
  const z = zoomOf(d);
  const r = target.getBoundingClientRect ? target.getBoundingClientRect() : target;
  return { left: r.left / z, top: r.top / z, width: r.width / z, height: r.height / z };
}

// Splits on separators (commas or spaces) that are not inside parentheses.
function splitTop(v, sep = ',') {
  const out = []; let depth = 0, cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if ((sep === ' ' ? /\s/.test(ch) : ch === sep) && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const alphaOf = (c) => { const m = c.match(/rgba\([^)]*,\s*([\d.]+)\)/); return m ? +m[1] : 1; };
const rgbOf = (c) => c.match(/rgba?\(([^,]+),([^,]+),([^,)]+)/)?.slice(1).map((x) => x.trim()).join(', ');

// ---------- boxes ----------

function radiiOf(cs, w, h) {
  const one = (v) => {
    const [a, b = a] = v.split(/\s+/);
    const res = (t, size) => (t.endsWith('%') ? (parseFloat(t) / 100) * size : px(t));
    return [res(a, w), res(b, h)];
  };
  const r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(one);
  const f = Math.min(1, w / (r[0][0] + r[1][0] || 1), w / (r[3][0] + r[2][0] || 1), h / (r[0][1] + r[3][1] || 1), h / (r[1][1] + r[2][1] || 1));
  return r.map(([a, b]) => [a * f, b * f]);
}

/** Radii of a box inset by [top, right, bottom, left]. */
const insetRadii = (radii, [t, r, b, l]) => [
  [Math.max(0, radii[0][0] - l), Math.max(0, radii[0][1] - t)], [Math.max(0, radii[1][0] - r), Math.max(0, radii[1][1] - t)],
  [Math.max(0, radii[2][0] - r), Math.max(0, radii[2][1] - b)], [Math.max(0, radii[3][0] - l), Math.max(0, radii[3][1] - b)],
];
const growRadii = (radii, s) => radii.map(([a, b]) => (a || b ? [Math.max(0, a + s), Math.max(0, b + s)] : [0, 0]));

function sides(cs) {
  const side = (s) => {
    const style = cs[`border${s}Style`];
    return { width: style === 'none' || style === 'hidden' ? 0 : px(cs[`border${s}Width`]), style, color: cs[`border${s}Color`] };
  };
  return { top: side('Top'), right: side('Right'), bottom: side('Bottom'), left: side('Left') };
}

function parseShadows(v) {
  if (!v || v === 'none') return [];
  return splitTop(v).map((s) => {
    const color = s.match(/rgba?\([^)]*\)/)?.[0] ?? 'rgb(0, 0, 0)';
    const nums = s.replace(color, '').replace('inset', '').trim().split(/\s+/).map(px);
    return { color, x: nums[0] ?? 0, y: nums[1] ?? 0, blur: nums[2] ?? 0, spread: nums[3] ?? 0, inset: /\binset\b/.test(s) };
  });
}

// ---------- gradients and background images ----------

function parseStops(parts, length) {
  const stops = parts.map((p) => {
    const m = p.match(/^(.*?)\s+(-?[\d.]+)(%|px)$/);
    if (!m) return { color: p, offset: null };
    return { color: m[1], offset: m[3] === '%' ? +m[2] / 100 : +m[2] / (length || 1) };
  });
  if (stops[0].offset === null) stops[0].offset = 0;
  if (stops.at(-1).offset === null) stops.at(-1).offset = 1;
  for (let i = 1; i < stops.length - 1; i++) {
    if (stops[i].offset !== null) continue;
    let j = i; while (stops[j].offset === null) j++;
    const a = stops[i - 1].offset, b = stops[j].offset;
    for (let k = i; k < j; k++) stops[k].offset = a + ((b - a) * (k - i + 1)) / (j - i + 1);
  }
  // CSS interpolates in premultiplied alpha: a transparent stop takes its neighbour's color.
  stops.forEach((s, i) => {
    if (alphaOf(s.color) > 0) return;
    const n = stops[i + 1] && alphaOf(stops[i + 1].color) > 0 ? stops[i + 1] : stops[i - 1];
    if (n) s.color = `rgba(${rgbOf(n.color)}, 0)`;
  });
  return stops.map((s) => ({ color: s.color, offset: Math.min(1, Math.max(0, s.offset)) }));
}

const SIDES = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to right top': 45,
  'to bottom right': 135, 'to right bottom': 135, 'to bottom left': 225, 'to left bottom': 225, 'to top left': 315, 'to left top': 315 };

function linear(args, a) {
  const parts = splitTop(args);
  let angle = 180;
  if (/^-?[\d.]+(deg|turn|rad)$/.test(parts[0])) {
    const v = parts.shift();
    angle = v.endsWith('turn') ? parseFloat(v) * 360 : v.endsWith('rad') ? (parseFloat(v) * 180) / Math.PI : parseFloat(v);
  } else if (parts[0] in SIDES) angle = SIDES[parts.shift()];
  // CSS gradient line: through the box center, length |w sin| + |h cos|.
  const r = (angle * Math.PI) / 180, dx = Math.sin(r), dy = -Math.cos(r);
  const half = (Math.abs(a.w * dx) + Math.abs(a.h * dy)) / 2, cx = a.x + a.w / 2, cy = a.y + a.h / 2;
  return { kind: 'linear', x1: cx - dx * half, y1: cy - dy * half, x2: cx + dx * half, y2: cy + dy * half, stops: parseStops(parts, 2 * half) };
}

const position = (t, size) => {
  if (t === 'left' || t === 'top') return 0;
  if (t === 'right' || t === 'bottom') return size;
  if (t === 'center') return size / 2;
  return t.endsWith('%') ? (parseFloat(t) / 100) * size : px(t);
};

function radial(args, a) {
  const parts = splitTop(args);
  let shape = 'ellipse', size = 'farthest-corner', cx = a.w / 2, cy = a.h / 2, lengths = null;
  if (!/^(rgb|#|transparent|[a-z]+\s*$)/.test(parts[0]) || /\b(circle|ellipse|at|closest|farthest)\b/.test(parts[0])) {
    const [shapeSize, at] = parts.shift().split(/\s*\bat\b\s*/);
    for (const t of (shapeSize ?? '').split(/\s+/).filter(Boolean)) {
      if (t === 'circle' || t === 'ellipse') shape = t;
      else if (/^(closest|farthest)-/.test(t)) size = t;
      else (lengths ??= []).push(t);
    }
    if (at) {
      const [x, y = 'center'] = at.trim().split(/\s+/);
      cx = position(x, a.w); cy = position(y, a.h);
    }
  }
  const dxs = [cx, a.w - cx], dys = [cy, a.h - cy];
  let rx, ry;
  if (lengths) { rx = position(lengths[0], a.w); ry = lengths[1] ? position(lengths[1], a.h) : rx; if (shape === 'circle') ry = rx; }
  else {
    const far = size.startsWith('farthest'), pick = far ? Math.max : Math.min;
    const sx = pick(...dxs), sy = pick(...dys);
    if (shape === 'circle') rx = ry = size.endsWith('side') ? pick(sx, sy) : Math.hypot(sx, sy);
    else if (size.endsWith('side')) { rx = sx; ry = sy; }
    else { rx = sx * Math.SQRT2; ry = sy * Math.SQRT2; }
  }
  return { kind: 'radial', cx: a.x + cx, cy: a.y + cy, rx: rx || 0.01, ry: ry || 0.01, stops: parseStops(parts, rx) };
}

const naturalSize = async (d, href) => {
  const img = new d.defaultView.Image();
  img.src = href;
  try { await img.decode(); } catch { return null; }
  return { w: img.naturalWidth, h: img.naturalHeight };
};

// Image size per background-size, CSS 2.1 rules for auto.
function bgSize(v, nat, a) {
  if (v === 'cover' || v === 'contain') {
    const k = (v === 'cover' ? Math.max : Math.min)(a.w / nat.w, a.h / nat.h);
    return { w: nat.w * k, h: nat.h * k };
  }
  const [sw = 'auto', sh = 'auto'] = v.split(/\s+/);
  let w = sw === 'auto' ? null : position(sw, a.w), h = sh === 'auto' ? null : position(sh, a.h);
  if (w === null && h === null) return { w: nat.w, h: nat.h };
  if (w === null) w = (h * nat.w) / nat.h;
  if (h === null) h = (w * nat.h) / nat.w;
  return { w, h };
}

async function backgrounds(d, cs, area, unsupported) {
  const images = splitTop(cs.backgroundImage);
  if (cs.backgroundImage === 'none') return [];
  const list = (v) => splitTop(v);
  const sizes = list(cs.backgroundSize), repeats = list(cs.backgroundRepeat);
  const xs = list(cs.backgroundPositionX), ys = list(cs.backgroundPositionY);
  const out = [];
  for (const [i, img] of images.entries()) {
    const m = img.match(/^([a-z-]+)\((.*)\)$/s);
    if (!m) continue;
    if (m[1] === 'linear-gradient') out.push(linear(m[2], area));
    else if (m[1] === 'radial-gradient') out.push(radial(m[2], area));
    else if (m[1] === 'url') {
      const href = m[2].replace(/^["']|["']$/g, '');
      const nat = await naturalSize(d, href);
      if (!nat) { unsupported.add('background-image (not loaded)'); continue; }
      const s = bgSize(sizes[i % sizes.length], nat, area);
      const px0 = xs[i % xs.length], py0 = ys[i % ys.length];
      const off = (t, free) => (t.endsWith('%') ? (parseFloat(t) / 100) * free : px(t));
      out.push({ kind: 'image', href: local(d, href), x: area.x + off(px0, area.w - s.w), y: area.y + off(py0, area.h - s.h), w: s.w, h: s.h,
        repeat: repeats[i % repeats.length] !== 'no-repeat', area });
    } else unsupported.add(m[1]);
  }
  return out.reverse(); // painted bottom to top
}

// ---------- text ----------

function transformText(s, t) {
  if (t === 'uppercase') return s.toUpperCase();
  if (t === 'lowercase') return s.toLowerCase();
  if (t === 'capitalize') return s.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  return s;
}

// One text shape per rendered line: words grouped by their line box, baseline from a marker.
function textLines(d, n, cs, R) {
  const lines = [];
  const range = d.createRange();
  for (const m of n.textContent.matchAll(/\S+/g)) {
    range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
    const rect = range.getClientRects()[0];
    if (!rect) continue;
    const r = rectOf(d, rect);
    const line = lines.find((l) => Math.abs(l.top - r.top) < 1);
    if (line) line.words.push(m[0]); else lines.push({ top: r.top, left: r.left, words: [m[0]] });
  }
  if (!lines.length) return [];
  const marker = d.createElement('span');
  marker.style.cssText = 'display:inline-block;width:0;height:0;';
  n.after(marker);
  const offset = rectOf(d, marker).top - lines.at(-1).top; // baseline below the line's text top
  marker.remove();
  const deco = cs.textDecorationLine && cs.textDecorationLine !== 'none'
    ? { line: cs.textDecorationLine, color: cs.textDecorationColor, style: cs.textDecorationStyle, thickness: cs.textDecorationThickness } : null;
  return lines.map((l) => ({ type: 'text', x: l.left - R.left, y: l.top + offset - R.top, ascent: offset, text: transformText(l.words.join(' '), cs.textTransform),
    fontFamily: cs.fontFamily, fontSize: px(cs.fontSize), fontWeight: cs.fontWeight, fontStyle: cs.fontStyle,
    fill: cs.color, letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing),
    ...(deco ? { decoration: deco } : {}), ...(cs.textShadow !== 'none' ? { shadows: parseShadows(cs.textShadow) } : {}) }));
}

// Form controls draw their value (or placeholder) natively: a same-styled div in place gives the lines.
function controlText(d, el, cs, R) {
  const tag = el.localName;
  let text = tag === 'select' ? el.selectedOptions[0]?.text ?? '' : el.value;
  let color = cs.color;
  if (!text && el.placeholder) { text = el.placeholder; color = d.defaultView.getComputedStyle(el, '::placeholder').color; }
  if (!text || ['checkbox', 'radio', 'range', 'color', 'file', 'hidden'].includes(el.type)) return [];
  const r = rectOf(d, el);
  const box = d.createElement('div');
  for (const p of ['font', 'letterSpacing', 'textTransform', 'textAlign', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'lineHeight', 'textIndent']) box.style[p] = cs[p];
  Object.assign(box.style, {
    position: 'absolute', left: `${r.left + d.defaultView.scrollX / zoomOf(d)}px`, top: `${r.top + d.defaultView.scrollY / zoomOf(d)}px`, margin: '0',
    width: `${r.width}px`, height: `${r.height}px`, borderStyle: 'solid', borderColor: 'transparent', visibility: 'hidden', overflow: 'hidden',
    whiteSpace: tag === 'textarea' ? 'pre-wrap' : 'pre', display: tag === 'textarea' ? 'block' : 'flex', alignItems: 'center',
    boxSizing: 'border-box',
  });
  if (tag === 'select') box.style.paddingLeft = `${px(cs.paddingLeft) + 4}px`; // the control's own inner offset
  const t = d.createTextNode(text);
  const span = d.createElement('span');
  span.append(t);
  box.append(span);
  d.body.append(box);
  try {
    return textLines(d, t, { ...d.defaultView.getComputedStyle(span), color, textDecorationLine: 'none', textShadow: 'none', textTransform: cs.textTransform, fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, letterSpacing: cs.letterSpacing }, R);
  } finally { box.remove(); }
}

// ---------- pseudo elements ----------
// ::before/::after are not in the DOM: real spans with their computed style stand in while measuring.
const PSEUDO_OFF = 'ek-vec-nopseudo';
function materializePseudo(d, root) {
  const made = [];
  if (!d.getElementById(PSEUDO_OFF)) {
    const st = d.createElement('style');
    st.id = PSEUDO_OFF;
    st.textContent = '[data-ek-nopseudo]::before,[data-ek-nopseudo]::after{content:none!important}';
    d.head.append(st);
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (SKIP.has(el.localName) || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    const spans = [];
    for (const which of ['::before', '::after']) {
      const pcs = d.defaultView.getComputedStyle(el, which);
      if (!pcs.content || pcs.content === 'none' || pcs.content === 'normal') continue;
      const span = d.createElement('span');
      let css = '';
      for (const p of pcs) if (p !== 'content') css += `${p}:${pcs.getPropertyValue(p)};`;
      span.setAttribute('style', css);
      const str = pcs.content.match(/^"(.*)"$/s)?.[1];
      if (str === undefined) span.dataset.ekUnsupported = 'content';
      else span.textContent = str.replace(/\\"/g, '"');
      spans.push([which, span]);
    }
    if (!spans.length) continue;
    for (const [which, span] of spans) (which === '::before' ? el.prepend(span) : el.append(span));
    el.setAttribute('data-ek-nopseudo', '');
    made.push([el, spans.map((s) => s[1])]);
  }
  return () => { for (const [el, spans] of made) { spans.forEach((s) => s.remove()); el.removeAttribute('data-ek-nopseudo'); } };
}

// ---------- walk ----------

// Same-origin URLs are kept as paths, so a shape file does not depend on the server's port.
const local = (d, href) => { const u = new URL(href, d.baseURI); return u.origin === d.location.origin ? u.pathname + u.search : href; };

function svgMarkup(d, el, w, h) {
  const copy = el.cloneNode(true);
  copy.setAttribute('width', String(w));
  copy.setAttribute('height', String(h));
  copy.style.color = d.defaultView.getComputedStyle(el).color; // currentColor keeps its value
  // <use> pointing outside this svg: copy the target in, so the markup stands alone.
  const defs = d.createElementNS('http://www.w3.org/2000/svg', 'defs');
  for (const u of copy.querySelectorAll('use')) {
    const ref = u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? '';
    if (!ref.startsWith('#') || copy.querySelector(ref)) continue;
    const target = d.querySelector(ref);
    if (target) defs.append(target.cloneNode(true));
  }
  if (defs.childNodes.length) copy.prepend(defs);
  return copy.outerHTML;
}

const FIT = (fit, nat, box) => {
  if (!nat.w || !nat.h || fit === 'fill') return { ...box };
  let k = fit === 'cover' ? Math.max(box.w / nat.w, box.h / nat.h) : fit === 'none' ? 1 : Math.min(box.w / nat.w, box.h / nat.h);
  if (fit === 'scale-down') k = Math.min(1, k);
  return { w: nat.w * k, h: nat.h * k };
};

export async function vectorize(d, root) {
  const unsupported = new Set();
  // A layer's source may be hidden by the runtime: measure it as the app draws it.
  const hidden = [root, ...root.querySelectorAll('[data-ek-layer-source]')].filter((e) => e.hasAttribute('data-ek-layer-source'));
  hidden.forEach((e) => { e.style.visibility = ''; });
  const restorePseudo = materializePseudo(d, root);
  const undo = [];
  try {
    if (d.defaultView.getComputedStyle(root).transform !== 'none') unsupported.add('transform (on the layer source)');
    const R = rectOf(d, root);

    async function walk(el, out) {
      if (el.nodeType !== 1 || SKIP.has(el.localName)) return;
      const cs = d.defaultView.getComputedStyle(el);
      if (cs.display === 'none') return;
      if (UNSUPPORTED_TAGS.has(el.localName)) { unsupported.add(el.localName); return; }
      if (el.dataset?.ekUnsupported) unsupported.add(`::before/::after ${el.dataset.ekUnsupported}`);
      for (const [p, ok] of [['filter', 'none'], ['backdropFilter', 'none'], ['mixBlendMode', 'normal'], ['backgroundBlendMode', 'normal'], ['clipPath', 'none'], ['maskImage', 'none']])
        if (cs[p] && cs[p] !== ok) unsupported.add(p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));

      // Element transform: measured untransformed, applied as the group's transform.
      let transform = null;
      if (el !== root && cs.transform !== 'none') {
        const matrix = cs.transform; // the computed style is live: read before switching it off
        const [ox, oy] = cs.transformOrigin.split(' ').map(px);
        const prev = el.style.getPropertyValue('transform'), prio = el.style.getPropertyPriority('transform');
        el.style.setProperty('transform', 'none', 'important');
        undo.push(() => el.style.setProperty('transform', prev, prio));
        const b = rectOf(d, el);
        const m = matrix.match(/matrix\(([^)]*)\)/)?.[1];
        if (m) {
          const x = b.left - R.left + ox, y = b.top - R.top + oy;
          transform = `translate(${x} ${y}) matrix(${m.split(',').map((v) => v.trim()).join(' ')}) translate(${-x} ${-y})`;
        } else unsupported.add('transform (3D)');
      }

      const r = rectOf(d, el);
      const x = r.left - R.left, y = r.top - R.top, w = r.width, h = r.height;
      const opacity = px(cs.opacity);
      const visible = cs.visibility !== 'hidden' && cs.visibility !== 'collapse';
      const group = { type: 'group', children: [] };
      if (opacity < 1) group.opacity = opacity;
      if (transform) group.transform = transform;
      const target = group.opacity !== undefined || group.transform ? group.children : out;

      const radii = radiiOf(cs, w, h);
      const border = sides(cs);
      const bw = [border.top.width, border.right.width, border.bottom.width, border.left.width];
      if (visible && el.localName !== 'svg') {
        const shadows = parseShadows(cs.boxShadow);
        const pad = { x: x + bw[3], y: y + bw[0], w: w - bw[1] - bw[3], h: h - bw[0] - bw[2] };
        const bgs = await backgrounds(d, cs, pad, unsupported);
        const outline = cs.outlineStyle !== 'none' && px(cs.outlineWidth) > 0
          ? { width: px(cs.outlineWidth), style: cs.outlineStyle, color: cs.outlineColor, offset: px(cs.outlineOffset) } : null;
        if (cs.backgroundColor !== TRANSPARENT || bgs.length || bw.some(Boolean) || shadows.length || outline) {
          target.push({ type: 'rect', x, y, w, h, radii, fill: cs.backgroundColor, backgrounds: bgs, border, shadows, outline });
        }
      }

      const content = { x: x + bw[3] + px(cs.paddingLeft), y: y + bw[0] + px(cs.paddingTop) };
      content.w = w - bw[1] - bw[3] - px(cs.paddingLeft) - px(cs.paddingRight);
      content.h = h - bw[0] - bw[2] - px(cs.paddingTop) - px(cs.paddingBottom);
      const contentClip = { ...content, radii: insetRadii(radii, [bw[0] + px(cs.paddingTop), bw[1] + px(cs.paddingRight), bw[2] + px(cs.paddingBottom), bw[3] + px(cs.paddingLeft)]) };

      if (el.localName === 'svg') {
        if (visible) target.push({ type: 'svg', x, y, w, h, markup: svgMarkup(d, el, w, h) });
      } else if (el.localName === 'img' || el.localName === 'canvas') {
        let href = null, nat = { w: content.w, h: content.h };
        if (el.localName === 'img') { href = el.currentSrc || el.src; nat = { w: el.naturalWidth, h: el.naturalHeight }; }
        else { try { href = el.toDataURL(); nat = { w: el.width, h: el.height }; } catch { unsupported.add('canvas (cross-origin)'); } }
        if (visible && href) {
          const s = FIT(el.localName === 'img' ? cs.objectFit : 'fill', nat, content);
          const [ox, oy = '50%'] = cs.objectPosition.split(' ');
          const off = (t, free) => (t.endsWith('%') ? (parseFloat(t) / 100) * free : px(t));
          target.push({ type: 'image', href: local(d, href), x: content.x + off(ox, content.w - s.w), y: content.y + off(oy, content.h - s.h), w: s.w, h: s.h, clip: contentClip });
        }
      } else if (['input', 'textarea', 'select'].includes(el.localName)) {
        if (visible) target.push(...controlText(d, el, cs, R));
      } else {
        // Children, clipped to the padding box when overflow is not visible.
        const clipped = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
        const inner = clipped ? { type: 'group', clip: { x: x + bw[3], y: y + bw[0], w: w - bw[1] - bw[3], h: h - bw[0] - bw[2], radii: insetRadii(radii, bw) }, children: [] } : null;
        const kids = inner ? inner.children : target;
        for (const n of el.childNodes) {
          if (n.nodeType === 3 && n.textContent.trim()) { if (visible) kids.push(...textLines(d, n, cs, R)); }
          else if (n.nodeType === 1) await walk(n, kids);
        }
        if (inner && inner.children.length) target.push(inner);
      }
      if (target === group.children && group.children.length) out.push(group);
    }

    const shapes = [];
    await walk(root, shapes);
    return { width: R.width, height: R.height, shapes, unsupported: [...unsupported] };
  } finally {
    undo.reverse().forEach((f) => f());
    restorePseudo();
    hidden.forEach((e) => { e.style.visibility = 'hidden'; });
  }
}

// ---------- SVG ----------

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
let uid = 0;

function roundedPath(x, y, w, h, r) {
  if (w <= 0 || h <= 0) return '';
  const [tl, tr, br, bl] = r;
  return `M${x + tl[0]} ${y}H${x + w - tr[0]}A${tr[0]} ${tr[1]} 0 0 1 ${x + w} ${y + tr[1]}V${y + h - br[1]}`
    + `A${br[0]} ${br[1]} 0 0 1 ${x + w - br[0]} ${y + h}H${x + bl[0]}A${bl[0]} ${bl[1]} 0 0 1 ${x} ${y + h - bl[1]}`
    + `V${y + tl[1]}A${tl[0]} ${tl[1]} 0 0 1 ${x + tl[0]} ${y}Z`;
}

// Chrome's dash (2w, or 3w under 3px) with the gap stretched so a whole number of periods fits the path.
function dash(style, width, length) {
  if (style !== 'dashed' && style !== 'dotted') return '';
  const on = style === 'dotted' ? 0 : width * (width < 3 ? 3 : 2), off0 = style === 'dotted' ? width * 2 : width * (width < 3 ? 2 : 1);
  const n = Math.max(1, Math.round(length / (on + off0)));
  const off = length / n - on;
  return ` stroke-dasharray="${on} ${off}"${style === 'dotted' ? ' stroke-linecap="round"' : ''}`;
}
const perimeter = (w, h, r) => 2 * (w + h) - r.reduce((s, [a, b]) => s + a + b, 0) + r.reduce((s, [a, b]) => s + (Math.PI * (a + b)) / 4, 0);

function stopsSvg(stops) {
  return stops.map((g) => `<stop offset="${g.offset}" stop-color="${rgbOf(g.color) ? `rgb(${rgbOf(g.color)})` : g.color}" stop-opacity="${alphaOf(g.color)}"/>`).join('');
}

function rectSvg(s, defs) {
  const id = `ek${uid++}`;
  const outer = roundedPath(s.x, s.y, s.w, s.h, s.radii);
  const b = s.border, bw = [b.top.width, b.right.width, b.bottom.width, b.left.width];
  const pad = { x: s.x + bw[3], y: s.y + bw[0], w: s.w - bw[1] - bw[3], h: s.h - bw[0] - bw[2] };
  const padPath = roundedPath(pad.x, pad.y, pad.w, pad.h, insetRadii(s.radii, bw));
  let out = '';
  // Outer shadows, last listed at the bottom.
  for (const [i, sh] of Array.from(s.shadows.entries()).reverse()) {
    if (sh.inset) continue;
    const f = `${id}s${i}`;
    if (sh.blur) defs.push(`<filter id="${f}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${sh.blur / 2}"/></filter>`);
    // Only outside the box, as CSS draws it.
    defs.push(`<clipPath id="${f}c"><path clip-rule="evenodd" d="M-99999 -99999H99999V99999H-99999Z${outer}"/></clipPath>`);
    out += `<g clip-path="url(#${f}c)"><path d="${roundedPath(s.x + sh.x - sh.spread, s.y + sh.y - sh.spread, s.w + 2 * sh.spread, s.h + 2 * sh.spread, growRadii(s.radii, sh.spread))}" fill="${sh.color}"${sh.blur ? ` filter="url(#${f})"` : ''}/></g>`;
  }
  defs.push(`<clipPath id="${id}o"><path d="${outer}"/></clipPath>`);
  let body = '';
  if (s.fill && s.fill !== TRANSPARENT) body += `<path d="${outer}" fill="${s.fill}"/>`;
  for (const [i, bg] of s.backgrounds.entries()) {
    const g = `${id}b${i}`;
    if (bg.kind === 'linear') {
      defs.push(`<linearGradient id="${g}" gradientUnits="userSpaceOnUse" x1="${bg.x1}" y1="${bg.y1}" x2="${bg.x2}" y2="${bg.y2}">${stopsSvg(bg.stops)}</linearGradient>`);
      body += `<path d="${outer}" fill="url(#${g})"/>`;
    } else if (bg.kind === 'radial') {
      defs.push(`<radialGradient id="${g}" gradientUnits="userSpaceOnUse" cx="${bg.cx}" cy="${bg.cy}" r="${bg.rx}" gradientTransform="translate(${bg.cx} ${bg.cy}) scale(1 ${bg.ry / bg.rx}) translate(${-bg.cx} ${-bg.cy})">${stopsSvg(bg.stops)}</radialGradient>`);
      body += `<path d="${outer}" fill="url(#${g})"/>`;
    } else if (bg.kind === 'image') {
      if (bg.repeat) {
        defs.push(`<pattern id="${g}" patternUnits="userSpaceOnUse" x="${bg.x}" y="${bg.y}" width="${bg.w}" height="${bg.h}"><image href="${esc(bg.href)}" width="${bg.w}" height="${bg.h}" preserveAspectRatio="none"/></pattern>`);
        body += `<path d="${outer}" fill="url(#${g})"/>`;
      } else body += `<image href="${esc(bg.href)}" x="${bg.x}" y="${bg.y}" width="${bg.w}" height="${bg.h}" preserveAspectRatio="none"/>`;
    }
  }
  // Inset shadows, inside the padding box.
  for (const [i, sh] of s.shadows.entries()) {
    if (!sh.inset) continue;
    const f = `${id}i${i}`;
    if (sh.blur) defs.push(`<filter id="${f}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${sh.blur / 2}"/></filter>`);
    defs.push(`<clipPath id="${f}c"><path d="${padPath}"/></clipPath>`);
    const hole = roundedPath(pad.x + sh.x + sh.spread, pad.y + sh.y + sh.spread, pad.w - 2 * sh.spread, pad.h - 2 * sh.spread, growRadii(insetRadii(s.radii, bw), -sh.spread));
    body += `<g clip-path="url(#${f}c)"><path fill-rule="evenodd" d="M${pad.x - 9999} ${pad.y - 9999}H${pad.x + 9999}V${pad.y + 9999}H${pad.x - 9999}Z${hole}" fill="${sh.color}"${sh.blur ? ` filter="url(#${f})"` : ''}/></g>`;
  }
  // Borders: one stroke when all sides match, else each side's trapezoid inside the ring.
  const all = [b.top, b.right, b.bottom, b.left];
  if (all.some((x) => x.width)) {
    const same = all.every((x) => x.width === b.top.width && x.style === b.top.style && x.color === b.top.color);
    if (same && b.top.style !== 'solid') {
      const wdt = b.top.width;
      const rr = insetRadii(s.radii, [wdt / 2, wdt / 2, wdt / 2, wdt / 2]);
      body += `<path d="${roundedPath(s.x + wdt / 2, s.y + wdt / 2, s.w - wdt, s.h - wdt, rr)}" fill="none" stroke="${b.top.color}" stroke-width="${wdt}"${dash(b.top.style, wdt, perimeter(s.w - wdt, s.h - wdt, rr))}/>`;
    } else {
      defs.push(`<clipPath id="${id}r"><path clip-rule="evenodd" d="${outer}${padPath}"/></clipPath>`);
      const [t, r, bo, l] = bw, X = s.x, Y = s.y, W = s.w, H = s.h;
      const poly = {
        top: [[X, Y], [X + W, Y], [X + W - r, Y + t], [X + l, Y + t]],
        right: [[X + W, Y], [X + W, Y + H], [X + W - r, Y + H - bo], [X + W - r, Y + t]],
        bottom: [[X, Y + H], [X + W, Y + H], [X + W - r, Y + H - bo], [X + l, Y + H - bo]],
        left: [[X, Y], [X, Y + H], [X + l, Y + H - bo], [X + l, Y + t]],
      };
      body += `<g clip-path="url(#${id}r)">${Object.entries(poly).filter(([k]) => b[k].width).map(([k, p]) => `<polygon points="${p.map((q) => q.join(',')).join(' ')}" fill="${b[k].color}"/>`).join('')}</g>`;
    }
  }
  out += `<g clip-path="url(#${id}o)">${body}</g>`;
  if (s.outline) {
    const o = s.outline, g = o.offset + o.width / 2;
    const rr = growRadii(s.radii, g);
    out += `<path d="${roundedPath(s.x - g, s.y - g, s.w + 2 * g, s.h + 2 * g, rr)}" fill="none" stroke="${o.color}" stroke-width="${o.width}"${dash(o.style, o.width, perimeter(s.w + 2 * g, s.h + 2 * g, rr))}/>`;
  }
  return out;
}

function textSvg(s, defs) {
  // A text shadow also shadows the decoration, in the shadow's color.
  const deco = (color) => (s.decoration ? ` style="text-decoration:${s.decoration.line} ${s.decoration.style ?? 'solid'} ${color}${s.decoration.thickness && s.decoration.thickness !== 'auto' ? ` ${s.decoration.thickness}` : ''}"` : '');
  const one = (x, y, fill, filter = '', decoColor = s.decoration?.color) => `<text x="${x}" y="${y}" font-family="${esc(s.fontFamily)}" font-size="${s.fontSize}" font-weight="${s.fontWeight}" font-style="${s.fontStyle ?? 'normal'}" fill="${fill}" letter-spacing="${s.letterSpacing}" xml:space="preserve"${deco(decoColor)}${filter}>${esc(s.text)}</text>`;
  // SVG draws decorations with other metrics than HTML: decorated text is drawn as HTML in place.
  if (s.decoration) {
    const shadow = s.shadows?.length ? `text-shadow:${s.shadows.map((x) => `${x.x}px ${x.y}px ${x.blur}px ${x.color}`).join(',')};` : '';
    const top = s.y - (s.ascent ?? s.fontSize * 0.9);
    return `<foreignObject x="${s.x}" y="${top}" width="${s.text.length * s.fontSize * 2}" height="${s.fontSize * 3}" overflow="visible">`
      + `<div xmlns="http://www.w3.org/1999/xhtml" style="margin:0;white-space:pre;line-height:normal;font-family:${esc(s.fontFamily)};font-size:${s.fontSize}px;font-weight:${s.fontWeight};font-style:${s.fontStyle ?? 'normal'};`
      + `letter-spacing:${s.letterSpacing}px;color:${s.fill};text-decoration:${s.decoration.line} ${s.decoration.style ?? 'solid'} ${s.decoration.color};${s.decoration.thickness && s.decoration.thickness !== 'auto' ? `text-decoration-thickness:${s.decoration.thickness};` : ''}${shadow}">${esc(s.text)}</div></foreignObject>`;
  }
  let out = '';
  for (const sh of [...(s.shadows ?? [])].reverse()) {
    let filter = '';
    if (sh.blur) { const f = `ek${uid++}`; defs.push(`<filter id="${f}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${sh.blur / 2}"/></filter>`); filter = ` filter="url(#${f})"`; }
    out += one(s.x + sh.x, s.y + sh.y, sh.color, filter, sh.color).replace('<text ', '<text data-ek-shadow="" ');
  }
  return out + one(s.x, s.y, s.fill);
}

function shapeSvg(s, defs) {
  if (s.type === 'rect') return rectSvg(s, defs);
  if (s.type === 'text') return textSvg(s, defs);
  if (s.type === 'image') {
    const id = `ek${uid++}`;
    if (s.clip) defs.push(`<clipPath id="${id}"><path d="${roundedPath(s.clip.x, s.clip.y, s.clip.w, s.clip.h, s.clip.radii)}"/></clipPath>`);
    return `<image href="${esc(s.href)}" x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" preserveAspectRatio="none"${s.clip ? ` clip-path="url(#${id})"` : ''}/>`;
  }
  if (s.type === 'group') {
    let attrs = '';
    if (s.opacity !== undefined) attrs += ` opacity="${s.opacity}"`;
    if (s.transform) attrs += ` transform="${s.transform}"`;
    if (s.clip) { const id = `ek${uid++}`; defs.push(`<clipPath id="${id}"><path d="${roundedPath(s.clip.x, s.clip.y, s.clip.w, s.clip.h, s.clip.radii)}"/></clipPath>`); attrs += ` clip-path="url(#${id})"`; }
    return `<g${attrs}>${s.children.map((c) => shapeSvg(c, defs)).join('')}</g>`;
  }
  return s.markup.replace('<svg', `<svg x="${s.x}" y="${s.y}"`);
}

export function toSVG(doc, pad) {
  const defs = [];
  const body = doc.shapes.map((s) => shapeSvg(s, defs)).join('');
  const w = doc.width + 2 * pad, h = doc.height + 2 * pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${-pad} ${-pad} ${w} ${h}" overflow="visible"><defs>${defs.join('')}</defs>${body}</svg>`;
}
