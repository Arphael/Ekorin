// Film templates: a story without coordinates becomes a timeline placed in the frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { composeStory, validateStory, type PieceSize, type Story, type StoryOptions } from './story.ts';
import { validateTimeline, type Timeline } from './timeline.ts';
import { FORMATS } from './reframe.ts';
import { contrastRatio, safeArea, safeBox, timingChecks } from '../checks/checks.ts';
import { finishTiming } from '../checks/finish.ts';
import type { Steps } from '../cli/steps.ts';

const STEPS: Steps = JSON.parse(readFileSync(join(import.meta.dirname, '../../examples/gear-catalog-vue/contracts/route-a/v1.0/steps.json'), 'utf8'));
const story = (): Story => ({
  format: 'ekorin.story/1', route: 'route-a', look: 'dark',
  opening: { title: 'Your kit,\nconsidered.' },
  moments: [
    { title: 'Find it.', after: 'search-lens', piece: 'testid=gear-g-007' },
    { title: 'Choose it.', after: 'otterlens-two', piece: '.drawer' },
    { title: 'Saved.', after: 'saved-toast', piece: 'testid=saved-selection' },
  ],
  closing: { title: 'Gear Catalog', call: 'Plan your next shoot' },
});
const SIZES = { 'moment-1': { w: 528, h: 700 }, 'moment-2': { w: 840, h: 1500 }, 'moment-3': { w: 900, h: 620 } };
const build = (format = '16:9', s = story()) => {
  const [width, height] = FORMATS[format], area = safeArea({}, width, height);
  return { width, height, box: safeBox(area, width, height), ...composeStory(s, STEPS, { width, height, fps: 30, box: safeBox(area, width, height), sizes: SIZES }) };
};

test('a story is checked against the verified steps', () => {
  assert.deepEqual(validateStory(story(), STEPS), []);
  const bad = (change: (s: any) => void) => { const s = story(); change(s); return validateStory(s, STEPS).join('\n'); };
  assert.match(bad((s) => { s.format = 'x'; }), /ekorin\.story\/1/);
  assert.match(bad((s) => { s.moments[1].after = 'nope'; }), /moments\[1\]\.after: route-a has no step "nope"/);
  assert.match(bad((s) => { s.moments[0].after = 'saved-toast'; }), /moments\[1\]\.after: .* comes before/);
  assert.match(bad((s) => { s.moments[0].title = ' '; }), /moments\[0\]\.title/);
  assert.match(bad((s) => { delete s.moments[2].piece; }), /moments\[2\]\.piece/);
  assert.match(bad((s) => { s.moments = [s.moments[0]]; }), /2 to 5 moments/);
  assert.match(bad((s) => { s.closing = {}; }), /closing\.title/);
  assert.match(bad((s) => { s.look = 'pink'; }), /look/);
  assert.match(bad((s) => { s.extra = 1; }), /unknown field extra/);
  assert.match(validateStory(null as never, STEPS).join(), /object/);
});

for (const format of Object.keys(FORMATS)) test(`launch in ${format}: a valid timeline, its pieces inside the safe box and clear of the titles`, () => {
  const { timeline: tl, box, width, height } = build(format);
  assert.deepEqual(validateTimeline(tl, { 'route-a': STEPS }), []);
  const titles = tl.tracks.captions.filter((c) => c.id.startsWith('moment-'));
  assert.equal(titles.length, 3);
  for (const l of tl.tracks.layers!) {
    const size = SIZES[l.id as keyof typeof SIZES], title = titles.find((c) => c.id === `${l.id}-title`)!;
    for (const k of l.keyframes.filter((k) => k.opacity !== 0)) {
      const w = size.w * k.scale!, h = size.h * k.scale!, left = k.x! - w / 2, top = k.y! - h / 2;
      assert.ok(left >= box.left - 1 && left + w <= box.right + 1 && top >= box.top - 1 && top + h <= box.bottom + 1, `${format} ${l.id} ${JSON.stringify({ left, top, w, h, box })}`);
      const lines = title.text.split('\n'), size1 = title.size! * Math.min(width, height), below = title.y! * height + lines.length * size1 * 1.05;
      const right = title.x! * width + Math.max(...lines.map((x) => x.length)) * size1 * 0.5;
      assert.ok(top >= below || left >= right, `${format} ${l.id} is under its title`);
    }
  }
  assert.deepEqual([...timingChecks(tl), ...finishTiming(tl)].flatMap((x) => x.checks), [], 'nothing hurried, still, silent or small');
});

