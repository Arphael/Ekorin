// What each network accepts, only where it says so itself (all read on 2026-12-24). No source, no limit.
export interface Limit {
  /** Characters of the text; count: how the network counts them. */
  text?: number; count?: 'x' | 'utf16'; title?: number; hashtags?: number; mentions?: number; banned?: RegExp;
  /** Seconds of the video. */
  seconds?: [number, number];
  sources: string[];
}
const YOUTUBE = { title: 100, text: 5000, banned: /[<>]/ };
const YOUTUBE_DOC = 'https://developers.google.com/youtube/v3/docs/videos';
const INSTAGRAM = { text: 2200, hashtags: 30, mentions: 20, sources: ['https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media'] };

export const LIMITS: Record<string, Limit> = {
  tiktok: { text: 2200, count: 'utf16', sources: ['https://developers.tiktok.com/doc/content-posting-api-reference-direct-post'] },
  reels: { ...INSTAGRAM, seconds: [3, 900] },
  'instagram-feed': INSTAGRAM,
  shorts: { ...YOUTUBE, seconds: [0, 180], sources: [YOUTUBE_DOC, 'https://support.google.com/youtube/answer/15424877'] },
  youtube: { ...YOUTUBE, sources: [YOUTUBE_DOC] },
  // Its Posts API gives no figure for the text.
  linkedin: { seconds: [3, 1800], sources: ['https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api'] },
  x: { text: 280, count: 'x', sources: ['https://docs.x.com/fundamentals/counting-characters'] },
};

/** Length of a text as its network counts it. On X a link is 23 characters and an emoji or a wide character 2. */
export function lengthOf(text: string, count?: Limit['count']): number {
  if (count === 'utf16') return text.length;
  if (count !== 'x') return [...text].length;
  const plain = text.normalize('NFC').replace(/https?:\/\/\S+/g, 'x'.repeat(23));
  return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(plain)].reduce((n, { segment }) => n + (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(segment) ? 2
    : [...segment].reduce((k, c) => { const p = c.codePointAt(0)!; return k + (p <= 0x10ff || (p >= 0x2000 && p <= 0x200d) || (p >= 0x2010 && p <= 0x201f) || (p >= 0x2032 && p <= 0x2037) ? 1 : 2); }, 0)), 0);
}
