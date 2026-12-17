# weekly-schedule-react

Example target app for Ekorin: a student at Valcourt Institute (fictional) builds a weekly schedule, resolves a clash and saves it. React 19 + TypeScript + Vite, with a local Node API and fictional data. Design: `docs/design/01-example-apps.md` §2.

## Run

```sh
npm install
npm start        # API on 127.0.0.1:8788 + app on http://localhost:5174
npm run reset    # back to seed/seed.json (deletes server/.data/)
npm run dev      # app only (Ekorin simulates the API)
```

## Test

```sh
npm test         # clash detection and API rules (Vitest)
npm run e2e      # film route, step by step (Playwright)
npm run build    # type check + production build
```

## Film route

1. Load `/build` (0 subjects · 0 credits).
2. Add MAT-101 group A.
3. Add PHY-110 group B: clash on Tue 9:00, Next disabled.
4. Switch PHY-110 to group C: clash resolved.
5. Add HIS-205 group A (3 subjects · 18 credits).
6. Fill in the student (Theo Kasai, A01-2391, Industrial Design).
7. Review.
8. Save (`PUT /api/schedules/s-2391`).
9. Reload: the saved schedule is still there.

Clash detection lives in `src/conflicts.ts` (pure). The API imports the same file, so `PUT /api/schedules/:id` returns 409 for clashing groups.

## API

| Method | Path |
| --- | --- |
| GET | `/api/subjects` |
| GET / PUT | `/api/students/:id` |
| GET / PUT | `/api/schedules/:id` (409 on clashing groups) |

All names, people and the institute are invented.
