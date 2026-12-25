# Ransora DevTrace Level 3 — Demonstration & Verification Guide

- **Project:** Ransora DevTrace — Level 3 (Advanced)
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Purpose:** End-to-end evaluator walkthrough checklist, verification commands, expected outputs, and media capture log for Task 1 (Full-Stack Application) and Task 2 (Socket.IO Real-Time Communication). _(Task 3 — GraphQL is excluded.)_

> **Verification Transparency Note:** Local formatting, Prisma schema validation, linting, strict TypeScript typechecking, workspace builds, **69** non-DB Node unit tests (`16` suites), and **14** Vitest frontend tests (`5` files) (**83** locally executed tests out of **113** total test inventory) executed and passed in `C:/Users/USER/Downloads/Ransora-DevTrace/Level-3` after Phase 7.5N hardening. The central GitHub repository `https://github.com/nwokomaransom233/Ransora-DevTrace` is published on baseline commit `7891ef1` (which passed hosted CI `106` tests + `docker-build`), while the **30** live-PostgreSQL integration tests (`7` suites) and updated hosted CI/Docker verification for the uncommitted Phase 7.5A–7.5N changes remain **pending** local `.env` configuration or commit/push, alongside live cloud deployment and screenshot/video captures.

---

## Pre-Demonstration Setup (Local Full-Stack Mode)

Ensure PostgreSQL 17 is running locally and `.env` is configured from `.env.example`:

```powershell
# Verify DB connectivity, migrations, schema integrity, and provision dev users + sole Super Admin
npm run db:preflight
npm run db:create
npm run db:migrate
npm run db:migrate:test
npm run db:verify
npm run db:seed
npm run auth:bootstrap-super-admin

# Terminal 1: Start Express API + Socket.IO server on http://127.0.0.1:5000
npm run build:server
npm run start --workspace=@ransora/server

# Terminal 2: Start Vite React SPA dev server on http://localhost:5173 (proxies /api & /socket.io)
npm run dev --workspace=@ransora/client
```

---

## Feature & Security Demonstration Checklist

### 1. User Registration & Login (`/register`, `/login`)

- [ ] Open `http://localhost:5173/register` and create a new user account.
- [ ] **Expected:** New user is signed in immediately and lands on `/` (Dashboard); `role` is forced to `member` regardless of client request payloads.
- [ ] Attempt to register with an already-registered email (case-insensitive, e.g., uppercase variant).
- [ ] **Expected:** Rejected with HTTP `409 EMAIL_CONFLICT` and clear form alert.
- [ ] Also test tampered `POST /api/auth/register` JSON containing `"role": "admin"` or `"role": "super_admin"` (e.g., via HTTP client).
- [ ] **Expected:** Rejected with `400 VALIDATION_ERROR`; public registration never elevates privileges.
- [ ] Sign out and sign back in via `/login` using the registered password; test an invalid password (`401 INVALID_CREDENTIALS`, neutral message).

### 2. Authentication & Session Handling

- [ ] Verify in browser DevTools (`Application` -> `Local Storage` / `Session Storage`) that **zero JWTs or refresh tokens** are persisted in Web Storage (access JWT lives in React memory only).
- [ ] Inspect `POST /api/auth/login` / `/api/auth/refresh` response headers and confirm `ransora_rt` is set with `HttpOnly; SameSite=Lax; Path=/api/auth` (`Secure` in `production`).
- [ ] Reload the browser page while signed in (`/`).
- [ ] **Expected:** `AuthProvider` performs a single `POST /api/auth/refresh` call (`credentials: 'include'`) and restores the session cleanly without flashing `/login`.
- [ ] Navigate to `/profile`, update display name, and then submit a password change (`POST /api/auth/change-password`).
- [ ] **Expected:** Existing refresh tokens are transactionally revoked in PostgreSQL, `ransora_rt` cookie is cleared, and the UI logs out cleanly to `/login`. Test `/api/auth/logout-all` across two browser contexts to confirm all active sessions terminate.

### 3. Project Creation & Management (`/projects`)

- [ ] Create two projects under User A (`POST /api/projects`).
- [ ] Attempt to create a duplicate project with the same name in different casing under User A.
- [ ] **Expected:** Blocked by case-insensitive per-owner uniqueness (`UNIQUE (owner_id, LOWER(name))` -> `409`).
- [ ] Sign in as User B and create a project with the **exact same name** as User A's project.
- [ ] **Expected:** Allowed, because project uniqueness is scoped per owner.
- [ ] Add at least one task inside a project and attempt to delete that project.
- [ ] **Expected:** Blocked with `409 PROJECT_HAS_TASKS`; deleting the task first allows project deletion cleanly.

### 4. Project Membership & Role Restrictions (`/projects/:id`)

