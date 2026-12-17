# Example apps

Target apps for testing Ekorin. They are not products: each one supports a ~30 s film. Design: `docs/design/01-example-apps.md`.

| App | Stack | Film |
| --- | --- | --- |
| [`gear-catalog-vue`](gear-catalog-vue/) | Vue 3 + TypeScript + Vite, local Node API | 16:9 · search, filter, build a selection, save |
| [`weekly-schedule-react`](weekly-schedule-react/) | React 19 + TypeScript + Vite, local Node API | 9:16 · choose groups, resolve a clash, save |

Each folder is the base app (route A, v1.0). `history/` holds the patches for routes B and C and for every `v1.1`.

## Export as a git repository

```sh
node scripts/export-example.mjs gear-catalog-vue ../demo-gear              # all routes
node scripts/export-example.mjs weekly-schedule-react ../demo-schedule --route b
```

The result has branches `main`, `route-a`, `route-b` and `route-c`, and tags `route-x/v1.0` and `route-x/v1.1`. `main` is `route-a/v1.0`. This script stands in for `ekorin examples export` until the CLI exists.
