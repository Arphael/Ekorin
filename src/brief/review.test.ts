import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingAudio, reviewQuestions } from './review.ts';
import type { Timeline } from '../compose/timeline.ts';

const title = (id: string, start: number, end: number, text: string) => ({ id, start, end, text, style: 'title', size: 0.12 });
const film = (audio: object[] = []) => ({ video: { duration: 12, width: 100, height: 100, fps: 30 }, tracks: { layers: [], audio, captions: [title('opening', 0, 4, 'Hello'), title('moment-1-title', 4, 9, 'Find\nit.'), title('brand', 9, 12, 'Gear')] } }) as unknown as Timeline;

test('the review asks as much as review.interview says, in detail when it says nothing', () => {
  const detailed = reviewQuestions({ review: { interview: 'detailed' } }, film());
  assert.match(detailed.join('\n'), /"Find it\."/, 'moment by moment');
  assert.ok(!/sound/i.test(detailed.join()), 'nothing about a sound it does not have');
  assert.deepEqual(reviewQuestions({}, film()), detailed);
  assert.deepEqual(reviewQuestions(null, film()), detailed);
  assert.match(reviewQuestions({}, film([{ id: 'voice', src: '../audio/v.mp3' }])).join(), /sound/i);
  const brief = reviewQuestions({ review: { interview: 'brief' } }, film());
  assert.ok(brief.length >= 1 && brief.length < detailed.length);
  assert.deepEqual(reviewQuestions({ review: { interview: 'off' } }, film()), []);
});

test('sound the brief asks for and the film does not have', () => {
  const brief = { audio: { music: 'audio/m.mp3', voice: 'audio\\v.mp3' } };
  assert.deepEqual(missingAudio(brief, film()).map((w) => w.split(':')[0]), ['audio.music', 'audio.voice']);
  assert.deepEqual(missingAudio(brief, film([{ id: 'a', src: '../audio/m.mp3' }, { id: 'b', src: '../audio/v.mp3' }])), []);
  assert.deepEqual(missingAudio({ audio: { music: null } }, film()), []);
  assert.deepEqual(missingAudio(null, film()), []);
});
