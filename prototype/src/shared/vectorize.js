// DOM element -> tree of editable shapes (rect, text, image, svg) -> SVG.
const px = (v) => parseFloat(v) || 0;
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

// Under CSS zoom on <html>, client rects come in zoomed px; layout CSS px = rect / zoom.
const zoomOf = () => parseFloat(document.documentElement.style.zoom) || 1;
function rectOf(target) {
  const z = zoomOf();
  const r = target.getBoundingClientRect ? target.getBoundingClientRect() : target;
  return { left: r.left / z, top: r.top / z, width: r.width / z, height: r.height / z };
}

function parseShadow(v) {
  if (!v || v === 'none') return null;
  const m = v.match(/(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/);
  return m ? { color: m[1], dx: +m[2], dy: +m[3], blur: +m[4] } : null;
}

// Splits on commas that are not inside parentheses.
function splitTop(v) {
  const out = []; let depth = 0, cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const SIDES = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
// Computed background-image -> { angle, stops: [{ color, offset 0..1 }] } for a single linear-gradient.
function parseGradient(v) {
  const m = v && v.match(/^linear-gradient\((.*)\)$/);
  if (!m) return null;
  const parts = splitTop(m[1]);
  let angle = 180;
  if (/^-?[\d.]+deg$/.test(parts[0])) angle = parseFloat(parts.shift());
  else if (parts[0] in SIDES) angle = SIDES[parts.shift()];
  const stops = parts.map((p) => {
    const sm = p.match(/^(.*?)\s+(-?[\d.]+)%$/);
    return sm ? { color: sm[1], offset: +sm[2] / 100 } : { color: p, offset: null };
  });
  if (stops[0].offset === null) stops[0].offset = 0;
  if (stops.at(-1).offset === null) stops.at(-1).offset = 1;
  for (let i = 1; i < stops.length - 1; i++) {
    if (stops[i].offset !== null) continue;
    let j = i; while (stops[j].offset === null) j++;
    const a = stops[i - 1].offset, b = stops[j].offset;
    for (let k = i; k < j; k++) stops[k].offset = a + ((b - a) * (k - i + 1)) / (j - i + 1);
  }
  return { angle, stops };
}

// One text shape per rendered line: words grouped by their line box, baseline from a marker.
function textLines(n, cs, R) {
  const lines = [];
  const range = document.createRange();
  for (const m of n.textContent.matchAll(/\S+/g)) {
    range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
    const r = rectOf(range.getClientRects()[0]);
    const line = lines.find((l) => Math.abs(l.top - r.top) < 1);
    if (line) line.words.push(m[0]); else lines.push({ top: r.top, left: r.left, words: [m[0]] });
  }
  const marker = document.createElement('span');
  marker.style.cssText = 'display:inline-block;width:0;height:0;';
  n.after(marker);
  const offset = rectOf(marker).top - lines.at(-1).top; // baseline below the line's text top
  marker.remove();
  return lines.map((l) => ({ type: 'text', x: l.left - R.left, y: l.top + offset - R.top, text: l.words.join(' '),
    fontFamily: cs.fontFamily, fontSize: px(cs.fontSize), fontWeight: cs.fontWeight,
    fill: cs.color, letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing) }));
}

const FIT = { cover: 'xMidYMid slice', contain: 'xMidYMid meet', fill: 'none' };

export function vectorize(selector) {
  const root = document.querySelector(selector);
  const R = rectOf(root);
  const shapes = [];

  function walk(el) {
    const cs = getComputedStyle(el);
    const r = rectOf(el);
    const x = r.left - R.left, y = r.top - R.top;
    if (el instanceof SVGSVGElement) {
      shapes.push({ type: 'svg', x, y, w: r.width, h: r.height, markup: el.outerHTML });
      return;
    }
    const rx = px(cs.borderTopLeftRadius);
    if (el instanceof HTMLImageElement) {
      shapes.push({ type: 'image', x, y, w: r.width, h: r.height, rx, href: el.currentSrc || el.src,
        fit: FIT[cs.objectFit] || 'none' });
      return;
    }
    const bw = px(cs.borderTopWidth);
    const shadow = parseShadow(cs.boxShadow);
    const gradient = parseGradient(cs.backgroundImage);
    if (cs.backgroundColor !== TRANSPARENT || gradient || bw > 0 || shadow) {
      shapes.push({ type: 'rect', x, y, w: r.width, h: r.height, rx,
        fill: cs.backgroundColor, gradient, stroke: bw ? cs.borderTopColor : null, strokeWidth: bw, shadow });
    }
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE && n.textContent.trim()) {
        shapes.push(...textLines(n, cs, R));
      } else if (n.nodeType === Node.ELEMENT_NODE) {
        walk(n);
      }
    }
  }
  walk(root);
  return { width: R.width, height: R.height, shapes };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function toSVG(doc, pad) {
  const defs = [];
  const body = doc.shapes.map((s, i) => {
    if (s.type === 'rect') {
      let filter = '';
      if (s.shadow) {
        defs.push(`<filter id="sh${i}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${s.shadow.dx}" dy="${s.shadow.dy}" stdDeviation="${s.shadow.blur / 2}" flood-color="${s.shadow.color}"/></filter>`);
        filter = ` filter="url(#sh${i})"`;
      }
      const inset = s.stroke ? s.strokeWidth / 2 : 0;
      const stroke = s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.strokeWidth}"` : '';
      const rect = (fill, extra) => `<rect x="${s.x + inset}" y="${s.y + inset}" width="${s.w - 2 * inset}" height="${s.h - 2 * inset}" rx="${Math.max(0, Math.min(s.rx, s.w / 2, s.h / 2) - inset)}" fill="${fill}"${extra}/>`;
      if (!s.gradient) return rect(s.fill, stroke + filter);
      // Background color (if any) under the gradient; the shadow goes on the first painted rect.
      let out = '';
      if (s.fill !== TRANSPARENT) { out = rect(s.fill, filter); filter = ''; }
      // CSS gradient line: through the box center, length |w sin a| + |h cos a|.
      const a = (s.gradient.angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a);
      const half = (Math.abs(s.w * dx) + Math.abs(s.h * dy)) / 2, cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      const stops = s.gradient.stops.map((g) => `<stop offset="${g.offset}" stop-color="${g.color}"/>`).join('');
      defs.push(`<linearGradient id="g${i}" gradientUnits="userSpaceOnUse" x1="${cx - dx * half}" y1="${cy - dy * half}" x2="${cx + dx * half}" y2="${cy + dy * half}">${stops}</linearGradient>`);
      out += rect(`url(#g${i})`, stroke + filter);
      return out;
    }
    if (s.type === 'image') {
      defs.push(`<clipPath id="c${i}"><rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${Math.min(s.rx, s.w / 2, s.h / 2)}"/></clipPath>`);
      return `<image href="${esc(s.href)}" x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" preserveAspectRatio="${s.fit}" clip-path="url(#c${i})"/>`;
    }
    if (s.type === 'text') {
      return `<text x="${s.x}" y="${s.y}" font-family="${esc(s.fontFamily)}" font-size="${s.fontSize}" font-weight="${s.fontWeight}" fill="${s.fill}" letter-spacing="${s.letterSpacing}" xml:space="preserve">${esc(s.text)}</text>`;
    }
    return s.markup.replace('<svg', `<svg x="${s.x}" y="${s.y}"`);
  }).join('');
  const w = doc.width + 2 * pad, h = doc.height + 2 * pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${-pad} ${-pad} ${w} ${h}"><defs>${defs.join('')}</defs>${body}</svg>`;
}

// Hides the live element and draws its shapes in the same place; resolves once images have loaded.
export async function showShapes(selector, pad = 40) {
  const root = document.querySelector(selector);
  const doc = vectorize(selector);
  const r = rectOf(root);
  const layer = document.createElement('div');
  layer.id = 'ek-shape-layer';
  layer.style.cssText = `position:absolute;left:${r.left + scrollX - pad}px;top:${r.top + scrollY - pad}px;pointer-events:none;`;
  layer.innerHTML = toSVG(doc, pad);
  document.body.appendChild(layer);
  root.style.visibility = 'hidden';
  await Promise.all([...layer.querySelectorAll('image')].map((im) => new Promise((r) => {
    im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true });
  })));
  return doc;
}
