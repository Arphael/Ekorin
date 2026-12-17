// Composition runtime: camera + seek(t) fan-out to projection iframes.
const params = new URLSearchParams(location.search);
const MODE = params.get('mode') || 'message'; // message | direct
const CAM = params.get('cam') || 'transform'; // transform | zoom

const W = 1080, H = 1920, PW = 432, PH = 768, BASE = W / PW; // 2.5
const proj = document.getElementById('proj');
const frames = [...proj.querySelectorAll('iframe')];
// Each projection slot holds two iframes: the active one and a standby already loaded at t=0.
// A backward seek swaps them and reloads the old one in the background (no reload on the critical path).
const slots = [...proj.querySelectorAll('.slot')].map((el) => {
  const [active, standby] = el.querySelectorAll('iframe');
  return { active, standby, standbyReady: null };
});
const SIZE = [432, 384];

// Camera keyframes in projection px. Pure function of t.
const KF = [
  { t: 0.0, x: 216, y: 384, z: 1 },
  { t: 1.0, x: 216, y: 384, z: 1 },
  { t: 2.0, x: 216, y: 300, z: 2.5 },
  { t: 3.2, x: 216, y: 300, z: 2.5 },
  { t: 4.2, x: 216, y: 576, z: 1.6 },
  { t: 5.0, x: 216, y: 576, z: 1.6 },
];
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

function camera(t) {
  if (t <= KF[0].t) return KF[0];
  for (let i = 0; i < KF.length - 1; i++) {
    const a = KF[i], b = KF[i + 1];
    if (t <= b.t) {
      const p = ease((t - a.t) / (b.t - a.t));
      return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, z: a.z + (b.z - a.z) * p };
    }
  }
  return KF[KF.length - 1];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Standby iframes stay at scale 1: their layout viewport (432x384 CSS px) is the same at any camera zoom.
function size(f, s) { f.style.width = SIZE[0] * s + 'px'; f.style.height = SIZE[1] * s + 'px'; }
for (const f of frames) size(f, 1);

function layout(t) {
  const c = camera(t);
  const s = BASE * c.z;
  const tx = clamp(W / 2 - c.x * s, W - PW * s, 0);
  const ty = clamp(H / 2 - c.y * s, H - PH * s, 0);
  if (CAM === 'transform') {
    proj.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    for (const { active } of slots) size(active, 1);
    return 1;
  }
  proj.style.transform = `translate(${tx}px, ${ty}px)`;
  for (const { active } of slots) size(active, s);
  return s;
}

let msgSeq = 0;
const pending = new Map();
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || !pending.has(m.seq)) return;
  const { resolve, reject } = pending.get(m.seq);
  pending.delete(m.seq);
  m.type === 'ekorin:ready' ? resolve() : reject(new Error(m.message));
});

function seekFrame(f, t, zoom) {
  if (MODE === 'direct') return f.contentWindow.__ek.seek(t, zoom);
  const id = ++msgSeq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    f.contentWindow.postMessage({ type: 'ekorin:seek', t, zoom, seq: id }, '*');
  });
}

async function frameReady(f) {
  if (!f.contentWindow.__ek || f.contentDocument.readyState !== 'complete') {
    await new Promise((r) => f.addEventListener('load', r, { once: true }));
  }
  await f.contentWindow.__ek.loaded;
}

function reload(f) {
  return new Promise((r) => {
    f.addEventListener('load', r, { once: true });
    f.contentWindow.location.reload();
  }).then(() => frameReady(f));
}

async function swapToStandby(slot) {
  await slot.standbyReady;
  const old = slot.active;
  slot.active = slot.standby;
  slot.standby = old;
  slot.active.classList.remove('standby');
  old.classList.add('standby');
  size(old, 1);
  slot.standbyReady = reload(old);
}

let last = -1;
const init = Promise.all(frames.map(frameReady)).then(() => document.fonts.ready);

async function seek(t) {
  await init;
  if (t < last) await Promise.all(slots.map(swapToStandby));
  const zoom = layout(t);
  await Promise.all(slots.map((s) => seekFrame(s.active, t, zoom)));
  last = t;
}

window.__ekc = { init, seek, camera, mode: MODE, cam: CAM, duration: 5 };
