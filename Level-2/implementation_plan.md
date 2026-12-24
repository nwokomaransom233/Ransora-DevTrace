# Ransora DevTrace (Level 2) — Comprehensive Implementation Plan

- **Project:** Ransora DevTrace — Level 2
- **Developer:** Nwokoma Ransom Chidubem
- **Program:** Codveda Technologies Full-Stack Development Internship (`Level 2 — Intermediate`)
- **In-Scope Codveda Tasks:**
  - **Task 1:** Frontend with a JavaScript Framework (**React + Vite + TypeScript**)
  - **Task 3:** Database Integration (**PostgreSQL 17 + `pg`**)
- **Target Workspace:** `c:\Users\USER\Downloads\Ransora-DevTrace-Level-2` *(isolated from Level 1 repository)*

> **Phase-Gated Workflow Commitment:** No application code, package installations, database creation, or migrations have been executed prior to approval. Implementation proceeds **strictly one phase at a time**, pausing after each phase for review and explicit approval before starting the next. Never modify or access the Level 1 repository, and never publish anything to GitHub without explicit approval.

### Approved Engineering Safeguards & Corrections

1. **`.gitignore` & Secret Protection:** Exclude all real environment files (`.env`, `.env.*`, `**/.env`, `**/.env.*`) while explicitly allowing safe templates (`!.env.example`, `!client/.env.example`, `!**/.env.example`). Never commit or log credentials.
2. **Dedicated Shared Package Test Suite (`tests/shared/`):** Maintain unit tests covering `@ransora/shared` validators (valid inputs, invalid inputs, whitespace trimming, enum restrictions, exact field-length boundaries, impossible calendar dates, and status label mapping).
3. **Multi-Layer Database Test Safety:** Before any destructive test setup (`TRUNCATE` / reset), enforce `NODE_ENV === 'test'`, distinct `DATABASE_URL` vs. `TEST_DATABASE_URL`, **and** verify the active PostgreSQL database via `SELECT current_database()` positively matches the expected `_test` database name (refusing to run if connected to development or an unverified database).
4. **Task Status Terminology Compatibility:** Level 1's UI status **"Completed"** maps strictly to the database and REST API enum value `'done'` (`TASK_STATUS_LABELS.done === 'Completed'`). All React views, summary counts (`TaskSummary.done`), status filters, validation rules, and PostgreSQL constraints enforce `'todo' | 'in-progress' | 'in-review' | 'done'` consistently while rendering `'Completed'` in the UI.
5. **Transactional Database Migrations:** Every SQL migration runs inside an explicit `BEGIN ... COMMIT` transaction and records its filename in `schema_migrations` inside that same transaction; any error triggers `ROLLBACK` so failed migrations leave no partial state and remain safely retryable. Seed scripts are strictly idempotent and repeatable without creating duplicates.
6. **Deterministic `@ransora/shared` Build Order:** Root scripts build `@ransora/shared` (`dist/index.js` + `dist/index.d.ts` with standard ESM `"exports"`) **before** executing `server` or `client` type-checking, testing, or production builds.

---

## 1. Preserving Level 1 Functionality While Improving Implementation

Level 2 preserves every functional capability, accessibility guarantee, and visual signature verified in Level 1 while eliminating its architectural bottlenecks (volatile RAM storage, denormalized project strings, imperative DOM manipulation, hardcoded API URLs, and double `GET /api/tasks` fetches).

| Capability / Concern | Level 1 Baseline (Preserved Behaviour) | Level 2 Architectural Upgrade |
|---|---|---|
| **Visual Identity & Responsive Layout** | Dark navy sticky sidebar (`#0b1220`), light workspace (`#f4f6f9`), crisp white cards, semantic status/priority pills, adaptive split-pane details view, `0px` overflow from `1440px` down to `320px` (stacked `.task-card-header` at `<= 600px`). | Port `:root` CSS design tokens and responsive rules into modular React styles (`tokens.css` + component stylesheets), driven by React state/props rather than manual `hidden` attribute toggling. |
| **Task Overview & Sidebar Counters** | 4 summary cards (`Total`, `To Do`, `In Progress`, `Completed`) + 5 sidebar status filter views (`All`, `To Do`, `In Progress`, `In Review`, `Completed`). | Backed by a single PostgreSQL `COUNT(*) FILTER (...)` query at `GET /api/tasks/summary`, removing Level 1's redundant unfiltered `GET /api/tasks` call when filters are active. |
| **Search & Multi-Criteria Filtering** | `220ms` debounced search across title, description, project, and assignee + status, priority, and project filters + Reset action. | Handled via controlled React filter state, `useDebouncedValue(search, 220)`, `AbortController` cancellation on rapid typing, and parameterized PostgreSQL `ILIKE` + indexed `WHERE` clauses (`projectId`, `status`, `priority`). |
| **Task CRUD Operations** | Modal Create (`POST`), modal full Edit (`PUT`), Details inspection (`GET /:id`), Delete confirmation (`DELETE`). | Preserves Create, full Edit, Details, and Delete modals **plus** activates inline quick-status transitions on `TaskCard` and `TaskDetailPanel` via `PATCH /api/tasks/:id`. |
| **Project Organization** | Free-text `project` string typed manually on each task; project filter options scraped client-side from tasks. | Normalized `projects` PostgreSQL table with foreign-key integrity (`tasks.project_id REFERENCES projects(id) ON DELETE RESTRICT`) and a dedicated React **Project Management** UI (create, edit, filter by project, view task counts, delete empty projects). |
| **Data Persistence** | Volatile `taskStore.js` array reset to 6 seed tasks on every server restart. | PostgreSQL 17 durable relational tables managed via versioned SQL migrations (`schema_migrations`) and idempotent seed scripts; survives server and OS restarts. |
| **Loading, Health & Error UX** | Reference-counted `#loading-overlay` with `<canvas>` falling particles (`prefers-reduced-motion` aware), Topbar `Connected`/`Disconnected` badge, capped toast notifications (`MAX = 4`, `4500ms` auto-dismiss, persistent errors), `#error-state` retry panel, modal error summary retaining user input. | Declarative `LoadingOverlay` wrapping the framework-agnostic `loadingParticles.ts` inside a React `useEffect` lifecycle, `NotificationStack` context/hook, `ErrorPanel` retry boundary, and Topbar health badge reporting both Express API **and** PostgreSQL connectivity. |
| **Validation & Security** | Symmetric client/server field trimming, enum validation, UTC calendar validation (`isValidIsoDate` rejecting `2026-02-31`), XSS-safe text rendering, `100kb` JSON body limit. | Full-stack **TypeScript** compile-time safety + shared validation constants/rules (`@ransora/shared`), React JSX automatic text escaping, `helmet` security headers, parameterized SQL (`$1, $2`), and `.env`-isolated DB credentials. |
| **Accessibility (a11y)** | `.skip-link`, ARIA landmarks & `aria-live` regions, native `<dialog>` focus trapping + focus restoration to trigger button, `Escape` close (blocked while request in flight). | Preserved via React `<dialog>` ref controllers restoring focus on unmount/close, `aria-live` regions on summary/notifications/loading states, and automated accessibility assertions in component tests. |