- [ ] As the project `owner`, add User B as `editor` and User C as `viewer` (`POST /api/projects/:id/members`).
- [ ] As User C (`viewer`): open `/projects/:id` and `/tasks`. Verify read access works while task creation, editing, status changes, member management, ownership transfer, and project deletion are denied by both UI gating and backend `403`.
- [ ] As User B (`editor`): create/edit/assign tasks in the project, and verify project deletion, member additions, and ownership transfer remain blocked (`403`).
- [ ] As User A (`owner`): change User B's role to `viewer` and later remove a member who currently holds assigned tasks (`DELETE /api/projects/:id/members/:userId`).
- [ ] **Expected:** Tasks previously assigned to the removed member become unassigned (`assigneeId: null`) automatically via composite FK `ON DELETE SET NULL (assignee_id)`.
- [ ] Sign in as an `admin` or `super_admin` user who is **not** a member of User A's project.
- [ ] **Expected:** Cannot view, edit, or manage User A's project (`403`/`404` isolation; global roles do not confer implicit project access).

### 5. Task Management (`/tasks`)

- [ ] Create tasks with priority (`low`, `medium`, `high`), optional UTC calendar `dueDate`, and relational `assigneeId` selected from active project members only (`POST /api/tasks`).
- [ ] Change a task status inline via `PATCH /api/tasks/:id/status` to `done` and confirm UI displays `Completed`.
- [ ] Search tasks via `GET /api/tasks/search` using a valid term (backed by PostgreSQL `to_tsvector` + `idx_tasks_fts_gin`) and verify matching results.
- [ ] Search tasks using punctuation-only input (`!!!`).
- [ ] **Expected:** Returns an empty result list (`items: []`) cleanly rather than falling back to unfiltered tasks.
- [ ] Move a task between two projects where the actor holds write permission (`owner`/`editor`) in both, and confirm unauthorized target moves are rejected.

### 6. Atomic Ownership Transfer (`/projects/:id`)

- [ ] As Project `owner` (User A), transfer ownership of an active project to an existing active member (User B) via `/projects/:id` (`POST /api/projects/:id/transfer-ownership`).
- [ ] **Expected:** User B becomes `owner`, User A is demoted to `editor`, PostgreSQL deferrable ownership triggers keep `projects.owner_id` and `project_members` (`role = 'owner'`) synchronized atomically, and both users see updated capabilities cleanly.

### 7. Notifications (`/notifications`)

- [ ] Trigger task assignment and project membership actions affecting User B.
- [ ] View User B's `/notifications` inbox; verify single notification read (`PATCH /api/notifications/:id/read`) and bulk mark-all-read (`POST /api/notifications/read-all`).
- [ ] Attempt to read User B's notification ID from User A or even from `super_admin`.
- [ ] **Expected:** Rejected (`403 FORBIDDEN`); notifications remain strictly scoped to `recipient_id`.

### 8. Super Administrator Governance (`/admin` & Operator CLIs)

- [ ] Verify out-of-band CLI controls:
  - Run `npm run auth:recover-super-admin` (defaults to safe read-only `--mode=inspect`).
  - Confirm running `npm run auth:bootstrap-super-admin` a second time fails cleanly (`409 SUPER_ADMIN_ALREADY_EXISTS`).
- [ ] Sign in as `super_admin` -> navigate to `/admin`.
- [ ] **Expected:** Can list users (`GET /api/admin/users`), appoint a `member` to `admin` and revoke back to `member` (`PATCH /api/admin/users/:userId/role`), and toggle user active status—while self-modification (`409 SELF_MODIFICATION_FORBIDDEN`) and promoting anyone to `super_admin` (`400`) are blocked.
- [ ] Sign in as an ordinary appointed `admin` -> navigate to `/admin`.
- [ ] **Expected:** User governance directory (`GET /api/admin/users`) is denied by backend (`403`), `admin` uses active collaborator search (`GET /api/users/search`) + member status moderation (`PATCH /api/admin/users/:userId/status`) only, and attempts by an ordinary `admin` to modify self, another `admin`, or the `super_admin` are blocked.
- [ ] Inspect Pino server logs during admin actions.
- [ ] **Expected:** Structured JSON audit logs appear with tokens/passwords/cookies `[REDACTED]`. _(Note: Pino stdout audit records require external log shipping for WORM/tamper-resistant retention.)_

### 9. Real-Time Notification Behaviour (Socket.IO)

