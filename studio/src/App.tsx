// Ekorin Studio (doc 03). The timeline lives in memory as a History of operations (src/studio/core.ts);
// every edit updates the preview at once, is validated by the server, and Save writes and commits as
// studio. Changes on disk (the agent) reload the editor when nothing is unsaved, else merge on save.
// Phase C: scenes reordered, duplicated or inserted as blocks (src/studio/edit.ts), audio with waveform
// and Web Audio preview, layers lifted from the preview, and the legibility checks as marks on the ruler.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Timeline as Tl } from '../../src/compose/timeline.ts';
import { applyAll, History, locate, serialize, type Conflict, type Op } from '../../src/studio/core.ts';
import { finishTiming } from '../../src/checks/finish.ts';
import { addTitle, appView, backdropOnly, blocks, driftOps, duplicateScene, insertBlock, liftLayer, lookOps, morphInto, moveScene, poseOps, resizeScene, titleOps, titleStyleOps, transitionOps } from '../../src/studio/edit.ts';
import * as api from './api.ts';
import * as audio from './audio.ts';
import { Viewer, type ViewerApi, type ViewerMode } from './components/Viewer.tsx';
import { Timeline, type Mark } from './components/Timeline.tsx';
import { Inspector, type Choosing } from './components/Inspector.tsx';
import { Moments } from './components/Moments.tsx';
import { fmtTime, nextId, resolve, type Choice } from './model.ts';

/** The checked moments as marks of the ruler. */
const marksOf = (list: { t: number; reason: string; checks: api.CheckRun['keyframes'][number]['checks'] }[]): Mark[] => list.map((k) => {
  const bad = k.checks.filter((c) => c.result === 'fail'), warn = k.checks.filter((c) => c.result === 'warn');
  const lines = [...bad, ...warn].map((c) => `${c.result} ${c.check} ${c.target}: ${c.measured} (needs ${c.threshold})`);
  return { t: k.t, result: bad.length ? 'fail' : warn.length ? 'warn' : 'ok', label: [`${k.t.toFixed(2)} s · ${k.reason}`, ...lines].join('\n') };
});

type Notice = { kind: 'info' | 'warn' | 'error'; text: string } | null;

