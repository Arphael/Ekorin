// A film is framed for one shape of frame. When the brief asks for another, the framing no longer holds
// (doc 02 §2.3): what was placed by hand goes back to a neutral start and is listed for review.
import { productScenes, type Timeline } from './timeline.ts';

export const FORMATS: Record<string, [number, number]> = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] };

/** Why the composition cannot be used with the brief's format, or null. The size alone does not matter. */
export function formatProblem(tl: Timeline, format: unknown): string | null {
  const f = FORMATS[format as string];
  if (!f || tl.video.width * f[1] === tl.video.height * f[0]) return null;
  return `the brief asks for ${format}, but the composition is framed for ${tl.video.width}x${tl.video.height}. Run ekorin compose reframe`;
}

/** The app is laid out at half the frame and drawn at twice its size. */
export const projectionOf = ([width, height]: [number, number]): Timeline['projection'] => ({ viewport: [Math.round(width / 2), Math.round(height / 2)], scale: 2 });

const round = (n: number) => Math.round(n * 1e4) / 1e4;

/**
 * The timeline in another frame. Scenes, times, texts and actions stay; the camera goes back to the whole app;
 * pieces keep their share of the frame and shrink to fit. review: what needs a new look, by kind.
 */
export function reframe(tl: Timeline, [width, height]: [number, number]): { timeline: Timeline; review: string[] } {
  const kx = width / tl.video.width, ky = height / tl.video.height, k = Math.min(kx, ky, 1);
  const staged = new Set(productScenes(tl).filter((s) => s.stage).map((s) => s.id));
  const layers = tl.tracks.layers?.map((l) => ({ ...l, keyframes: l.keyframes.map((f) => {
    const on = staged.has(l.scene), [sx, sy] = on ? [kx, ky] : [k, k];
    return { ...f, ...(f.x !== undefined && { x: round(f.x * sx) }), ...(f.y !== undefined && { y: round(f.y * sy) }), ...(on && { scale: round((f.scale ?? 1) * k) }) };
  }) }));
  const timeline: Timeline = { ...tl, video: { ...tl.video, width, height }, projection: projectionOf([width, height]),
    tracks: { ...tl.tracks, camera: tl.tracks.camera.map((c) => ({ ...c, x: 0.5, y: 0.5, zoom: 1 })), ...(layers && { layers }) } };
  const lists: [string, { id: string }[]][] = [['camera', tl.tracks.camera], ['layers', layers ?? []], ['titles', tl.tracks.captions.filter((c) => c.style === 'title')], ['free scenes', tl.scenes.filter((s) => s.kind === 'free')]];
  return { timeline, review: lists.filter(([, l]) => l.length).map(([name, l]) => `${name}: ${l.map((x) => x.id).join(', ')}`) };
}