test('a piece uses the largest room the platform leaves free, not only the box of the titles', () => {
  for (const [platforms, format, w, h] of [[['tiktok', 'reels'], '9:16', 500, 900], [['youtube'], '16:9', 500, 1000]] as const) {
    const [width, height] = FORMATS[format], area = safeArea({ platforms }, width, height), box = safeBox(area, width, height);
    const frame = { width, height, fps: 30, box, sizes: { ...SIZES, 'moment-2': { w, h } } };
    const second = (tl: ReturnType<typeof composeStory>['timeline']) => tl.tracks.layers![1].keyframes[0];
    const small = second(composeStory(story(), STEPS, frame).timeline), { timeline } = composeStory(story(), STEPS, { ...frame, area }), large = second(timeline);
    assert.ok(large.scale! > small.scale! * 1.2, `${format}: ${small.scale} -> ${large.scale}`);
    for (const l of timeline.tracks.layers!) for (const k of l.keyframes.filter((k) => k.opacity !== 0)) {
      const s = frame.sizes[l.id as keyof typeof SIZES], [x0, x1, y0, y1] = [k.x! - s.w * k.scale! / 2, k.x! + s.w * k.scale! / 2, k.y! - s.h * k.scale! / 2, k.y! + s.h * k.scale! / 2];
      assert.ok(x0 >= area.left - 1 && x1 <= area.right + 1 && y0 >= area.top - 1 && y1 <= area.bottom + 1, `${format} ${l.id} leaves the safe area`);
      assert.ok(area.exclude.every((e) => x1 <= e.x0 + 1 || x0 >= e.x1 - 1 || y1 <= e.y0 + 1 || y0 >= e.y1 - 1), `${format} ${l.id} is under the platform's interface`);
    }
  }
});

test('a piece keeps what measuring it decided: its cut, its background and its corners', () => {
  const area = safeBox(safeArea({}, 1920, 1080), 1920, 1080);
  const { timeline } = composeStory(story(), STEPS, { width: 1920, height: 1080, fps: 30, box: area, sizes: { ...SIZES, 'moment-2': { w: 840, h: 1000, crop: { bottom: 320 }, background: '#ffffff', radius: 14 } } });
  assert.deepEqual(timeline.tracks.layers!.map((l) => [l.crop, l.background, l.radius]), [[undefined, undefined, undefined], [{ bottom: 320 }, '#ffffff', 14], [undefined, undefined, undefined]]);
  assert.deepEqual(validateTimeline(timeline, { 'route-a': STEPS }), []);
});

test('a wide piece with small texts is laid out narrower, until they can be read', () => {
  const box = safeBox(safeArea({}, 1080, 1920), 1080, 1920), frame = { width: 1080, height: 1920, fps: 30, box };
  const wide = { w: 1400, h: 700, text: 26 }, first = composeStory(story(), STEPS, { ...frame, sizes: { ...SIZES, 'moment-2': wide } });
  assert.deepEqual(Object.keys(first.narrower), ['moment-2']);
  const width = first.narrower['moment-2'];
  assert.ok(width < 700 && width > 300, String(width));
  const second = composeStory(story(), STEPS, { ...frame, sizes: { ...SIZES, 'moment-2': { w: width * 2, h: 900, text: 26, width } } });
  const l = second.timeline.tracks.layers![1];
  assert.equal(l.width, width);
  assert.ok(l.keyframes[1].scale! * 26 >= 0.026 * 1080, `${l.keyframes[1].scale}`);
  assert.deepEqual([second.narrower, second.warnings], [{}, []]);
});

test('beside short titles there is more room, and pieces share their left edge', () => {
  const box = safeBox(safeArea({}, 1920, 1080), 1920, 1080), frame = { width: 1920, height: 1080, fps: 30, box, sizes: { 'moment-1': { w: 800, h: 700 }, 'moment-2': { w: 1200, h: 500 }, 'moment-3': { w: 900, h: 620 } } };
  const left = (titles?: Record<string, number>) => composeStory(story(), STEPS, { ...frame, titles }).timeline.tracks.layers!.map((l) => {
    const k = l.keyframes.at(-1)!; return Math.round(k.x! - frame.sizes[l.id as keyof typeof SIZES].w * k.scale! / 2);
  });
  const [a, b, c] = left({ 'moment-1-title': 400, 'moment-2-title': 500, 'moment-3-title': 300 });
  assert.ok(Math.abs(a - b) <= 1 && Math.abs(b - c) <= 1, [a, b, c].join());
  assert.ok(a < left()[0] - 100 && a >= 96 + 500 + 50, String(a));
});

