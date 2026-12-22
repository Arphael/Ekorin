// The selected element's fields (doc 03 §5). Each change is one operation, applied on Enter or blur.
// Captions with evidence are locked: changing their text asks to confirm it claims no more than the
// evidence (criterion 9.3); the agent does the actual check. Layers show their keyframes, convert to
// shapes (saved timeline only) and, as shapes, edit texts and fills: a content change warns that the cut
// needs evidence or a confirmation note (doc 02 §3b).
import { useEffect, useState } from 'react';
import type { Scene, Stage, Timeline } from '../../../src/compose/timeline.ts';
import type { LayerKeyframe } from '../../../src/compose/layers.ts';
import { EASES } from '../../../src/compose/runtime/motion.js';
import { LOOKS, type Look } from '../../../src/studio/edit.ts';
import { locate, type Op } from '../../../src/studio/core.ts';
import type { El } from '../model.ts';
import * as api from '../api.ts';

interface Props {
  timeline: Timeline;
  selected: string | null;
  t: number;
  picking: boolean;
  dirty: boolean;
  onEdit(ops: Op[]): void;
  onConfirm(message: string): Promise<boolean>;
  onConvert(id: string): void;
  onShapes(): void;
  onDelete(id: string): void;
  onPick(on: boolean): void;
  onSeek(t: number): void;
  onTitle(id: string, on: boolean): void;
  onLook(id: string, look: Look | null): void;
  onSceneLength(id: string, seconds: number): void;
  onTransition(id: string, seconds: number | undefined): void;
}

type Field = { key: string; label: string; kind: 'number' | 'text' | 'area' | 'bool' | 'ease' | 'choice' | 'readonly'; options?: string[]; step?: number; min?: number; max?: number };
const FIELDS: Record<string, Field[]> = {
  captions: [
    { key: 'text', label: 'Text', kind: 'area' }, { key: 'start', label: 'Start (s)', kind: 'number', step: 0.05 },
    { key: 'end', label: 'End (s)', kind: 'number', step: 0.05 },
    { key: 'important', label: 'Important', kind: 'bool' }, { key: 'evidence', label: 'Evidence', kind: 'readonly' },
  ],
  titles: [
    { key: 'x', label: 'x (0-1)', kind: 'number', step: 0.01, min: 0, max: 1 }, { key: 'y', label: 'y (0-1)', kind: 'number', step: 0.01, min: 0, max: 1 },
    { key: 'size', label: 'Size', kind: 'number', step: 0.005, min: 0.01, max: 1 }, { key: 'align', label: 'Align', kind: 'choice', options: ['left', 'center', 'right'] },
    { key: 'color', label: 'Color', kind: 'text' }, { key: 'enter', label: 'Enter (s)', kind: 'number', step: 0.1, min: 0 },
    { key: 'exit', label: 'Exit (s)', kind: 'number', step: 0.1, min: 0 }, { key: 'motion', label: 'Motion', kind: 'choice', options: ['rise', 'fade', 'blur'] },
  ],
  camera: [
    { key: 't', label: 'Time (s)', kind: 'number', step: 0.05 }, { key: 'x', label: 'Center x', kind: 'number', step: 0.01, min: 0, max: 1 },
    { key: 'y', label: 'Center y', kind: 'number', step: 0.01, min: 0, max: 1 }, { key: 'zoom', label: 'Zoom', kind: 'number', step: 0.1, min: 1 },
    { key: 'ease', label: 'Easing (arriving)', kind: 'ease' },
  ],
  cursor: [
    { key: 't', label: 'Time (s)', kind: 'number', step: 0.05 }, { key: 'target', label: 'Target', kind: 'text' },
    { key: 'click', label: 'Click', kind: 'bool' }, { key: 'action', label: 'Action', kind: 'readonly' },
  ],
  audio: [
    { key: 'src', label: 'File', kind: 'readonly' }, { key: 'start', label: 'Start (s)', kind: 'number', step: 0.05 },
    { key: 'in', label: 'In (s)', kind: 'number', step: 0.05 }, { key: 'out', label: 'Out (s)', kind: 'number', step: 0.05 },
    { key: 'gain', label: 'Gain (dB)', kind: 'number', step: 0.5, min: -60, max: 12 },
    { key: 'fadeIn', label: 'Fade in (s)', kind: 'number', step: 0.05 }, { key: 'fadeOut', label: 'Fade out (s)', kind: 'number', step: 0.05 },
  ],
  layers: [
    { key: 'source', label: 'Source', kind: 'readonly' }, { key: 'scene', label: 'Scene', kind: 'readonly' }, { key: 'mode', label: 'Mode', kind: 'readonly' },
    { key: 'shadow', label: 'Shadow', kind: 'choice', options: ['', 'soft', 'studio'] }, { key: 'order', label: 'Order (front is higher)', kind: 'number', step: 1 },
    { key: 'overlap', label: 'Overlap (intended)', kind: 'text' }, { key: 'evidence', label: 'Evidence', kind: 'readonly' },
    { key: 'confirmed', label: 'Confirmed (no new claim)', kind: 'text' },
  ],
  scenes: [{ key: 'kind', label: 'Kind', kind: 'readonly' }, { key: 'route', label: 'Route', kind: 'readonly' }, { key: 'start', label: 'Start (s)', kind: 'readonly' }],
  actions: [{ key: 't', label: 'Time (s)', kind: 'readonly' }, { key: 'step', label: 'Verified step', kind: 'readonly' }],
};
const DELETABLE = new Set(['captions', 'camera', 'cursor', 'audio', 'layers']);

