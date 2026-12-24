---
schema: ekorin.brief/1
project: {{project}}
source:
  repo: null
  ref: null
  commit: null            # written by ekorin source
campaign:
  goal: null              # goal, audience and placement guide who writes the film: no command reads them
  audience: null
  platforms: null         # tiktok | reels | shorts | youtube | instagram-feed | linkedin | x
  placement: null         # organic | ad
video:
  format: null            # 9:16 | 16:9 | 1:1 | 4:5
  resolution: null        # [width, height], matching the format
  fps: null               # 24 | 25 | 30 | 50 | 60
  duration_s: null
  language: null          # en, es-MX, ... of titles and posts; a guide too
  safe_zone: null         # auto (intersection of the platforms) | none
style:
  references: []          # films or pages to look at; a guide too
  pace: null              # slow | medium | fast
  camera: null            # static | guided-zoom; a guide too, not for a film from a template
  cursor: null            # visible | hidden; the same
  captions: null          # true | false
brand:
  colors: null            # ["#1F3A8A", ...]
  logo: null              # path inside the workspace, e.g. assets/logo.svg
  cta: null
audio:
  music: null             # audio/<file>, with a row in audio/LICENSES.md
  voice: null             # a recording of yours, audio/<file>, with its row too; heard from the start, over a lower music
review:
  interview: detailed     # detailed | brief | off: the questions after each render and cut
routes: []                # filled after the routes step
decisions: {}             # field.path: confirmed | delegated | pending; render fields not listed count as pending
---

# {{project}} - campaign brief

The YAML above is what the CLI validates (`ekorin brief check`). Reasoning, references and editorial decisions go here.