---

## 2. Core Architectural Blueprint (Topics A–K)

### A. Project Architecture & Folder Structure

We will organize `Ransora-DevTrace-Level-2` as a clean **full-stack TypeScript npm workspace** (`shared`, `server`, `client`) with a single root `package-lock.json` so contracts are type-checked end-to-end across backend and frontend without duplicating DTO definitions.

```mermaid
flowchart LR
  Browser["React + Vite Client (TypeScript, :5173)"]
  Shared["@ransora/shared (DTOs, Enums, Validators)"]
  Express["Express 5 API (TypeScript, :5000/api)"]
  Routes["Routes + Validation Middleware"]
  Controllers["Controllers (HTTP Mapping)"]
  Services["Services (Domain Rules)"]
  Repos["Repositories (Parameterized SQL)"]
  Pool["pg.Pool Connection Manager"]
  PG[("PostgreSQL 17 (ransora_devtrace)")]

  Browser -->|"JSON over HTTP (Fetch + AbortController)"| Express
  Express --> Routes --> Controllers --> Services --> Repos --> Pool --> PG
  Shared -.->|"Compile-time types & rules"| Browser
  Shared -.->|"Compile-time types & rules"| Express
```

```text
Ransora-DevTrace-Level-2/
├── .env.example                           # Safe template (PORT, NODE_ENV, CORS_ORIGIN, DATABASE_URL, TEST_DATABASE_URL)
├── .gitignore                             # Excludes node_modules/, dist/, .env*, coverage/, logs, OS files
├── package.json                           # Root npm workspaces (shared, server, client) & unified scripts
├── tsconfig.base.json                     # Strict shared TypeScript compiler baseline
├── README.md                              # Project overview, setup, scripts, architecture & API quickstart
├── shared/                                # Canonical TypeScript contracts & pure validation helpers
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts
│       ├── contracts/
│       │   ├── api.ts                     # ApiSuccessResponse<T, M>, ApiErrorResponse, ApiErrorCode
│       │   ├── health.ts                  # HealthStatusPayload
│       │   ├── project.ts                 # Project, ProjectStatus, CreateProjectInput, UpdateProjectInput
│       │   └── task.ts                    # Task, TaskStatus, TaskPriority, TaskSummary, TaskFilterParams, Task inputs
│       └── validation/
│           ├── constants.ts               # Length bounds & enum arrays
│           ├── dateUtils.ts               # isValidIsoDate (UTC calendar check)
│           ├── projectValidators.ts       # Pure project input validator
│           └── taskValidators.ts          # Pure task input validator (create/replace/patch/query)
├── server/                                # Node.js 22 + Express 5 + pg (TypeScript)
│   ├── package.json
│   ├── tsconfig.json
│   ├── db/
│   │   ├── migrations/
│   │   │   ├── 001_create_projects.sql
│   │   │   └── 002_create_tasks.sql
│   │   ├── migrate.ts                     # Idempotent SQL migration runner using schema_migrations table
│   │   └── seeds/
│   │       └── seedInitialData.ts         # Deterministic seed (3 projects + 6 Level 1 baseline tasks)
│   └── src/
│       ├── app.ts                         # createApp(deps) Express 5 factory (helmet, cors, json 100kb, routes, errors)
│       ├── server.ts                      # Entrypoint: env check, DB probe, HTTP listener, SIGINT/SIGTERM pool drain
│       ├── config/
│       │   ├── env.ts                     # Validates required env vars without logging secret values
│       │   └── db.ts                      # pg.Pool setup, OID 1082 DATE parser fix, checkDatabaseHealth(), closePool()
│       ├── errors/
│       │   └── AppError.ts                # Typed domain/HTTP error class (statusCode, code, details)
│       ├── repositories/
│       │   ├── projectRepository.ts       # Parameterized SQL for projects + aggregated task counts
│       │   └── taskRepository.ts          # Parameterized SQL for tasks (JOIN projects), filters, summary counts
│       ├── services/
│       │   ├── healthService.ts           # Combines process uptime + DB SELECT 1 check
│       │   ├── projectService.ts          # Business rules, existence checks, conflict mapping
│       │   └── taskService.ts             # Business rules, project FK verification, CRUD + summary orchestration
│       ├── controllers/
│       │   ├── healthController.ts
│       │   ├── projectController.ts
│       │   └── taskController.ts
│       ├── middleware/
│       │   ├── validateParams.ts          # Positive integer :id validator
│       │   ├── validateProject.ts         # Request body validation for POST/PUT/PATCH /api/projects
│       │   ├── validateTask.ts            # Query & body validation for /api/tasks
│       │   ├── notFoundHandler.ts         # 404 NOT_FOUND JSON envelope
│       │   └── errorHandler.ts            # Maps AppError, JSON SyntaxError, 413, & pg error codes (23505, 23503)
│       └── routes/
│           ├── index.ts                   # Mounts /health, /projects, /tasks under /api
│           ├── projectRoutes.ts
│           └── taskRoutes.ts              # Ensures GET /summary is mounted before GET /:id
├── client/                                # React + Vite + TypeScript Frontend
│   ├── .env.example                       # VITE_API_BASE_URL=http://localhost:5000/api
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts                     # Vite React plugin, dev port 5173, Vitest config
│   ├── index.html                         # Clean root mount (#root) + title & meta tags
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── styles/
│       │   ├── tokens.css                 # Level 1 :root design tokens, typography, reset & focus-visible rules
│       │   └── layout.css                 # App shell, sidebar drawer, responsive grid & <=600px card rules
│       ├── api/
│       │   ├── apiClient.ts               # ApiError + generic typed request<T>() with AbortSignal support
│       │   ├── healthApi.ts
│       │   ├── projectsApi.ts
│       │   └── tasksApi.ts
│       ├── hooks/
│       │   ├── useDebouncedValue.ts       # 220ms search debounce hook
│       │   ├── useHealth.ts               # API + PostgreSQL connection badge state
│       │   ├── useLoadingCounter.ts       # Reference-counted loading overlay state (0 <-> 1 transitions)
│       │   ├── useNotifications.ts        # Capped toast queue (max 4, 4500ms auto-dismiss, persistent errors)
│       │   ├── useProjects.ts             # Project list & CRUD actions
│       │   └── useTasks.ts                # Summary + filtered tasks + CRUD + inline PATCH status
│       ├── components/
│       │   ├── layout/
│       │   │   ├── AppShell.tsx
│       │   │   ├── Sidebar.tsx            # Status views, project filter list, mobile off-canvas drawer
│       │   │   └── Topbar.tsx             # Menu button, health badge, Refresh, Manage Projects, New Task
│       │   ├── tasks/
│       │   │   ├── TaskSummaryGrid.tsx    # 4 metric cards (Total, To Do, In Progress, Completed)
│       │   │   ├── TaskFilterBar.tsx      # Search, status, priority, relational project select, Reset
│       │   │   ├── TaskList.tsx           # Empty state vs. responsive card grid
│       │   │   ├── TaskCard.tsx           # Card with badges, inline quick-status PATCH select, Details/Edit/Delete
│       │   │   ├── TaskDetailPanel.tsx    # Adaptive split-pane inspector with timestamps & quick actions
│       │   │   └── TaskFormModal.tsx      # Controlled Create/Edit form inside native <dialog> ref
│       │   ├── projects/
│       │   │   ├── ProjectManagerModal.tsx # View projects + task counts, create/edit/delete projects
│       │   │   └── ProjectFormFields.tsx
│       │   └── feedback/
│       │       ├── LoadingOverlay.tsx     # React ref/effect wrapper around loadingParticles.ts
│       │       ├── loadingParticles.ts    # Ported TypeScript canvas particle engine (reduced-motion safe)
│       │       ├── NotificationStack.tsx  # Accessible aria-live / role="alert" toast region
│       │       ├── ConfirmDialog.tsx      # Reusable native <dialog> delete confirmation with in-flight lock
│       │       └── ErrorPanel.tsx         # Offline / failure alert panel with Retry action
│       └── utils/
│           └── formatters.ts              # formatStatus, formatPriority, UTC formatDate, formatTimestamp
├── tests/
│   ├── server/
│   │   ├── health.test.ts                 # Health endpoint + DB status integration tests
│   │   ├── projects.test.ts               # Project CRUD, unique constraint (409), ON DELETE RESTRICT (409) tests
│   │   └── tasks.test.ts                  # Full task CRUD, summary SQL counts, filters/search, FK validation, persistence
│   └── client/
│       ├── setup.ts                       # Vitest + @testing-library/jest-dom setup & dialog polyfill helpers
│       ├── formattersAndValidators.test.ts
│       ├── loadingParticles.test.ts       # Ported 5 unit tests verifying fade curve, RAF guard, reduced motion
│       ├── TaskFilterAndList.test.tsx     # Filter bar interactions, empty state, card rendering & inline PATCH
│       └── TaskFormModal.test.tsx         # Validation errors, submit lock, API failure input retention
├── docs/
│   ├── LEVEL-1-TECHNICAL-HANDOVER.md      # Preserved baseline reference copy
│   ├── architecture.md                    # Level 2 full-stack architecture & design decisions
│   ├── api-spec.md                        # Complete Level 2 REST API contract reference
│   ├── database-schema.md                 # PostgreSQL 17 schema, constraints, indexes & migration guide
│   └── qa-checklist.md                    # Verification results (tests, restart persistence, responsive, a11y)
└── submission/
    ├── README.md                          # Codveda Level 2 (Task 1 + Task 3) submission summary
    ├── evidence-and-video-guide.md        # Screenshot inventory & demo walkthrough script
    └── Screenshots/                       # Captured Level 2 verification screenshots
```