function Input({ field, value, locked, onCommit, onConfirm }: { field: Field; value: unknown; locked: boolean; onCommit(v: unknown): void; onConfirm(m: string): Promise<boolean> }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (v: unknown) => { if (v !== value) onCommit(v); };
  if (field.kind === 'readonly') return <output className="field-ro">{value === undefined ? '—' : String(value)}</output>;
  if (field.kind === 'bool') return <input type="checkbox" checked={!!value} onChange={(e) => onCommit(e.target.checked)} />;
  if (field.kind === 'ease') return (
    <select value={String(value ?? 'linear')} onChange={(e) => onCommit(e.target.value)}>{EASES.map((x) => <option key={x}>{x}</option>)}</select>
  );
  if (field.kind === 'choice') return (
    <select value={String(value ?? field.options![0])} onChange={(e) => onCommit(e.target.value || undefined)}>{field.options!.map((x) => <option key={x} value={x}>{x || 'none'}</option>)}</select>
  );
  if (field.kind === 'area') return (
    <textarea rows={3} value={String(draft ?? '')} onChange={(e) => setDraft(e.target.value)}
      onBlur={async () => {
        if (draft === value) return;
        if (locked && !(await onConfirm('This caption has evidence. Does the new text claim no more than the evidence shows?'))) { setDraft(value); return; }
        commit(draft);
      }} />
  );
  const parse = (v: unknown) => (field.kind === 'number' ? (v === '' ? undefined : Number(v)) : v === '' ? undefined : v);
  return (
    <input type={field.kind === 'number' ? 'number' : 'text'} step={field.step} min={field.min} max={field.max} value={String(draft ?? '')}
      onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(parse(draft))}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(value); (e.target as HTMLInputElement).blur(); } }} />
  );
}

export function Inspector({ timeline, selected, t, picking, dirty, onEdit, onDelete, onPick, onConfirm, onConvert, onShapes, onSeek, onTitle, onLook, onSceneLength, onTransition }: Props) {
  const at = selected ? locate(timeline, selected) : null;
  if (!at) return (
    <aside className="inspector empty">
      <h2>Inspector</h2>
      <p>Select an element on the timeline to edit it.</p>
      <p className="hint">Space play/pause · ←/→ one frame · J/K/L · C new caption · M camera key · Delete · Ctrl+Z / Ctrl+Shift+Z · Ctrl+S save</p>
    </aside>
  );
  const el = at.element as El;
  const locked = at.collection === 'captions' && !!el.evidence;
  return (
    <aside className="inspector">
      <h2><span className="dot" data-track={at.collection} />{el.id}{locked && <span className="lock" title="Backed by evidence">🔒</span>}</h2>
      {[...(FIELDS[at.collection] ?? []), ...(at.collection === 'captions' && el.style === 'title' ? FIELDS.titles : [])].map((f) => (
        <label key={f.key} className="field">
          <span>{f.label}</span>
          <Input field={f} value={el[f.key]} locked={locked} onConfirm={onConfirm} onCommit={(v) => onEdit([v === undefined
            ? { op: 'update', id: el.id, set: {}, unset: [f.key] }
            : { op: 'update', id: el.id, set: { [f.key]: v } }])} />
        </label>
      ))}
      {at.collection === 'captions' && (
        <label className="field"><span>Title</span><input type="checkbox" checked={el.style === 'title'} onChange={(e) => onTitle(el.id, e.target.checked)} /></label>
      )}
      {(at.collection === 'layers' || el.style === 'title') && <p className="hint">Drag it in the preview to move it, its corner to scale it{at.collection === 'layers' ? '. On a keyframe only that one changes; between keyframes, the whole piece' : ''}. Alt: no guides.</p>}
      {at.collection === 'scenes' && <SceneFields scene={el as never} first={timeline.scenes[0].id === el.id} onEdit={onEdit} onConfirm={onConfirm} onLook={onLook} onLength={onSceneLength} onTransition={onTransition} />}
      {at.collection === 'cursor' && el.target !== undefined && (
        <button className={`btn${picking ? ' active' : ''}`} onClick={() => onPick(!picking)}>{picking ? 'Click the element in the preview…' : 'Pick target in preview'}</button>
      )}
      {at.collection === 'camera' && <p className="hint">Drag the preview to pan this keyframe; wheel to zoom.</p>}
      {at.collection === 'layers' && <LayerKeys id={el.id} keys={el.keyframes as LayerKeyframe[]} t={t} delay={(el.delay as number | undefined) ?? 0} onEdit={onEdit} onSeek={onSeek} />}
      {at.collection === 'layers' && el.mode === 'live' && (
        <button className="btn" disabled={dirty} onClick={() => onConvert(el.id)} title={dirty ? 'Save first: the conversion works on the saved composition' : 'Vectorize the element (kept only at SSIM ≥ 0.99)'}>Convert to shape</button>
      )}
      {at.collection === 'layers' && el.mode === 'shape' && <ShapeEditor id={el.id} onSaved={onShapes} />}
      {DELETABLE.has(at.collection) && <button className="btn danger" onClick={() => onDelete(el.id)}>Delete {el.id}</button>}
    </aside>
  );
}