- [ ] Open two browser windows/profiles on `http://localhost:5173`: Browser A (`owner`) and Browser B (`member`).
- [ ] Inspect Network -> WS tab in Browser B and confirm WebSocket connection to `/socket.io/?EIO=4&transport=websocket` using `auth.token` (never URL `?token=`) and server-issued `realtime:ready` joining `user:<B-id>`.
- [ ] In Browser A, assign a task to User B (or add User B to a project).
- [ ] **Expected:** Browser B receives live `notification:created` toast/badge increment and `/notifications` list update immediately **without manual page refresh**.
- [ ] Click "Mark all read" in one tab for User B and confirm `notification:read-all` updates unread badge counts cleanly.
- [ ] While Browser B is connected, deactivate User B from `/admin` (`super_admin`).
- [ ] **Expected:** Server emits `realtime:error` (`ACCOUNT_DISABLED`), disconnects Browser B's socket immediately, and Browser B redirects cleanly to `/login`.

### 10. API Health Checks

```powershell
Invoke-RestMethod http://127.0.0.1:5000/api/health/live
Invoke-RestMethod http://127.0.0.1:5000/api/health/ready
Invoke-RestMethod http://127.0.0.1:5000/api/health
```

- [ ] **Expected:** All return `200 OK` JSON with `{ success: true, data: { status: 'ok', ... } }` without database names, credentials, or stack traces. Stopping PostgreSQL causes `/api/health/ready` and `/api/health` to return `503 DATABASE_UNAVAILABLE` while `/api/health/live` stays `200 OK`.

### 11. Production Static Frontend Behaviour (Single-Origin Express Serving)

Run the built production bundle locally against `ransora_devtrace_l3`:

```powershell
npm run build
$env:NODE_ENV = 'production'
$env:SERVE_CLIENT = 'true'
$env:CORS_ORIGIN = 'http://localhost:5000'
node server/dist/src/server.js
```

_(Remember to stop dev Vite server before testing port `5000`, and unset `$env:NODE_ENV` / `$env:SERVE_CLIENT` / `$env:CORS_ORIGIN` afterward or test in a fresh terminal so browser `Secure` cookies over HTTPS vs localhost behave cleanly as expected in production docs.)_

- [ ] Visit/fetch `http://localhost:5000/`, `http://localhost:5000/login`, and `http://localhost:5000/projects/example-id` (`Accept: text/html`) -> returns `200 OK` with compiled React `index.html` and `Cache-Control: no-cache`.
- [ ] Request a hashed JS/CSS bundle under `/assets/*` -> returns `200 OK` with `Cache-Control: public, max-age=31536000, immutable`.
- [ ] Request `http://localhost:5000/api/health/live` -> returns real JSON API response (`200 OK`).
- [ ] Request `http://localhost:5000/api/does-not-exist` (even with `Accept: text/html`) -> returns structured JSON `404` (`code: 'NOT_FOUND'`), **not** SPA HTML.
- [ ] Request `http://localhost:5000/.env` or missing `/assets/missing.js` -> returns `404`, never exposing files or falling through to `index.html`.
- [ ] Verify automated smoke check already proved these assertions in [productionStaticAndRealtime.test.ts](../tests/server/productionStaticAndRealtime.test.ts) and against compiled `server/dist/src/app.js` + `client/dist/index.html`.

### 12. Database Migration Verification

```powershell
npm run db:preflight
npm run db:migrate        # Idempotent when 001..006 already applied (0 applied, 6 skipped)
npm run db:verify         # Verifies 7 tables, 6 migrations, 44 constraints, 2 triggers, 32 indexes
```

- [ ] Confirm migrations execute exclusively via [`server/db/migrate.ts`](../server/db/migrate.ts) (`001`..`006`), **never** via `prisma db push` or `prisma migrate *`.

### 13. Automated Test & Quality Gate Commands

All commands below have been executed sequentially in this workspace after the latest source edits with exit code `0`:

| Command                                               | Verified Local Result                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx prettier --check --end-of-line auto .`           | **PASSED** (`All matched files use Prettier code style!`)                                                                                                                 |
| `npm run prisma:validate`                             | **PASSED**                                                                                                                                                                |
| `npm run lint`                                        | **PASSED** (`eslint .`, `0` errors, `0` warnings)                                                                                                                         |
| `npm run typecheck`                                   | **PASSED** (`shared`, `server`, `client`, `tests`)                                                                                                                        |
| `npm run build`                                       | **PASSED** (`shared/dist`, `server/dist`, `client/dist`)                                                                                                                  |
| Node Non-DB Unit Tests (`16` suites)                  | **PASSED** (`69` tests across `16` shared/server non-DB suites; `0` failed, `0` skipped)                                                                                  |
| Vitest Client Tests (`5` files)                       | **PASSED** (`14` tests across `5` files; `0` failed, `0` skipped)                                                                                                         |
| Live PostgreSQL Integration (`7` suites / `30` tests) | **PENDING LOCAL `.env` / UPDATED HOSTED CI** (requires configured `.env` targeting `ransora_devtrace_l3` & `ransora_devtrace_l3_test`, or committed/pushed hosted CI run) |

### 14. Docker Verification Steps — `[Pending Local Execution — Docker Desktop Daemon Unavailable]`

> **Current Status:** [`Dockerfile`](../Dockerfile) and [`.dockerignore`](../.dockerignore) exist in the repository, **but Docker image build and container runtime execution have not yet been verified locally** because the Docker Desktop Linux Engine daemon was stopped (`npipe:////./pipe/dockerDesktopLinuxEngine` unavailable).