export function App() {
  const [ready, setReady] = useState<{ workspace: string } | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const history = useRef<History | null>(null);
  const base = useRef<Tl | null>(null); // what is on disk as far as this editor knows
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  const [safe, setSafe] = useState(true);
  const [picking, setPicking] = useState(false);
  const [camDraft, setCamDraft] = useState<{ x: number; y: number; zoom: number } | null>(null);
  const [conflict, setConflict] = useState<{ conflicts: Conflict[]; disk: Tl; choices: Record<string, Choice> } | null>(null);
  const [library, setLibrary] = useState<api.Library | null>(null);
  const [choosing, setChoosing] = useState<Choosing | null>(null); // an element of the app: to lift it, to turn the selected piece into it, or to hide it there
  const [backdrop, setBackdrop] = useState(false);
  const [moments, setMoments] = useState<{ list: api.Moment[]; of: Tl } | null>(null);
  const [checks, setChecks] = useState<{ of: string; marks: Mark[]; summary: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // a long tool run (conversion)
  const [ask, setAsk] = useState<{ message: string; answer(ok: boolean): void } | null>(null);
  const viewer = useRef<ViewerApi>(null);
  const viewerReady = useRef(false);

  const tl = history.current?.timeline ?? null;
  const dirty = !!tl && !!base.current && serialize(tl) !== serialize(base.current);

  useEffect(() => {
    api.loadState().then((s) => {
      history.current = new History(s.timeline);
      base.current = s.timeline;
      setErrors(s.errors);
      setReady({ workspace: s.workspace });
    }).catch((e) => setFatal(e.message));
    api.library().then(setLibrary).catch(() => {});
  }, []);
  const confirmAsk = useCallback((message: string) => new Promise<boolean>((done) => setAsk({ message, answer: (ok) => { setAsk(null); done(ok); } })), []);

  // ---------- preview ----------
  const seekBusy = useRef(false), wanted = useRef<number | null>(null);
  const seek = useCallback(async (to: number) => {
    setT(to);
    wanted.current = to;
    if (!viewerReady.current || seekBusy.current) return; // while one seek runs, only the last of the later ones is drawn
    seekBusy.current = true;
    try { while (wanted.current !== null) { const x = wanted.current; wanted.current = null; await viewer.current?.seek(x); } } finally { seekBusy.current = false; }
  }, []);

  const view = useRef((x: Tl) => x); // what the preview shows of the timeline ("Background only")
  const refresh = useCallback(async (next: Tl, prev: Tl | null) => {
    bump();
    if (!viewerReady.current) return;
    // The page is built for one frame size and fps; the duration is just a number of the timeline.
    const frame = (v: Tl['video']) => `${v.width}x${v.height}@${v.fps}`;
    if (prev && (frame(prev.video) !== frame(next.video) || serialize(prev.projection) !== serialize(next.projection))) {
      viewerReady.current = false; viewer.current?.reload(); return;
    }
    await viewer.current?.update(view.current(next));
    await viewer.current?.seek(tRef.current);
  }, []);
  const tRef = useRef(0);
  tRef.current = t;

  // Server validation of the current state (the CLI's own checks), debounced.
  const validateTimer = useRef<number | undefined>(undefined);
  const revalidate = useCallback((next: Tl) => {
    clearTimeout(validateTimer.current);
    validateTimer.current = window.setTimeout(() => api.validate(next).then(setErrors).catch(() => {}), 250);
  }, []);

  const edit = useCallback((ops: Op[]) => {
    const h = history.current;
    if (!h || !ops.length) return;
    const prev = h.timeline;
    try { h.edit(ops); } catch (e) { setNotice({ kind: 'error', text: (e as Error).message }); return; }
    refresh(h.timeline, prev);
    revalidate(h.timeline);
  }, [refresh, revalidate]);
  const undo = useCallback(() => { const h = history.current; if (!h?.canUndo) return; const p = h.timeline; h.undo(); refresh(h.timeline, p); revalidate(h.timeline); }, [refresh, revalidate]);
  const redo = useCallback(() => { const h = history.current; if (!h?.canRedo) return; const p = h.timeline; h.redo(); refresh(h.timeline, p); revalidate(h.timeline); }, [refresh, revalidate]);

  // ---------- playback: a real-time loop that skips frames when a seek is slow (doc 03 §2) ----------
  useEffect(() => {
    if (!playing || !tl) return;
    let stop = false;
    const start = performance.now(), from = tRef.current >= tl.video.duration ? 0 : tRef.current;
    let stopAudio: (() => void) | null = null;
    audio.play(tl.tracks.audio ?? [], from, tl.video.duration).then((s) => { if (stop) s(); else stopAudio = s; }).catch(() => {});
    const loop = async () => {
      while (!stop) {
        const now = Math.min(tl.video.duration, from + (performance.now() - start) / 1000);
        setT(now);
        await viewer.current?.seek(now);
        if (now >= tl.video.duration) { setPlaying(false); break; }
        await new Promise((r) => requestAnimationFrame(r));
      }
    };
    loop();
    return () => { stop = true; stopAudio?.(); };
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- save, conflicts and disk changes ----------
  const doSave = useCallback(async (timeline: Tl, against: Tl) => {
    setSaving(true);
    try {
      const r = await api.save(against, timeline);
      if (r.kind === 'saved') {
        base.current = r.timeline;
        const h = history.current!;
        const prev = h.timeline;
        if (r.applied.length) { h.reset(r.timeline); refresh(r.timeline, prev); } else bump();
        setConflict(null);
        setNotice({ kind: 'info', text: r.applied.length ? `Saved and merged ${r.applied.length} change(s) from disk. ${r.message}` : `Saved. ${r.message}` });
      } else if (r.kind === 'conflict') {
        setConflict({ conflicts: r.conflicts, disk: r.disk, choices: Object.fromEntries(r.conflicts.map((c) => [c.id, 'mine'])) });
      } else setErrors(r.errors);
    } catch (e) { setNotice({ kind: 'error', text: (e as Error).message }); }
    finally { setSaving(false); }
  }, [refresh]);
  const save = useCallback(() => { const h = history.current; if (h && base.current && !errors.length) doSave(h.timeline, base.current); }, [doSave, errors.length]);

  const ownDisk = useRef<string | null>(null); // the report of a tool run whose commit is about to arrive
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!ready) return;
    return api.onDiskChange((e) => {
      const h = history.current!;
      if (!dirtyRef.current) {
        const prev = h.timeline;
        h.reset(e.timeline);
        base.current = e.timeline;
        refresh(e.timeline, prev);
        revalidate(e.timeline);
        setNotice({ kind: 'info', text: ownDisk.current ?? `${e.author} changed the composition: ${e.summary}` });
        ownDisk.current = null;
      } else setNotice({ kind: 'warn', text: `${e.author} changed the composition (${e.summary}). Your edits will be merged by element when you save.` });
    });
  }, [ready, refresh, revalidate]);

  // ---------- adding elements at the playhead ----------
  const addCaption = useCallback(() => {
    const h = history.current; if (!h) return;
    const id = nextId(h.timeline, 'captions');
    const start = Math.round(tRef.current * 100) / 100, end = Math.min(h.timeline.video.duration, Math.round((start + 2) * 100) / 100);
    if (end <= start) return;
    edit([{ op: 'add', collection: 'captions', element: { id, start, end, text: 'New caption' } }]);
    setSelected(id);
  }, [edit]);
  const addTitleHere = useCallback(() => {
    const h = history.current; if (!h) return;
    const id = nextId(h.timeline, 'captions');
    try { edit(addTitle(h.timeline, id, tRef.current, viewer.current?.safeBox() ?? undefined)); setSelected(id); }
    catch (e) { setNotice({ kind: 'warn', text: (e as Error).message }); }
  }, [edit]);
  const addCameraKey = useCallback(() => {
    const h = history.current; if (!h) return;
    const id = nextId(h.timeline, 'camera');
    const prev = [...h.timeline.tracks.camera].sort((a, b) => a.t - b.t).filter((k) => k.t <= tRef.current).at(-1);
    edit([{ op: 'add', collection: 'camera', element: { id, t: Math.round(tRef.current * 100) / 100, x: prev?.x ?? 0.5, y: prev?.y ?? 0.5, zoom: prev?.zoom ?? 1, ease: 'inOutCubic' } }]);
    setSelected(id);
  }, [edit]);
  const remove = useCallback((id: string) => { edit([{ op: 'remove', id }]); setSelected(null); }, [edit]);
  const tryEdit = useCallback((make: () => Op[]) => { try { edit(make()); } catch (e) { setNotice({ kind: 'warn', text: (e as Error).message }); } }, [edit]);

  /** End of the scene under the playhead: where new scenes go. */
  const boundary = () => { const h = history.current!; return blocks(h.timeline).find((b) => tRef.current >= b.start && tRef.current < b.end)?.end ?? h.timeline.video.duration; };
  const insertRoute = useCallback(async (route: string) => {
    try { const f = await api.fragment(route); const at = boundary(); tryEdit(() => insertBlock(history.current!.timeline, f, at)); seek(at); }
    catch (e) { setNotice({ kind: 'warn', text: (e as Error).message }); }
  }, [tryEdit, seek]);
  const insertTemplate = useCallback(async (template: string) => {
    const h = history.current!;
    for (let n = 1; n < 100; n++) {
      const id = n === 1 ? template : `${template}-${n}`;
      if (locate(h.timeline, id)) continue;
      try { await api.newScene(template, id); }
      catch (e) { if (/already exists/.test((e as Error).message)) continue; setNotice({ kind: 'error', text: (e as Error).message }); return; }
      const tl = history.current!.timeline, at = boundary();
      const fragment: Tl = { ...tl, video: { ...tl.video, duration: 3 }, scenes: [{ id, kind: 'free', start: 0, end: 3 }],
        tracks: { camera: [], cursor: [], actions: [], captions: [], audio: [] } };
      tryEdit(() => insertBlock(tl, fragment, at));
      seek(at);
      return;
    }
  }, [tryEdit, seek]);
  const addAudio = useCallback(async (src: string) => {
    const h = history.current!, dur = h.timeline.video.duration, start = Math.round(tRef.current * 100) / 100;
    try {
      const b = await audio.buffer(src);
      const id = nextId(h.timeline, 'audio');
      edit([{ op: 'add', collection: 'audio', element: { id, src, start, in: 0, out: Math.round(Math.min(b.duration, dur - start) * 1000) / 1000 } }]);
      setSelected(id);
    } catch (e) { setNotice({ kind: 'error', text: `${src}: ${(e as Error).message}` }); }
  }, [edit]);
  const runChecks = useCallback(async () => {
    const h = history.current; if (!h) return;
    const of = serialize(h.timeline);
    setChecking(true);
    try {
      const run = await api.check(h.timeline);
      const marks = marksOf(run.keyframes);
      const fails = marks.filter((m) => m.result === 'fail').length, warns = marks.filter((m) => m.result === 'warn').length;
      const summary = fails ? `${fails} keyframe(s) fail the checks` : warns ? `Checks pass, ${warns} warning(s)` : 'All checks pass';
      setChecks({ of, marks, summary });
      setNotice({ kind: fails ? 'error' : warns ? 'warn' : 'info', text: `${summary} (${marks.length} keyframes). The marks on the ruler show where.` });
    } catch (e) { setNotice({ kind: 'error', text: `Checks: ${(e as Error).message}` }); }
    finally { setChecking(false); }
  }, []);
  const closeMoments = useCallback(() => setMoments(null), []);
  const showMoments = useCallback(async () => {
    const of = history.current?.timeline; if (!of) return;
    setBusy('Capturing the moments…');
    try { setMoments({ list: await api.moments(of), of }); } catch (e) { setNotice({ kind: 'error', text: `Moments: ${(e as Error).message}` }); }
    finally { setBusy(null); }
  }, []);
  const convertLayer = useCallback(async (id: string) => {
    setBusy(`Converting ${id} to shapes…`);
    try { const m = await api.convert(id); ownDisk.current = m; setNotice({ kind: 'info', text: m }); }
    catch (e) { setNotice({ kind: 'error', text: (e as Error).message }); }
    finally { setBusy(null); }
  }, []);

  // ---------- keyboard (doc 03 §5b) ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if (typing) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (!history.current) return;
      const frame = 1 / history.current.timeline.video.fps, dur = history.current.timeline.video.duration;
      const k = e.key.toLowerCase();
      if (e.key === ' ' || k === 'k') { e.preventDefault(); setPlaying((p) => (e.key === ' ' ? !p : false)); }
      else if (k === 'l') setPlaying(true);
      else if (k === 'j') { setPlaying(false); seek(Math.max(0, tRef.current - 1)); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); setPlaying(false); seek(Math.max(0, Math.round((tRef.current - frame) / frame) * frame)); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setPlaying(false); seek(Math.min(dur, Math.round((tRef.current + frame) / frame) * frame)); }
      else if (k === 'c') addCaption();
      else if (k === 'm') addCameraKey();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        const at = locate(history.current.timeline, selected);
        if (at && ['captions', 'camera', 'cursor', 'audio', 'layers'].includes(at.collection)) remove(selected);
      } else if (e.key === 'Escape') { setSelected(null); setPicking(false); setChoosing(null); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [save, undo, redo, seek, addCaption, addCameraKey, remove, selected]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirtyRef.current) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, []);

  // A drag in the preview is drawn as it goes, always from the last position: what comes while one is drawn waits.
  const draft = useRef<{ next: Tl | null; busy: boolean }>({ next: null, busy: false });
  const showDraft = useCallback(async (next: Tl) => {
    const d = draft.current;
    d.next = next;
    if (d.busy) return;
    d.busy = true;
    try { while (d.next) { const x = d.next; d.next = null; await viewer.current?.update(x); await viewer.current?.seek(tRef.current); } } finally { d.busy = false; }
  }, []);
  // Lifting from a stage scene, whose app is hidden: the preview shows the app until an element is chosen.
  const liftScene = choosing ? tl?.scenes.find((s) => t >= s.start && t < s.end) : undefined;
  const bare = liftScene?.kind === 'product' && liftScene.stage ? liftScene.id : null;
  useEffect(() => {
    if (!bare) return;
    showDraft(appView(history.current!.timeline, bare));
    return () => { showDraft(history.current!.timeline); };
  }, [bare, showDraft]);

  const bgScene = backdrop ? selected : null;
  useEffect(() => {
    view.current = bgScene ? (x) => backdropOnly(x, bgScene) : (x) => x;
    if (viewerReady.current && history.current) showDraft(view.current(history.current.timeline));
  }, [bgScene, showDraft]);
  // What the timeline alone tells of the finish (calm, stillness, message, brand) is marked on every edit.
  const live = useMemo(() => { try { return tl ? marksOf(finishTiming(tl)) : []; } catch { return []; } }, [tl]); // a timeline with errors has no marks

  // ---------- viewer mode for the selection ----------
  const sel = tl && selected ? locate(tl, selected) : null;
  const mode: ViewerMode = useMemo(() => {
    if (choosing) return { kind: 'pick', label: { layer: 'Click the element to lift to a layer', morph: 'Click the element the piece turns into', hide: 'Click the element to hide inside the piece' }[choosing] };
    if (picking && sel?.collection === 'cursor') return { kind: 'pick', label: 'Click the element the cursor should point at' };
    if (sel?.collection === 'camera') { const k = sel.element as unknown as { x: number; y: number; zoom: number }; return { kind: 'camera', ...(camDraft ?? { x: k.x, y: k.y, zoom: k.zoom }) }; }
    if (sel?.collection === 'layers' || (sel?.collection === 'captions' && (sel.element as unknown as { style?: string }).style === 'title')) return { kind: 'box', id: sel.element.id, of: sel.collection, label: 'Drag to move, drag the corner to scale' };
    return { kind: 'none' };
  }, [picking, choosing, sel, camDraft]);
  useEffect(() => { setPicking(false); setCamDraft(null); setBackdrop(false); setChoosing((c) => (c === 'layer' ? c : null)); }, [selected]);
  // Selecting a point moves the playhead to it, so the preview shows what is being edited.
  useEffect(() => { if (sel && 't' in sel.element) seek(sel.element.t as number); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  if (fatal) return <div className="fatal"><h1>Ekorin Studio</h1><p>{fatal}</p></div>;
  if (!ready || !tl) return <div className="fatal"><p>Loading the composition…</p></div>;

  const marks = checks && checks.of === serialize(tl) ? checks.marks : live; // those of an older timeline are hidden
  const status = busy ?? (saving ? 'Saving…' : checking ? 'Checking…' : errors.length ? `${errors.length} problem(s)` : dirty ? 'Unsaved changes' : 'Saved');

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">Ekorin Studio <span>· {ready.workspace}</span></div>
        <div className="tools">
          <button className="btn icon" onClick={undo} disabled={!history.current?.canUndo} title="Undo (Ctrl+Z)">↶</button>
          <button className="btn icon" onClick={redo} disabled={!history.current?.canRedo} title="Redo (Ctrl+Shift+Z)">↷</button>
          <span className="sep" />
          <button className="btn" onClick={addCaption} title="New caption at the playhead (C)">+ Caption</button>
          <button className="btn" onClick={addTitleHere} title="New title at the playhead, in the colors of its scene">+ Title</button>
          <button className="btn" onClick={addCameraKey} title="Camera keyframe at the playhead (M)">+ Camera key</button>
          <select className="btn" aria-label="Add audio at the playhead" value="" onChange={(e) => { if (e.target.value) addAudio(e.target.value); }}>
            <option value="">+ Audio</option>
            {library?.audio.map((a) => <option key={a.src} value={a.src}>{a.src.split('/').at(-1)}{a.licensed ? '' : ' (no license row)'}</option>)}
            {library && !library.audio.length && <option disabled>No files in audio/</option>}
          </select>
          <button className={`btn${choosing === 'layer' ? ' active' : ''}`} onClick={() => setChoosing((c) => (c === 'layer' ? null : 'layer'))} title="Click an element of the product in the preview to animate it as a layer">{choosing === 'layer' ? 'Click an element…' : 'Lift layer'}</button>
          <span className="sep" />
          <button className="btn" onClick={runChecks} disabled={checking || errors.length > 0} title="Legibility checks of doc 02 §7 on this timeline (saved or not)">{checking ? 'Checking…' : 'Check'}</button>
          <button className="btn" onClick={showMoments} disabled={!!busy || errors.length > 0} title="A frame of each title side by side, with the margins they share">Moments</button>
          <span className="sep" />
          <label className="toggle"><input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /> Safe zone</label>
        </div>
        <div className={`status ${errors.length ? 'bad' : dirty ? 'dirty' : 'ok'}`} aria-live="polite">{status}</div>
        <button className="btn primary" onClick={save} disabled={!dirty || saving || errors.length > 0} title="Save and commit as studio (Ctrl+S)">Save</button>
      </header>

      <nav className="scenes">
        <h2>Scenes</h2>
        <ul>
          {tl.scenes.map((s, i) => (
            <li key={s.id} className="scene">
              <button className={`scene-main${t >= s.start && t < s.end ? ' current' : ''}`} onClick={() => seek(s.start)}>
                <b>{s.id}</b><small>{s.kind === 'product' ? s.route : 'free'} · {s.start}–{s.end} s</small>
              </button>
              <span className="scene-tools">
                <button className="btn icon small" disabled={i === 0} aria-label={`Move ${s.id} earlier`} title="Move earlier" onClick={() => tryEdit(() => moveScene(tl, s.id, i - 1))}>↑</button>
                <button className="btn icon small" disabled={i === tl.scenes.length - 1} aria-label={`Move ${s.id} later`} title="Move later" onClick={() => tryEdit(() => moveScene(tl, s.id, i + 1))}>↓</button>
                {s.kind === 'product' && <button className="btn icon small" aria-label={`Duplicate ${s.id}`} title="Duplicate (reuse this verified scene)" onClick={() => tryEdit(() => duplicateScene(tl, s.id))}>⧉</button>}
              </span>
            </li>
          ))}
        </ul>
        <select className="btn add-scene" aria-label="Add a scene after the current one" value="" onChange={(e) => {
          const [kind, name] = e.target.value.split(':');
          if (kind === 'route') insertRoute(name); else if (kind === 'free') insertTemplate(name);
        }}>
          <option value="">+ Scene after current</option>
          <optgroup label="Verified route">
            {library?.routes.map((r) => <option key={r.route} value={`route:${r.route}`} disabled={r.problems.length > 0} title={r.problems.join('; ')}>{r.route}{r.problems.length ? ' (evidence not current)' : ''}</option>)}
          </optgroup>
          <optgroup label="Free scene from template">
            {library?.templates.map((x) => <option key={x} value={`free:${x}`}>{x}</option>)}
          </optgroup>
        </select>
      </nav>

      <main className="stage">
        <Viewer ref={viewer} size={tl.video} safe={safe} mode={mode}
          onReady={() => { viewerReady.current = true; viewer.current?.update(view.current(history.current!.timeline)).then(() => viewer.current?.seek(tRef.current)); }}
          onError={(m) => setNotice({ kind: 'error', text: m })}
          onCamera={(v, done) => {
            if (!selected) return;
            if (done) { setCamDraft(null); edit([{ op: 'update', id: selected, set: { x: Math.round(v.x * 1000) / 1000, y: Math.round(v.y * 1000) / 1000, zoom: v.zoom } }]); return; }
            setCamDraft(v);
            const h = history.current!;
            const preview = structuredClone(h.timeline);
            Object.assign(preview.tracks.camera.find((k) => k.id === selected)!, v);
            viewer.current?.update(preview).then(() => viewer.current?.seek(tRef.current));
          }}
          onMove={(m, done) => {
            const h = history.current!;
            if (!selected) return;
            const ops = poseOps(h.timeline, selected, tRef.current, m);
            if (done) { draft.current.next = null; edit(ops); } else if (ops.length) showDraft(applyAll(h.timeline, ops).timeline);
          }}
          onPick={(selector) => {
            if (choosing && choosing !== 'layer') {
              const h = history.current!, what = choosing;
              setChoosing(null);
              if (!selected) return;
              if (what === 'morph') {
                const id = nextId(h.timeline, 'layers');
                tryEdit(() => morphInto(h.timeline, selected, selector, tRef.current));
                if (locate(h.timeline, id)) setSelected(id);
                return;
              }
              const l = h.timeline.tracks.layers!.find((x) => x.id === selected)!, end = h.timeline.scenes.find((s) => s.id === l.scene)!.end;
              edit([{ op: 'update', id: selected, set: { hide: [...(l.hide ?? []), { source: selector, until: end }] } }]);
              return;
            }
            if (choosing) { setChoosing(null); const h = history.current!, id = nextId(h.timeline, 'layers'); tryEdit(() => liftLayer(h.timeline, selector, tRef.current)); if (locate(h.timeline, id)) setSelected(id); return; }
            setPicking(false); if (selected) edit([{ op: 'update', id: selected, set: { target: selector } }]);
          }} />
        {notice && <div className={`notice ${notice.kind}`} role="status">{notice.text}<button onClick={() => setNotice(null)} aria-label="Dismiss">×</button></div>}
      </main>

      <Inspector timeline={tl} selected={selected} t={t} picking={picking} dirty={dirty} onEdit={edit} onDelete={remove} onPick={setPicking}
        onConfirm={confirmAsk} onConvert={convertLayer} onSeek={(x) => { setPlaying(false); seek(x); }}
        onTitle={(id, on) => tryEdit(() => titleOps(tl, id, on, viewer.current?.safeBox() ?? undefined))} onLook={(id, look) => tryEdit(() => lookOps(tl, id, look))}
        onSceneLength={(id, s) => tryEdit(() => resizeScene(tl, id, s))} onTransition={(id, s) => edit(transitionOps(id, s))}
        onTitleStyle={(id, s) => edit(titleStyleOps(tl, id, s))} onDrift={(id) => tryEdit(() => driftOps(tl, id, tRef.current))}
        choosing={choosing} onChoose={setChoosing} backdrop={backdrop} onBackdrop={setBackdrop} onShapes={() => { viewerReady.current = false; viewer.current?.reload(); }} />

      <footer className="dock">
        <div className="transport">
          <button className="btn icon" onClick={() => seek(0)} title="Start">⏮</button>
          <button className="btn icon play" onClick={() => setPlaying((p) => !p)} title="Play/pause (Space)">{playing ? '⏸' : '▶'}</button>
          <span className="time">{fmtTime(t)} <span>/ {fmtTime(tl.video.duration)}</span></span>
          {errors.length > 0 && <details className="problems"><summary>{errors.length} problem(s) — saving is blocked</summary><ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></details>}
        </div>
        <Timeline timeline={tl} t={t} selected={selected} marks={marks} onSeek={(x) => { setPlaying(false); seek(x); }} onSelect={setSelected} onEdit={edit} onResizeScene={(id, s) => tryEdit(() => resizeScene(tl, id, s))} />
      </footer>

      {moments && <Moments list={moments.list} timeline={moments.of} safe={viewer.current?.safeArea() ?? null} onClose={closeMoments}
        onOpen={(m) => { setMoments(null); setPlaying(false); setSelected(locate(tl, m.id) ? m.id : null); seek(m.t); }} />}

      {ask && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ask-title">
          <div className="dialog small">
            <h2 id="ask-title">Confirm</h2>
            <p>{ask.message}</p>
            <div className="actions">
              <button className="btn" onClick={() => ask.answer(false)}>No, keep it</button>
              <button className="btn primary" autoFocus onClick={() => ask.answer(true)}>Yes</button>
            </div>
          </div>
        </div>
      )}

      {conflict && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
          <div className="dialog">
            <h2 id="conflict-title">The composition changed on disk</h2>
            <p>These elements were changed both here and on disk. Choose which version to keep for each; everything else is merged.</p>
            {conflict.conflicts.map((c) => (
              <fieldset key={c.id} className="conflict">
                <legend>{c.id}</legend>
                {(['mine', 'theirs'] as Choice[]).map((side) => (
                  <label key={side} className={conflict.choices[c.id] === side ? 'chosen' : ''}>
                    <input type="radio" name={c.id} checked={conflict.choices[c.id] === side}
                      onChange={() => setConflict({ ...conflict, choices: { ...conflict.choices, [c.id]: side } })} />
                    <b>{side === 'mine' ? 'Yours' : 'On disk'}</b>
                    <code>{c[side] === 'removed' ? 'removed' : JSON.stringify(c[side])}</code>
                  </label>
                ))}
              </fieldset>
            ))}
            <div className="actions">
              <button className="btn" onClick={() => setConflict(null)}>Cancel</button>
              <button className="btn primary" onClick={() => {
                const resolved = resolve(base.current!, history.current!.timeline, conflict.disk, conflict.conflicts, conflict.choices);
                const h = history.current!; const prev = h.timeline;
                h.reset(resolved); base.current = conflict.disk; refresh(resolved, prev);
                doSave(resolved, conflict.disk);
              }}>Keep these and save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
