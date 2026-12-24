# Compose, check and correct

`ekorin compose <route> --template <launch|spotlight|steps>` writes `composition/timeline.json`. To compose again after changing the story or the brief, add `--force`: it replaces the timeline, **and what the user edited in Studio is lost**. Ask first if they edited it.

It also replaces your own corrections to the timeline: settle the story first. The command keeps the template's name in `story.json`.

Its warnings matter: "choose a smaller piece" means that the piece's text would be too small to read. What counts is its width: a piece already as wide as the frame cannot grow, however low it is. Choose a narrower one, or one that can wrap. If it lacks one pixel or two, enlarge that piece a little (see Finishing).

`ekorin check` ends with exit code 1 on a failure. Warnings do not block a cut, but a professional film has none. If you leave one, tell the user why.

## Look at it

`ekorin render --preview --fps 10` is enough to look at frames, and quicker. Look at the film, in `film/previews/`: with the FFmpeg you have, or Ekorin's in `.tools/`, take one frame of the opening, one in the middle of each moment, one halfway through each change and one of the closing. Look for:

- a piece half empty, cut, or with a placeholder, an error or a loading state;
- text that wraps badly or a title with one lonely word;
- a piece that does not show what its title says;
- a tiny piece in a large empty frame: use a list of pieces or a long one (see `story.md`). In a vertical film only a long piece goes down to the lower third, which the network covers;
- a focus ring around the last field filled: a later `click` on something else takes it away.

Then see the whole film at once, one frame per second in a single image: `ffmpeg -i film/previews/<name>.mp4 -vf "fps=1,scale=320:-1,tile=8x6" -frames:v 1 sheet.png`, saved outside the film. Two frames in a row that say the same, or a jump nobody would follow, are seen there and not in the film.

The remedy is nearly always in the story (another piece, a shorter title, another `after`) or in the seed.

## What each check means

Failures:

| Check | Means | Remedy |
| --- | --- | --- |
| `present` | The piece or text is not on screen | Wrong selector, or a step that comes later: change `piece` or `after` |
| `overflow` | The text does not fit its box | Shorter text in the seed or the title |
| `clipping` | Something leaves the frame | Smaller piece, shorter title |
| `safe-zone` | The network's buttons would cover it | Compose again after changing platforms or format; in Studio, move it inside. `intended` on a piece that scrolls is not a failure: its texts go by |
| `min-size` | Too small to read on a phone | A smaller piece, whose text comes out larger |
| `contrast` | Text too close to its background | The other `look`; in Studio, the color of the title |
| `title-overlap` | A title crosses text (as a warning: covers a piece) | Shorter title; in Studio, move it |
| `page-error` | The app threw an error | Usually data missing in the seed. Read the message |

Warnings:

| Check | Means | Remedy |
| --- | --- | --- |
| `reading` | Less time than it takes to read the title | Fewer words, or `style.pace: slow` |
| `claim` | A title says something before the step that proves it | An earlier `after`, or a later title in Studio |
| `pace`, `calm` | A piece moves too fast | Pieces of similar size next to each other; a slower pace |
| `stillness` | Nothing moves for a while | In Studio, a drift for the piece or the light |
| `message` | Pieces on screen with no title | `style.captions: true`; in Studio, a longer title |
| `brand` | The closing title is smaller than others | A shorter closing title |
| `occlusion` | A piece covers another one, or what it needs | In Studio, separate them |
| `text-cut` | A text cut by an edge | Another piece, or its size in Studio |
| `transition` | During a change: two texts at once, an empty piece, the same content twice, or nothing clear on screen | Another `after` or `piece`; in Studio, the times of the change |

## Finishing

A template gives a sound film; the last touch is by hand. `ekorin studio` prints an address: give it to the user, and leave the command running while they edit. Studio saves on its own. 

To correct the timeline yourself, use `ekorin compose apply <ops.json>` instead of editing the file: it checks the result and refuses to touch what the user changed (`ekorin compose diff --since-agent` shows it). The file is a list of operations on elements of `composition/timeline.json`, by `id`. `set` replaces whole fields, so a change in one keyframe takes the complete list:

```json
[
  { "op": "update", "id": "moment-1", "set": { "keyframes": [
    { "t": 4.6, "x": 540, "y": 900, "scale": 1.05, "opacity": 0, "blur": 8 },
    { "t": 5.6, "x": 540, "y": 900, "scale": 1.05, "opacity": 1, "blur": 0, "ease": "outQuint" },
    { "t": 10.8, "x": 540, "y": 892, "scale": 1.07, "opacity": 1, "ease": "linear" }
  ] } },
  { "op": "update", "id": "moment-2-title", "set": { "size": 0.09 } }
]
```

Pieces are `moment-1`, `moment-2`...; titles are `opening`, `moment-1-title`..., `brand` and `call`. In a piece, `x` and `y` are the pixels of its center in the frame; in a title, shares of the frame from 0 to 1. Copy the present values and change only what you need, then run `ekorin check` and look again.

`ekorin scene new <intro|text|outro> <id>` makes a scene without pieces of the app. It may only claim what a file of evidence supports.