Once Docker Desktop is running, execute and check off:

- [ ] `docker build --file Dockerfile --tag ransora-devtrace-l3:local .` completes cleanly.
- [ ] `docker image inspect ransora-devtrace-l3:local --format '{{.Config.User}}'` outputs `node`.
- [ ] Image filesystem check confirms `server/dist/src/server.js`, `client/dist/index.html`, and `server/db/migrations` exist, while `server/src`, `tests`, `docs`, `.env`, and `*.map` files are absent.
- [ ] Container migration test (`node server/dist/db/migrate.js`) connects cleanly to external PostgreSQL 17.
- [ ] Running container (`docker run -p 5000:5000 --env-file ... ransora-devtrace-l3:local`) reports healthy via `/api/health/ready` (`HEALTHCHECK`), serves `/`, `/login`, `/api/*`, and `/socket.io/*`, and shuts down cleanly on `docker stop` (`SIGTERM`).

### 15. GitHub Actions Verification Steps — `[Baseline Passed on 7891ef1; Updated Phase 7.5N Run Pending Commit/Push]`

> **Current Status:** Central workflow [`.github/workflows/level-3-ci.yml`](../../.github/workflows/level-3-ci.yml) on `https://github.com/nwokomaransom233/Ransora-DevTrace` passed hosted execution on baseline commit `7891ef1` (`verify` `106` tests against `postgres:17-alpine` + `docker-build`), **while hosted CI verification of the uncommitted Phase 7.5A–7.5N changes (covering 99 Node + 14 Vitest = 113 tests) remains pending until committed and pushed**.

Once uncommitted Phase 7.5A–7.5N changes are authorized, committed, and pushed to `main`:

- [ ] Verify the **`verify`** job (`ubuntu-latest`, Node `22`, `postgres:17-alpine` service) completes cleanly across `npm ci`, `format:check`, `prisma:validate`, `lint`, `typecheck`, `build`, `db:create`, `db:migrate`, `db:migrate:test`, `db:verify`, and `npm test` (`113` combined tests).
- [ ] Verify the **`docker-build`** job builds `ransora-devtrace-l3:ci` cleanly without push/deploy, asserts `.Config.User == "node"`, and verifies absence of source maps and dev files.

---

## Evidence Capture Checklist (Media Placeholders — Not Yet Captured)

No screenshots or recordings have been generated yet. Capture and attach real artifacts cleanly before final internship portal upload:

| Evidence ID | Target Feature / Screen                                                        | Recommended Artifact                            | Status              |
| ----------- | ------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------- |
| `EVID-01`   | Login & Registration Validation (`409` conflict / forced `member`)             | Screenshot `evidence-01-auth.png`               | `[Pending Capture]` |
| `EVID-02`   | Dashboard Summary & Connectivity Indicator                                     | Screenshot `evidence-02-dashboard.png`          | `[Pending Capture]` |
| `EVID-03`   | Projects List & Project Detail (`owner` / `editor` / `viewer` + Transfer)      | Screenshot `evidence-03-project-rbac.png`       | `[Pending Capture]` |
| `EVID-04`   | Tasks Inspector, `Completed` UI Mapping & GIN FTS Search                       | Screenshot `evidence-04-tasks-fts.png`          | `[Pending Capture]` |
| `EVID-05`   | Real-Time Socket.IO Notification Delivery Across Two Sessions                  | Screen Recording `evidence-05-realtime.mp4`     | `[Pending Capture]` |
| `EVID-06`   | `/admin` Super Admin vs Ordinary Admin Governance Separation                   | Screenshot `evidence-06-admin-governance.png`   | `[Pending Capture]` |
| `EVID-07`   | Automated Test Suite (`npm test`) & `npm run db:verify` Terminal Output        | Screenshot / Log `evidence-07-verification.png` | `[Pending Capture]` |
| `EVID-08`   | Local Docker Build / Container Healthcheck Output (when Docker daemon started) | Screenshot `evidence-08-docker.png`             | `[Pending Capture]` |
| `EVID-09`   | Hosted GitHub Actions `verify` + `docker-build` Workflow Run (once pushed)     | Screenshot `evidence-09-github-ci.png`          | `[Pending Capture]` |
