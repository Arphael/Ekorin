// Free scenes (doc 02 §3b): the composition's own HTML in composition/scenes/<id>.html, shown on the
// whole stage. The runtime pauses every CSS/WAAPI animation and sets it to the scene's local time, so
// a scene is a pure function of t. Rules: self-contained (no scripts, iframes or external URLs; images
// from /__ekorin/assets/), and any text marked data-claim says what the product does, so it needs
// data-evidence with a workspace file that exists (as important captions do).

export type Template = 'intro' | 'text' | 'outro';
export const TEMPLATES: Template[] = ['intro', 'text', 'outro'];
export const SCENE_ID = /^[a-z0-9][a-z0-9-]*$/;

export const sceneFile = (id: string) => `composition/scenes/${id}.html`;

/** Ekorin's own font, the only thing outside assets/ that a scene may load. */
const SCENE_FONTS = '/__ekorin/runtime/fonts.css';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface TemplateVars { title?: string; body?: string; cta?: string; logo?: string; colors?: string[];
  /** Shares of the frame (0-1) kept empty on each side: outside the safe area. */
  inset?: { top: number; right: number; bottom: number; left: number } }

/** A new scene from a template, filled from the brief. Edited by hand or by the agent afterwards. */
export function sceneFromTemplate(name: Template, v: TemplateVars): string {
  const [bg, fg] = [v.colors?.[0] ?? '#0d1117', v.colors?.[1] ?? '#ffffff'];
  const pc = (n: number) => Math.round(n * 1e4) / 100, i = v.inset;
  const padding = i ? `${pc(i.top)}vh ${pc(i.right)}vw ${pc(i.bottom)}vh ${pc(i.left)}vw` : '0 10vw';
  const logo = v.logo ? `<img class="logo" src="/__ekorin/assets/${esc(v.logo.replace(/^assets\//, ''))}" alt="">` : '';
  const body = {
    intro: `${logo}\n  <h1 data-text="title">${esc(v.title ?? 'Title')}</h1>`,
    // The body of a text scene usually explains the product: it is a claim until evidence is added.
    text: `<h2 data-text="title">${esc(v.title ?? 'Title')}</h2>\n  <p data-text="body" data-claim data-evidence="">${esc(v.body ?? 'What the product does')}</p>`,
    outro: `${logo}\n  <h2 data-text="title">${esc(v.title ?? 'Title')}</h2>\n  <p class="cta" data-text="cta">${esc(v.cta ?? 'Try it today')}</p>`,
  }[name];
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<!-- Ekorin free scene (${name}). Units: vw/vh/vmin are the stage. Animations run on the scene's time. -->
<link rel="stylesheet" href="${SCENE_FONTS}">
<style>
  html, body { margin: 0; width: 100vw; height: 100vh; overflow: hidden; }
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4vmin;
    background: ${bg}; color: ${fg}; font-family: 'Ekorin Inter', sans-serif; text-align: center; padding: ${padding}; box-sizing: border-box; }
  h1 { font-size: 9vmin; margin: 0; }
  h2 { font-size: 7vmin; margin: 0; }
  p { font-size: 5vmin; margin: 0; line-height: 1.3; }
  .logo { width: 22vmin; height: auto; }
  .cta { padding: 2vmin 5vmin; border-radius: 99px; background: ${fg}; color: ${bg}; font-weight: 700; }
  body > * { animation: enter 0.6s cubic-bezier(0.22, 1, 0.36, 1) both; }
  body > :nth-child(2) { animation-delay: 0.25s; }
  body > :nth-child(3) { animation-delay: 0.5s; }
  @keyframes enter { from { opacity: 0; transform: translateY(4vmin); } }
</style>
</head>
<body>
  ${body}
</body>
</html>
`;
}

const NAMED: Record<string, string> = { colon: ':', sol: '/', bsol: '\\', tab: '', newline: '', period: '.', amp: '&' };
/** An address as the browser reads it: entities decoded, line breaks and tabs dropped, \ as /. */
const address = (s: string) => s
  .replace(/&#x([0-9a-f]+);?|&#(\d+);?|&(\w+);/gi, (all, hex, dec, name) => (name ? NAMED[name.toLowerCase()] ?? all : String.fromCodePoint(Math.min(hex ? parseInt(hex, 16) : Number(dec), 0x10ffff))))
  .replace(/[\t\n\r]/g, '').replace(/\\/g, '/').trim();

/** Every address a scene names, in attributes (quoted or not) and in CSS. */
function addresses(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/\b(src|href|srcset|poster|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    const v = m[2] ?? m[3] ?? m[4];
    out.push(...(m[1].toLowerCase() === 'srcset' ? v.split(/,\s+/).map((c) => c.trim().split(/\s+/)[0]) : [v]));
  }
  for (const m of html.matchAll(/url\(\s*["']?([^"')]*)/gi)) out.push(m[1]);
  for (const m of html.matchAll(/image-set\(([^;}]*)/gi)) for (const s of m[1].matchAll(/["']([^"']*)["']/g)) if (!s[1].startsWith('image/')) out.push(s[1]);
  return out.map(address);
}

/** Problems of a free scene; `exists` answers for workspace paths. */
export function validateScene(id: string, html: string, exists: (path: string) => boolean): string[] {
  const errors: string[] = [];
  const err = (s: string) => errors.push(`${sceneFile(id)}: ${s}`);
  if (/<(script|iframe|frame|object|embed)\b/i.test(html)) err('no scripts, iframes, objects or embeds (a free scene may not show product UI)');
  if (/\bon[a-z]+\s*=/i.test(html)) err('no inline event handlers');
  if (/@import\b/i.test(html)) err('no @import: write the styles in the scene');
  if (/\bhttp-equiv\b/i.test(html)) err('no http-equiv (a scene does not navigate)');
  for (const ref of addresses(html)) {
    if (!ref || ref.startsWith('#') || ref.startsWith('data:') || ref === SCENE_FONTS) continue;
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(ref) || (ref.startsWith('/') && !ref.startsWith('/__ekorin/assets/'))) err(`${ref}: only /__ekorin/assets/ files or data: URLs`);
    else if (ref.startsWith('/__ekorin/assets/') && (ref.includes('..') || !exists(`assets/${decodeURIComponent(ref.slice(17))}`))) err(`${ref} does not exist in assets/`);
  }
  for (const m of html.matchAll(/<[a-z][^>]*\bdata-claim\b[^>]*>/gi)) {
    const ev = m[0].match(/\bdata-evidence\s*=\s*["']([^"']*)["']/i)?.[1] ?? '';
    const name = m[0].match(/\bdata-text\s*=\s*["']([^"']*)["']/i)?.[1] ?? m[0].slice(0, 40);
    if (!ev) err(`${name} claims functionality and has no data-evidence`);
    else if (ev.includes('..') || !exists(ev)) err(`${name}: evidence ${ev} does not exist`);
  }
  return errors;
}

/** Selectors of the named texts of a scene, inspected by the checks. */
export const sceneTexts = (html: string) =>
  [...new Set([...html.matchAll(/\bdata-text\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]))].map((n) => `[data-text="${n}"]`);
