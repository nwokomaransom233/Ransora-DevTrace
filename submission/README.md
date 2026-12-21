# Codveda Level 2 — Submission Summary

- **Project:** Ransora DevTrace — Level 2
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation / program:** Codveda Technologies — Full-Stack Development Internship, Level 2 (Intermediate)
- **Selected tasks:** Task 1 — Frontend with a JavaScript Framework · Task 3 — Database Integration
- **Repository:** local Git repository only so far (no remote configured; nothing has been published)

> Level 3 is a separate project with its own workspace. Nothing in this repository belongs to Level 3.

## Requirement Mapping

### Task 1 — Frontend with a JavaScript Framework

| Codveda requirement | Implementation | Evidence |
|---|---|---|
| Recreate the frontend with a modern framework | Level 1's vanilla-JS interface rebuilt in **React 19 + Vite 6 + TypeScript** | `client/src/main.tsx`, `client/src/App.tsx` |
| React / Vue / Angular | **React** | `client/package.json` |
| Functional components and state management | Functional components only; state via `useState`/`useEffect`/`useCallback`/`useMemo`/`useRef` and six custom hooks | `client/src/hooks/` (`useTasks`, `useProjects`, `useHealth`, `useLoadingCounter`, `useNotifications`, `useDebouncedValue`) |
| API calls and loading states | Typed fetch client; startup/refresh overlay with reference-counted loading; per-item busy states; error panel with retry; request cancellation | `client/src/api/`, `client/src/App.tsx`, `LoadingOverlay.tsx`, `ErrorPanel.tsx` |
| Reusable UI components | Shared primitives (`Button`, `Badges`, `FormFields`, `ModalDialog`) reused by layout, task, project and feedback components | `client/src/components/` |

### Task 3 — Database Integration

| Codveda requirement | Implementation | Evidence |
|---|---|---|
| Integrate a database (MongoDB / MySQL / PostgreSQL) | **PostgreSQL 17**; separate development and test databases | `server/src/config/db.ts`, `.env.example` |
| CRUD on stored data | Full CRUD for projects and tasks through 14 REST endpoints, persisted in PostgreSQL | `server/src/repositories/`, [API.md](../docs/API.md) |
| SQL with Sequelize / Prisma ORM | **Prisma ORM 7.10.1** (`@prisma/client`, `@prisma/adapter-pg`) performs all runtime queries | `server/prisma/schema.prisma`, `server/src/config/prisma.ts`, `server/src/repositories/*.ts` |
| Models and relationships | `Project` and `Task` models, one-to-many relation, `ON DELETE RESTRICT` / `ON UPDATE CASCADE` | `server/prisma/schema.prisma`, [DATABASE.md](../docs/DATABASE.md) |
| Indexing and optimization | 6 purpose-built indexes (including a case-insensitive unique index), single-query summary aggregation, relation counts, shared connection pool | `server/db/migrations/`, `taskRepository.ts` |
| Data validation before saving | Three layers: shared client validators, Express middleware validators, PostgreSQL `CHECK`/unique/foreign-key constraints | `shared/src/validation/`, `server/src/middleware/`, migrations |

**Note on the ORM and migrations.** The SQL migrations remain the authoritative schema; Prisma is mapped onto those tables and used for models, relations and queries. This keeps PostgreSQL features Prisma cannot declare (functional unique index, `CHECK` constraints, identity columns) intact. Prisma Migrate is intentionally not used.

## Verification Results

Verified on 2026-12-21.

| Verification | Result | Type |
|---|---|---|
| `npm run build` | passed | automated |
| `npm run typecheck` | passed | automated |
| Shared + server tests (live PostgreSQL test database) | 52 passed, 0 failed | automated |
| Client tests (Vitest) | 59 passed, 0 failed | automated |
| Prisma-specific tests (database binding, relations, `P2002`/`P2003`/`P2025`, date round-trip) | 3 passed (included above) | automated |
| Live API CRUD run through Prisma against the development database (create/duplicate/patch/search/filter/blocked-delete/missing/invalid/cleanup) | all expected statuses; cleaned up to 3 projects / 6 tasks | manual (scripted) |
| Vite `/api` proxy → Express → Prisma → PostgreSQL | summary and projects returned correctly | manual |
| `npm run db:verify` after live run | both databases: 12 constraints, 9 indexes, 3 projects, 6 tasks | manual |
| Development database untouched by tests | each server suite asserts a before/after snapshot of `ransora_devtrace` | automated |

### Screenshot evidence

Files in `submission/screenshots/`:

1. `01-dashboard-live-data-and-task-details.png` — live data, task detail panel, **Completed** label
2. `02-backend-outage-disconnected-state.png` — Disconnected badge, safe error panel, persistent alert
3. `03-restored-seeded-workspace.png` — workspace restored after backend restart and cleanup of temporary records

> **Transparency:** these three screenshots and the browser end-to-end run (create/edit/PATCH/filter/delete, restart persistence, responsive checks at 1440, 1366, 768, 375 and 320 px) were captured **before** Prisma replaced the raw-SQL repositories. The REST contract did not change, and the Prisma-backed API was re-verified separately (rows above). A repeat of the browser pass against the Prisma build was **not completed** (the browser tool hit a quota limit); re-capture the screenshots on the final build before filming if you want the evidence to match exactly.

## Honest Limitations

- No authentication (not part of the Level 2 scope).
- The full-screen overlay and `prefers-reduced-motion` handling are covered by unit tests, not by a live emulation pass.
- A live `DATABASE_UNAVAILABLE` (stopping PostgreSQL) was verified by automated tests only.
- The seed data and screenshots are development data.

## Codveda Submission Checklist

The official Codveda submission instructions were not available to me when this was prepared, so this list follows the requirements you described. Please check it against the official text.

- [ ] Record the demo video — see [VIDEO-PRESENTATION-OUTLINE.md](VIDEO-PRESENTATION-OUTLINE.md)
- [ ] Review and publish the LinkedIn post — see [LINKEDIN-POST-DRAFT.md](LINKEDIN-POST-DRAFT.md), including `#CodvedaAchievements` and `#CodvedaProjects`
- [ ] Decide whether to publish the repository (nothing has been pushed; GitHub publication needs your explicit approval)
- [ ] Complete the official submission form when it becomes available
- [ ] Re-capture screenshots on the final Prisma build (recommended)
