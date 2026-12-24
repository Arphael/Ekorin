---
name: ekorin
description: Makes a professional promotional film of a web app from its real, working interface with the Ekorin CLI, plus its campaign pieces (cover, stills, subtitles, loop, posts for each network). Use when the user wants a launch video, promo, product demo, tutorial clip, ad or social media video of a web app whose source code is at hand, wants a variant of one in another format, or mentions Ekorin.
---

# Ekorin

Ekorin runs the real frontend of an app against a simulated API, verifies a route through it step by step, and composes a film from pieces of that interface: titles, movement and light around real cards, buttons and panels. You decide what the film tells; Ekorin measures, places, checks and renders.

Run `ekorin` from the film's folder. If the command is not found, `ekorin.json` beside this file gives Ekorin's folder as `home`: use `node <home>/bin/ekorin.mjs` instead. `ekorin doctor` says what is missing.

## Three rules

1. **Nothing the evidence does not show.** Every moment of the film rests on a step that `ekorin verify` passed. The API is simulated: a film proves what the interface does, not speed, security, number of users or anything about the server. Never write such a claim, and never invent figures, customers or quotes.
2. **Ask before running someone's code.** `ekorin install` and every command that opens the app run the project's code with the user's permissions. Say so and get a yes, once per project.
3. **Do not touch the app.** Its repository is only read, and `target/` is a copy that gets replaced. If the app has a bug, tell the user.

## What it can film

A web frontend with a dev server, whose data comes from its own origin under `/api`, in a Git repository or `.bundle`. Not yet: login sessions, GraphQL, WebSockets, APIs on other hosts or paths, pages rendered by a server language. Check this in the source before promising a film. If it does not fit, stop and explain why.

## The work

Each step ends in something to check. **STOP** means: show it to the user and wait for an answer. If the user told you to decide alone, go on and tell them at the end what you decided.

1. **Look at the app.** Read its README, routes, components and API calls. Find what it is for, who uses it, and the two to five things worth showing. Look for brand colors, logo and tone.
2. **Create the film and bring in the app.**
   ```sh
   ekorin init <project>/<film>        # prints the folder: work from there
   ekorin source <repo> <ref>          # --package <path> in a monorepo
   ekorin install                      # rule 2; --ignore-scripts for a project not trusted
   ```
3. **Interview.** Read `references/interview.md`. Ask only what the source does not answer, and fill `brief.md`. `ekorin brief check` lists what is pending. **STOP** with the brief in a few lines.
4. **Route.** Read `references/routes.md`. Write the fictional data (`seed.json`) and the steps (`steps.json`), run `ekorin contract infer <route>` and complete its draft. **STOP** with the table of `ekorin contract show <route>`: only the user approves what the server is assumed to answer. Then `ekorin contract approve <route>` and `ekorin verify <route>`, until every step passes.
5. **Story.** Read `references/story.md`. Write `composition/story.json`: an opening, moments and a closing. **STOP** with the titles in order and the piece each one shows. It is cheap to change here and expensive later.
6. **Compose and look.** Read `references/visual.md`.
   ```sh
   ekorin compose <route> --template launch
   ekorin check
   ekorin render --preview
   ```
   Fix every failure and every warning, and look at frames of the preview yourself: `ekorin check` measures, it does not see. **STOP** with the preview's path and the review questions the command printed; write the answers in `brief.md`, under `## Review`. The user can edit it with `ekorin studio`.
7. **Cut.** `ekorin cut` makes `film/v001/` once the brief has no pending decisions and every check passes. A cut is never overwritten: a change makes the next one. Ask its review questions too, unless the user has just answered them for the same film.
8. **Campaign.** Read `references/campaign.md`. `ekorin kit` takes the pieces out of the cut, `ekorin variant <film> --format <9:16|16:9|1:1|4:5>` tells the same story in another frame, and `ekorin pack` puts everything in a zip. Publishing is for the user.

At the end say where the film, the kit and the zip are, what the film does not prove, and what you decided on your own.

## When something fails

- Read the whole message, warnings included: it names the file, the step or the piece, and what it needs. Do not filter the output.
- Fix the cause in `seed.json`, `steps.json`, `story.json` or `brief.md`. Never edit `evidence/`, `ekorin.json`, `source.json` or anything in `film/vNNN/` to get past a check.
- A step that fails because the app does something else means the step is wrong, not the app: look at its screenshot in `routes/<route>/evidence/`.
- "is already in use": something else runs on the app's port. Ask the user to close it; do not stop programs you did not start. Films of the same app go one after another.
- Two attempts at the same problem without progress: stop and tell the user what you see.