---

### B & C. React + Vite + TypeScript Setup & Declarative Frontend Rebuild

1. **Tooling (`client/`):**
   - Vite with `@vitejs/plugin-react` and strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`).
   - Environment-driven API origin via `import.meta.env.VITE_API_BASE_URL` (defaulting cleanly to `http://localhost:5000/api` or `/api` proxy).
2. **Zero Imperative DOM Manipulation:**
   - All `<template>` cloning, `document.getElementById` lookups, and manual `.textContent` mutations from Level 1 are retired.
   - React state drives summary counts, active sidebar view, selected project filter, `visibleTasks`, `selectedTask`, open modals, loading reference count, and toast items.
   - **Controlled Native `<dialog>` Pattern:** `TaskFormModal`, `ProjectManagerModal`, and `ConfirmDialog` attach a typed `useRef<HTMLDialogElement>(null)` to synchronize `dialog.showModal()` / `dialog.close()` with React `isOpen` props while retaining browser-native modal focus trapping, `::backdrop`, `cancel` event interception while a mutation is in flight, and deterministic focus restoration to the triggering button.
   - **Canvas Particle Lifecycle:** `LoadingOverlay.tsx` mounts `<canvas ref={canvasRef} />` and delegates animation inside `useEffect` to `createLoadingParticlesController(canvasRef.current)`, returning `() => controller.stop()` so `requestAnimationFrame` and `resize` listeners never leak.

---

### D & E. PostgreSQL 17 Database Design, Connection & Configuration

1. **Relational Entity Design:**

```mermaid
erDiagram
  SCHEMA_MIGRATIONS {
    varchar filename PK
    timestamptz applied_at
  }
  PROJECTS {
    int id PK
    varchar name UK
    varchar description
    varchar status
    timestamptz created_at
    timestamptz updated_at
  }
  TASKS {
    int id PK
    int project_id FK
    varchar title
    varchar description
    varchar status
    varchar priority
    varchar assignee
    date due_date
    timestamptz created_at
    timestamptz updated_at
  }

  PROJECTS ||--o{ TASKS : "owns (ON DELETE RESTRICT)"
```

2. **Tables, Constraints & Indexes:**
   - **`schema_migrations`**: `filename VARCHAR(255) PRIMARY KEY`, `applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` — ensures `npm run db:migrate` is 100% idempotent.
   - **`projects`**:
     - `id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`
     - `name VARCHAR(80) NOT NULL`, unique case-insensitive index `CREATE UNIQUE INDEX uq_projects_name_lower ON projects (LOWER(name));` (prevents duplicate `"API Verification"` vs `"api verification"`).
     - `description VARCHAR(500) NOT NULL DEFAULT ''`
     - `status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived'))`
     - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - **`tasks`**:
     - `id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`
     - `project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE RESTRICT ON UPDATE CASCADE`
     - `title VARCHAR(120) NOT NULL CHECK (char_length(btrim(title)) >= 3)`
     - `description VARCHAR(500) NOT NULL DEFAULT ''`
     - `status VARCHAR(20) NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in-progress', 'in-review', 'done'))`
     - `priority VARCHAR(10) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high'))`
     - `assignee VARCHAR(80) NOT NULL DEFAULT ''`
     - `due_date DATE NULL`
     - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - **Indexes:**
     - `idx_tasks_project_id` on `tasks(project_id)` (accelerates FK checks, project deletion checks, and project filtering).
     - `idx_tasks_status_priority` on `tasks(status, priority)` (accelerates summary filtering and status/priority dropdown queries).
     - `idx_tasks_due_date` on `tasks(due_date)` and `idx_tasks_created_at` on `tasks(created_at DESC)` (deterministic default sort order).
