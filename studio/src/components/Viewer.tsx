// The composition itself in an iframe (?studio): Studio calls the runtime's seek, update and pick.
// Over it, a layer for direct edits: drag to pan the selected camera keyframe, wheel to zoom it, or
// click to pick the cursor point's target in the projection. A selected layer or title gets a box: drag it to
// move, drag its corner to scale, with guides at the center of the frame and the edges of the safe area.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Timeline } from '../../../src/compose/timeline.ts';
import { safeBox, type Area } from '../../../src/checks/checks.ts';
import { snapBox } from '../../../src/studio/edit.ts';

type Ekc = { init: Promise<void>; seek(t: number): Promise<void>; update(tl: Timeline): Promise<void>; pick(x: number, y: number): string | null; safeZone(on: boolean): void; layerBox(id: string): Box | null; captionBox(id: string): Box | null; safeArea: Area | null };
type Box = { x: number; y: number; w: number; h: number };
export type Move = { dx: number; dy: number; k: number };
export interface ViewerApi { seek(t: number): Promise<void>; update(tl: Timeline): Promise<void>; reload(): void; safeBox(): ReturnType<typeof safeBox> | null; safeArea(): Area | null }
export type ViewerMode = { kind: 'none' } | { kind: 'camera'; x: number; y: number; zoom: number } | { kind: 'pick'; label: string } | { kind: 'box'; id: string; of: 'layers' | 'captions'; label: string };

interface Props {
  size: { width: number; height: number };
  safe: boolean;
  mode: ViewerMode;
  onReady(): void;
  onError(message: string): void;
  onCamera(v: { x: number; y: number; zoom: number }, done: boolean): void;
  onPick(selector: string): void;
  onMove(m: Move, done: boolean): void;
}

export const Viewer = forwardRef<ViewerApi, Props>(function Viewer({ size, safe, mode, onReady, onError, onCamera, onPick, onMove }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [key, setKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const ekc = () => (frame.current?.contentWindow as unknown as { __ekc?: Ekc } | null)?.__ekc;

  const safeOf = () => { const a = ekc()?.safeArea; return a ? safeBox(a, size.width, size.height) : null; };

  useImperativeHandle(ref, () => ({
    seek: async (t) => { await ekc()?.seek(t); },
    update: async (tl) => { await ekc()?.update(tl); },
    safeBox: () => safeOf(),
    safeArea: () => ekc()?.safeArea ?? null,
    reload: () => { setLoading(true); setKey((k) => k + 1); },
  }), []);

  useEffect(() => { ekc()?.safeZone(safe); }, [safe, loading]);

  async function loaded() {
    const deadline = Date.now() + 60_000;
    while (!ekc() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    try {
      await ekc()!.init;
      ekc()!.safeZone(safe);
      setLoading(false);
      onReady();
    } catch (e) { onError(`The composition did not start: ${(e as Error).message ?? e}`); }
  }

  // Stage coordinates of a pointer event (the runtime scales the stage to fit the frame).
  const stagePoint = (e: React.PointerEvent | React.WheelEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const k = Math.min(r.width / size.width, r.height / size.height);
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, k };
  };
  const drag = useRef<{ x: number; y: number; cam: { x: number; y: number; zoom: number } } | null>(null);

  return (
    <div className="viewer" style={{ aspectRatio: `${size.width} / ${size.height}`, width: `min(100cqw, 100cqh * ${size.width / size.height})` }}>
      <iframe key={key} ref={frame} title="composition" src="/__ekorin/composition/index.html?studio" onLoad={loaded} />
      {loading && <div className="viewer-status">Loading the app and replaying the scene…</div>}
      {mode.kind === 'box' && !loading && <EditBox key={mode.id} label={mode.label} size={size} safe={safeOf()} onMove={onMove}
        read={() => (mode.of === 'layers' ? ekc()?.layerBox(mode.id) : ekc()?.captionBox(mode.id)) ?? null} />}
      {mode.kind !== 'none' && mode.kind !== 'box' && !loading && (
        <div
          className={`viewer-edit ${mode.kind}`}
          title={mode.kind === 'camera' ? 'Drag to pan, wheel to zoom this camera keyframe' : mode.label}
          onPointerDown={(e) => {
            if (mode.kind === 'pick') {
              const p = stagePoint(e);
              const sel = ekc()?.pick(p.x, p.y);
              if (sel) onPick(sel);
              return;
            }
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            const p = stagePoint(e);
            drag.current = { x: p.x, y: p.y, cam: { x: mode.x, y: mode.y, zoom: mode.zoom } };
          }}
          onPointerMove={(e) => {
            if (!drag.current || mode.kind !== 'camera') return;
            const p = stagePoint(e), d = drag.current;
            // Dragging the picture right shows what is to its left: the center moves the other way.
            const clamp = (v: number) => Math.min(1, Math.max(0, v));
            onCamera({ x: clamp(d.cam.x - (p.x - d.x) / (size.width * d.cam.zoom)), y: clamp(d.cam.y - (p.y - d.y) / (size.height * d.cam.zoom)), zoom: d.cam.zoom }, false);
          }}
          onPointerUp={() => { if (drag.current && mode.kind === 'camera') onCamera({ x: mode.x, y: mode.y, zoom: mode.zoom }, true); drag.current = null; }}
          onWheel={(e) => {
            if (mode.kind !== 'camera') return;
            const zoom = Math.min(6, Math.max(1, Math.round(mode.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1) * 100) / 100));
            onCamera({ x: mode.x, y: mode.y, zoom }, true);
          }}
        />
      )}
    </div>
  );
});

