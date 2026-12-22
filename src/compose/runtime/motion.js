// Motion shared by the camera, the layers, the stage light and the titles: easing curves and the sampling
// of keyframes. Pure functions of t, also imported by the validation and the checks.

/** y at x = p of the CSS curve cubic-bezier(x1, y1, x2, y2). */
function bezier(x1, y1, x2, y2) {
  const at = (a, b, s) => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  return (p) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (at(x1, x2, mid) < p) lo = mid; else hi = mid; }
    return at(y1, y2, (lo + hi) / 2);
  };
}

export const EASE = {
  linear: (p) => p,
  inOutCubic: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  outQuint: (p) => 1 - Math.pow(1 - p, 5),
  // Gathers speed quickly and takes most of the time to settle.
  cinematic: bezier(0.45, 0, 0.15, 1),
};
/** Every `ease` a keyframe accepts. smooth is not a curve of its own segment: it looks at its neighbours. */
export const EASES = [...Object.keys(EASE), 'smooth'];

// Speed at keyframe i for smooth: shared by the segments on both sides, so nothing stops there. Zero at the
// ends, next to another ease, and where the value turns or holds, so it never overshoots (Fritsch-Butland).
function tangent(kf, i, key) {
  if (i === 0 || i === kf.length - 1 || kf[i].ease !== 'smooth' || kf[i + 1].ease !== 'smooth') return 0;
  const h0 = kf[i].t - kf[i - 1].t, h1 = kf[i + 1].t - kf[i].t;
  const d0 = (kf[i][key] - kf[i - 1][key]) / h0, d1 = (kf[i + 1][key] - kf[i][key]) / h1;
  if (d0 * d1 <= 0) return 0;
  return (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
}

/** `keys` at t, over keyframes in time order that all have them. Held before the first and after the last. */
export function sample(kf, keys, t) {
  if (t <= kf[0].t) return kf[0];
  for (let i = 0; i < kf.length - 1; i++) {
    const a = kf[i], b = kf[i + 1];
    if (t > b.t) continue;
    const h = b.t - a.t, p = (t - a.t) / h;
    if (b.ease === 'smooth') {
      const q = p * p * (3 - 2 * p), r = p * (1 - p) * (1 - p), s = p * p * (p - 1);
      return Object.fromEntries(keys.map((k) => [k, a[k] + (b[k] - a[k]) * q + h * (tangent(kf, i, k) * r + tangent(kf, i + 1, k) * s)]));
    }
    const e = (EASE[b.ease] ?? EASE.linear)(p);
    return Object.fromEntries(keys.map((k) => [k, a[k] + (b[k] - a[k]) * e]));
  }
  return kf[kf.length - 1];
}