/** Length, dissolve and background of a scene. */
function SceneFields({ scene, first, onEdit, onConfirm, onLook, onLength, onTransition }: { scene: Scene; first: boolean; onEdit(ops: Op[]): void; onConfirm(m: string): Promise<boolean>;
  onLook: Props['onLook']; onLength: Props['onSceneLength']; onTransition: Props['onTransition'] }) {
  const stage = scene.kind === 'product' ? scene.stage : undefined;
  const look = stage ? (Object.keys(LOOKS) as Look[]).find((k) => LOOKS[k].background === stage.background) ?? 'custom' : '';
  const num = (label: string, key: string, value: number | undefined, commit: (v: number | undefined) => void, rest: Partial<Field> = {}) => (
    <label className="field"><span>{label}</span><Input field={{ key, label, kind: 'number', min: 0, step: 0.1, ...rest }} value={value} locked={false} onConfirm={onConfirm} onCommit={(v) => commit(v as number | undefined)} /></label>
  );
  const text = (label: string, value: string, commit: (v: string) => void) => (
    <label className="field"><span>{label}</span><Input field={{ key: label, label, kind: 'text' }} value={value} locked={false} onConfirm={onConfirm} onCommit={(v) => { if (v) commit(v as string); }} /></label>
  );
  const change = (patch: Partial<Stage>) => onEdit([{ op: 'update', id: scene.id, set: { stage: { ...stage, ...patch } } }]);
  return (
    <>
      {num('Length (s)', 'length', Math.round((scene.end - scene.start) * 1000) / 1000, (v) => onLength(scene.id, v ?? 0))}
      {!first && num('Transition in (s)', 'transition', scene.transition?.duration, (v) => onTransition(scene.id, v || undefined))}
      {scene.kind === 'product' && (
        <label className="field"><span>Background</span>
          <select value={look} onChange={(e) => onLook(scene.id, (e.target.value || null) as Look | null)}>
            <option value="">none (the app itself)</option><option value="dark">dark</option><option value="light">light</option>{look === 'custom' && <option value="custom" disabled>custom</option>}
          </select>
        </label>
      )}
      {stage && <>
        {text('Background CSS', stage.background, (v) => change({ background: v }))}
        {num('Grain (0-1)', 'grain', stage.grain, (v) => change({ grain: v ?? 0 }), { max: 1, step: 0.01 })}
        {stage.light && text('Light color', stage.light.color, (v) => change({ light: { ...stage.light!, color: v } }))}
        <p className="hint">Only the lifted pieces show here. “Lift layer” brings the app into sight to choose one.</p>
      </>}
    </>
  );
}

const KEY_FIELDS: { key: keyof LayerKeyframe; label: string; step: number }[] = [
  { key: 't', label: 't', step: 0.05 }, { key: 'x', label: 'x', step: 1 }, { key: 'y', label: 'y', step: 1 },
  { key: 'scale', label: 'scale', step: 0.05 }, { key: 'opacity', label: 'opacity', step: 0.05 }, { key: 'blur', label: 'blur', step: 1 },
];

