# Ransora DevTrace — Level 1 and Level 2 Technical Handover

- **Project Name:** Ransora DevTrace
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Current Stage:** Level 3 — Advanced (Initialization & Architecture Baseline)
- **Handover Date:** 2026-12-21
- **Purpose:** Serve as the standalone, code-verified engineering baseline documenting **Level 1 (`Ransora-DevTrace-Lite`)** and **Level 2 (`Ransora-DevTrace-Level-2`)** so any engineer or coding assistant working in **Level 3 (`Ransora-DevTrace-Level-3`)** has full architectural context without needing access to earlier session transcripts and without modifying either completed repository.

> **Verification Note:** Repository paths, Git states, manifests, schemas, routes, shared contracts, frontend components, and CSS design tokens below were verified directly against the Level 1 and Level 2 source trees during Level 3 initialization. Historical automated test counts (`27` in Level 1, `111` in Level 2) reflect the documented verification records in those repositories and were not re-executed during this initialization pass. Level 2's repository does not contain a `docs/LEVEL-3-TECHNICAL-HANDOVER.md` file; the Level 2 handover text supplied externally at Level 3 start was cross-checked against Level 2's actual source and docs.

---

## Table of Contents

1. [Level 1 Project History and Implementation](#1-level-1-project-history-and-implementation)
2. [Level 2 Project History and Implementation](#2-level-2-project-history-and-implementation)
3. [Existing Application Architecture](#3-existing-application-architecture)
4. [Existing Database Structure](#4-existing-database-structure)
5. [Existing API Endpoints](#5-existing-api-endpoints)
6. [Existing Shared Contracts and Validation](#6-existing-shared-contracts-and-validation)
7. [Existing Frontend Components and Design System](#7-existing-frontend-components-and-design-system)
8. [Testing Infrastructure and Verification Results](#8-testing-infrastructure-and-verification-results)
9. [Known Limitations and Technical Debt](#9-known-limitations-and-technical-debt)
10. [What Level 3 Must Preserve](#10-what-level-3-must-preserve)
11. [What Level 3 Must Improve](#11-what-level-3-must-improve)
12. [Selected Level 3 Tasks and Requirements](#12-selected-level-3-tasks-and-requirements)
13. [Database, Git, and Workspace Isolation Rules](#13-database-git-and-workspace-isolation-rules)

---

## 1. Level 1 Project History and Implementation

- **Workspace Path (Read-Only):** `C:\Users\USER\Downloads\Ransora-DevTrace-Lite`
- **Git State:** Branch `main` tracking `origin/main` (`https://github.com/nwokomaransom233/Ransora-DevTrace-Lite.git`), clean working tree at commit `133bbb9` (latest commits: `c726632` → `19c9882` → `4613aa6` → `6aefdbe` → `133bbb9`).
- **Codveda Tasks Completed:**
  - **Task 1 — Setup Development Environment:** Verified local Windows workstation tools (`Node.js v22.23.2`, `npm 10.9.8`, `Git 2.55.0.windows.3`, `PostgreSQL 17.12`, VS Code `1.129.0`, Thunder Client `v3.2.7`) in `docs/environment-audit.md`.
  - **Task 3 — Frontend with HTML, CSS and JavaScript:** Built a responsive, accessible vanilla web application backed by a supporting Express `5.3.0` (`^5.3.0`) REST API so the frontend executed genuine Fetch API CRUD operations.

### Key Level 1 Capabilities & File Layout

- **Backend (`backend/src/`):**
  - `app.js` (`createApp()` factory with `cors` `^2.8.6` and `express.json({ limit: '100kb' })`) decoupled from `server.js` (HTTP listener + `SIGINT`/`SIGTERM` shutdown).
  - `data/taskStore.js`: In-memory JS array seeded with 6 tasks (`task-1`..`task-6`) using shallow object cloning and monotonic `nextTaskNumber`.
  - `routes/` (`index.js`, `taskRoutes.js`), `controllers/` (`healthController.js`, `taskController.js`), and `middleware/` (`validateTask.js`, `notFoundHandler.js`, `errorHandler.js`) implementing standardized `{ success, data, meta }` / `{ success: false, error: { code, message, details } }` envelopes across `/api/health` and `/api/tasks`.
- **Frontend (`frontend/`):**
  - `index.html`: Semantic HTML5 landmarks, `.skip-link`, `<template id="task-item-template">`, and native `<dialog>` modals.
  - `css/styles.css`: Dark navy sticky sidebar (`#0b1220`) paired with light workspace (`#f4f6f9`), `:has()` split-pane task details panel, `prefers-reduced-motion`, and responsive breakpoints verified from `1440×900` down to `320×568` (`0px` overflow).
  - `js/`: ES Modules (`main.js`, `api/taskApi.js` with hardcoded `API_BASE_URL = 'http://localhost:5000/api'`, `components/{taskView,taskDialogs,notifications,loadingParticles}.js`, `utils/{formatters,validators}.js`).
  - XSS-safe DOM updates (`textContent` / `dataset` only; zero `innerHTML`) and a deep-black loading overlay with luminous ring and multicoloured canvas falling particles (`loadingParticles.js`).
- **Evidence & Docs:** `docs/` (`api-spec.md`, `architecture.md`, `environment-audit.md`, `LEVEL-1-TECHNICAL-HANDOVER.md`, `qa-checklist.md`, `setup-guide.md`) and `submission/` (`README.md`, `evidence-and-video-guide.md`, `7` screenshots).

---

## 2. Level 2 Project History and Implementation

- **Workspace Path (Read-Only):** `C:\Users\USER\Downloads\Ransora-DevTrace-Level-2`
- **Git State:** Branch `main` tracking `origin/main` (`https://github.com/nwokomaransom233/Ransora-DevTrace-Level-2.git`), clean working tree at commit `b5b27b9` (`9` commits: `74380de` → `7407133` → `33475fc` → `7367aaa` → `b007ac6` → `e82d4a8` → `56c6f81` → `2ac911c` → `b5b27b9`).
- **Codveda Tasks Completed:**
  - **Task 1 — Frontend with a JavaScript Framework:** Rebuilt the UI in **React 19 (`^19.1.0`) + TypeScript (`^5.8.2`) + Vite 6 (`^6.3.5`)**.
  - **Task 3 — Database Integration:** Replaced Level 1's volatile store with **PostgreSQL 17.12 + Prisma ORM `7.10.1` + `@prisma/adapter-pg` + `pg` (`^8.23.1`)**.

### Concrete Engineering Upgrades Over Level 1

1. **TypeScript Monorepo (`shared`, `server`, `client`):** Centralized canonical DTOs, status/priority enums, UTC calendar validators, and error codes inside `@ransora/shared` (`tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `NodeNext`).
2. **Normalized PostgreSQL 17 Persistence (`ransora_devtrace` & `ransora_devtrace_test`):** Replaced free-text `project` strings with relational `projects` and `tasks` tables, `ON DELETE RESTRICT` / `ON UPDATE CASCADE`, `CHECK` constraints, case-insensitive project name uniqueness (`uq_projects_name_lower`), and explicit indexes.
3. **Prisma ORM 7.10.1 Behind Repository Interfaces:** Added `server/prisma/schema.prisma` (`Project` and `Task` models) using `@prisma/adapter-pg` over `config/db.ts`'s `pg.Pool`. Kept SQL migrations (`server/db/migrations/*.sql`) authoritative for `CHECK` constraints, identity columns, and functional indexes while keeping `ProjectRepository` / `TaskRepository` interfaces unchanged.
4. **Express 5 Layered Backend:** `Routes → Validation Middleware → Controllers → Services → Repositories → Prisma/PostgreSQL`, plus `helmet` (`^9.0.0`), `cors` (`^2.8.6`), `100kb` JSON limit, `/api/projects` CRUD, single-query grouped `/api/tasks/summary`, and graceful shutdown (`closePrismaClient()` → `closePool()`).
5. **Declarative React 19 + Custom Hooks:** Replaced imperative DOM queries with modular functional components, Vite `/api` proxy (`client/vite.config.ts`), `AbortController` request cancellation, inline status `PATCH` transitions, server-confirmed mutations (no optimistic drift), and `6` custom hooks.
6. **Multi-Layer Test-Database Isolation:** `env.ts` and `db.ts` block placeholder credentials, identical/host-aliased dev/test DB URLs, and non-`*_test` targets; `verifySafeTestDatabase()` runs live `SELECT current_database()` before any `TRUNCATE`, and every server test suite snapshots `ransora_devtrace` before and after execution.

---

## 3. Existing Application Architecture

### 3.1 Monorepo & Toolchain (`Ransora-DevTrace-Level-2`)

| Workspace / File | Purpose | Key Dependencies / Config |
|---|---|---|
| Root (`package.json`, `tsconfig.base.json`) | npm workspace orchestration (`build`, `typecheck`, `db:*`, `test`) | Node `v22.23.2`, npm `10.9.8`, `typescript` `^5.8.2`, `@types/node` `^22.13.10` |
| `@ransora/shared` (`shared/`) | Contracts, DTOs, enums, pure validators (`dist/` compiled ESM + `.d.ts`) | Zero runtime dependencies |
| `@ransora/server` (`server/`) | Express 5 REST API, Prisma config/schema, SQL migrations & seed CLI | `express` `^5.1.0`, `prisma` / `@prisma/client` / `@prisma/adapter-pg` `7.10.1`, `pg` `^8.23.1`, `helmet` `^9.0.0`, `cors` `^2.8.6`, `dotenv` `^18.0.10` |
| `@ransora/client` (`client/`) | React 19 + Vite 6 SPA, Vitest test config (`/api` proxy to `:5000`) | `react` / `react-dom` `^19.1.0`, `vite` `^6.3.5`, `vitest` `^3.1.3`, `@testing-library/react` `^16.3.0`, `jsdom` `^26.1.0` |

### 3.2 Backend Runtime Flow

```text
Browser / Vite (:5173, /api -> :5000)
  -> Express 5 (helmet, cors, express.json({ limit: '100kb' }))
  -> /api router (health, projects, tasks)
  -> Validation Middleware (@ransora/shared -> res.locals.validated*)
  -> Controllers (HTTP status + { success, data, meta?, message? } envelope)
  -> Services (business rules: existence checks, PROJECT_HAS_TASKS, FK/unique translation)
  -> Repositories (ProjectRepository / TaskRepository via PrismaClient)
  -> @prisma/adapter-pg (disposeExternalPool: false) -> singleton pg.Pool (config/db.ts)
  -> PostgreSQL 17 (ransora_devtrace | ransora_devtrace_test)
```

- **App / Server Decoupling:** `createApp(options)` in `server/src/app.ts` accepts dependency overrides (`corsOrigins`, `resolveQueryable`, `resolvePrisma`, `checkDbHealth`, `getEnvironment`, `projectRepository`, `taskRepository`) without binding a port. `server/src/server.ts` runs an initial `checkDatabaseHealth(pool)` before `app.listen(env.port)` and drains HTTP, Prisma, and `pg.Pool` on `SIGINT`/`SIGTERM`.
- **Error Handling (`errors/AppError.ts` & `middleware/errorHandler.ts`):** Maps `AppError`, malformed JSON (`400 INVALID_JSON`), oversized body (`413 PAYLOAD_TOO_LARGE`), Prisma `P2002` / PG `23505` (`409 PROJECT_NAME_CONFLICT`), Prisma `P2003` / PG `23503` (`409 PROJECT_HAS_TASKS`), PG `22P02` / `23514` (`400 VALIDATION_ERROR`), Prisma/PG outage codes (`503 DATABASE_UNAVAILABLE`), and fallback exceptions (`500 INTERNAL_SERVER_ERROR`, never leaking SQL or credentials).

### 3.3 Frontend Runtime Flow

- `App.tsx` coordinates `useHealth`, `useProjects`, `useTasks`, `useLoadingCounter`, and `useNotifications`.
- Initial startup and manual `Refresh` track active requests to drive the full-screen `LoadingOverlay`.
- Filter changes (`search` debounced `220ms`, `status`, `priority`, `projectId`) cancel stale in-flight fetches via `AbortController` and guard state updates via monotonic request IDs and `mountedRef`.
- Mutations (`create`, `replace`, `updateTaskStatus` inline `PATCH`, `delete`) wait for server confirmation before updating React state (`useTasks` refreshes tasks & summary; `useProjects` upserts sorted list or updates counts).

---

## 4. Existing Database Structure

PostgreSQL `17.12` (local service `postgresql-x64-17`) runs two identically migrated databases in Level 2: `ransora_devtrace` (dev) and `ransora_devtrace_test` (automated tests).

### 4.1 Authoritative SQL Schema (`server/db/migrations/`)

1. **`001_create_projects.sql` → `projects` table:**
   - `id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`
   - `name VARCHAR(80) NOT NULL` (`chk_projects_name_length`: `char_length(btrim(name)) BETWEEN 2 AND 80`)
   - `description VARCHAR(500) NOT NULL DEFAULT ''` (`chk_projects_description_length`: `char_length(description) <= 500`)
   - `status VARCHAR(20) NOT NULL DEFAULT 'active'` (`chk_projects_status`: `'active' | 'completed' | 'archived'`)
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - Indexes: primary key, `uq_projects_name_lower` (`UNIQUE` on `LOWER(name)`), `idx_projects_status` (`status`).
2. **`002_create_tasks.sql` → `tasks` table:**
   - `id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`
   - `project_id INTEGER NOT NULL CONSTRAINT fk_tasks_project_id REFERENCES projects(id) ON DELETE RESTRICT ON UPDATE CASCADE`
   - `title VARCHAR(120) NOT NULL` (`chk_tasks_title_length`: `char_length(btrim(title)) BETWEEN 3 AND 120`)
   - `description VARCHAR(500) NOT NULL DEFAULT ''` (`chk_tasks_description_length`: `char_length(description) <= 500`)
   - `status VARCHAR(20) NOT NULL DEFAULT 'todo'` (`chk_tasks_status`: `'todo' | 'in-progress' | 'in-review' | 'done'`)
   - `priority VARCHAR(10) NOT NULL DEFAULT 'medium'` (`chk_tasks_priority`: `'low' | 'medium' | 'high'`)
   - `assignee VARCHAR(80) NOT NULL DEFAULT ''` (`chk_tasks_assignee_length`: `char_length(assignee) <= 80`)
   - `due_date DATE NULL`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - Indexes: primary key, `idx_tasks_project_id`, `idx_tasks_status_priority (status, priority)`, `idx_tasks_due_date`, `idx_tasks_created_at (created_at DESC)`.
3. **`schema_migrations` table:** Created by `server/db/migrate.ts` (`filename VARCHAR(255) PRIMARY KEY, applied_at TIMESTAMPTZ`). Protected by advisory lock `84729102`, each `.sql` file runs inside `BEGIN ... COMMIT` and rolls back completely on error.

### 4.2 Prisma Mapping & Date Discipline

- `server/prisma/schema.prisma` uses `generator client { provider = "prisma-client", output = "../src/generated/prisma", moduleFormat = "esm" }` and `server/prisma.config.ts`.
- `Project` ↔ `Task` mapped via `@map` / `@@map`; `status` and `priority` are `String @db.VarChar(...)` (not PostgreSQL enum types) so existing `CHECK` constraints remain authoritative.
- **Prisma ownership rule in Level 2:** SQL migrations own DDL; `prisma db push` and `prisma migrate *` are disallowed because they do not express `CHECK` constraints, `IDENTITY` columns, or functional `LOWER(name)` indexes.
- **UTC Calendar Date Handling:** `server/src/config/db.ts` registers a custom parser on `PG_DATE_OID` (`1082`) returning raw `'YYYY-MM-DD'` strings; `taskRepository.ts` converts `'YYYY-MM-DD'` to `new Date(\`${isoDate}T00:00:00.000Z\`)` for `@db.Date` and reads back `.toISOString().slice(0, 10)`.

### 4.3 Baseline Seed & Verification Scripts (`server/db/`)

- `preflight.ts` (`db:preflight`), `createDatabases.ts` (`db:create`, non-destructive `CREATE DATABASE`), `migrate.ts` (`db:migrate` / `db:migrate:test`), `seeds/seedInitialData.ts` (`db:seed` / `db:seed:test`, idempotent `3` projects + `6` tasks, plus test-only `resetAndSeedTestDatabase()` guarded by `verifySafeTestDatabase()`), `verifySchema.ts` (`db:verify`).

---

## 5. Existing API Endpoints

Base path: `/api` (Vite dev/preview proxies `/api` to `http://localhost:5000`; `client/src/api/apiClient.ts` reads `VITE_API_BASE_URL` or defaults to `'/api'`).

| Method | Path | Middleware | Purpose & Response |
|---|---|---|---|
| `GET` | `/api/health` | — | `200` `{ status, service, environment, database, uptimeSeconds, timestamp }`, or `503 DATABASE_UNAVAILABLE` if DB probe fails |
| `GET` | `/api/projects` | `validateProjectQueryMiddleware` | `200` sorted `Project[]` (optional `?status=`) with `taskCount`, `completedTaskCount`, and `meta: { count }` |
| `GET` | `/api/projects/:id` | `validateIdParam('id')` | `200` single `Project`, or `404 PROJECT_NOT_FOUND` |
| `POST` | `/api/projects` | `validateCreateProjectMiddleware` | `201` created `Project`, or `409 PROJECT_NAME_CONFLICT` |
| `PUT` | `/api/projects/:id` | `validateIdParam`, `validateReplaceProjectMiddleware` | `200` full replacement, or `404` / `409` |
| `PATCH` | `/api/projects/:id` | `validateIdParam`, `validatePatchProjectMiddleware` | `200` partial update (requires >=1 field), or `400` / `404` / `409` |
| `DELETE` | `/api/projects/:id` | `validateIdParam` | `200` `{ id, deleted: true }` + `message`, or `409 PROJECT_HAS_TASKS` if tasks exist |
| `GET` | `/api/tasks/summary` | `validateTaskSummaryQueryMiddleware` | `200` `{ total, todo, inProgress, inReview, done }` (optional `?projectId=`) |
| `GET` | `/api/tasks` | `validateTaskQueryMiddleware` | `200` `Task[]` (`?status=&priority=&projectId=&search=`) ordered `createdAt DESC, id DESC`, `meta: { count }` |
| `GET` | `/api/tasks/:id` | `validateIdParam` | `200` single `Task` with `projectName`, or `404 TASK_NOT_FOUND` |
| `POST` | `/api/tasks` | `validateCreateTaskMiddleware` | `201` created `Task`, or `404 PROJECT_NOT_FOUND` |
| `PUT` | `/api/tasks/:id` | `validateIdParam`, `validateReplaceTaskMiddleware` | `200` full replacement (can move `projectId`), or `404` |
| `PATCH` | `/api/tasks/:id` | `validateIdParam`, `validatePatchTaskMiddleware` | `200` partial update (e.g., inline status change), or `400` / `404` |
| `DELETE` | `/api/tasks/:id` | `validateIdParam` | `200` `{ id, deleted: true }` + `message`, or `404 TASK_NOT_FOUND` |

---

## 6. Existing Shared Contracts and Validation

Implemented in `@ransora/shared` (`shared/src/`):

- **API Envelopes (`contracts/api.ts`):** `ApiSuccessResponse<TData, TMeta>`, `ApiErrorResponse`, `CollectionMeta`, `DeleteConfirmationPayload`, and `ApiErrorCode` union (`VALIDATION_ERROR`, `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `NOT_FOUND`, `TASK_NOT_FOUND`, `PROJECT_NOT_FOUND`, `PROJECT_NAME_CONFLICT`, `PROJECT_HAS_TASKS`, `DATABASE_UNAVAILABLE`, `INTERNAL_SERVER_ERROR`, `NETWORK_ERROR`).
- **Health Contract (`contracts/health.ts`):** `HealthStatusPayload` (`'ok' | 'degraded'`, `database: 'connected' | 'disconnected'`).
- **Project & Task Contracts (`contracts/project.ts`, `contracts/task.ts`):**
  - `PROJECT_STATUSES = ['active', 'completed', 'archived']`, `TASK_STATUSES = ['todo', 'in-progress', 'in-review', 'done']`, `TASK_PRIORITIES = ['low', 'medium', 'high']`.
  - **Status UI Compatibility Contract:** DB/API stores `'done'`; `TASK_STATUS_LABELS.done` maps to `'Completed'` across UI cards, badges, filters, and sidebar counters. Sending `'Completed'` or `'completed'` to validators is rejected.
- **Validation Rules (`validation/`):**
  - `constants.ts`: Bounds (`PROJECT_NAME` 2–80, `PROJECT_DESCRIPTION` <=500, `TASK_TITLE` 3–120, `TASK_DESCRIPTION` <=500, `TASK_ASSIGNEE` <=80, `TASK_SEARCH` <=120), `ALLOWED_*_PATCH_FIELDS`, `ValidationResult<T>`, `isPlainObject`.
  - `dateUtils.ts`: Strict UTC calendar `isValidIsoDate` (`YYYY-MM-DD`, rejects `2026-02-31` and non-leap `2025-02-29`), `isPositiveSafeInteger`, `parsePositiveIntParam`.
  - `taskValidators.ts` & `projectValidators`: Single-pass multi-error collection (`validateCreate*`, `validateReplace*`, `validatePatch*`, `validate*Query`), whitespace trimming, and empty-`PATCH` rejection.

---

## 7. Existing Frontend Components and Design System

### 7.1 React Module Inventory (`client/src/`)

- **API Layer (`api/`):** `apiClient.ts` (`ApiError`, `requestEnvelope`, `apiRequest`, `buildQueryString`, `encodePathSegment`, `AbortError` pass-through), `healthApi.ts`, `projectsApi.ts`, `tasksApi.ts`.
- **Hooks (`hooks/`):** `useHealth`, `useProjects`, `useTasks`, `useLoadingCounter` (reference-counted), `useNotifications` (max 4, `4500ms` auto-dismiss for info/success, persistent for error), `useDebouncedValue` (`220ms` default), `hookErrors.ts`.
- **Components (`components/`):**
  - `common/`: `Button` (`primary | secondary | ghost | danger`, `md | sm`), `Badges` (`StatusBadge`, `PriorityBadge`, `ProjectStatusBadge`), `FormFields` (`FormFieldShell`, `TextInputField`, `SelectField`, `TextAreaField`), `ModalDialog` (native `<dialog>` with focus capture/restoration and async busy lock).
  - `layout/`: `AppShell` (`.skip-link` + CSS grid), `Sidebar` (status counters + project list + responsive off-canvas drawer with `Escape` & backdrop close), `Topbar` (`api-status-badge`, Refresh, Projects, `+ New Task`).
  - `tasks/`: `TaskSummaryGrid` (4 cards), `TaskFilterBar` (search, status, priority, project, reset), `TaskList`, `TaskCard` (badges, metadata grid, inline status `<select>`, Details/Edit/Delete), `TaskDetailPanel` (sticky split-pane inspector with UTC timestamps), `TaskFormModal`.
  - `projects/`: `ProjectManagerModal`, `ProjectCard`, `ProjectFormFields`.
  - `feedback/`: `LoadingOverlay` + `loadingParticles.ts` (24–56 particles, HiDPI `dpr <= 2`, top-18%/bottom-22% alpha fade, `prefers-reduced-motion` static fallback), `NotificationStack`, `ErrorPanel`, `ConfirmDialog`.
- **Formatters (`utils/formatters.ts`):** `Intl.DateTimeFormat` pinned strictly to `timeZone: 'UTC'` for both `DATE` (`Dec 15, 2026`) and `TIMESTAMPTZ` (`UTC`).

### 7.2 Visual Design System (`client/src/styles/`)

- **`tokens.css`:** Preserves Level 1's identity — `#0b1220` dark navy sidebar (`264px`), `#f4f6f9` page background, `#ffffff` elevated surfaces, `#2563eb` primary accent, semantic pastel status/priority pills, soft layered shadows (`--shadow-sm/md/lg`), `:focus-visible` `2px` outline, `.skip-link`, `.sr-only`.
- **`layout.css` & `components.css`:** Responsive grid (`>960px` desktop, `<=960px` tablet off-canvas sidebar + 2-column summary/filters, `<=600px` mobile single-column filters/meta and stacked `.task-card-header` for `320px` viewports), plus `prefers-reduced-motion` animations.

---

## 8. Testing Infrastructure and Verification Results

### 8.1 Level 2 Test Suite Architecture (`tests/`)

- **`tests/shared/` (`4` files):** `dateAndIntUtils.test.ts`, `projectValidators.test.ts`, `statusCompatibility.test.ts`, `taskValidators.test.ts` — run via `node --test` against built `@ransora/shared`.
- **`tests/server/` (`7` files including `testHelpers.ts`):** `dbSafetyAndMigration.test.ts`, `health.test.ts`, `prismaRepositories.test.ts`, `projects.test.ts`, `tasks.test.ts`, `dbLiveIntegration.test.ts` — run sequentially (`--test-concurrency=1`) against ephemeral Express servers and `ransora_devtrace_test`, with `captureDevDatabaseSnapshot()` assertions proving `ransora_devtrace` is unmodified.
- **`tests/client/` (`10` files including `setup.ts` and `tsconfig.json`):** `apiClient.test.ts`, `appIntegration.test.tsx`, `domainHooks.test.tsx`, `formattersAndValidators.test.ts`, `LayoutAndFeedback.test.tsx`, `loadingParticles.test.ts`, `TaskFilterAndList.test.tsx`, `TaskFormModal.test.tsx`, `utilityHooks.test.tsx` — run via Vitest + React Testing Library + `jsdom` (with `<dialog>` and `<canvas>` stubs in `setup.ts` and mocked API modules).

### 8.2 Documented Verification Baselines

- **Level 1 (`Ransora-DevTrace-Lite` docs):** `27 / 27` `node:test` assertions passing (`17` backend + `10` frontend); manual Thunder Client and responsive browser QA (`1440×900` to `320×568`) documented.
- **Level 2 (`docs/SETUP-AND-VERIFICATION.md` & `submission/README.md`, recorded 2026-12-21 at commit `b5b27b9`):**
  - `npm run build` passed · `npm run typecheck` passed (`shared`, `server`, `client`, `tests`) · `node --test` (`52` passed, `0` failed) · `vitest run` (`59` passed, `0` failed) = `111` automated tests passing.
  - **Honest Transparency Note from Level 2 `submission/README.md`:** Level 2's 3 screenshots in `submission/screenshots/` were captured right before Prisma replaced raw-SQL repositories; the Prisma-backed build was subsequently verified by the `111` automated tests, a live API smoke run, Vite proxy check, and `npm run db:verify`, without repeating a second browser screenshot pass.

---

## 9. Known Limitations and Technical Debt

1. **No Authentication, Authorization, or Multi-User Ownership:** Anyone reaching `/api` or the UI can view, create, edit, and delete all projects and tasks; no `users` table, password hashing, JWT/session mechanism, RBAC, or per-resource access control exists.
2. **No Real-Time Communication:** Changes made by one user or browser tab require manual **Refresh** or mutations in that tab to appear; there is no Socket.IO server, presence indicator, or user-specific real-time notification feed.
3. **No Task Pagination (`GET /api/tasks`):** Returns the entire matching dataset in one query (`meta: { count }`), which degrades memory and response latency as task volume grows.
4. **Sequential-Scan Search (`ILIKE '%term%'`):** Leading-wildcard `contains` queries across 4 columns (`title`, `description`, `assignee`, `project.name`) cannot use B-tree indexes without `pg_trgm` GIN indexes or PostgreSQL full-text `tsvector` indexing.
5. **No Rate Limiting or Structured HTTP Request Logging:** Express has `helmet`, `cors`, and `100kb` JSON limits, but lacks rate limiting (especially critical once auth endpoints exist) and structured request logs.
6. **Two Extra Pre-Check Queries in `taskService.ts`:** `createTask` and `replaceTask` call `projectRepository.existsById()` before Prisma mutations instead of relying cleanly on authorization + `P2003` foreign-key mapping.
7. **Prisma Migrate Ownership Split:** SQL migrations in `server/db/migrations/` own DDL while `schema.prisma` mirrors it (`prisma db push`/`migrate dev` forbidden).
8. **Frontend & DX Polish Gaps:**
   - Stale persistent error notifications from an earlier outage remain visible after a successful `Retry` until manually dismissed.
   - Single-view client without URL routing (`react-router-dom`) for auth pages, project detail views, profile/notifications, or admin views.
   - No combined root `dev` script (`concurrently`) yet (`dev:server` and `dev:client` run separately).
   - No production deployment packaging (`Dockerfile`, production static serving or multi-origin proxy documentation, CI workflow).

---

## 10. What Level 3 Must Preserve

1. **Monorepo & Strict TypeScript Discipline:** `shared`, `server`, `client` npm workspaces (`"type": "module"`) and `tsconfig.base.json` strict compiler flags.
2. **Single-Source-of-Truth `@ransora/shared` Pattern:** Shared DTOs, status/priority constants, `'done'` ↔ `'Completed'` terminology mapping, UTC `'YYYY-MM-DD'` validation, and standardized `{ success, data, meta?, message? }` / `{ success: false, error }` envelopes.
3. **Layered Backend & Repository Boundaries:** `Routes → Middleware → Controllers → Services → Repositories → Prisma/PostgreSQL` with `createApp()` decoupled from `server.ts` HTTP/Socket listening.
4. **PostgreSQL 17 + Prisma ORM 7 + `pg.Pool` Ownership:** Single `pg.Pool` wrapped by `@prisma/adapter-pg` (`disposeExternalPool: false`), OID `1082` UTC `DATE` preservation, SQL-first transactional migrations preserving `CHECK` constraints and functional indexes, and `verifySafeTestDatabase()` (`SELECT current_database()`) safeguards.
5. **UI Design Tokens, Accessibility & Resilience:** Navy/light visual palette, native `<dialog>` focus management, `.skip-link`, `prefers-reduced-motion` canvas loading overlay, `AbortController` request cancellation, server-confirmed UI state (for authoritative mutations), and responsive `1440px → 320px` parity.
6. **Secret Hygiene:** Zero hardcoded secrets; `.gitignore` blocking `.env*` while keeping safe `.env.example` templates.

---

## 11. What Level 3 Must Improve

1. **Full Authentication, Authorization & Multi-User Domain:** `users`, revocable `refresh_tokens`, `project_members` (`owner | editor | viewer`), global `admin` vs. `member` roles, resource ownership (`projects.owner_id`, `tasks.created_by_id`, `tasks.assignee_id`), route/service-level access checks (`401`/`403`), and persistent `notifications`.
2. **Socket.IO Real-Time Layer:** Authenticated WebSocket handshake (`socket.handshake.auth`), room-level authorization (`user:<id>`, `project:<id>`), bidirectional collaboration events (live task/project updates, typing/editing presence, user-specific notifications, disconnect cleanup), and Vite `/socket.io` WebSocket proxy.
3. **Performance Optimization:** Server-side task pagination (`limit`/`offset` or cursor), `pg_trgm` / FTS search indexing, removal of redundant pre-check queries, route-level React lazy loading (`React.lazy`), HTTP compression/caching headers, and `express-rate-limit` + structured request logging.
4. **Frontend Routing & UX Polish:** Protected/public routes (`react-router-dom`), auth flows (register/login/logout/silent refresh), live connection & presence badges, notification center, auto-clearing resolved outage alerts, and root `npm run dev` orchestration.
5. **Deployment Readiness:** Production environment validation (`JWT_*` secret strength, `TRUST_PROXY`, `CORS_ORIGIN`), containerization (`Dockerfile`, `docker-compose.yml`), production build/serving strategy, and CI test pipeline.

---

## 12. Selected Level 3 Tasks and Requirements

**Task 3 (GraphQL API Development) is NOT selected.** GraphQL must not be introduced.

### Task 1 — Build a Full-Stack Application
- Authentication and secure user management.
- Database integration (PostgreSQL 17 + Prisma ORM 7 + transactional SQL migrations).
- Frontend and backend integration (React + TypeScript + Express REST API + routing).
- Appropriate authorisation and access control (RBAC + project membership / resource ownership).
- Deployment (production build, containerization/PaaS readiness, environment hardening).
- Performance optimisation (pagination, database search indexing, query/bundle/caching optimizations, rate limiting).

### Task 2 — WebSockets for Real-Time Communication
- WebSocket implementation using **Socket.IO**.
- Real-time bidirectional communication (server broadcasts + client-to-server events with acks).
- Live application updates (projects, tasks, summaries, editing/presence indicators).
- User-specific notifications and communication (private `user:<id>` channel + persisted inbox).
- Efficient connection and event management (singleton client manager, room scoping, throttling, clean teardown).
- Proper authentication and authorisation of socket connections (JWT verification on handshake + membership validation before room joins).

---

## 13. Database, Git, and Workspace Isolation Rules

1. **Workspace Isolation:**
   - Level 1 (`C:\Users\USER\Downloads\Ransora-DevTrace-Lite`) and Level 2 (`C:\Users\USER\Downloads\Ransora-DevTrace-Level-2`) are **strictly read-only**. Never modify, delete, or commit inside them.
   - All Level 3 code, docs, tests, env files, and Codveda submission materials live exclusively inside `C:\Users\USER\Downloads\Ransora-DevTrace-Level-3`.
2. **Git & Remote Isolation:**
   - Level 3 has its own independent Git repository initialized on `main` with its own clean commit history.
   - **Never configure a GitHub remote or push** without explicit developer approval.
3. **Database Isolation:**
   - Level 3 uses exclusively **`ransora_devtrace_l3`** (development) and **`ransora_devtrace_l3_test`** (automated tests).
   - Never target or run Level 3 migrations/seeds/tests against Level 2's `ransora_devtrace` or `ransora_devtrace_test`.
   - `env.ts` and `db.ts` in Level 3 must explicitly add `ransora_devtrace` and `ransora_devtrace_test` to `PROTECTED_NON_TEST_DATABASES` and block any cross-level database URL or non-`*_test` test target before any migration or `TRUNCATE`.
