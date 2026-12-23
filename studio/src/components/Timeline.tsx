// The time ruler and the tracks (doc 03 §5). Click selects; dragging an element moves it in time and
// dragging a caption's edge trims it; the playhead follows clicks and drags on the ruler.
// dragging an audio clip's edge trims its source (in/out) and draws its waveform; check marks on the ruler
// seek to their keyframe. Ctrl+wheel zooms the ruler. Edits are emitted once, on release.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { buffer, peaks } from '../audio.ts';
import type { Timeline as Tl } from '../../../src/compose/timeline.ts';
import type { Op } from '../../../src/studio/core.ts';
import { lanes } from '../../../src/studio/edit.ts';
import { TRACKS, elements, fmtTime, moveOps, spanOf, type El, type Track } from '../model.ts';

interface Props {
  timeline: Tl;
  t: number;
  selected: string | null;
  marks: Mark[];
  onSeek(t: number): void;
  onSelect(id: string | null): void;
  onEdit(ops: Op[]): void;
  onResizeScene(id: string, seconds: number): void;
}

export type Mark = { t: number; result: 'ok' | 'warn' | 'fail'; label: string };
const TRIMMED = new Set(['captions', 'audio']);

/** The waveform of [in, out) of an audio file, drawn to the clip's width. */
function Waveform({ src, from, to, width }: { src: string; from: number; to: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    buffer(src).then((b) => {
      const c = canvas.current;
      if (!live || !c) return;
      const n = Math.max(1, Math.floor(width / 2)), h = c.height;
      const p = peaks(b, from, to, n);
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, c.width, h);
      g.fillStyle = getComputedStyle(c).color;
      p.forEach((v, i) => { const y = Math.max(1, v * h); g.fillRect(i * 2, (h - y) / 2, 1, y); });
    }).catch(() => {});
    return () => { live = false; };
  }, [src, from, to, width]);
  return <canvas ref={canvas} className="wave" width={Math.max(1, Math.round(width))} height={22} aria-hidden="true" />;
}

const LABEL_W = 96, MIN_PX = 20, MAX_PX = 600, LANE = 25;
type Drag = { id: string; key: Track['key']; part: 'move' | 'start' | 'end'; x0: number; dt: number };