/** A layer's keyframes: one row each; values are stage pixels (x, y), scale and opacity. */
function LayerKeys({ id, keys, t, delay, onEdit, onSeek }: { id: string; keys: LayerKeyframe[]; t: number; delay: number; onEdit(ops: Op[]): void; onSeek(t: number): void }) {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const set = (next: LayerKeyframe[]) => onEdit([{ op: 'update', id, set: { keyframes: next } }]);
  const change = (i: number, patch: Partial<LayerKeyframe>) => set(keys.map((k, j) => (j === i ? { ...k, ...patch } : k)).sort((a, b) => a.t - b.t));
  const at = r(t - delay);
  const add = () => {
    if (keys.some((k) => k.t === at)) return;
    const prev = [...keys].filter((k) => k.t <= at).at(-1) ?? keys[0];
    set([...keys, { ...prev, t: at }].sort((a, b) => a.t - b.t));
  };
  return (
    <div className="keys">
      <div className="keys-head"><span>Keyframes</span><button className="btn small" onClick={add} title="Keyframe at the playhead, with the pose before it">+ Key at {at.toFixed(2)} s</button></div>
      {keys.map((k, i) => (
        <div key={`${i}-${k.t}`} className="key">
          <div className="key-head">
            <button className="btn small" aria-label={`Go to keyframe ${i + 1}`} title="Move the playhead here" onClick={() => onSeek(r(k.t + delay))}>Key {i + 1}</button>
            <select aria-label={`ease of keyframe ${i + 1}`} title="Easing arriving at this key" value={k.ease ?? 'linear'} onChange={(e) => change(i, { ease: e.target.value as LayerKeyframe['ease'] })}>{EASES.map((x) => <option key={x}>{x}</option>)}</select>
            {keys.length > 1 && <button className="btn icon small" aria-label={`Delete keyframe ${i + 1}`} title="Delete this key" onClick={() => set(keys.filter((_, j) => j !== i))}>×</button>}
          </div>
          <div className="key-fields">
            {KEY_FIELDS.map((f) => (
              <label key={f.key}><span>{f.label}</span><NumberCell value={k[f.key] as number | undefined} step={f.step} label={`${f.label} of keyframe ${i + 1}`}
                onCommit={(v) => change(i, { [f.key]: v })} /></label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function NumberCell({ value, step, label, onCommit }: { value: number | undefined; step: number; label: string; onCommit(v: number | undefined): void }) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value));
  useEffect(() => setDraft(value === undefined ? '' : String(value)), [value]);
  const commit = () => { const v = draft === '' ? undefined : Number(draft); if (v !== value && (v === undefined || Number.isFinite(v))) onCommit(v); };
  return <input type="number" step={step} aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

type Ref = { shape: api.Shape; path: string };
const editable = (list: api.Shape[], path = ''): Ref[] => list.flatMap((s, i) => (s.type === 'group'
  ? editable((s.children as api.Shape[]) ?? [], `${path}${i}.`)
  : s.type === 'text' || s.type === 'rect' ? [{ shape: s, path: `${path}${i}` }] : []));

/** Texts and fills of a shape layer. Saved at once (a commit as studio), separate from the timeline. */
function ShapeEditor({ id, onSaved }: { id: string; onSaved(): void }) {
  const [state, setState] = useState<api.Shapes | null>(null);
  const [draft, setDraft] = useState<api.Shape[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.shapes(id).then((s) => { setState(s); setDraft(structuredClone(s.file.shapes)); }).catch((e) => setError(e.message)); }, [id]);
  if (error) return <p className="hint bad">{error}</p>;
  if (!state || !draft) return <p className="hint">Loading shapes…</p>;
  const refs = editable(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(state.file.shapes);
  const edit = (ref: Ref, patch: Partial<api.Shape>) => { Object.assign(ref.shape, patch); setDraft(structuredClone(draft)); };
  return (
    <div className="shapes">
      <div className="keys-head"><span>Shapes</span><small>SSIM {state.file.ssim}</small></div>
      {refs.map((ref) => (
        <div key={ref.path} className="shape-row">
          {typeof ref.shape.fill === 'string' && /^#[0-9a-f]{6}$/i.test(ref.shape.fill) && (
            <input type="color" aria-label={`Fill of ${ref.shape.type} ${ref.path}`} value={ref.shape.fill} onChange={(e) => edit(ref, { fill: e.target.value })} />
          )}
          {ref.shape.type === 'text'
            ? <input type="text" aria-label={`Text ${ref.path}`} value={ref.shape.text ?? ''} onChange={(e) => edit(ref, { text: e.target.value })} />
            : <span className="shape-kind">box {ref.path}</span>}
        </div>
      ))}
      {state.file.unsupported.length > 0 && <p className="hint">Not vectorized (the SSIM passed): {state.file.unsupported.join(', ')}</p>}
      {state.blocker && <p className="warn-box" role="alert">{state.blocker.replace(/^layer \S+ /, '')}. The cut needs the layer's evidence or a “Confirmed” note above.</p>}
      <div className="row">
        <button className="btn" disabled={!changed} onClick={() => setDraft(structuredClone(state.file.shapes))}>Revert</button>
        <button className="btn primary" disabled={!changed} onClick={() => api.saveShapes(id, draft).then((s) => { setState(s); setDraft(structuredClone(s.file.shapes)); onSaved(); }).catch((e) => setError(e.message))}>Save shapes</button>
      </div>
    </div>
  );
}