test('the app reaches each moment before its piece shows, and every title rests on its step', () => {
  const { timeline: tl } = build();
  const { actions, captions } = tl.tracks, layers = tl.tracks.layers!;
  const at = (step: string) => actions.find((a) => a.step.endsWith(`#${step}`))!.t;
  const shows = (id: string) => { const l = layers.find((x) => x.id === id)!; return l.morph?.start ?? l.keyframes[0].t; };
  assert.ok(at('search-lens') < shows('moment-1'));
  assert.ok(at('otterlens-two') < shows('moment-2') && at('otterlens-two') > layers[0].hold!, 'the piece before keeps its state');
  assert.ok(at('save-selection') < shows('moment-3'));
  assert.ok(actions.every((a) => !/reload|still/.test(a.step)), 'steps after the last moment are not filmed');
  const saved = captions.find((c) => c.id === 'moment-3-title')!;
  assert.equal(saved.proof, actions.at(-1)!.id);
  assert.equal(saved.evidence, 'routes/route-a/evidence/verify.json');
  assert.deepEqual(captions.slice(-2).map((c) => [c.text, c.end]), [['Gear Catalog', tl.video.duration], ['Plan your next shoot', tl.video.duration]]);
});

test('one thing at a time: a title leaves before a piece comes in, and a piece before the next', () => {
  for (const format of Object.keys(FORMATS)) for (const pace of ['slow', 'fast'] as const) {
    const { timeline: tl } = make({ pace }, story(), format), layers = tl.tracks.layers!, said = (id: string) => tl.tracks.captions.find((c) => c.id === id)!;
    assert.ok(layers.every((l) => !l.morph), 'different pieces do not turn into one another');
    const comes = (i: number) => layers[i].keyframes[0].t, gone = (i: number) => layers[i].keyframes.at(-1)!;
    assert.ok(said('opening').end < comes(0));
    layers.forEach((l, i) => {
      assert.deepEqual([l.keyframes[0].opacity, l.keyframes[1].opacity, gone(i).opacity], [0, 1, 0]);
      assert.ok(said(`moment-${i + 1}-title`).start < comes(i), 'its title comes first');
      if (i) assert.ok(gone(i - 1).t <= comes(i) + 0.07 && gone(i - 1).t > comes(i) - 0.2, `${gone(i - 1).t} ${comes(i)}`);
    });
    assert.ok(gone(layers.length - 1).t <= said('brand').start);
  }
});

test('a piece seen again in another state turns into itself', () => {
  const s = story(); s.moments[1] = { ...s.moments[0], title: 'Still there.', after: 'otterlens-two' };
  const { timeline: tl } = make({}, s), [a, b, c] = tl.tracks.layers!;
  clean(tl);
  assert.equal(b.morph!.from, a.id);
  assert.ok(!b.morph!.swap && !c.morph);
});

test('a first piece with a picture opens on it, close, and draws back to show the whole', () => {
  const s = story(), sizes = { ...SIZES, 'moment-1': { ...SIZES['moment-1'], picture: { x: 0, y: -60 } } };
  for (const template of ['launch', 'steps', 'spotlight'] as const) for (const format of Object.keys(FORMATS)) for (const pace of ['slow', 'fast'] as const) {
    const [width, height] = FORMATS[format], area = safeArea({}, width, height), frame = { width, height, fps: 30, area, box: safeBox(area, width, height) };
    const it = template === 'spotlight' ? { ...s, moments: s.moments.slice(0, 2) } : s, { timeline: tl } = composeStory(it, STEPS, { ...frame, sizes }, { template, pace });
    clean(tl);
    const [near, , whole] = tl.tracks.layers![0].keyframes, plain = composeStory(it, STEPS, { ...frame, sizes: SIZES }, { template, pace }).timeline.tracks.layers![0].keyframes[1];
    assert.ok(near.scale! > plain.scale! * 1.4 && near.opacity === 0);
    assert.ok(Math.abs(near.x! - width / 2) < 2, 'the picture is in the middle');
    // Its place is the usual one, but for the room of a longer breath.
    assert.ok(Math.abs(whole.x! - plain.x!) < width / 50 && whole.y === plain.y && whole.scale === plain.scale && whole.opacity === 1);
    const title = tl.tracks.captions.find((c) => c.id === 'moment-1-title')!, number = tl.tracks.captions.find((c) => c.id === 'moment-1-number');
    assert.ok(title.start > near.t + 1, 'its title waits');
    if (number) assert.equal(number.start, title.start, 'and its number with it');
  }
});

