# Story

`composition/story.json` says what the film tells, without coordinates. Ekorin measures the pieces in the app and places them.

```json
{
  "format": "ekorin.story/1",
  "route": "plan-a-shoot",
  "look": "dark",
  "opening": { "title": "Your kit,\nconsidered." },
  "moments": [
    { "title": "Find it.", "after": "six-lenses", "piece": "testid=gear-g-007" },
    { "title": "Add it.", "after": "in-selection", "piece": "testid=selection" }
  ],
  "closing": { "title": "Gear Catalog", "call": "Plan your next shoot" }
}
```

| Field | Meaning |
| --- | --- |
| `look` | `dark` or `light`. Take the one that lets the app's pieces stand out: a white interface shines on `dark` |
| `opening.title` | The promise or the problem, two to five words |
| `opening.piece` | Optional: a piece of the app as the route finds it, beside or under the promise |
| `moments[].title` | What the viewer gets, one to four words. `\n` breaks the line |
| `moments[].after` | The step after which the piece looks as the film needs it. In the order of `steps.json`; prefer the expectation that proves the title |
| `moments[].piece` | The element to show: `testid=<id>` or a CSS selector, present on screen after that step. Or a list of up to three, shown together one after another: `["testid=a", "testid=b"]` |
| `moments[].plays` | `true`: the last action up to `after` happens in sight. The piece comes in as it was before, the app acts on it (a text is typed letter by letter), and then the title comes |
| `closing` | The product's name and, in `call`, what to do next. Without `call` it takes `brand.cta` |

## Template

| Template | For | Moments |
| --- | --- | --- |
| `launch` | Presenting a product: pieces that turn into one another, then the brand | 2 to 5 |
| `spotlight` | One feature, 12 to 20 seconds | 1 or 2 |
| `steps` | A short tutorial, with numbered titles | 2 to 5 |

The number of moments decides how long the film can be. In seconds:

| Moments | `launch`, at a medium pace | With `video.duration_s`, from | to |
| --- | --- | --- | --- |
| 2 | 21 | 17 | 27 |
| 3 | 27 | 22 | 34 |
| 4 | 32 | 26 | 41 |
| 5 | 37 | 30 | 48 |

`steps` lasts about half a second less. Each `plays` adds a second and a half (over two with several pieces), an opening on a picture a second and a half (see Choosing pieces), and `opening.piece` one second. Choose the moments that fit the seconds asked for. If the story needs one more, propose the longer film; do not squeeze it.

## Telling it

- One idea. A film that shows everything says nothing: leave out login, settings and what every app has.
- Moments follow one person through one task: a need, a decision, a result. The last one is the reward.
- Every moment must move the story on. If the film is understood without one, take it out.
- The moments in between go by a little faster and the last one stays longer: keep the proof that matters most for the end.
- Titles tell the benefit, the piece shows the proof. "Know the cost." over the total, not "Total component".
- Together, the titles read alone must tell the story: most people watch without sound.
- Verbs and plain words, in the language of `video.language`. No "revolutionary", "seamless", "the best", and nothing the evidence does not show.

## Let the app act once

A film where something happens is worth more than a series of pictures. Give `plays` to one moment, two at most: a quantity that goes up, a filter being typed, a box being ticked. The piece must be on screen before that action and still be there after it, so it cannot be something the action creates (in a list, this holds for the first piece: another one may be what the action creates, and it comes in after it); and the change must be seen inside the piece. Look at frames just before and just after it.

## Movement and use of the frame

- Something should be on screen from the start. If the app has a good picture or a view that sums it up, give it to `opening.piece`: an empty week that the film fills, one product of the catalog.
- Show cause and effect together with a list: the two classes that clash, the item and its new place.
- Begin the next moment's list with a piece already on screen: it stays and moves to its new place, while the others change around it. That ties the moments together.
- In a vertical film, a low and wide piece leaves the frame empty. Two small pieces in a column, or a long piece, fill it.
- A long piece (a whole week, a list) in a vertical film takes the width, reaches the foot and scrolls slowly; as the last one, it stays under the brand. Its foot goes by behind the network's buttons: nothing the title promises may be only there.
- In a horizontal film a list has little room beside the title, less still with YouTube's buttons. If Ekorin warns that its texts are too small, go back to one piece.

## Choosing pieces

- Small and complete: a card, a total, a notice, a row of controls. Not a page, a whole table or a sidebar.
- With content that proves the title, and texts of its own: an icon alone says nothing.
- If the product has something beautiful to look at, begin with it. When the first piece has a large picture (a quarter of it or more) and no `plays`, the film opens close on the picture and draws back to the whole piece.
- Different from one another, so that each change is noticed.
- The whole proof, seen at a glance. "On budget" needs the total and the limit on screen, not prices for the viewer to add up.
- Without what the film does not talk about: links to remove or clear, options nobody uses, a cursor or a ring left on a field.
- Tall pieces (over twice their width) and wide tables end with small text. Look for the part that matters inside them.
- If the element is a container without a background, Ekorin gives it one. Check in the preview that it is not half empty.
