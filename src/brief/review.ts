// What the user is asked after watching a render, as much as review.interview says, and the sound the brief
// asks for that the film does not have. The agent asks; the answers go to brief.md, under "## Review".
import type { Timeline } from '../compose/timeline.ts';
import { audioFile } from '../render/audio.ts';
import { moments } from '../studio/edit.ts';

type Data = { review?: { interview?: string | null } | null; audio?: Record<string, unknown> | null } | null;

export function reviewQuestions(brief: Data, tl: Timeline): string[] {
  const level = brief?.review?.interview ?? 'detailed', change = 'If you could change one thing, what would it be?';
  if (level === 'off') return [];
  if (level === 'brief') return ['Does it tell what you wanted to tell?', change];
  const text = (id: string) => tl.tracks.captions.find((c) => c.id === id)!.text.replace(/\s+/g, ' ').trim();
  return [
    'After watching it once, what do you remember?',
    ...moments(tl).map((m) => `${m.t.toFixed(1)} s, "${text(m.id)}": is it clear, true and in your words?`),
    'Is the pace right? Where did you want it to go faster or to stay longer?',
    'Does it look like your brand: colors, logo, name and call to action?',
    ...(tl.tracks.audio?.length ? ['Is the sound right: level, start and end?'] : []),
    'Is anything missing, or in the way?',
    change,
  ];
}

export function missingAudio(brief: Data, tl: Timeline): string[] {
  const used = new Set((tl.tracks.audio ?? []).map((c) => audioFile(c.src)));
  return ['music', 'voice'].flatMap((k) => {
    const file = brief?.audio?.[k];
    return typeof file === 'string' && file && !used.has(file.replace(/\\/g, '/')) ? [`audio.${k}: ${file} is in the brief and not in the film: compose it again with a template, or add it in Studio`] : [];
  });
}