3. **Connection & Secret Safety (`server/src/config/env.ts` & `db.ts`):**
   - Separate `DATABASE_URL` (development/runtime DB: `ransora_devtrace`) and `TEST_DATABASE_URL` (automated test DB: `ransora_devtrace_test`) so running `npm test` **never wipes or mutates** development data.
   - Configures `pg.types.setTypeParser(1082, (value: string) => value)` so PostgreSQL `DATE` columns (`due_date`) are returned directly as exact `'YYYY-MM-DD'` strings with zero local-timezone day-shift bugs.
   - `env.ts` validates required variables at startup and emits clear diagnostic errors naming missing variable keys without ever printing connection URLs or passwords.

---

### F & G. Express 5 Backend Restructuring & API Contract Alignment

1. **Layered Backend Responsibilities:**
   - **Routes (`src/routes/`)**: Pure path-to-middleware/controller wiring.
   - **Validation Middleware (`src/middleware/`)**: Validates `:id` params, query filters, and request payloads using `@ransora/shared` validators; attaches strongly typed sanitized DTOs before controllers run.
   - **Controllers (`src/controllers/`)**: Extracts validated inputs, calls services, and formats standard JSON envelopes (`200`, `201`).
   - **Services (`src/services/`)**: Enforces domain rules (e.g., verifying `projectId` exists before task creation/move, translating missing records to `AppError(404, 'TASK_NOT_FOUND' | 'PROJECT_NOT_FOUND')`, preventing deletion of projects that still own tasks with a descriptive `409 PROJECT_HAS_TASKS`).
   - **Repositories (`src/repositories/`)**: Executes parameterized SQL queries (`$1, $2, ...`) via `pg.Pool` and maps `snake_case` DB columns (`project_id`, `due_date`, `created_at`) to `camelCase` TypeScript domain objects (`projectId`, `projectName`, `dueDate`, `createdAt`).

2. **Aligned REST API Specification (Preserving Level 1 Envelopes):**
   - **Success Envelope:** `{ "success": true, "data": <T>, "meta"?: <M>, "message"?: string }`
   - **Error Envelope:** `{ "success": false, "error": { "code": "<ERROR_CODE>", "message": "...", "details"?: string[] } }`

| Method | Endpoint | Purpose | Success | Key Error Codes |
|---|---|---|---|---|
| `GET` | `/api/health` | API uptime + live PostgreSQL `SELECT 1` status | `200` `{ status: "ok", database: "connected", service, environment, uptimeSeconds, timestamp }` | `503 DATABASE_UNAVAILABLE` |
| `GET` | `/api/projects` | List all projects ordered by name with `taskCount` & `completedTaskCount` | `200` `data: Project[]`, `meta: { count }` | `400 VALIDATION_ERROR` (invalid optional `status` filter) |
| `GET` | `/api/projects/:id` | Get single project with task counts | `200` `data: Project` | `400 VALIDATION_ERROR`, `404 PROJECT_NOT_FOUND` |
| `POST` | `/api/projects` | Create project (`name` 2–80 chars, optional `description` <=500, `status`) | `201` `data: Project` | `400 VALIDATION_ERROR`, `409 PROJECT_NAME_CONFLICT` |
| `PUT` | `/api/projects/:id` | Full project replacement | `200` `data: Project` | `400`, `404 PROJECT_NOT_FOUND`, `409 PROJECT_NAME_CONFLICT` |
| `PATCH` | `/api/projects/:id` | Partial project update (at least 1 valid field) | `200` `data: Project` | `400`, `404 PROJECT_NOT_FOUND`, `409 PROJECT_NAME_CONFLICT` |
| `DELETE` | `/api/projects/:id` | Delete project (only if `taskCount === 0`) | `200` `data: { id, deleted: true }, message` | `404 PROJECT_NOT_FOUND`, `409 PROJECT_HAS_TASKS` |
| `GET` | `/api/tasks/summary` | Server-side SQL counts (`total`, `todo`, `inProgress`, `inReview`, `done`), optional `?projectId=` | `200` `data: TaskSummary` | `400 VALIDATION_ERROR` |
| `GET` | `/api/tasks` | List tasks (`JOIN projects` for `projectName`); filters: `status`, `priority`, `projectId`, `search` | `200` `data: Task[]`, `meta: { count }` | `400 VALIDATION_ERROR` |
| `GET` | `/api/tasks/:id` | Get single task by integer ID | `200` `data: Task` | `400 VALIDATION_ERROR`, `404 TASK_NOT_FOUND` |
| `POST` | `/api/tasks` | Create task (`projectId`, `title`, optional `description`, `status`, `priority`, `assignee`, `dueDate`) | `201` `data: Task` | `400 VALIDATION_ERROR`, `404 PROJECT_NOT_FOUND` |
| `PUT` | `/api/tasks/:id` | Replace task (preserves `id` & `createdAt`, resets omitted optional fields to defaults) | `200` `data: Task` | `400`, `404 TASK_NOT_FOUND`, `404 PROJECT_NOT_FOUND` |
| `PATCH` | `/api/tasks/:id` | Partial update (e.g., quick inline `status` change or field edit; rejects `{}`) | `200` `data: Task` | `400`, `404 TASK_NOT_FOUND`, `404 PROJECT_NOT_FOUND` |
| `DELETE` | `/api/tasks/:id` | Permanently delete task from PostgreSQL | `200` `data: { id, deleted: true }, message` | `400`, `404 TASK_NOT_FOUND` |

---

### H & I. React-to-API Integration, Validation, Error Handling & Loading States

1. **Coordinated Initial & Refresh Fetch:**
   - Startup executes `Promise.all([checkHealth(), fetchProjects(), fetchTaskSummary(), fetchTasks(activeFilters)])` — replacing Level 1's redundant unfiltered full-collection download while populating health status, relational project dropdowns, global summary badges, and the visible task grid in a single parallel round-trip.