test('the rhythm changes: the moments in between are shorter, and the last one stays', () => {
  const s = story(); s.moments.splice(1, 0, { title: 'See it.', after: 'open-otterlens', piece: 'testid=detail' });
  const { timeline: tl } = make({}, s, '16:9', { ...SIZES, 'moment-4': SIZES['moment-3'] }), at = [1, 2, 3, 4].map((i) => tl.tracks.captions.find((c) => c.id === `moment-${i}-title`)!.start), [a, b, c, d] = [...at.slice(1), tl.tracks.captions.find((x) => x.id === 'brand')!.start].map((t, i) => t - at[i]);
  assert.ok(b < a && c < a && d > a, [a, b, c, d].join());
});

// ---------- movement and use of the frame ----------
const GROUP = { ...SIZES, 'moment-1': { w: 250, h: 150, text: 22 }, 'moment-1-2': { w: 250, h: 150, text: 22 }, 'moment-2': { w: 250, h: 150, text: 22 }, 'moment-2-2': { w: 250, h: 150, text: 22 } };
const grouped = () => { const s = story(); s.moments[0].piece = ['testid=a', 'testid=b']; s.moments[1].piece = ['testid=a', 'testid=c']; return s; };

test('a moment shows up to three pieces, one after another, and one seen again stays', () => {
  const bad = (piece: unknown) => { const s = story(); s.moments[0].piece = piece as never; return validateStory(s, STEPS).join(); };
  assert.equal(bad(['testid=a', 'testid=b', '.c']), '');
  for (const piece of [[], ['a', 'b', 'c', 'd'], ['a', ' '], ['a', 'a']]) assert.match(bad(piece), /moments\[0\]\.piece/);
  for (const format of Object.keys(FORMATS)) {
    const { timeline: tl } = make({}, grouped(), format, GROUP), by = (id: string) => tl.tracks.layers!.find((l) => l.id === id)!;
    clean(tl);
    const a = by('moment-1'), b = by('moment-1-2'), again = by('moment-2'), c = by('moment-2-2');
    assert.ok(b.keyframes[0].t > a.keyframes[0].t && b.keyframes[1].scale === a.keyframes[1].scale);
    const box = (l: typeof a) => { const k = l.keyframes[1], w = 250 * k.scale!, h = 150 * k.scale!; return [k.x! - w / 2, k.y! - h / 2, k.x! + w / 2, k.y! + h / 2]; }, [p, q] = [box(a), box(b)];
    assert.ok(q[0] >= p[2] || q[1] >= p[3], `${format}: they do not cover each other`);
    assert.equal(again.morph!.from, 'moment-1');
    assert.ok(a.keyframes.at(-1)!.opacity === 1 && b.keyframes.at(-1)!.opacity === 0 && !c.morph);
  }
});

test('small pieces whose words break are laid out as wide as their texts, and those of a group alike', () => {
  const s = { ...GROUP, 'moment-1': { ...GROUP['moment-1'], whole: 82 }, 'moment-1-2': { ...GROUP['moment-1-2'], whole: 78 } };
  const { narrower } = make({}, grouped(), '9:16', s);
  assert.deepEqual(narrower, { 'moment-1': 82, 'moment-1-2': 82 });
  assert.deepEqual(make({}, story(), '9:16', { ...SIZES, 'moment-2': { w: 90, h: 80, whole: 60 } }).narrower, { 'moment-2': 60 });
  assert.deepEqual(make({}, story(), '9:16', { ...SIZES, 'moment-2': { w: 120, h: 80, whole: 60, width: 60 } }).narrower, {});
});

test('the pieces of a group that would be too small are laid out narrower', () => {
  const big = { w: 700, h: 700, text: 28 }, { narrower, warnings } = make({}, grouped(), '16:9', { ...GROUP, 'moment-1': big, 'moment-1-2': big });
  assert.ok(narrower['moment-1'] >= 160 && narrower['moment-1'] < 350 && narrower['moment-1-2'] === narrower['moment-1'], JSON.stringify(narrower));
  assert.deepEqual(warnings, []);
});

test('in a row only the widest pieces give way', () => {
  const { narrower, warnings } = make({}, grouped(), '16:9', { ...GROUP, 'moment-1': { w: 900, h: 600, text: 28 }, 'moment-1-2': { w: 200, h: 90, text: 28 } });
  assert.deepEqual(Object.keys(narrower), ['moment-1'], JSON.stringify(narrower));
  assert.ok(narrower['moment-1'] > 250 && narrower['moment-1'] < 450, JSON.stringify(narrower));
  assert.deepEqual(warnings, []);
});

