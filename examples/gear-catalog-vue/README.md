# gear-catalog-vue

Example target app for Ekorin: a catalog of production gear where a crew builds a selection for a shoot. Vue 3 + TypeScript + Vite, with a local Node API and fictional data. Design: `docs/design/01-example-apps.md` §1.

## Run

```sh
npm install
npm start        # API on 127.0.0.1:8787 + app on http://localhost:5173
npm run reset    # back to seed/seed.json (deletes server/.data/)
npm run dev      # app only (Ekorin simulates the API)
```

## Test

```sh
npm test         # server filtering and selection rules (Vitest)
npm run e2e      # film route, step by step (Playwright)
npm run build    # type check + production build
```

## Film route

1. Load `/` (24 items).
2. Search "zeiss" (empty state).
3. Search "lens" (6).
4. Lenses + Available now (4).
5. Max 60/day (3).
6. Open Otterlens 35mm f/1.4.
7. Add ×2 (90/day).
8. Clear filters, search "panel", add Brightwell Panel 60 ×3 (174/day).
9. Save "Studio shoot · day 1" (`/selections/sel-101`).
10. Reload: the saved selection is still there.

## API

| Method | Path |
| --- | --- |
| GET | `/api/gear?q=&category=&maxPrice=&available=` |
| GET | `/api/gear/:id` |
| GET | `/api/categories` |
| POST | `/api/selections` → 201 `{ id }` |
| GET | `/api/selections/:id` |

All names, brands and images are invented. Images are hand-made SVGs under the repository's MIT license.