2. **Filter & Search Synchronization:**
   - Search input updates immediately for responsive typing while `useDebouncedValue` waits `220ms` before triggering `GET /api/tasks`.
   - Any in-flight filter `fetch` is aborted via `AbortController` when a newer filter request begins, preventing out-of-order race conditions.
3. **Inline `PATCH` + Modal Mutations:**
   - Changing status directly on a `TaskCard` calls `PATCH /api/tasks/:id` with `{ status }`, disables only that card's control during the brief request, refreshes `TaskSummary` + affected task state, and announces a concise success toast.
   - Modal form submissions validate synchronously client-side via `@ransora/shared` validators before sending network requests, lock submit/close buttons while in flight (`Saving...` / `Deleting...`), and keep the modal open with an accessible `role="alert"` error list if the server returns `400`, `404`, `409`, or `NETWORK_ERROR`.

---

### J & K. Testing Strategy, Documentation & Codveda Submission Evidence

1. **Automated Testing Layers:**
   - **Shared Contract & Validator Unit Tests:** Boundary tests for task/project validators and UTC `isValidIsoDate` / `formatDate`.
   - **Backend API + PostgreSQL Integration Tests (`node:test` / Vitest against `TEST_DATABASE_URL`):** Real HTTP requests against `createApp()` on ephemeral ports (`127.0.0.1:0`) backed by real PostgreSQL tables in `ransora_devtrace_test` (reset cleanly before suites via `TRUNCATE projects, tasks RESTART IDENTITY CASCADE` + deterministic seed). Zero mocked SQL strings — verifies actual SQL syntax, constraints, indexes, FK `ON DELETE RESTRICT`, unique indexes, and persistence.
   - **Frontend Unit & Component Tests (`Vitest` + `@testing-library/react` + `@testing-library/user-event`):** Tests `loadingParticles` canvas lifecycle & `prefers-reduced-motion`, `TaskSummaryGrid`, `TaskFilterBar`, `TaskCard` inline `PATCH`, `TaskFormModal` validation & error retention, `ProjectManagerModal`, and `ErrorPanel` retry recovery.
2. **Manual & Live E2E Verification:**
   - **Persistence Across Restart Proof:** Create a new project + task, edit status via inline `PATCH`, stop the Express server completely, restart Express, refresh React UI, and confirm PostgreSQL persisted all mutations.
   - **Simulated Outage & Recovery:** Stop Express/DB connectivity check, trigger UI refresh to verify `Disconnected` badge + `ErrorPanel` without stuck loading overlay, restart server, click **Retry**, and verify live recovery.
   - **Responsive & Accessibility Sweep:** Verify `1440×900`, `1366×768`, `768×1024`, `375×812`, and `320×568` viewports (`0px` horizontal overflow, `0` console errors, keyboard `Tab` / `Escape` / `.skip-link`).
3. **Documentation & Codveda Submission Package:**
   - Root `README.md`, `docs/architecture.md`, `docs/api-spec.md`, `docs/database-schema.md`, `docs/qa-checklist.md`, plus `submission/README.md`, `submission/evidence-and-video-guide.md`, and captured `submission/Screenshots/` covering both **Task 1 (React)** and **Task 3 (PostgreSQL)**.

---

## 3. Sequential Execution Plan (Phases 1–8)

> Each phase below is self-contained and verifiable. At the end of every phase, I will report verification output and wait for your explicit approval before advancing to the next phase.

---

### Phase 1 — Workspace Foundation, Monorepo Tooling & Shared TypeScript Contracts
*(Covers Topics **A** and **G**)*

- **Objective:** Establish a clean, independent Git repository, strict TypeScript workspace configuration, secret-safe environment templates, and the canonical `@ransora/shared` data models, API envelopes, and validation rules before touching database or UI code.
- **What Will Be Implemented:**
  - Initialize Git (`main` branch), `.gitignore`, root `.env.example`, `client/.env.example`, root `package.json` (npm workspaces: `shared`, `server`, `client`), and `tsconfig.base.json`.
  - Archive the supplied Level 1 handover document to `docs/LEVEL-1-TECHNICAL-HANDOVER.md` for local workspace reference.
  - Implement `@ransora/shared` (`Project`, `Task`, `TaskSummary`, `HealthStatusPayload`, `ApiSuccessResponse`, `ApiErrorResponse`, `isValidIsoDate`, `validateProjectInput`, `validateTaskInput`, `validateTaskQuery`) and unit tests for shared validators.
- **Expected Files and Folders:**
  - `.gitignore`, `.env.example`, `package.json`, `tsconfig.base.json`
  - `docs/LEVEL-1-TECHNICAL-HANDOVER.md`
  - `shared/package.json`, `shared/tsconfig.json`, `shared/src/index.ts`
  - `shared/src/contracts/{api.ts,health.ts,project.ts,task.ts}`
  - `shared/src/validation/{constants.ts,dateUtils.ts,projectValidators.ts,taskValidators.ts}`
  - `tests/shared/{dateUtils.test.ts,projectValidators.test.ts,taskValidators.test.ts,statusCompatibility.test.ts}`
  - `server/package.json`, `client/package.json` *(minimal workspace manifests so `npm install` resolves the workspace graph cleanly)*
- **Dependencies and Prerequisites:**
  - Verified local Node.js `v22.23.2`, npm `10.9.8`, and Git `2.55.0`.
- **How We Will Verify That the Phase Works:**
  - Run `git status` and `git check-ignore` to verify `.env` files are ignored while `.env.example` and `client/.env.example` are tracked, and confirm the Level 1 workspace is untouched.
  - Run `npm install`, `npm run build`, and `npm run typecheck` to confirm `@ransora/shared` builds first and emits valid ESM + `.d.ts` declarations with zero TypeScript errors.
  - Run `npm test` (`tests/shared/`) covering valid payloads, trimming, invalid enums, field-length boundaries, impossible calendar dates (`2026-02-31`, non-leap `2025-02-29`), and `'done'` ↔ `'Completed'` status label mapping.
- **Completion Criteria:**
  - `@ransora/shared` compiles cleanly with strict TypeScript, all shared validator unit tests pass, and `.env.example` / `.gitignore` are in place with zero secrets.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk:* ESM import resolution mismatches between Node.js (`server`) and Vite (`client`) when importing `@ransora/shared`.
  - *Prevention:* Compile `@ransora/shared` to standard ESM (`dist/index.js` + `dist/index.d.ts`) with explicit `"type": "module"` and `"exports"` fields in `shared/package.json` so both Node 22 and Vite consume standard typed ESM without custom loader hacks.

---

### Phase 2 — PostgreSQL 17 Schema, Connection Manager, Migrations & Seed Data
*(Covers Topics **D** and **E**)*

