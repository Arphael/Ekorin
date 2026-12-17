// Ekorin virtual clock (doc 02 §4). Classic script injected first into every projection page.
// From the prototype; seeks come from the composition runtime instead of postMessage.
(function () {
  'use strict';
  if (window.__ek) return;

  const real = {
    Date: window.Date,
    MessageChannel: window.MessageChannel,
  };
  const ORIGIN = real.Date.UTC(2026, 0, 15, 10, 0, 0);

  let vt = 0; // virtual time in ms
  let seq = 0;
  const timers = new Map();
  const rafs = new Map();
  let rafSeq = 0;

  // Real macrotask yield, used only by the clock itself.
  const yieldChannel = new real.MessageChannel();
  const yieldQueue = [];
  yieldChannel.port1.onmessage = () => yieldQueue.shift()();
  const realYield = () => new Promise((r) => { yieldQueue.push(r); yieldChannel.port2.postMessage(0); });

  function schedule(fn, delay, args, repeat) {
    const d = Math.max(0, Number(delay) || 0);
    const id = ++seq;
    timers.set(id, { id, at: vt + d, fn, args, every: repeat ? Math.max(1, d) : 0, order: id });
    return id;
  }
  window.setTimeout = (fn, d, ...a) => schedule(fn, d, a, false);
  window.setInterval = (fn, d, ...a) => schedule(fn, d, a, true);
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (cb) => { const id = ++rafSeq; rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = (id) => { rafs.delete(id); };
  performance.now = () => vt;

  class VDate extends real.Date {
    constructor(...a) { if (a.length === 0) super(ORIGIN + vt); else super(...a); }
    static now() { return ORIGIN + vt; }
  }
  window.Date = VDate;

  // Seeded PRNG (mulberry32).
  let s = 0x2f6e2b1;
  Math.random = function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  crypto.getRandomValues = (arr) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return arr;
  };
  crypto.randomUUID = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };

  // MessageChannel on the virtual queue (React's scheduler uses it).
  function makePort() {
    const port = {
      onmessage: null, _other: null,
      postMessage(data) {
        const other = this._other;
        schedule(() => { if (other.onmessage) other.onmessage({ data }); }, 0, [], false);
      },
      addEventListener(type, fn) { if (type === 'message') this.onmessage = fn; },
      removeEventListener() {}, start() {}, close() {},
    };
    return port;
  }
  window.MessageChannel = class {
    constructor() {
      this.port1 = makePort(); this.port2 = makePort();
      this.port1._other = this.port2; this.port2._other = this.port1;
    }
  };

  // Animations: pin every animation to virtual time, counted from when it first appeared.
  const births = new WeakMap();
  function sweep() {
    for (const a of document.getAnimations()) {
      if (!births.has(a)) births.set(a, vt);
      a.pause();
      a.currentTime = vt - births.get(a);
    }
  }

  // Sweep on every DOM change so new CSS animations/transitions are pinned at birth,
  // before any real time can pass (getAnimations() forces the style update that creates them).
  let mutated = false;
  new MutationObserver(() => { mutated = true; sweep(); })
    .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

  function nextDue(limit) {
    let next = null;
    for (const t of timers.values()) {
      if (t.at <= limit && (!next || t.at < next.at || (t.at === next.at && t.order < next.order))) next = t;
    }
    return next;
  }

  async function runTimers(limit) {
    for (;;) {
      const t = nextDue(limit);
      if (!t) return;
      vt = Math.max(vt, t.at);
      sweep(); // animations reach vt before the callback changes styles (transitions start from the right value)
      if (t.every) { t.at += t.every; t.order = ++seq; } else timers.delete(t.id);
      try { typeof t.fn === 'function' ? t.fn(...t.args) : (0, eval)(String(t.fn)); }
      catch (e) { console.error(e); }
      await realYield(); // lets framework microtasks flush at this virtual instant
      sweep();
    }
  }

  async function advanceTo(target) {
    if (target < vt) throw new Error(`backward seek ${target} < ${vt}; reload first`);
    await runTimers(target);
    vt = target;
    sweep();
    const cbs = [...rafs.values()]; rafs.clear();
    for (const cb of cbs) { try { cb(vt); } catch (e) { console.error(e); } }
    await realYield();
    await runTimers(vt);
    sweep();
  }

  // Images inserted while the page settles (a drawer opened by the last action) are decoded on every
  // pass; otherwise a capture could see an image loaded in one render and not in another.
  const decodeImages = () => Promise.all([...document.images].map((i) => i.decode().catch(() => {})));

  async function ready() {
    let quiet = 0;
    for (let n = 0; quiet < 2 && n < 50; n++) {
      mutated = false;
      const pending = window.__ekPending; // fetch shim: responses whose body is still being read
      const network = !!(pending && pending.size);
      if (network) await Promise.all([...pending]);
      await decodeImages();
      void document.documentElement.offsetHeight; // layout starts pending font loads
      const fontsBusy = document.fonts.status === 'loading';
      await document.fonts.ready;
      await realYield();
      await runTimers(vt);
      quiet = mutated || fontsBusy || network ? 0 : quiet + 1;
    }
    sweep();
  }

  // The text caret blinks on real time, outside any animation the clock can pin: hide it.
  const noCaret = document.createElement('style');
  noCaret.textContent = '*, *::before, *::after { caret-color: transparent !important; }';
  (document.head || document.documentElement).appendChild(noCaret);

  let markLoaded;
  const loaded = new Promise((r) => { markLoaded = r; });
  window.addEventListener('load', () => markLoaded());

  // Driven directly by the composition runtime (same origin): advanceTo(ms) then ready().
  window.__ek = { advanceTo: (ms) => advanceTo(Math.round(ms * 1000) / 1000), ready, loaded, now: () => vt };
})();