test('plays in a group: what the app already had comes in before the action', () => {
  const s = grouped(); s.moments[1].plays = true;
  const { timeline: tl } = make({}, s, '9:16', { ...GROUP, 'moment-2-2': { ...GROUP['moment-2-2'], there: true } }), act = tl.tracks.actions.find((a) => a.step.endsWith('#otterlens-two'))!;
  clean(tl);
  assert.ok(tl.tracks.layers!.find((l) => l.id === 'moment-2-2')!.keyframes[1].t <= act.t - 0.3, 'it has settled');
  assert.ok(tl.tracks.captions.find((c) => c.id === 'moment-2-title')!.start > act.t);
});

test('a piece that can just be read goes less close, instead of being too small', () => {
  const [width, height] = FORMATS['16:9'], tight = { w: 500, h: 900, text: 27 }, { warnings, timeline: tl } = make({}, story(), '16:9', { ...SIZES, 'moment-2': tight }), [, k, end] = tl.tracks.layers![1].keyframes;
  assert.deepEqual(warnings, []);
  assert.ok(k.scale! * 27 >= 0.026 * height && end.scale! > k.scale! && width > 0);
});

test('in a tall frame wide pieces of a group stay in a column, narrower', () => {
  const { narrower, warnings } = make({}, grouped(), '9:16', { ...GROUP, 'moment-1': { w: 940, h: 300, text: 26 }, 'moment-1-2': { w: 940, h: 120, text: 26 } });
  assert.ok(narrower['moment-1'] > 350 && narrower['moment-1'] < 470 && narrower['moment-1-2'] === narrower['moment-1'], JSON.stringify(narrower));
  assert.deepEqual(warnings, []);
});

test('plays in a group: what the action creates comes in after it', () => {
  const s = grouped(); s.moments[1].plays = true;
  const { timeline: tl } = make({}, s, '9:16', GROUP), act = tl.tracks.actions.find((a) => a.step.endsWith('#otterlens-two'))!, by = (id: string) => tl.tracks.layers!.find((l) => l.id === id)!;
  clean(tl);
  assert.ok(by('moment-2-2').keyframes[0].t > act.t && by('moment-2').keyframes[0].t <= act.t);
});

test('pieces travel: one leaves by a side and the next one comes from the opposite one', () => {
  for (const [format, axis] of [['9:16', 'y'], ['16:9', 'x']] as const) {
    const { timeline: tl } = make({}, story(), format), [, b] = tl.tracks.layers!, long = Math.max(...FORMATS[format]), k = b.keyframes;
    clean(tl);
    assert.ok(k[0][axis]! - k[1][axis]! > long * 0.04, 'comes from below, or from the right');
    assert.ok(k.at(-2)![axis]! - k.at(-1)![axis]! > long * 0.015, 'leaves up, or to the left');
    assert.ok(k[2].scale! / k[1].scale! >= 1.035, 'and goes closer while it is there');
  }
});

test('the opening may show the app under its title', () => {
  const s = story(); s.opening.piece = '.week';
  assert.deepEqual(validateStory(s, STEPS), []);
  assert.match(validateStory({ ...s, opening: { title: 'x', piece: 3 as never } }, STEPS).join(), /opening\.piece/);
  for (const format of Object.keys(FORMATS)) {
    const { timeline: tl } = make({}, s, format, { ...SIZES, 'opening-piece': { w: 800, h: 600 } }), l = tl.tracks.layers!.find((x) => x.id === 'opening-piece')!, title = tl.tracks.captions.find((c) => c.id === 'opening')!;
    clean(tl);
    assert.ok(l.keyframes[0].t > title.start && l.keyframes.at(-1)!.t <= tl.tracks.layers!.find((x) => x.id === 'moment-1')!.keyframes[0].t);
    assert.ok(l.hold! < tl.tracks.actions[0].t);
  }
});

test('in a tall frame, a piece too long to be read whole takes the width, goes down and scrolls', () => {
  const [width, height] = FORMATS['9:16'], area = safeArea({ platforms: ['tiktok', 'reels'] }, width, height), box = safeBox(area, width, height);
  const go = (size: PieceSize) => composeStory(story(), STEPS, { width, height, fps: 30, area, box, sizes: { ...SIZES, 'moment-3': size } });
  const wide = go({ w: 1000, h: 1800, text: 22 });
  assert.ok(wide.narrower['moment-3'] < 420, 'first it is laid out narrower');
  const { timeline: tl, warnings, narrower } = go({ w: 640, h: 1800, text: 22, width: 320 }), l = tl.tracks.layers![2], [, there, end] = l.keyframes;
  clean(tl);
  assert.deepEqual([warnings, narrower], [[], {}]);
  assert.ok(640 * there.scale! > (box.right - box.left) * 0.95, 'the whole width');
  const shown = (1800 - l.crop!.bottom! * 2) * there.scale!;
  assert.ok(there.y! + shown / 2 > height * 0.8 && shown > height * 0.4, 'down to the foot of the frame');
  assert.ok(end.scroll! > 5 && l.keyframes.at(-1)!.scroll! <= l.crop!.bottom!);
  assert.ok(l.keyframes.slice(1).every((k, i) => k.scroll! > (l.keyframes[i].scroll ?? 0)), 'it never stops');
  // As the last piece it stays under the brand until the end.
  const last = l.keyframes.at(-1)!, call = tl.tracks.captions.find((c) => c.id === 'call')!;
  assert.ok(last.opacity === 1 && last.t === tl.video.duration && last.y! - shown / 2 > (call.y! + call.size!) * width + 20);
});

