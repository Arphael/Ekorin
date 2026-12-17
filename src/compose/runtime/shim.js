// Ekorin fetch shim (doc 04 §1). Classic script injected after clock.js into every projection page.
// Inside the composition, API requests are answered by the composition's simulator (parent window),
// so state survives reloads of the projection and nothing reaches the network.
(function () {
  'use strict';
  const realFetch = window.fetch.bind(window);
  const simulator = () => (window.parent !== window ? window.parent.__ekorinSim : null);

  // Reading a body resolves in real time, not virtual time. clock.js ready() waits for every promise
  // in this set, so data always lands at the same virtual instant (deterministic frames).
  const pending = (window.__ekPending = new Set());
  const track = (p) => { pending.add(p); const done = () => pending.delete(p); p.then(done, done); return p; };
  const BODY = ['json', 'text', 'arrayBuffer', 'blob', 'formData'];

  window.fetch = (input, init) => track(simulated(input, init || {}));

  async function simulated(input, init) {
    const sim = simulator();
    if (!sim) return realFetch(input, init);
    const req = input instanceof Request ? input : null;
    const url = req ? req.url : String(input);
    const method = (init.method || (req && req.method) || 'GET').toUpperCase();
    let raw = init.body !== undefined ? init.body : req ? await req.clone().text() : undefined;
    let body;
    if (typeof raw === 'string' && raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
    const r = sim.handle({ method, url, body });
    if (r.passthrough) return realFetch(input, init);
    const payload = r.body === undefined || r.status === 204 ? null : JSON.stringify(r.body);
    const res = new Response(payload, { status: r.status, headers: { 'content-type': 'application/json' } });
    for (const m of BODY) { const read = res[m].bind(res); res[m] = () => track(read()); }
    return res;
  }
})();
