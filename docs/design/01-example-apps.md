# Design 01 · Example apps

Status: **approved** (decisions resolved on 2026-12-16). References: handoff sections 5, 9.1, 11 and 12.

## 0. Shared principles

1. **Purpose:** these are test target apps for Ekorin (routes, inferred contract, projection, version change). They are not products: minimal scope that supports a ~30 s film.
2. **Stack:** Vite + TypeScript. `gear-catalog-vue` with Vue 3 (SFC, Composition API); `weekly-schedule-react` with React 19. No external UI libraries: own components and CSS, so the projection can reuse them without opaque dependencies.
3. **Explicit network:** every call goes through a single `src/api.ts` module using `fetch` to relative `/api/...` paths. No GraphQL, no websockets, no polling. Contract inference (5.2.b) gets one clear place to read, and Playwright interception covers everything.
4. **Local API:** `server/index.mjs` on Node 24 with no dependencies (`node:http`), in-memory state loaded from `seed/seed.json`, persisted to `server/.data/state.json` (git-ignored). Vite proxies `/api` to the API port.
5. **Commands** (in each app's `package.json`):
   - `npm start`: runs the API and Vite together (own Node script that launches both processes; no `concurrently`).
   - `npm run reset`: deletes `server/.data/` to return to the seed.
   - `npm run dev`: Vite only (what Ekorin starts; the API is simulated).
6. **Fictional data:** invented names, brands and people; no third-party logos or photos. Product images: hand-made local SVGs (flat illustrations), under the repo's MIT license.
7. **Stable selectors:** `data-testid` attributes on the elements of each route step. Ekorin does not depend on them (it must also work with apps without testids), but they ease the E2E test and comparison with what was inferred.
8. **Basic accessibility:** AA contrast in the UI, roles and labels on forms, so the automatic checks in section 9 do not fail because of the app itself.
9. **UI language:** English.

## 1. `gear-catalog-vue` · creative gear catalog

### 1.1 Purpose and scope

A catalog of production gear (cameras, lenses, lights, audio, support) where a crew prepares a "selection" for a shoot.

| In | Out |
| --- | --- |
| Text search, combinable filters (category, price-per-day range, availability), item detail, quantities, selection panel, save selection with a name | Login, payment, booking calendar, multiple simultaneous selections, server-side pagination |

### 1.2 Screens and components

- `CatalogView`: `SearchBar`, `FilterPanel` (`CategoryChips`, `PriceRange`, `AvailabilityToggle`), `ResultGrid` of `GearCard`, `EmptyState`.
- `GearDetailDrawer`: side panel with image, specs, price/day, `QuantityStepper`, "Add to selection" button.
- `SelectionPanel`: list of lines (item, quantity, subtotal), total per day, "Selection name" field, "Save selection" button, confirmation `Toast`.
- `SavedSelectionsView` (`/selections/:id`): read-only view of a saved selection.

Routes: `/` and `/selections/:id` (Vue Router).

### 1.3 Film route

| # | Action | Expected state |
| --- | --- | --- |
| 1 | Load `/` | 24 items visible, counter "24 items" |
| 2 | Type "zeiss" | `EmptyState` "No gear matches 'zeiss'" (brand does not exist) |
| 3 | Clear and type "lens" | 6 results |
| 4 | Category filter `Lenses` + `Available now` | 4 results |
| 5 | Set max price to 60/day | 3 results |
| 6 | Open "Otterlens 35mm f/1.4" detail | Drawer with specs and price 45/day |
| 7 | Quantity 2 + "Add to selection" | Panel: 1 line, quantity 2, total 90/day |
| 8 | Clear filters, search "panel", open "Brightwell Panel 60" and add 3 | Panel: 2 lines, total 90 + 3×28 = 174/day |
| 9 | Name it "Studio shoot · day 1" and save | `POST /api/selections` → toast "Selection saved", navigates to `/selections/sel-101` |
| 10 | Saved view | Shows the 2 lines and quantities; same after reload (GET) |

Verifiable result (section 11): empty state at step 2, results state at steps 3-5, and the saved selection contains exactly {Otterlens 35mm ×2, Brightwell Panel 60 ×3}. `simulated` evidence for 9-10.

Additional designed states (not filmed): network error on search ("Couldn't load gear. Retry"), save disabled with an empty selection, empty name with validation.

### 1.4 Local API

| Method | Path | Effect |
| --- | --- | --- |
| GET | `/api/gear?q=&category=&maxPrice=&available=` | reads `gear` (filtered on the server) |
| GET | `/api/gear/:id` | reads `gear` |
| GET | `/api/categories` | reads `categories` |
| POST | `/api/selections` | writes `selections`, returns `{ id }` (201) |
| GET | `/api/selections/:id` | reads `selections` |

Note: filtering happens on the server on purpose; it forces the simulated contract to model query parameters (example-based responses vs. generic filtering, to be settled in the contract design).

### 1.5 Seed

```json
{
  "categories": [{ "id": "lenses", "name": "Lenses" }, "... cameras, lighting, audio, support"],
  "gear": [
    { "id": "g-007", "name": "Otterlens 35mm f/1.4", "category": "lenses",
      "pricePerDay": 45, "available": true, "image": "/img/g-007.svg",
      "specs": { "mount": "EF", "weight": "620 g" } }
  ],
  "selections": []
}
```

24 items (5 categories), invented brands (Halvar, Brightwell, Otterlens, Sable Audio, Ironpod). Sequential selection ids from `sel-101` so evidence is stable.

### 1.6 Film and important text

- 16:9, 1920×1080, 30 fps, ~30 s. Safe zone `landscape`.
- Text marked important (≥ 28 px after zoom, 9.1): result counter, item name and price in the detail, panel total, "Selection saved" toast.

### 1.7 History for `examples export`

- `v1.0`: as described.
- `v1.1`: the selection panel also shows the **total for an N-day shoot** with a day selector (1-7), and the button becomes "Save kit". Visible change in steps 7-9; the contract adds `days` to the POST.

## 2. `weekly-schedule-react` · weekly schedule builder

### 2.1 Purpose and scope

A student at Valcourt Institute (fictional university) builds their weekly schedule by choosing subjects and groups, resolves a clash and saves it.

| In | Out |
| --- | --- |
| Subject catalog with groups and times, Mon-Fri weekly grid 7:00-21:00, clash detection, student form, review and save, reload | Real seat limits, prerequisites, authentication, multiple terms |

### 2.2 Screens and components

3-step wizard (`Stepper`), designed vertically for 9:16 (responsive; projection width 1080 / camera zoom):

1. **Build** (`/build`): `SubjectList` (search + `SubjectCard` with `GroupOption`), `WeekGrid` with `ClassBlock`, `ConflictBanner`.
2. **Student** (`/student`): `StudentForm` (name, student ID, program, email), inline validation.
3. **Review** (`/review`): `ScheduleSummary`, read-only `WeekGrid`, "Save schedule" button, `Toast`.
4. `/schedules/:id`: saved schedule.

### 2.3 Rules

- Clash: two `ClassBlock`s overlapping on the same day. Both get a red border and stripe pattern (not color alone), and `ConflictBanner` shows "MAT-101-A overlaps PHY-110-B on Tue 9:00-10:30".
- With a clash, "Next" and "Save schedule" are disabled with a reason text.
- At least 3 subjects to continue.

### 2.4 Film route

| # | Action | Expected state |
| --- | --- | --- |
| 1 | Load `/build` | Empty grid, "0 subjects · 0 credits" |
| 2 | Add `MAT-101` group A | Blocks Tue/Thu 9:00-10:30 |
| 3 | Add `PHY-110` group B | Clash Tue 9:00; banner visible; "Next" disabled |
| 4 | Switch `PHY-110` to group C | Clash resolved; banner disappears |
| 5 | Add `HIS-205` group A | "3 subjects · 18 credits"; "Next" enabled |
| 6 | Next → fill in student (Theo Kasai, A01-2391, Industrial Design) | Validation OK |
| 7 | Next → review | Summary with 3 groups |
| 8 | Save | `PUT /api/schedules/s-2391` → toast "Schedule saved" → `/schedules/s-2391` |
| 9 | Reload | MAT-101-A, PHY-110-C, HIS-205-A shown again (GET) |

Verifiable result: the clash is flagged and blocks saving (step 3); the saved schedule contains the chosen groups and reappears after reload (`simulated` evidence).

### 2.5 Local API

| Method | Path | Effect |
| --- | --- | --- |
| GET | `/api/subjects` | reads `subjects` (with groups and time slots) |
| GET | `/api/students/:id` | reads `students` (404 if missing) |
| PUT | `/api/students/:id` | writes `students` |
| GET | `/api/schedules/:id` | reads `schedules` |
| PUT | `/api/schedules/:id` | writes `schedules`; 409 if it receives clashing groups (server-side defense, not filmed) |

Clash detection lives on the client (`src/conflicts.ts`, pure and testable); the 409 exists so the inferred contract has an error case.

### 2.6 Seed

12 subjects, 2-3 groups each, time slots `{ day: "tue", start: "09:00", end: "10:30" }`. One different preloaded student (to test GET 200) and `schedules: {}`.

### 2.7 Film and important text

- 9:16, 1080×1920, 30 fps, ~30 s. Safe zone `universal` (in the E2E test; the example brief uses `[tiktok, reels]`).
- Important text: `ConflictBanner` text, group codes on the clashing blocks, credit counter, toast. Grid blocks at full width do not reach 28 px: the camera must zoom into the clashing day (deliberate test case for 9.1).

### 2.8 History for `examples export`

- `v1.0`: as described.
- `v1.1`: the `ConflictBanner` offers a "Switch to group C" button that resolves the clash in one click; step 4 changes its action. This exercises re-verification after a version change (8.4).

## 3. Repository layout

```text
examples/
  gear-catalog-vue/
    README.md
    package.json  index.html  vite.config.ts
    src/  (api.ts, components/, views/)
    server/index.mjs
    seed/seed.json
    public/img/*.svg
    history/
      route-b.patch         # on top of the base: creates the route B branch
      route-c.patch
      route-a.v1.1.patch    # visible v1.1 change for each route
      route-b.v1.1.patch
      route-c.v1.1.patch
  weekly-schedule-react/   (same shape)
```

## 4. Branch tree (three routes per app)

Each exported app ships a tree with three distinct routes, so the interview can choose which route to design the film around. Route A is the route described above.

```text
main (shared base)
├─ route-a   tags route-a/v1.0, route-a/v1.1
├─ route-b   tags route-b/v1.0, route-b/v1.1
└─ route-c   tags route-c/v1.0, route-c/v1.1
```

Tags carry a route prefix because git tags are global to the repository. `main` points to `route-a/v1.0`.

| App | Route A (described) | Route B | Route C |
| --- | --- | --- | --- |
| `gear-catalog-vue` | Search, filter, detail, selection and save | **Compare:** mark 3 items, side-by-side comparison view, pick one and save it | **Kit by days:** kit template, adjust shoot days, recalculated total and save |
| `weekly-schedule-react` | Choose groups, resolve clash, student, review and save | **Auto-build:** choose subjects, "Suggest schedule" generates a clash-free option, accept and save | **Edit:** load a saved schedule, move a group, a clash appears, undo and save |

Each route adds at least one endpoint or distinct state, so the inferred contract differs between branches. The `v1.1` changes described in 1.7 and 2.8 belong to route A; routes B and C define their own in their patch, under the same rule: one visible change within the route.

`ekorin examples export <name> <dir> [--route a|b|c|all]`: copies the base without `history/`, `git init`, commit on `main`; for each route it creates the branch, applies its patch (commit + tag `v1.0`) and its `v1.1` patch (commit + tag `v1.1`). Default `all`. Fixed author `ekorin-examples`. The E2E test (section 12) uses `route-a`.

Until the Ekorin CLI exists, the same command is `node scripts/export-example.mjs <name> <dir> [--route a|b|c|all]`; author and dates are fixed, so every export has the same commit ids. Tests: `node --test scripts/export-example.test.mjs`.

### Routes B and C as built

| App | Route | Flow | Distinct API | `v1.1` change |
| --- | --- | --- | --- | --- |
| `gear-catalog-vue` | B | Mark 3 items with "Compare", open `/compare`, "Choose this", save | `GET /api/compare?ids=` | "Lowest price" badge on the cheapest column |
| `gear-catalog-vue` | C | "Kit templates" (`/kits`), use a template, adjust shoot days (1-7), save | `GET /api/kits`, `days` in `POST /api/selections` | A 7-day kit is charged as 5 days ("Weekly rate") |
| `weekly-schedule-react` | B | Choose subjects, "Suggest schedule", accept, student, save | `POST /api/suggestions` (422 when nothing fits) | "Avoid classes before 9:00" option |
| `weekly-schedule-react` | C | Open saved `/schedules/s-1187`, "Edit schedule", move a group (clash), "Undo", save | `PUT /api/schedules/s-1187` on a seeded schedule | "Redo" next to "Undo" |

The `v1.0` of each route has its `steps.json` next to its contract (`contracts/route-x/v1.0/`); `src/cli/example-routes.test.ts` verifies the six on the simulated API.

## 5. Resolved decisions

1. Names: brands Halvar, Brightwell, Otterlens, Sable Audio, Ironpod; Valcourt Institute; student Theo Kasai.
2. Server-side filtering in the catalog.
3. History generated from patches in `history/`.
4. Three-route tree per app, with per-route `v1.0`/`v1.1` tags.
5. Vertical 3-step wizard for the schedule.