test('plays: the piece settles, the app acts on it, and then its title says so', () => {
  const s = story(); s.moments[1].plays = true;
  assert.deepEqual(validateStory(s, STEPS), []);
  for (const template of ['launch', 'steps', 'spotlight'] as const) for (const pace of ['slow', 'medium', 'fast'] as const) {
    const it = template === 'spotlight' ? { ...s, moments: s.moments.slice(0, 2) } : s, { timeline: tl } = make({ template, pace }, it);
    clean(tl);
    const piece = tl.tracks.layers![1], act = tl.tracks.actions.find((a) => a.step.endsWith('#otterlens-two'))!, said = tl.tracks.captions.find((c) => c.id === 'moment-2-title')!;
    assert.ok(act.t >= piece.keyframes[1].t && act.t < piece.keyframes[2].t && (piece.hold === undefined || act.t < piece.hold), `${piece.keyframes[1].t} ${act.t}`);
    assert.ok(said.start > act.t && said.proof === act.id);
    assert.ok(tl.tracks.actions.filter((a) => a.t < piece.keyframes[0].t).some((a) => a.step.endsWith('#open-otterlens')), 'what leads to it goes before');
  }
  assert.ok(make({}, s).timeline.video.duration > make({}).timeline.video.duration);
});

test('plays: a text is typed letter by letter', () => {
  const s = story(); s.moments[0] = { title: 'Find it.', after: 'search-lens', piece: 'testid=search', plays: true };
  const { timeline: tl } = make({ pace: 'slow' }, s), act = tl.tracks.actions.find((a) => a.step.endsWith('#search-lens'))!;
  clean(tl);
  assert.ok(act.type! > 0.5 && tl.tracks.captions.find((c) => c.id === 'moment-1-title')!.start >= act.t + act.type!);
});

test('plays needs a step that does something to the piece', () => {
  const bad = (change: (s: Story) => void) => { const s = story(); change(s); return validateStory(s, STEPS).join(); };
  assert.match(bad((s) => { s.moments[0].plays = 'yes' as never; }), /plays must be true or false/);
  assert.match(bad((s) => { s.moments[1].after = 'open-otterlens'; s.moments[2] = { ...s.moments[2], after: 'otterlens-price', plays: true }; }), /moments\[2\]\.plays: no step does anything/);
  assert.match(bad((s) => { s.moments[2] = { ...s.moments[2], after: 'saved-name', plays: true }; }), /moments\[2\]\.plays: reload/);
});

