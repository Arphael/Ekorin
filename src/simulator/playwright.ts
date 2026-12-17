// Playwright adapter (doc 04 §5): answers API requests of a page from the simulator.
import type { createSimulator } from './simulator.ts';

type Simulator = ReturnType<typeof createSimulator>;

// Structural types, so this module does not depend on a Playwright install.
interface RouteLike {
  request(): { method(): string; url(): string; postData(): string | null };
  fulfill(r: { status: number; contentType?: string; body?: string }): Promise<void>;
  fallback(): Promise<void>;
}
interface PageLike { route(url: string, handler: (route: RouteLike) => Promise<void>): Promise<void> }

export async function attachSimulator(page: PageLike, sim: Simulator): Promise<void> {
  await page.route('**/*', async (route) => {
    const req = route.request();
    const raw = req.postData();
    let body: unknown;
    try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
    const res = sim.handle({ method: req.method(), url: req.url(), body });
    if (res.passthrough) return route.fallback();
    if (res.delayMs) await new Promise((r) => setTimeout(r, res.delayMs));
    await route.fulfill({
      status: res.status,
      contentType: 'application/json',
      body: res.body === undefined ? '' : JSON.stringify(res.body),
    });
  });
}
