// routes/<route>/steps.json (ekorin.steps/1): the route as actions and expectations, run in a page.
// target: "testid=<id>" (data-testid) or a CSS selector. Expectations poll until they hold or time out.
export interface Step {
  id: string;
  do?: 'goto' | 'click' | 'fill' | 'check' | 'select' | 'reload' | 'scroll';
  expect?: 'text' | 'contains' | 'visible' | 'count' | 'url';
  target?: string;
  value?: string;
}
export interface Steps { format: string; steps: Step[] }

const ACTIONS = new Set(['goto', 'click', 'fill', 'check', 'select', 'reload', 'scroll']);
const EXPECTS = new Set(['text', 'contains', 'visible', 'count', 'url']);
const NO_TARGET = new Set(['goto', 'reload', 'url']);
const NEEDS_VALUE = new Set(['goto', 'fill', 'select', 'text', 'contains', 'count', 'url']);

export function validateSteps(s: Steps): string[] {
  const errors: string[] = [];
  if (s.format !== 'ekorin.steps/1') errors.push(`unknown format ${s.format}, expected ekorin.steps/1`);
  const ids = new Set<string>();
  for (const step of s.steps ?? []) {
    if (!step.id || ids.has(step.id)) errors.push(`duplicate or missing step id "${step.id}"`);
    ids.add(step.id);
    const kind = step.do ?? step.expect;
    if (!!step.do === !!step.expect) { errors.push(`${step.id}: give exactly one of do or expect`); continue; }
    if (!(step.do ? ACTIONS : EXPECTS).has(kind!)) { errors.push(`${step.id}: unknown action ${kind}`); continue; }
    if (!NO_TARGET.has(kind!) && !step.target) errors.push(`${step.id}: ${kind} needs a target`);
    if (NEEDS_VALUE.has(kind!) && step.value === undefined) errors.push(`${step.id}: ${kind} needs a value`);
  }
  return errors;
}

// Structural types: only what the runner uses from Playwright's Page and Locator.
interface LocatorLike {
  click(o?: object): Promise<void>; fill(v: string): Promise<void>; check(): Promise<void>;
  selectOption(v: string): Promise<unknown>; innerText(o?: object): Promise<string>; scrollIntoViewIfNeeded(): Promise<void>;
  isVisible(): Promise<boolean>; count(): Promise<number>; first(): LocatorLike;
}
export interface PageLike {
  goto(url: string): Promise<unknown>; reload(): Promise<unknown>; url(): string;
  getByTestId(id: string): LocatorLike; locator(sel: string): LocatorLike;
}

const TIMEOUT = 5000;
const at = (page: PageLike, target: string) =>
  target.startsWith('testid=') ? page.getByTestId(target.slice(7)) : page.locator(target);

async function poll(check: () => Promise<[boolean, string]>): Promise<void> {
  const end = Date.now() + TIMEOUT;
  let last = '';
  for (;;) {
    try { const [ok, seen] = await check(); if (ok) return; last = seen; } catch (e) { last = (e as Error).message.split('\n')[0]; }
    if (Date.now() > end) throw new Error(last);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function runStep(page: PageLike, step: Step, baseUrl: string): Promise<void> {
  const loc = step.target ? at(page, step.target) : null;
  const v = step.value ?? '';
  switch (step.do) {
    case 'goto': await page.goto(new URL(v, baseUrl).href); return;
    case 'reload': await page.reload(); return;
    case 'click': await loc!.first().click({ timeout: TIMEOUT }); return;
    case 'fill': await loc!.first().fill(v); return;
    case 'check': await loc!.first().check(); return;
    case 'select': await loc!.first().selectOption(v); return;
    // Brings a part of the page into view without changing it: in the film, a beat for the camera.
    case 'scroll': await loc!.first().scrollIntoViewIfNeeded(); return;
  }
  switch (step.expect) {
    case 'text': return poll(async () => { const t = (await loc!.first().innerText({ timeout: 500 })).trim(); return [t === v, `expected text "${v}", saw "${t}"`]; });
    case 'contains': return poll(async () => { const t = await loc!.first().innerText({ timeout: 500 }); return [t.includes(v), `expected text containing "${v}", saw "${t.trim()}"`]; });
    case 'visible': return poll(async () => [await loc!.first().isVisible(), `expected ${step.target} to be visible`]);
    case 'count': return poll(async () => { const n = await loc!.count(); return [n === Number(v), `expected ${v} matches of ${step.target}, saw ${n}`]; });
    case 'url': return poll(async () => [new RegExp(v).test(page.url()), `expected url matching ${v}, saw ${page.url()}`]);
  }
}