- **Objective:** Configure secure PostgreSQL connectivity via `pg`, create the development and test databases, apply idempotent relational SQL migrations (`projects` and `tasks`), and populate deterministic baseline seed data.
- **What Will Be Implemented:**
  - `server/src/config/env.ts` (validates `PORT`, `NODE_ENV`, `CORS_ORIGIN`, `DATABASE_URL`, `TEST_DATABASE_URL`).
  - `server/src/config/db.ts` (`pg.Pool` creation, OID `1082` `DATE` string type parser, `checkDatabaseHealth()`, `closePool()`).
  - SQL migration files `001_create_projects.sql` and `002_create_tasks.sql` with PKs, FKs (`ON DELETE RESTRICT`), `CHECK` constraints, case-insensitive unique project name index, and query performance indexes.
  - Idempotent, transactional migration runner (`server/db/migrate.ts`) executing each migration inside `BEGIN ... COMMIT` (with `ROLLBACK` on error) and recording applied filenames in `schema_migrations` only upon success.
  - Repeatable, idempotent seed runner (`server/db/seeds/seedInitialData.ts`) inserting the 3 baseline projects (`Ransora DevTrace`, `API Verification`, `Codveda Frontend Lab`) and 6 baseline tasks mapped via real `project_id` foreign keys without producing duplicates on re-runs.
- **Expected Files and Folders:**
  - `server/tsconfig.json`
  - `server/src/config/{env.ts,db.ts}`
  - `server/db/migrations/{001_create_projects.sql,002_create_tasks.sql}`
  - `server/db/migrate.ts`
  - `server/db/seeds/seedInitialData.ts`
- **Dependencies and Prerequisites:**
  - Phase 1 approved and complete.
  - Local PostgreSQL `17.12` service running on `localhost:5432` and local gitignored `.env` configured with valid `DATABASE_URL` (`ransora_devtrace`) and `TEST_DATABASE_URL` (`ransora_devtrace_test`). *(If the two empty databases need to be created first, we will provide/run a safe `createdb` step using your local `.env` configuration without printing credentials.)*
- **How We Will Verify That the Phase Works:**
  - Run `npm run db:migrate` twice consecutively — verify first run applies `001` & `002`, and second run reports `0 pending migrations` (idempotency check).
  - Run `npm run db:seed` twice consecutively — verify `3` projects and `6` tasks exist without duplicate rows or constraint errors.
  - Run `npm run db:migrate:test` against `TEST_DATABASE_URL` to confirm the test database schema is ready.
- **Completion Criteria:**
  - Both `ransora_devtrace` and `ransora_devtrace_test` schemas match the ERD, all constraints/indexes exist in PostgreSQL, seed data is queryable, and zero credentials appear in tracked files or console logs.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk 1:* `pg` converting `DATE` columns (`due_date`) into local-timezone JS `Date` objects, shifting `YYYY-MM-DD` backward by one day on JSON serialization.
  - *Prevention:* Register `pg.types.setTypeParser(1082, (val) => val)` inside `db.ts` at startup so `DATE` values remain exact `YYYY-MM-DD` strings.
  - *Risk 2:* Accidental execution of destructive test setup against the development database.
  - *Prevention:* Enforce `NODE_ENV === 'test'`, distinct `TEST_DATABASE_URL` vs. `DATABASE_URL`, **and** query PostgreSQL (`SELECT current_database()`) before any destructive test reset to verify the live connection is positively bound to the `_test` database (`ransora_devtrace_test`).

---

### Phase 3 — Express 5 Layered Backend & PostgreSQL Repository Integration
*(Covers Topics **F**, **G**, and Backend **I**)*