test('the light starts low, goes with each piece and settles on the brand', () => {
  for (const look of ['dark', 'light'] as const) {
    const { timeline: tl } = make({}, { ...story(), look }), { keyframes } = (tl.scenes[0] as any).stage.light, by = (t: number) => keyframes.find((k: any) => Math.abs(k.t - t) < 0.01);
    assert.ok(keyframes[0].opacity <= 0.4 && keyframes.at(-1).opacity < 1);
    for (const l of tl.tracks.layers!) assert.ok(Math.abs(by(l.keyframes[1].t).x * 1920 - l.keyframes[1].x!) < 2, l.id);
    assert.equal(keyframes.at(-1).x, 0.5);
  }
  assert.match((make({ colors: ['#0f5c4d'] }, { ...story(), look: 'light' }).timeline.scenes[0] as any).stage.light.color, /^rgba\(255, ?255, ?255/, 'on paper, light and not a stain');
});

test('a long title gets smaller, and a piece that would be unreadable is reported', () => {
  const s = story(); s.moments[0].title = 'Every lens your crew could want.';
  const a = build('9:16', s), size = (i: number) => a.timeline.tracks.captions.find((c) => c.id === `moment-${i}-title`)!.size!;
  assert.ok(size(1) < size(3));
  const area = safeBox(safeArea({}, 1920, 1080), 1920, 1080);
  const r = composeStory(story(), STEPS, { width: 1920, height: 1080, fps: 30, box: area, sizes: { ...SIZES, 'moment-2': { w: 900, h: 4000, text: 28, width: 450 } } });
  assert.match(r.warnings.join(), /moment-2.*smaller piece/);
});

// ---------- the other templates and the brief ----------
const make = (options: StoryOptions, s = story(), format = '16:9', sizes: Record<string, PieceSize> = SIZES) => {
  const [width, height] = FORMATS[format], area = safeArea({}, width, height);
  return composeStory(s, STEPS, { width, height, fps: 30, area, box: safeBox(area, width, height), sizes }, options);
};
const clean = (tl: Timeline) => {
  assert.deepEqual(validateTimeline(tl, { 'route-a': STEPS }), []);
  assert.deepEqual([...timingChecks(tl), ...finishTiming(tl)].flatMap((x) => x.checks), []);
};
const only = (n: number) => { const s = story(); s.moments = s.moments.slice(-n); return s; };

test('spotlight tells one thing in 12 to 20 seconds, at any pace', () => {
  assert.deepEqual(validateStory(only(1), STEPS, 'spotlight'), []);
  assert.match(validateStory(story(), STEPS, 'spotlight').join(), /1 or 2 moments/);
  for (const n of [1, 2]) for (const pace of ['slow', 'medium', 'fast'] as const) for (const format of Object.keys(FORMATS)) {
    const { timeline } = make({ template: 'spotlight', pace }, only(n), format);
    assert.ok(timeline.video.duration >= 12 && timeline.video.duration <= 20, `${n} ${pace}: ${timeline.video.duration}`);
    clean(timeline);
  }
});

test('steps numbers its titles, above each one', () => {
  for (const format of Object.keys(FORMATS)) {
    const { timeline } = make({ template: 'steps' }, story(), format), { captions } = timeline.tracks;
    clean(timeline);
    assert.deepEqual(captions.filter((c) => c.id.endsWith('-number')).map((c) => c.text), ['1 / 3', '2 / 3', '3 / 3']);
    for (const i of [1, 2, 3]) {
      const [a, b] = ['number', 'title'].map((x) => captions.find((c) => c.id === `moment-${i}-${x}`)!);
      const [, height] = FORMATS[format], short = Math.min(...FORMATS[format]);
      assert.ok(a.y! * height + a.size! * short <= b.y! * height + 1 && a.x === b.x, `${format} ${i}`);
    }
  }
});

test('style.pace: the same film, faster or slower', () => {
  const [slow, medium, fast] = (['slow', 'medium', 'fast'] as const).map((pace) => make({ pace }).timeline);
  assert.deepEqual(make({}).timeline, medium);
  assert.ok(slow.video.duration > medium.video.duration * 1.1 && fast.video.duration < medium.video.duration * 0.9);
  for (const format of Object.keys(FORMATS)) for (const pace of ['slow', 'fast'] as const) clean(make({ pace }, story(), format).timeline);
});

test('video.duration_s: the film takes that long, or says it cannot', () => {
  const { timeline, warnings } = make({ duration: 28 });
  assert.equal(timeline.video.duration, 28);
  assert.deepEqual(warnings, []);
  clean(timeline);
  assert.match(make({ duration: 10 }).warnings.join(), /video\.duration_s.*10 s/);
});

test('style.captions false: pieces without titles, in the whole frame', () => {
  const { timeline, warnings } = make({ captions: false, template: 'steps' });
  assert.deepEqual(validateTimeline(timeline, { 'route-a': STEPS }), []);
  assert.deepEqual(timeline.tracks.captions.map((c) => c.id), ['opening', 'brand', 'call']);
  assert.ok(Math.abs(timeline.tracks.layers![1].keyframes[1].x! - 960) < 2);
  assert.match(warnings.join(), /style\.captions/);
});

test('brand.colors: the light and the call take the first color that is not a grey', () => {
  const lit = (o: StoryOptions, s = story()) => { const t = make(o, s).timeline; return [(t.scenes[0] as any).stage.light.color, t.tracks.captions.at(-1)!.color]; };
  assert.notDeepEqual(lit({ colors: ['#f4f5f7', '#b3261e'] }), lit({}));
  assert.deepEqual(lit({ colors: ['#f4f5f7', '#b3261e'] }), lit({ colors: ['#b3261e'] }));
  assert.deepEqual(lit({ colors: ['#ffffff', '#111111'] }), lit({}));
  const rgb = (h: string) => h.match(/[0-9a-f]{2}/gi)!.map((x) => parseInt(x, 16)) as [number, number, number];
  // Whatever the brand, titles and the call are read on the lit background.
  for (const look of ['dark', 'light'] as const) for (const c of ['#ffea00', '#0000ff', '#00ff66', '#b3261e', '#330033', '#ff00ff']) {
    const [light, call] = lit({ colors: [c] }, { ...story(), look });
    const [r, g, b, a] = light.match(/[\d.]+/g)!.map(Number), base = rgb(look === 'dark' ? '#343841' : '#f0ebe1');
    const under = base.map((x, i) => x * (1 - a) + [r, g, b][i] * a) as [number, number, number];
    for (const text of [call, look === 'dark' ? '#f4f5f7' : '#14231f']) assert.ok(contrastRatio(rgb(text), under) >= 4.5, `${look} ${c} ${text}: ${contrastRatio(rgb(text), under)}`);
  }
});

test('brand.cta, brand.logo and audio.music reach the film', () => {
  const s = story(); delete s.closing.call;
  assert.equal(make({ cta: 'Try it' }, s).timeline.tracks.captions.at(-1)!.text, 'Try it');
  assert.equal(make({ cta: 'Try it' }).timeline.tracks.captions.at(-1)!.text, 'Plan your next shoot', 'the story decides');
  for (const format of Object.keys(FORMATS)) {
    const { timeline: tl } = make({ logo: 'assets/logo.svg' }, story(), format), [logo, brand] = ['logo', 'brand'].map((id) => tl.tracks.captions.find((c) => c.id === id)!);
    clean(tl);
    assert.equal(logo.image, 'assets/logo.svg');
    assert.ok(logo.y! * FORMATS[format][1] + logo.size! * Math.min(...FORMATS[format]) < brand.y! * FORMATS[format][1]);
  }
  const { timeline } = make({ music: { file: 'audio/theme.mp3', seconds: 90 } }), d = timeline.video.duration, [clip] = timeline.tracks.audio;
  assert.deepEqual([clip.src, clip.start, clip.in, clip.out], ['../audio/theme.mp3', 0, 0, d]);
  assert.ok(clip.fadeIn! > 0 && clip.fadeOut! > 0);
  const short = make({ music: { file: 'audio/theme.mp3', seconds: 12 } });
  assert.equal(short.timeline.tracks.audio[0].out, 12);
  assert.match(short.warnings.join(), /audio\.music.*12 s/);
});

test('audio.voice is heard from the start, over a lower music', () => {
  const music = { file: 'audio/theme.mp3', seconds: 90 }, voice = { file: 'audio/voice.mp3', seconds: 9 }, both = make({ music, voice });
  clean(both.timeline);
  const d = both.timeline.video.duration, by = (id: string) => both.timeline.tracks.audio.find((c) => c.id === id)!;
  assert.deepEqual([by('voice').src, by('voice').start, by('voice').in, by('voice').out], ['../audio/voice.mp3', 0, 0, 9]);
  assert.ok(by('music').gain! <= -10 && !by('voice').gain);
  assert.deepEqual(both.warnings, []);
  assert.equal(make({ music }).timeline.tracks.audio[0].gain, undefined, 'alone, as it is');
  const long = make({ voice: { ...voice, seconds: 80 } });
  assert.equal(long.timeline.tracks.audio[0].out, d);
  assert.match(long.warnings.join(), /audio\.voice lasts 80 s/);
});

test('the logo, a brand of two lines and the call stay inside a short safe box', () => {
  const [width, height] = FORMATS['9:16'], area = safeArea({ platforms: ['tiktok', 'reels'] }, width, height), box = safeBox(area, width, height), s = story();
  s.closing.title = 'Gear\nCatalog';
  const { captions } = composeStory(s, STEPS, { width, height, fps: 30, area, box, sizes: SIZES }, { logo: 'assets/logo.svg' }).timeline.tracks;
  const [logo, call] = ['logo', 'call'].map((id) => captions.find((c) => c.id === id)!);
  assert.ok(logo.y! * height >= box.top && call.y! * height + call.size! * width * 1.05 <= box.bottom, `${logo.y! * height} ${call.y! * height}`);
});

test('an image caption is a title with a file of assets/', () => {
  const tl = make({ logo: 'assets/logo.svg' }).timeline, logo = tl.tracks.captions.find((c) => c.id === 'logo')!;
  for (const bad of ['../x.svg', 'assets/../../x.svg', 'https://x.test/a.svg', 'composition/x.svg']) {
    logo.image = bad;
    assert.match(validateTimeline(tl, { 'route-a': STEPS }).join(), /logo: image/, bad);
  }
});