export function Timeline({ timeline, t, selected, marks, onSeek, onSelect, onEdit, onResizeScene }: Props) {
  const duration = timeline.video.duration;
  const [pps, setPps] = useState(80); // pixels per second
  const [drag, setDrag] = useState<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Open with the whole film in view; Ctrl+wheel zooms from there.
  useLayoutEffect(() => {
    const w = scroller.current?.clientWidth ?? 0;
    if (w > LABEL_W) setPps(Math.min(MAX_PX, Math.max(MIN_PX, (w - LABEL_W - 16) / duration)));
  }, [duration]);
  const width = Math.max(duration * pps, 100);
  const fps = timeline.video.fps;
  const snap = (s: number) => Math.round(s * fps) / fps;

  const timeAt = (clientX: number) => {
    const r = scroller.current!.getBoundingClientRect();
    return Math.min(duration, Math.max(0, (clientX - r.left - LABEL_W + scroller.current!.scrollLeft) / pps));
  };
  const step = duration > 20 ? 5 : duration > 8 ? 1 : 0.5;
  const ticks = Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => i * step);

  function startDrag(e: React.PointerEvent, key: Track['key'], el: El, part: Drag['part']) {
    e.stopPropagation();
    onSelect(el.id);
    if (!TRACKS.find((x) => x.key === key)!.editable && !(key === 'scenes' && part === 'end')) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: el.id, key, part, x0: e.clientX, dt: 0 });
  }
  function endDrag() {
    if (!drag) return;
    const el = elements(timeline, drag.key).find((x) => x.id === drag.id);
    const dt = snap(drag.dt);
    setDrag(null);
    if (!el || !dt) return;
    const r = (n: number) => Math.round(n * 1000) / 1000;
    if (drag.key === 'scenes') onResizeScene(el.id, r((el.end as number) - (el.start as number) + dt));
    else if (drag.part === 'move') onEdit(moveOps(drag.key, el, dt));
    else if (drag.key === 'audio' && drag.part === 'start') {
      const d = Math.max(dt, -(el.in as number)); // the source cannot start before 0
      onEdit([{ op: 'update', id: el.id, set: { start: r((el.start as number) + d), in: r((el.in as number) + d) } }]);
    } else if (drag.key === 'audio') onEdit([{ op: 'update', id: el.id, set: { out: r((el.out as number) + dt) } }]);
    else onEdit([{ op: 'update', id: el.id, set: { [drag.part]: Math.round(((el[drag.part] as number) + dt) * 1000) / 1000 } }]);
  }

  return (
    <div className="timeline">
      <div
        className="timeline-scroll"
        ref={scroller}
        onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); setPps((p) => Math.min(MAX_PX, Math.max(MIN_PX, p * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))); } }}
        onPointerMove={(e) => { if (drag) setDrag({ ...drag, dt: (e.clientX - drag.x0) / pps }); }}
        onPointerUp={endDrag}
      >
        <div className="ruler" style={{ width: width + LABEL_W }}
          onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); onSeek(snap(timeAt(e.clientX))); }}
          onPointerMove={(e) => { if (e.buttons === 1 && !drag) onSeek(snap(timeAt(e.clientX))); }}>
          <div className="ruler-corner">{fmtTime(t)}</div>
          {ticks.map((s) => <div key={s} className="tick" style={{ left: LABEL_W + s * pps }}><span>{s}s</span></div>)}
          {marks.map((m, i) => <button key={i} className={`mark ${m.result}`} style={{ left: LABEL_W + m.t * pps }} title={m.label} aria-label={`${m.result} at ${m.t.toFixed(2)} s: ${m.label}`}
            onPointerDown={(e) => { e.stopPropagation(); onSeek(m.t); }} />)}
        </div>
        {TRACKS.map((track) => {
          const list = elements(timeline, track.key);
          if (!list.length && !track.editable) return null;
          const lane = track.span ? lanes(list.map((el) => { const [a, b] = spanOf(track.key, el); return [a, Math.max(b, a + 6 / pps)]; })) : [];
          return (
            <div key={track.key} className="track" style={{ width: width + LABEL_W, height: 30 + Math.max(0, ...lane) * LANE, ['--track' as string]: track.color }}
              onPointerDown={() => onSelect(null)}>
              <div className="track-label">{track.label}</div>
              {list.map((el, n) => {
                const d = drag?.id === el.id ? drag : null;
                let [a, b] = spanOf(track.key, el);
                if (d?.part === 'move') { a += d.dt; b += d.dt; }
                if (d?.part === 'start') a += d.dt;
                if (d?.part === 'end') b += d.dt;
                const sel = selected === el.id ? ' selected' : '';
                if (!track.span) return (
                  <button key={el.id} className={`point${sel}${el.click ? ' click' : ''}`} style={{ left: LABEL_W + a * pps }}
                    title={`${el.id} · ${a.toFixed(2)} s`} aria-label={`${el.id} at ${a.toFixed(2)} seconds`}
                    onPointerDown={(e) => startDrag(e, track.key, el, 'move')} />
                );
                return (
                  <div key={el.id} className={`clip${sel}${track.key === 'scenes' ? ' scene-clip' : ''}`} style={{ left: LABEL_W + a * pps, width: Math.max(6, (b - a) * pps), top: 4 + lane[n] * LANE }}
                    title={`${el.id} · ${a.toFixed(2)}–${b.toFixed(2)} s`} onPointerDown={(e) => startDrag(e, track.key, el, 'move')}>
                    {TRIMMED.has(track.key) && <span className="handle start" onPointerDown={(e) => startDrag(e, track.key, el, 'start')} />}
                    {track.key === 'audio' && <Waveform src={el.src as string} from={el.in as number} to={el.out as number} width={(b - a) * pps} />}
                    <span className="clip-text">{String(el.text ?? el.route ?? el.source ?? (el.src as string | undefined)?.split('/').at(-1) ?? el.id)}</span>
                    {track.key === 'scenes' && !!el.transition && <span className="dissolve" style={{ width: (el.transition as { duration: number }).duration * pps }} title={`Dissolve, ${(el.transition as { duration: number }).duration} s`} />}
                    {(TRIMMED.has(track.key) || track.key === 'scenes') && <span className="handle end" onPointerDown={(e) => startDrag(e, track.key, el, 'end')} />}
                    {track.key === 'layers' && (el.keyframes as { t: number }[]).map((k, i) => <i key={i} className="kf" style={{ left: (k.t - a) * pps }} />)}
                  </div>
                );
              })}
            </div>
          );
        })}
        <div className="playhead" style={{ left: LABEL_W + t * pps }} />
      </div>
    </div>
  );
}
