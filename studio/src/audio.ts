// Audio in Studio's preview (doc 03 §2): Web Audio with the track's own parameters (start, in/out, gain
// in dB, fades), started from the playhead; it does not go through the virtual clock. Decoded buffers
// are kept per file, and their peaks draw the waveform of each clip.
import type { AudioClip } from '../../src/render/audio.ts';
import { audioUrl } from './api.ts';

let ctx: AudioContext | null = null;
const context = () => (ctx ??= new AudioContext());
const buffers = new Map<string, Promise<AudioBuffer>>();

export function buffer(src: string): Promise<AudioBuffer> {
  let b = buffers.get(src);
  if (!b) {
    b = fetch(audioUrl(src)).then((r) => { if (!r.ok) throw new Error(`${src}: HTTP ${r.status}`); return r.arrayBuffer(); }).then((a) => context().decodeAudioData(a));
    buffers.set(src, b);
    b.catch(() => buffers.delete(src));
  }
  return b;
}

/** Peak amplitude (0..1) of `n` equal slices of [from, to) seconds of the buffer, all channels. */
export function peaks(b: AudioBuffer, from: number, to: number, n: number): number[] {
  const out = new Array<number>(n).fill(0);
  const a = Math.max(0, Math.floor(from * b.sampleRate)), z = Math.min(b.length, Math.ceil(to * b.sampleRate));
  const per = Math.max(1, (z - a) / n);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const s = a + Math.floor(i * per), e = Math.min(z, a + Math.floor((i + 1) * per));
      let m = 0;
      for (let j = s; j < e; j += 4) m = Math.max(m, Math.abs(d[j]));
      out[i] = Math.max(out[i], m);
    }
  }
  return out;
}

const gainOf = (db = 0) => 10 ** (db / 20);

/** Plays the clips from film time `from`; returns stop(). Fades follow mixFilter (src/render/audio.ts). */
export async function play(clips: AudioClip[], from: number, duration: number): Promise<() => void> {
  const ac = context();
  await ac.resume();
  const now = ac.currentTime + 0.05;
  const nodes: AudioBufferSourceNode[] = [];
  for (const c of clips) {
    const len = Math.min(c.out - c.in, duration - c.start);
    if (from >= c.start + len) continue;
    let b: AudioBuffer;
    try { b = await buffer(c.src); } catch { continue; }
    const into = Math.max(0, from - c.start); // seconds into the clip
    const src = ac.createBufferSource();
    src.buffer = b;
    const g = ac.createGain();
    const at = (s: number) => now + Math.max(0, c.start + s - from); // context time of clip second s
    const level = gainOf(c.gain);
    const fi = c.fadeIn ?? 0, fo = c.fadeOut ?? 0;
    const value = (s: number) => level * Math.min(1, fi ? s / fi : 1, fo ? (len - s) / fo : 1);
    g.gain.setValueAtTime(value(into), now);
    if (fi && into < fi) g.gain.linearRampToValueAtTime(level, at(fi));
    if (fo) { g.gain.setValueAtTime(value(Math.max(into, len - fo)), at(Math.max(into, len - fo))); g.gain.linearRampToValueAtTime(0, at(len)); }
    src.connect(g).connect(ac.destination);
    src.start(at(into), c.in + into, len - into);
    nodes.push(src);
  }
  return () => { for (const n of nodes) try { n.stop(); } catch { /* not started */ } };
}