/** The box of the selected layer or title, read from the composition while it plays or changes. */
function EditBox({ read, label, size, safe, onMove }: { read(): Box | null; label: string; size: { width: number; height: number }; safe: ReturnType<typeof safeBox> | null; onMove(m: Move, done: boolean): void }) {
  const [box, setBox] = useState<Box | null>(null);
  const [live, setLive] = useState<{ box: Box; x: number | null; y: number | null } | null>(null);
  const from = useRef<{ x: number; y: number; box: Box; scale: boolean; move: Move } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    let missing = 0;
    const tick = () => {
      if (from.current) return;
      const b = reader.current();
      missing = b ? 0 : missing + 1; // a redraw takes the piece away for a moment
      if (b) setBox((was) => (was && (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(was[k] - b[k]) < 0.01) ? was : b));
      else if (missing > 3) setBox(null);
    };
    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, []);
  const b = live?.box ?? box;
  if (!b) return null;
  const pc = (v: number, of: number) => `${(v / of) * 100}%`;
  const point = (e: React.PointerEvent) => { const r = root.current!.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * size.width, y: ((e.clientY - r.top) / r.height) * size.height }; };
  const start = (scale: boolean) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    from.current = { ...point(e), box: b, scale, move: { dx: 0, dy: 0, k: 1 } };
  };
  const drag = (e: React.PointerEvent) => {
    const f = from.current;
    if (!f) return;
    const p = point(e), o = f.box, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    if (f.scale) {
      const k = Math.max(0.1, Math.hypot(p.x - cx, p.y - cy) / Math.max(1, Math.hypot(f.x - cx, f.y - cy)));
      f.move = { dx: 0, dy: 0, k };
      setLive({ box: { x: cx - (o.w * k) / 2, y: cy - (o.h * k) / 2, w: o.w * k, h: o.h * k }, x: null, y: null });
    } else {
      const to = { ...o, x: o.x + p.x - f.x, y: o.y + p.y - f.y };
      const s = e.altKey ? { dx: 0, dy: 0, guides: { x: null, y: null } } : snapBox(to, size, safe);
      f.move = { dx: p.x - f.x + s.dx, dy: p.y - f.y + s.dy, k: 1 };
      setLive({ box: { ...to, x: to.x + s.dx, y: to.y + s.dy }, ...s.guides });
    }
    onMove(f.move, false);
  };
  const end = () => {
    const f = from.current;
    if (!f) return;
    from.current = null;
    if (live) { setBox(live.box); onMove(f.move, true); }
    setLive(null);
  };
  return (
    <div className="edit-layer" ref={root}>
      {live?.x != null && <i className="guide x" style={{ left: pc(live.x, size.width) }} />}
      {live?.y != null && <i className="guide y" style={{ top: pc(live.y, size.height) }} />}
      <div className="edit-box" title={label} style={{ left: pc(b.x, size.width), top: pc(b.y, size.height), width: pc(b.w, size.width), height: pc(b.h, size.height) }}
        onPointerDown={start(false)} onPointerMove={drag} onPointerUp={end} />
      {/* Within reach even when the piece's corner is out of the frame. */}
      <span className="edit-handle" title="Drag to scale" style={{ left: pc(Math.max(0, Math.min(size.width, b.x + b.w)), size.width), top: pc(Math.max(0, Math.min(size.height, b.y + b.h)), size.height) }}
        onPointerDown={start(true)} onPointerMove={drag} onPointerUp={end} />
    </div>
  );
}
