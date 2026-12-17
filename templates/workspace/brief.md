---
schema: ekorin.brief/1
project: {{project}}
source:
  repo: null
  ref: null
  commit: null            # written by ekorin source
campaign:
  goal: null
  audience: null
  platforms: null         # tiktok | reels | shorts | youtube | instagram-feed | linkedin | x
  placement: null         # organic | ad
video:
  format: null            # 9:16 | 16:9 | 1:1 | 4:5
  resolution: null        # [width, height], matching the format
  fps: null               # 24 | 25 | 30 | 50 | 60
  duration_s: null
  language: null          # en, es-MX, ...
  safe_zone: null         # auto (intersection of the platforms) | none
style:
  references: []
  pace: null              # slow | medium | fast
  camera: null            # static | guided-zoom
  cursor: null            # visible | hidden
  captions: null          # true | false
brand:
  colors: null            # ["#1F3A8A", ...]
  logo: null              # path inside the workspace, e.g. assets/logo.svg
  cta: null
audio:
  music: null             # audio/<file>, with a row in audio/LICENSES.md
  voice: null
review:
  interview: detailed     # detailed | brief | off
routes: []                # filled after the routes step
decisions: {}             # field.path: confirmed | delegated | pending; render fields not listed count as pending
---

# {{project}} - campaign brief

The YAML above is what the CLI validates (`ekorin brief check`). Reasoning, references and editorial decisions go here.
