# Architecture — Ransora DevTrace Level 2

## System Overview

```mermaid
flowchart LR
  Browser["React 19 SPA (Vite, :5173)"] -->|"/api proxy (dev)"| API["Express 5 API (:5000)"]
  API --> MW["Helmet, CORS, JSON 100kb, validation"]
  MW --> Ctl["Controllers"]
  Ctl --> Svc["Services"]
  Svc --> Repo["Repositories (Prisma)"]
  Repo --> Prisma["PrismaClient + @prisma/adapter-pg"]
  Prisma --> Pool["pg.Pool (config/db.ts)"]
  Pool --> PG[("PostgreSQL 17: ransora_devtrace / ransora_devtrace_test")]
```

## Workspace

npm workspaces: `shared`, `server`, `client`. The root scripts always build `@ransora/shared` before anything that imports it.

| Package | Responsibility |
|---|---|
| `@ransora/shared` | `Task`, `Project`, `TaskSummary`, API envelope and error-code contracts; status/priority enums; pure validators (trimming, length bounds, enums, real calendar dates). Used by both client and server so rules cannot drift. |
| `@ransora/server` | Express 5 API, Prisma schema/client, SQL migrations, seed and verification scripts. |
| `@ransora/client` | React frontend. |

## Backend Layers

| Layer | Files | Responsibility |
|---|---|---|
| Routes | `server/src/routes/` | Maps URLs to controllers. `/tasks/summary` is registered before `/tasks/:id`. |
| Middleware | `server/src/middleware/` | Request validation using `@ransora/shared`, 404 handler, centralized error handler. |
| Controllers | `server/src/controllers/` | HTTP in/out and response envelopes. |
| Services | `server/src/services/` | Business rules: existence checks, `PROJECT_HAS_TASKS` rule, translating database errors into domain errors. |
| Repositories | `server/src/repositories/` | **Prisma ORM** queries behind the `ProjectRepository` / `TaskRepository` interfaces. |
| Config | `server/src/config/` | `env.ts` (validated environment), `db.ts` (pg pool, health, test-database safety), `prisma.ts` (PrismaClient over the pool). |

The repository interfaces were kept identical when raw SQL was replaced with Prisma, so controllers, services, routes, the REST contract and the React app did not change.

### Connection ownership

`config/db.ts` owns the single `pg.Pool` (selecting `DATABASE_URL`, or `TEST_DATABASE_URL` when `NODE_ENV=test`), the health probe, `verifySafeTestDatabase()` and graceful shutdown. `config/prisma.ts` wraps that same pool with `new PrismaPg(pool, { disposeExternalPool: false })`, so there is one pool, one place that decides which database is used, and shutdown closes the Prisma client and then the pool.

### Error handling

`errors/AppError.ts` and `middleware/errorHandler.ts` recognise both Prisma errors (`P2002` unique, `P2003` foreign key, `P2025` not found, connection errors) and PostgreSQL/driver codes, and map them to the stable API codes: `PROJECT_NAME_CONFLICT`, `PROJECT_HAS_TASKS`, `VALIDATION_ERROR`, `DATABASE_UNAVAILABLE`, `INTERNAL_SERVER_ERROR`. Only the safe code and message are returned.

## Frontend Architecture

| Area | Location |
|---|---|
| API client | `client/src/api/` — typed `fetch` wrapper that unwraps the response envelope and throws a typed `ApiError`; `healthApi`, `tasksApi`, `projectsApi`. |
| Hooks | `client/src/hooks/` — `useHealth`, `useProjects`, `useTasks` (with debounced search and `AbortController`), `useLoadingCounter`, `useNotifications`, `useDebouncedValue`. |
| Components | `client/src/components/` — `common`, `layout`, `tasks`, `projects`, `feedback`. |
| Root | `client/src/App.tsx` coordinates hooks and passes data/callbacks to presentational components. |

Design decisions:

- **Server-confirmed state.** Mutations update the UI only after the API confirms them. There are no optimistic updates.
- **Server-side filtering.** Status, priority, project and search filters are sent to the API.
- **Global dashboard summary.** `GET /api/tasks/summary` is unscoped, so dashboard totals stay global while the list is filtered.
- **Reference-counted loading overlay** for startup, manual refresh and retry; per-item busy states for inline updates and form submits.
- **Status terminology:** the API and database store `done`; the UI displays **Completed**.

## Testing Layers

| Layer | Location | Notes |
|---|---|---|
| Shared validators | `tests/shared/` | Boundaries, trimming, enums, impossible dates. |
| Server integration | `tests/server/` | Real Express app on an ephemeral port against `ransora_devtrace_test`. Each suite snapshots `ransora_devtrace` before and after and asserts it is unchanged. |
| Prisma repositories | `tests/server/prismaRepositories.test.ts` | Relations, `P2002`/`P2003`/`P2025`, date round-trip, database binding. |
| Client | `tests/client/` | Hooks, components and full `<App />` integration with mocked API modules. |
