// The Moments view (doc 03): a frame of each title side by side, with the safe area, the center of the frame and
// the margin of each title, to see whether they share one axis. Next to it, the approved style frame if there is one.
import { useEffect, useState } from 'react';
import type { Caption, Timeline } from '../../../src/compose/timeline.ts';
import type { Area } from '../../../src/checks/checks.ts';
import { styleOfTitle } from '../../../src/studio/edit.ts';
import type { Moment } from '../api.ts';
import { fmtTime } from '../model.ts';

export function Moments({ list, timeline, safe, onOpen, onClose }: { list: Moment[]; timeline: Timeline; safe: Area | null; onOpen(m: Moment): void; onClose(): void }) {
  const [guides, setGuides] = useState(true);
  const { width, height } = timeline.video;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onClose]);
  const pc = (v: number) => `${v * 100}%`;
  const rect = (x0: number, y0: number, x1: number, y1: number) => ({ left: pc(x0 / width), top: pc(y0 / height), width: pc(Math.max(0, x1 - x0) / width), height: pc(Math.max(0, y1 - y0) / height) });
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="moments-title">
      <div className="moments">
        <header>
          <h2 id="moments-title">Moments</h2>
          <label className="toggle"><input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} /> Guides</label>
          <button className="btn" autoFocus onClick={onClose}>Close</button>
        </header>
        {!list.length && <p className="hint">This film has no titles yet. Each title gives one moment.</p>}
        <div className="moments-grid" style={{ ['--card' as string]: width > height ? '340px' : '200px' }}>
          {list.map((m) => {
            const c = timeline.tracks.captions.find((x) => x.id === m.id) as Caption;
            return (
              <figure key={m.id} className={`moment${m.approved ? ' pair' : ''}`}>
                <button onClick={() => onOpen(m)} title="Go to this title in the editor">
                  <span className="moment-frame" style={{ aspectRatio: `${width} / ${height}` }}>
                    <img src={m.image} alt={`The film at ${m.t.toFixed(2)} s`} />
                    {guides && <>
                      {safe && <i className="g-safe" style={rect(safe.left, safe.top, safe.right, safe.bottom)} />}
                      {safe?.exclude.map((x, i) => <i key={i} className="g-cut" style={rect(Math.max(x.x0, safe.left), Math.max(x.y0, safe.top), Math.min(x.x1, safe.right), Math.min(x.y1, safe.bottom))} />)}
                      <i className="g-x" style={{ left: '50%' }} /><i className="g-y" style={{ top: '50%' }} />
                      <i className="g-x title" style={{ left: pc(c.x ?? 0) }} />
                    </>}
                  </span>
                </button>
                {m.approved && <span className="moment-frame" style={{ aspectRatio: `${width} / ${height}` }}><img src={m.approved} alt={`Approved style frame of ${m.id}`} /></span>}
                <figcaption><b>{m.text}</b><span>{fmtTime(m.t)} · {styleOfTitle(timeline, c) ?? 'custom'} · size {c.size} · x {c.x}{m.approved ? ' · right: approved' : ''}</span></figcaption>
              </figure>
            );
          })}
        </div>
      </div>
    </div>
  );
}