- **Objective:** Build the maintainable Express 5 TypeScript backend (`routes` → `middleware` → `controllers` → `services` → `repositories`) backed exclusively by PostgreSQL.
- **What Will Be Implemented:**
  - `AppError` domain error class and centralized `errorHandler.ts` (mapping `AppError`, Express malformed JSON `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, PostgreSQL `23505` unique violation → `409`, and `23503` FK violation → `409`/`404`) + `notFoundHandler.ts`.
  - Parameterized repositories (`projectRepository.ts`, `taskRepository.ts`) using `$1, $2, ...` placeholders and `COUNT(*)::int` casts.
  - Services (`healthService.ts`, `projectService.ts`, `taskService.ts`), controllers, validation middleware, and routes for `/api/health`, `/api/projects`, `/api/tasks/summary`, and `/api/tasks`.
  - `createApp()` factory (`server/src/app.ts`) with `helmet`, `cors`, and `express.json({ limit: '100kb' })`, separated from `server/src/server.ts` (HTTP listener + graceful `SIGINT`/`SIGTERM` server & `pg.Pool` shutdown).
- **Expected Files and Folders:**
  - `server/src/errors/AppError.ts`
  - `server/src/repositories/{projectRepository.ts,taskRepository.ts}`
  - `server/src/services/{healthService.ts,projectService.ts,taskService.ts}`
  - `server/src/controllers/{healthController.ts,projectController.ts,taskController.ts}`
  - `server/src/middleware/{validateParams.ts,validateProject.ts,validateTask.ts,notFoundHandler.ts,errorHandler.ts}`
  - `server/src/routes/{index.ts,projectRoutes.ts,taskRoutes.ts}`
  - `server/src/{app.ts,server.ts}`
- **Dependencies and Prerequisites:**
  - Phase 2 approved and complete.
- **How We Will Verify That the Phase Works:**
  - Run `npm run typecheck --workspace=server` and `npm run build --workspace=server`.
  - Start the server briefly and execute smoke requests against `/api/health`, `/api/projects`, `/api/tasks/summary`, and `/api/tasks` to confirm valid JSON envelopes and PostgreSQL reads.
- **Completion Criteria:**
  - Server compiles with zero TypeScript errors, starts cleanly on `PORT`, reports `database: "connected"` on `GET /api/health`, and serves relational project/task data from PostgreSQL.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk 1:* Express matching `GET /api/tasks/summary` as `GET /api/tasks/:id` (`id = "summary"`).
  - *Prevention:* Register `router.get('/summary', ...)` strictly above `router.get('/:id', ...)` in `taskRoutes.ts`.
  - *Risk 2:* PostgreSQL `COUNT(*)` returning `bigint` strings (e.g., `"6"`) in JSON instead of JS numbers (`6`).
  - *Prevention:* Explicitly cast aggregates in SQL (`COUNT(*)::int`) across `taskRepository.ts` and `projectRepository.ts`.

---

### Phase 4 — Backend API & PostgreSQL Integration Test Suite
*(Covers Backend & Database portion of Topic **J**)*

- **Objective:** Prove every backend API contract, validation rule, error envelope, relational constraint, and PostgreSQL persistence behaviour with automated integration tests before connecting the React frontend.
- **What Will Be Implemented:**
  - Ephemeral-port HTTP test harness binding `createApp()` to `127.0.0.1:0` against `ransora_devtrace_test`.
  - `tests/server/health.test.ts`: verifies `200` health payload + DB connectivity metadata and `404 NOT_FOUND` on unknown routes.
  - `tests/server/projects.test.ts`: verifies project list with task counts, create (`201`), duplicate name rejection (`409 PROJECT_NAME_CONFLICT`), update/patch (`200`), delete empty project (`200`), and `ON DELETE RESTRICT` rejection when deleting a project that still has tasks (`409 PROJECT_HAS_TASKS`).
  - `tests/server/tasks.test.ts`: verifies seeded `GET /api/tasks`, `GET /api/tasks/summary` accuracy after mutations, combined filters (`status`, `priority`, `projectId`, `search`), `GET /:id` (`200` / `400` non-integer / `404`), `POST` (`201` + `404` non-existent `projectId` + `400` multi-field details including `2026-02-31`), `PUT` full replacement preserving `createdAt`, `PATCH` partial status update & `{}` rejection, `DELETE`, and malformed JSON (`400 INVALID_JSON`).
- **Expected Files and Folders:**
  - `tests/server/{testHelpers.ts,health.test.ts,projects.test.ts,tasks.test.ts}`
- **Dependencies and Prerequisites:**
  - Phase 3 approved and complete.
- **How We Will Verify That the Phase Works:**
  - Execute `npm run test:server` and confirm 100% pass rate with exit code `0`, then verify `ransora_devtrace` (dev DB) row counts were completely untouched by the test run.
- **Completion Criteria:**
  - All backend & PostgreSQL integration tests pass deterministically on repeated runs with clean `pg.Pool` teardown (no hanging Node test process).
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk:* Parallel test files racing on `TRUNCATE` in the same test database.
  - *Prevention:* Run DB-backed server integration suites sequentially (or isolated per transaction/lock) with deterministic `beforeEach` reset and guaranteed `after()` `closePool()`.

---

### Phase 5 — React + Vite + TypeScript Scaffold, Ported Design System & UI Components
*(Covers Topics **B** and **C**)*

- **Objective:** Scaffold the Vite + React + TypeScript client, port and modularize Level 1's visual design system and responsive layout rules, and implement all declarative React UI components.
- **What Will Be Implemented:**
  - Vite + React + TypeScript setup (`vite.config.ts`, `client/tsconfig.json`, `client/index.html`, `main.tsx`).
  - Stylesheets porting Level 1's `:root` design tokens (`#0b1220` sidebar, `#f4f6f9` workspace, semantic status/priority badges, `:focus-visible`, adaptive split-pane details layout, mobile off-canvas sidebar drawer, and `<= 600px` stacked `.task-card-header`).
  - Ported TypeScript utilities (`formatters.ts` with UTC-pinned `formatDate`, and `loadingParticles.ts` canvas controller).
  - Declarative React components:
    - Layout: `AppShell`, `Sidebar` (status views + relational project filter list + mobile drawer), `Topbar` (menu toggle, API/DB health badge, Refresh, Manage Projects, New Task).
    - Tasks: `TaskSummaryGrid`, `TaskFilterBar`, `TaskList`, `TaskCard` (with quick inline status control), `TaskDetailPanel`, `TaskFormModal` (`<dialog>` ref).
    - Projects: `ProjectManagerModal` & `ProjectFormFields` (list projects with task counts, create/edit/delete projects).
    - Feedback: `LoadingOverlay` (wrapping `loadingParticles.ts`), `NotificationStack`, `ConfirmDialog`, `ErrorPanel`.
- **Expected Files and Folders:**
  - `client/vite.config.ts`, `client/tsconfig.json`, `client/index.html`
  - `client/src/{main.tsx,App.tsx,vite-env.d.ts}`
  - `client/src/styles/{tokens.css,layout.css,components.css}`
  - `client/src/utils/formatters.ts`
  - `client/src/components/layout/{AppShell.tsx,Sidebar.tsx,Topbar.tsx}`
  - `client/src/components/tasks/{TaskSummaryGrid.tsx,TaskFilterBar.tsx,TaskList.tsx,TaskCard.tsx,TaskDetailPanel.tsx,TaskFormModal.tsx}`
  - `client/src/components/projects/{ProjectManagerModal.tsx,ProjectFormFields.tsx}`
  - `client/src/components/feedback/{LoadingOverlay.tsx,loadingParticles.ts,NotificationStack.tsx,ConfirmDialog.tsx,ErrorPanel.tsx}`
- **Dependencies and Prerequisites:**
  - Phase 4 approved and complete.
- **How We Will Verify That the Phase Works:**
  - Run `npm run typecheck --workspace=client` and `npm run build --workspace=client` (`vite build`) to verify strict TypeScript compilation and clean production bundle generation.
- **Completion Criteria:**
  - All React components compile cleanly under strict TypeScript, zero imperative DOM queries (`document.getElementById` / `<template>`) exist, and Level 1 visual tokens, landmarks, and ARIA attributes are preserved.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk:* Native `<dialog>` state desynchronizing from React `isOpen` state when closed via `Escape` key.
  - *Prevention:* Handle `onCancel` and `onClose` events on the `<dialog>` element explicitly so pressing `Escape` delegates through React's `onRequestClose` prop (and calls `event.preventDefault()` whenever `isSubmitting` is true).

---

### Phase 6 — React-to-API Integration, Custom Hooks & End-to-End State Wiring
*(Covers Topics **H** and Frontend **I**)*

- **Objective:** Connect the declarative React frontend to the live Express 5 + PostgreSQL 17 REST API using typed API clients, `AbortController` request cancellation, and custom hooks for full Project and Task CRUD, filtering, loading states, and error recovery.
- **What Will Be Implemented:**
  - `client/src/api/apiClient.ts` (`ApiError` class, `VITE_API_BASE_URL` configuration, JSON envelope unwrapping, network error normalization, `AbortSignal` support) + `healthApi.ts`, `projectsApi.ts`, `tasksApi.ts`.
  - Custom React hooks: `useDebouncedValue` (`220ms`), `useLoadingCounter`, `useNotifications`, `useHealth`, `useProjects`, `useTasks`.
  - Full integration inside `App.tsx`:
    - Parallel initial load (`health` + `projects` + `tasks/summary` + `tasks`).
    - Debounced search & filter execution with stale-request aborting.
    - Task Create (`POST`), full Edit (`PUT`), inline quick-status update (`PATCH`), Details refresh (`GET /:id`), and Delete (`DELETE`).
    - Project Create (`POST`), Edit (`PUT`/`PATCH`), Delete (`DELETE` with user-friendly `409 PROJECT_HAS_TASKS` feedback), and clicking any project in the sidebar/filter bar to filter tasks.
    - Root concurrent dev script (`npm run dev`) starting both Express and Vite cleanly.
- **Expected Files and Folders:**
  - `client/src/api/{apiClient.ts,healthApi.ts,projectsApi.ts,tasksApi.ts}`
  - `client/src/hooks/{useDebouncedValue.ts,useLoadingCounter.ts,useNotifications.ts,useHealth.ts,useProjects.ts,useTasks.ts}`
  - Updated `client/src/App.tsx` and root `package.json` scripts (`dev`, `build`, `start`).
- **Dependencies and Prerequisites:**
  - Phase 5 approved and complete.
- **How We Will Verify That the Phase Works:**
  - Start both backend (`:5000`) and Vite client (`:5173`), verify `Connected` health badge, create/edit/patch/delete projects and tasks in the UI, and verify rows change in PostgreSQL directly.
- **Completion Criteria:**
  - Every UI control operates against real PostgreSQL data via Express APIs, zero mock/in-memory stores exist in the client, loading particles & error retry recovery work accurately, and zero browser console errors occur.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk 1:* CORS errors between `http://localhost:5173` and `http://localhost:5000`.
  - *Prevention:* Include `http://localhost:5173` in `.env.example` `CORS_ORIGIN` allowlist and configure `app.ts` CORS middleware consistently with Level 1's multi-origin parser.
  - *Risk 2:* Deleting or updating a project leaving stale `projectName` or dropdown options in the task view.
  - *Prevention:* Refresh project list and task summary/list cohesively after project mutations, and reset `filters.projectId` automatically if the currently filtered project is deleted.

---

### Phase 7 — Frontend Automated Tests, Server-Restart Persistence & Responsive/A11y QA
*(Covers Frontend & E2E portion of Topic **J**)*

- **Objective:** Verify frontend unit/component behaviour with Vitest + React Testing Library and execute comprehensive live E2E, restart-persistence, outage-recovery, accessibility, and responsive (`1440px`–`320px`) audits.
- **What Will Be Implemented:**
  - Vitest + React Testing Library test suite (`tests/client/`):
    - `formattersAndValidators.test.ts` (UTC date formatting, task & project validation edge cases).
    - `loadingParticles.test.ts` (opacity fade curve, single-RAF loop guard, listener teardown on `stop()`, `prefers-reduced-motion` zero-RAF check, HiDPI resize).
    - `TaskFilterAndList.test.tsx` (summary rendering, filter changes, empty state, inline status `PATCH` callback).
    - `TaskFormModal.test.tsx` (client validation feedback, double-submit button lock, server `ApiError` retention inside modal).
  - Live Browser E2E & Persistence Audit:
    - Create project + task, perform inline `PATCH` and modal `PUT`, **terminate and restart Express**, reload browser, and verify 100% data survival from PostgreSQL.
    - Verify offline `ErrorPanel` + live **Retry** recovery.
    - Verify `0px` horizontal overflow across `1440×900`, `1366×768`, `768×1024`, `375×812`, and `320×568` + keyboard focus/dialog `Escape` flows.
- **Expected Files and Folders:**
  - `tests/client/{setup.ts,formattersAndValidators.test.ts,loadingParticles.test.ts,TaskFilterAndList.test.tsx,TaskFormModal.test.tsx}`
- **Dependencies and Prerequisites:**
  - Phase 6 approved and complete.
- **How We Will Verify That the Phase Works:**
  - Run `npm test` from the workspace root executing shared, server+PostgreSQL, and client React test suites in one command with `0` failures.
  - Perform and log the browser E2E, restart-persistence, and multi-viewport verification checks.
- **Completion Criteria:**
  - Unified `npm test` and `npm run build` pass with `0` errors/warnings, PostgreSQL survival across backend restart is verified, and all 5 responsive viewports pass with `0px` overflow and `0` console errors.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk:* `jsdom` lacking full native `HTMLDialogElement.prototype.showModal` / `close` methods in Vitest component tests.
  - *Prevention:* Provide a clean, lightweight `showModal` / `close` polyfill in `tests/client/setup.ts` (setting/removing the `open` attribute and dispatching `close`), which is standard practice for testing native `<dialog>` components in `jsdom`.

---

### Phase 8 — Technical Documentation & Codveda Level 2 Submission Evidence
*(Covers Topic **K**)*

- **Objective:** Finalize comprehensive, recruiter-ready technical documentation and capture authentic Level 2 verification evidence for Codveda Tasks 1 (React) and 3 (PostgreSQL).
- **What Will Be Implemented:**
  - Root `README.md` (project overview, tech stack, architecture summary, PostgreSQL setup & `.env` guide, migration/seed commands, dev/build/test commands, endpoint summary).
  - `docs/architecture.md`, `docs/api-spec.md`, `docs/database-schema.md`, and `docs/qa-checklist.md`.
  - `submission/README.md`, `submission/evidence-and-video-guide.md`, and captured verification screenshots in `submission/Screenshots/` (React dashboard, Project CRUD + relational filtering, Task CRUD + inline `PATCH`, PostgreSQL persistence verification, responsive mobile view, automated test suite green output).
- **Expected Files and Folders:**
  - `README.md`
  - `docs/{architecture.md,api-spec.md,database-schema.md,qa-checklist.md}`
  - `submission/{README.md,evidence-and-video-guide.md}`
  - `submission/Screenshots/*.png`
- **Dependencies and Prerequisites:**
  - Phase 7 approved and complete.
- **How We Will Verify That the Phase Works:**
  - Cross-check every documented command, file path, env variable, SQL table/column, and API endpoint against the actual codebase; verify `git status` confirms no `.env` secrets or build artifacts are staged/tracked.
- **Completion Criteria:**
  - Documentation is 100% accurate and self-contained, submission screenshots and video guide are complete, `npm test` and `npm run build` succeed cleanly, and the repository is ready for final Git commit/push.
- **Potential Technical Risks and How to Prevent Them:**
  - *Risk:* Documentation drift (stale endpoint names, port numbers, or test counts) or accidental inclusion of local connection details in screenshots/docs.
  - *Prevention:* Write documentation directly from verified Phase 1–7 code and test output, and audit all markdown files and screenshots to ensure zero credentials or local secret strings appear anywhere.
