# Interview and brief.md

First answer what you can from the source: name, purpose, colors, logo, language. Then ask the user the rest in one message, at most five questions, each with your recommendation. Do not ask what you can see.

What matters most, in this order:

1. **Who is it for, and what should they do after watching?** (`campaign.audience`, `campaign.goal`). They guide your choices; no command reads them.
2. **Where will it be published?** (`campaign.platforms`: tiktok, reels, shorts, youtube, instagram-feed, linkedin, x). It decides format and safe area. One film per format: make the main one first and the others with `ekorin variant`.
3. **What is the one thing to remember?** It becomes the story.
4. **Brand**: `brand.colors`, `brand.logo` (a file copied to the film's `assets/`), `brand.cta`.
5. **Music?** Only a file the user gives you and has the right to use: copy it to `audio/`, and add its row (file, origin, license) to `audio/LICENSES.md`. Never download music on your own. The same for a **voice**: a recording the user gives you (`audio.voice`), never one you make. It is heard from second 0 with the music 14 dB lower, so write the story in the order of what it says, and make the film at least as long.

## Format

| Where | `video.format` | `video.resolution` |
| --- | --- | --- |
| tiktok, reels, shorts | 9:16 | [1080, 1920] |
| youtube, web page | 16:9 | [1920, 1080] |
| linkedin, x | 1:1 or 16:9 | [1080, 1080] |
| instagram-feed | 4:5 | [1080, 1350] |

## Decisions

Each field that changes the film needs a line in `decisions`: `confirmed` when the user said it, `delegated` when they left it to you. Never write `confirmed` for something nobody said. A field without a value is always `delegated`, also when the user said "no music" or "no logo": `confirmed` needs a value. Write what they said under the front matter.

A complete front matter (keep the `source` block that `ekorin source` wrote):

```yaml
schema: ekorin.brief/1
project: spring-launch     # as ekorin init wrote it
campaign:
  goal: Get photographers to plan a rental
  audience: Freelance photographers
  platforms: [youtube]
  placement: organic
video:
  format: "16:9"
  resolution: [1920, 1080]
  fps: 30
  duration_s: 35
  language: en
  safe_zone: auto
style:
  references: []
  pace: medium
  camera: static
  cursor: hidden
  captions: true
brand:
  colors: ["#1F3A8A"]
  logo: null
  cta: Plan your next shoot
audio:
  music: null
  voice: null
review:
  interview: brief
routes: [plan-a-shoot]
decisions:
  campaign.platforms: confirmed
  video.format: confirmed
  video.resolution: delegated
  video.fps: delegated
  video.duration_s: delegated
  video.language: confirmed
  video.safe_zone: delegated
  style.pace: delegated
  style.camera: delegated
  style.cursor: delegated
  style.captions: delegated
  brand.colors: delegated
  brand.logo: delegated
  brand.cta: confirmed
  audio.music: delegated
  audio.voice: delegated
  routes: confirmed
```

## What each field does

What a film from a template follows: format, resolution, fps, `video.safe_zone`, `video.duration_s` (as far as the number of moments allows: see `story.md`), `style.pace` (only while `video.duration_s` is null), `style.captions`, `brand.colors` (light and accent, adjusted to stay legible), `brand.logo`, `brand.cta`, `audio.music` and `audio.voice`.

No command follows these; you do, when you write the story and the posts: `campaign.goal`, `campaign.audience`, `campaign.placement`, `video.language` and `style.references`. `style.camera` and `style.cursor` are for a film without a template, where you write the camera and the cursor in the timeline: a template shows pieces, with no cursor.

## Review

After `ekorin render --preview` and `ekorin cut`, the command prints what to ask the user, as `review.interview` says: `detailed` goes title by title, `brief` asks two questions, `off` none. Ask them in one message, once the user has watched the film. Write the answers in the body of `brief.md`, under `## Review`, with the date and the name of the preview or cut, and what you changed for each.
