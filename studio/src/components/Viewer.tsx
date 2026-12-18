// The composition itself in an iframe (?studio): Studio calls the runtime's seek, update and pick.
// Over it, a layer for direct edits: drag to pan the selected camera keyframe, wheel to zoom it, or
// click to pick the cursor point's target in the projection.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Timeline } from '../../../src/compose/timeline.ts';

type Ekc = { init: Promise<void>; seek(t: number): Promise<void>; update(tl: Timeline): Promise<void>; pick(x: number, y: number): string | null; safeZone(on: boolean): void };
export interface ViewerApi { seek(t: number): Promise<void>; update(tl: Timeline): Promise<void>; reload(): void }
export type ViewerMode = { kind: 'none' } | { kind: 'camera'; x: number; y: number; zoom: number } | { kind: 'pick'; label: string };

interface Props {
  size: { width: number; height: number };
  safe: boolean;
  mode: ViewerMode;
  onReady(): void;
  onError(message: string): void;
  onCamera(v: { x: number; y: number; zoom: number }, done: boolean): void;
  onPick(selector: string): void;
}

export const Viewer = forwardRef<ViewerApi, Props>(function Viewer({ size, safe, mode, onReady, onError, onCamera, onPick }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [key, setKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const ekc = () => (frame.current?.contentWindow as unknown as { __ekc?: Ekc } | null)?.__ekc;

  useImperativeHandle(ref, () => ({
    seek: async (t) => { await ekc()?.seek(t); },
    update: async (tl) => { await ekc()?.update(tl); },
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
      {mode.kind !== 'none' && !loading && (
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
