# Campaign pieces

After `ekorin cut`, from the film's folder:

1. `ekorin kit` writes `film/vNNN/kit/`: `cover.png`, a still of each moment, `captions.srt` and `captions.vtt`, and `loop.mp4`, eight seconds without sound for a web page or an email. The first time it also leaves `copy.md` in the film's folder, to be written.
   The cover is the first moment, the one with a piece of the app; the loop starts there too. For another cover, offer one of the stills. So put the strongest moment first when the story allows it.
2. Write `copy.md` and run `ekorin kit` again: it checks the texts and puts them in the kit.
3. `ekorin variant <film> --format <9:16|16:9|1:1|4:5> --platforms <a,b>` makes a sibling film from the same story. It is composed again, not cropped. In it: confirm the format in `brief.md`, `ekorin check`, look at it, `ekorin cut`, `ekorin kit`.
4. `ekorin pack` makes the zip. It includes the app's source code and its history if the project has its `.bundle`: tell the user before they share it.

## copy.md

A section for each network of `campaign.platforms`:

```markdown
# Copy

## youtube
Title: Gear Catalog: plan your next shoot

Search the catalog and add the lens you need to your selection.

Claims:
- "Search the catalog" -> plan-a-shoot#six-lenses
- "add the lens you need to your selection" -> plan-a-shoot#in-selection

## x
Your kit, considered.

Claims: none
```

- Under `Claims`, every phrase that says what the product does, word for word, with the route and the step that shows it. Only steps that passed in that cut count.
- `Claims: none` is for a text that says nothing about the product. Do not use it to skip the work: the command finds figures, but only you know whether a sentence promises something.
- `youtube` and `shorts` need `Title:`.
- Ekorin checks the limits that each network publishes. LinkedIn gives none for its text: keep it short.

## Writing it

- The first line decides: the need or the result, not the product's name.
- Write for each network; do not paste the same text. Short on x and tiktok; a little context on youtube and linkedin.
- One call to action, the one in `brand.cta`. Leave links for the user to add, unless they gave you one.
- Few hashtags, and only ones that people search for.
