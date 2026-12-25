# Ransora DevTrace — Codveda Level 3 (Advanced) Internship Submission

- **Project Name:** Ransora DevTrace — Level 3 (Advanced)
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Workspace:** `C:/Users/USER/Downloads/Ransora-DevTrace/Level-3` (GitHub: `https://github.com/nwokomaransom233/Ransora-DevTrace`)
- **Selected Codveda Level 3 Tasks:**
  1. **Task 1 — Build a Full-Stack Application:** Authentication & secure user management, PostgreSQL 17 persistence, React + Express end-to-end integration, backend-authoritative RBAC and access control, performance optimization (compression, bundled code splitting, immutable static assets, GIN full-text indexing), and production readiness.
  2. **Task 2 — WebSockets for Real-Time Communication:** Authenticated Socket.IO communication sharing the Express HTTP server, user-specific private rooms, live post-commit notification delivery, efficient lifecycle/rate-limiting management, and immediate socket invalidation on expiry or deactivation.
- **Explicit Scope Exclusion:** **Task 3 (GraphQL API Development) is not selected and not implemented.** Zero GraphQL libraries, schemas, or endpoints exist in this codebase.

---

## 1. Purpose, Problem Addressed & Project Objectives

### Problem Addressed

Single-user or unauthenticated task boards cannot safely support collaborative engineering teams: team leads need project-level role boundaries, verifiable ownership handoffs, accurate task assignments tied to real project members, non-blocking activity notifications when work is assigned or updated, and clear administrative governance that prevents peer privilege escalation.

### Level 3 Project Objectives

1. Upgrade the Level 1 (`Ransora-DevTrace-Lite`) and Level 2 (`Ransora-DevTrace-Level-2`) foundations into an **independent multi-user platform** while keeping Level 1 and Level 2 completely unmodified and database-isolated.
2. Implement **defense-in-depth authentication and authorization** using Node.js `crypto.scrypt` password hashing, short-lived in-memory access JWTs, `HttpOnly` rotating refresh tokens with reuse-family revocation, and database-enforced invariants.
3. Enforce **strict separation between global platform roles** (`super_admin`, `admin`, `member`) **and per-project collaboration roles** (`owner`, `editor`, `viewer`).
4. Deliver **real-time user-specific notifications** over Socket.IO synchronized seamlessly with durable PostgreSQL persistence and HTTP notification inbox state.
5. Prepare **production single-origin packaging (`Dockerfile`), PostgreSQL-backed CI (`../.github/workflows/level-3-ci.yml`), and comprehensive operational documentation**.

---

## 2. Technology Stack

| Layer                      | Technologies Used                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Monorepo & Language**    | npm workspaces (`@ransora/shared`, `@ransora/server`, `@ransora/client`), TypeScript `5.8.2`, ESM across Node & browser, Node.js `>= 22.0.0` (`v22.23.2` verified)                                                             |
| **Backend API & Security** | Express `5.1.0`, Helmet `9.0.0`, CORS `2.8.6`, Compression `1.8.1`, Cookie-Parser `1.4.7`, `express-rate-limit` `8.2.1`, `jsonwebtoken` `9.0.3`, Node `crypto.scrypt`, Pino `10.4.0` + `pino-http` `11.0.0`                    |
| **Real-Time Layer**        | Socket.IO `4.8.4` (`socket.io` + `socket.io-client`) over shared Node `http.Server` (`/socket.io`)                                                                                                                             |
| **Database & Persistence** | External PostgreSQL `17` (`17.12` verified), authoritative SQL migrations (`001`..`006`), Prisma `7.10.1` + `@prisma/adapter-pg` `7.10.1` + `pg` `8.23.1`                                                                      |
| **Frontend Application**   | React `19.1.0`, React Router `7.18.7`, Vite `6.3.5` (built with Vite `6.4.6`), `React.lazy` code-split views, semantic navy/workspace CSS design system                                                                        |
| **Quality & Testing**      | ESLint `9.39.4`, Prettier `3.8.1`, TypeScript `--noEmit`, Node native test runner (`node --test`), Vitest `3.1.3` (`v3.2.7`), React Testing Library `16.3.0`, jsdom `26.1.0`                                                   |
| **Container & CI Config**  | Multi-stage `node:22-alpine` [`Dockerfile`](../Dockerfile), [`.dockerignore`](../.dockerignore), central GitHub Actions CI [`.github/workflows/level-3-ci.yml`](../../.github/workflows/level-3-ci.yml) (`postgres:17-alpine`) |

---

## 3. Architecture Overview

Ransora DevTrace Level 3 separates shared contracts, server logic, and client presentation into three typed npm workspaces backed by PostgreSQL 17:

- **`@ransora/shared` (`shared/`):** Public DTO types (explicitly excluding internal `passwordHash` and `tokenHash` fields), status/role constants (`done` <-> UI `Completed`), pagination metadata helpers, typed Socket.IO event contracts, and pure input/query validators.
- **`@ransora/server` (`server/`):** Environment validation & Level 1/2/test database isolation guards, repository layer (`runInTransaction` PostgreSQL transactions), domain services (enforcing membership, ownership, and governance permissions before mutations), Express 5 REST router (`/api/*`), Socket.IO notification server (`/socket.io`), background refresh-token cleanup scheduler, and single-origin production static asset/SPA serving (`SERVE_CLIENT=true`).
- **`@ransora/client` (`client/`):** React 19 SPA with in-memory JWT storage, single-flight refresh mutex (`sessionEpochRef` loop/race protection), declarative protected & role-gated routing, centralized HTTP & Socket.IO sync context, and accessible UI components.
- **Intended Single-Origin Production Topology:** Express serves compiled `client/dist` assets, `/api/*`, and `/socket.io/*` from one Node process listening on `PORT` (`5000`), connecting over TCP to an **external managed PostgreSQL 17 database**.

---

## 4. Main Implemented Features

- **User Onboarding & Session Management:** Self-registration (`/register`, forced `member` role), login (`/login`), automatic cookie-backed session restoration, single-flight access-token refresh on `401`, logout, logout-all sessions, and profile/password updates (`POST /api/auth/change-password` revoking all active refresh sessions).
- **Platform Governance (`ADR-001`):** Out-of-band operator provisioning and controlled recovery CLIs for the **sole `super_admin`**. Dedicated `/admin` governance view where `super_admin` views user governance status and appoints/revokes `admin` privileges, while ordinary `admin` accounts can moderate `member` active status without self-modification, peer-admin modification, or touching `super_admin`.
- **Project Collaboration & Ownership Governance:** Project CRUD, per-owner case-insensitive unique names (`UNIQUE (owner_id, LOWER(name))`), member invitations (`editor` / `viewer`), role changes, member removal (safely unassigning removed members' tasks), task-blocking project deletion protection (`409 PROJECT_HAS_TASKS`), and atomic project ownership transfers (`owner` -> `editor`).
- **Task Tracking & PostgreSQL Full-Text Search:** Relational task creation, assignment restricted to active project members, inline status transitions (`todo`, `in-progress`, `in-review`, `done`/UI `Completed`), priority filtering, UTC calendar due dates, paginated queries, cross-project task moves with dual-project checks, and PostgreSQL GIN full-text search (`to_tsvector`) cleanly returning empty sets for punctuation-only queries.
- **Real-Time & Persistent Notifications:** Event persistence on task assignment, task updates/status changes/deletion, project member addition, and project role changes; isolated user inbox (`/notifications`) with read and mark-all-read actions synchronized live across open tabs via Socket.IO.
- **Operational Readiness:** `/api/health/live`, `/api/health/ready`, gzip compression, HTTP security headers (`helmet()`), strict CORS/CSRF allowlists, rate limiting, and non-root production container definition.

---

## 5. Authentication & Security Approach

- **Password Security:** Salted hashing with Node.js built-in `crypto.scrypt` (`$16384$8$1$<salt>$<hash>`).
- **Token Architecture:**
  - **Access Tokens:** Short-lived HS256 JWTs (`15m` default) held **strictly in React memory** (never stored in `localStorage` or `sessionStorage`).
  - **Refresh Tokens:** 32-byte base64url opaque tokens stored solely as HMAC-SHA256 hashes in `refresh_tokens`, delivered in `HttpOnly; SameSite=Lax; Path=/api/auth` (`Secure` in `production`) `ransora_rt` cookies. Rotation tracks `family_id` under `FOR UPDATE` row locking and revokes the entire session family if token replay/reuse is detected.
  - **CSRF Defense:** Mutating auth endpoints (`/api/auth/refresh`, `/api/auth/logout`) enforce canonical `Origin` / `Referer` validation (`csrfOriginGuard`).
- **Database-Authoritative RBAC:** `requireAuth` and Socket.IO handshake verification re-query PostgreSQL on every request/connection so deactivated users or demoted roles are rejected immediately regardless of unexpired JWT claims.
- **Single Super Administrator & Strict Role Separation:** Enforced at both backend services and PostgreSQL constraints (`uq_users_single_super_admin`). Global administrators (`admin` / `super_admin`) receive zero implicit access or ownership on projects they do not belong to, and cannot read another user's private notifications (`403 FORBIDDEN`).
- **Structured Audit Logging Caveat:** Sensitive headers, cookies, passwords, secrets, and token hashes are scrubbed via `pino` redaction paths (`LOG_REDACT_PATHS`). Standard Pino logs write structured JSON to stdout for operational observability and **do not by themselves constitute immutable or tamper-proof/WORM audit storage** without external log shipping.

---

## 6. Database Design Overview

SQL migration files [`server/db/migrations/001_create_users.sql`](../server/db/migrations/) through `006_add_super_admin_role.sql` are authoritative (checked by `migrate.ts` via PostgreSQL advisory lock `84729303` and normalized SHA-256 digests). Prisma (`server/prisma/schema.prisma`) generates typed database clients only—never `prisma db push` or `prisma migrate *`.

- **7 Core Tables:** `users`, `refresh_tokens`, `projects`, `project_members`, `tasks`, `notifications`, `schema_migrations`.
- **Key Database Constraints & Indexes (44 constraints, 2 deferred triggers, 32 indexes):**
  - `uq_users_email_lower` (`LOWER(email)`) & `uq_users_single_super_admin` (partial unique index guaranteeing <= 1 `super_admin`).
  - `uq_projects_owner_name_lower` (`UNIQUE (owner_id, LOWER(name))` enabling identical names across different owners).
  - Deferrable `INITIALLY DEFERRED` constraint triggers (`trg_projects_owner_consistency`, `trg_project_members_owner_consistency`) guaranteeing atomic project ownership consistency.
  - Composite foreign key `tasks(project_id, assignee_id)` -> `project_members(project_id, user_id)` with `ON DELETE SET NULL (assignee_id)`.
  - Composite foreign key `notifications(project_id, task_id)` -> `tasks(project_id, id)` ensuring notifications always reference tasks in the matching project.
  - GIN full-text index `idx_tasks_fts_gin` powering `to_tsvector` search separately from `ILIKE` filtering.

---

## 7. Real-Time Notification Implementation (Socket.IO)

- **Shared Server Transport:** Socket.IO (`4.8.4`) attaches to the same `http.Server` as Express at `/socket.io`, supporting `['websocket', 'polling']` (Engine.IO v4).
- **Handshake Security:** Requires a canonical allowed `Origin` in `allowRequest` before upgrade and authenticates `socket.handshake.auth.token` against JWT + live PostgreSQL user status (query-parameter tokens are rejected; per-IP handshake rate limits and per-socket event flood/size limits are enforced).
- **Server-Assigned Rooms & Post-Commit Delivery:** Authenticated clients are placed strictly into `user:<id>` (arbitrary room joins rejected with `FORBIDDEN`). Services persist notification rows inside PostgreSQL transactions first and publish `notification:created`, `notification:updated`, and `notification:read-all` only after commit, alongside automatic socket disconnects on JWT expiry or admin user deactivation.
- **Single-Instance Scope:** Current real-time room state and rate limits run **in-process on a single instance** (no Redis adapter or distributed pub/sub; horizontal scaling is not claimed).

---

## 8. Testing & Verification Summary

All local code-quality gates, build checks, **69** non-DB Node unit tests, and **14** frontend tests (**83** locally executed tests out of **113** total test inventory) executed after the latest Phase 7.5N hardening edits and passed; the **7** live-PostgreSQL integration suites (**30** tests) require a configured `.env` (`DATABASE_URL` / `TEST_DATABASE_URL`) or a new hosted GitHub Actions CI run on `postgres:17-alpine` (baseline central commit `7891ef1` previously passed hosted CI with `106` tests + `docker-build`):

| Check / Command                             | Scope & Outcome                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx prettier --check --end-of-line auto .` | **PASSED** — Prettier formatting verified cleanly across repository files.                                                                                                                                                                                                          |
| `npm run prisma:validate`                   | **PASSED** — `server/prisma/schema.prisma` valid under Prisma 7.10.1 config.                                                                                                                                                                                                        |
| `npm run lint`                              | **PASSED** — ESLint passed with `0` errors and `0` warnings.                                                                                                                                                                                                                        |
| `npm run typecheck`                         | **PASSED** — Strict TypeScript check across `@ransora/shared`, `@ransora/server`, `@ransora/client`, `tests/tsconfig.json`, and `tests/client/tsconfig.json`.                                                                                                                       |
| `npm run build`                             | **PASSED** — Compiled `shared/dist`, `server/dist` (incl. generated Prisma Client), and Vite `client/dist`.                                                                                                                                                                         |
| Node Non-DB Unit Suites (`16` suites)       | **PASSED** — **69 tests** across **16** suites (`tests/shared/*.test.ts`, non-DB `tests/server/*.test.ts`), `69 passed`, `0 failed`, `0 skipped`.                                                                                                                                   |
| Frontend Vitest/RTL Suite (`5` files)       | **PASSED** — **14 tests** across **5** files (`tests/client/*.test.{ts,tsx}`), `14 passed`, `0 failed`, `0 skipped`.                                                                                                                                                                |
| Live PostgreSQL Integration (`7` suites)    | **PENDING LOCAL `.env` / UPDATED HOSTED CI** — **30 tests** across **7** PostgreSQL suites were blocked in the fresh monorepo checkout (no untracked `.env` / `DATABASE_URL`); scheduled in hosted CI [`.github/workflows/level-3-ci.yml`](../../.github/workflows/level-3-ci.yml). |
| Baseline Hosted GitHub Actions (`7891ef1`)  | **PASSED ON BASELINE** — Previous baseline commit passed hosted CI `verify` (`106` tests against `postgres:17-alpine`) and `docker-build`; uncommitted Phase 7.5A–7.5N changes are pending commit/push.                                                                             |

### Transparent Unverified Items & Limitations

1. **Uncommitted Phase 7.5A–7.5N Live DB & Hosted CI Run Pending:** The **30** live-PostgreSQL integration tests and hosted `docker-build` for the uncommitted Phase 7.5A–7.5N changes remain pending until `.env` is configured locally or the changes are committed and pushed to GitHub (`https://github.com/nwokomaransom233/Ransora-DevTrace`).
2. **Local Docker Build & Container Execution Unavailable:** [`Dockerfile`](../Dockerfile) and [`.dockerignore`](../.dockerignore) passed baseline hosted `docker-build` (`7891ef1`), **but local `docker build` / `docker run` remain unexecuted on this Windows host** because the Docker Desktop Linux Engine daemon was unavailable.
3. **Live Render Free + Neon Free Cloud Deployment Pending:** Neither live Render Free nor Neon Free PostgreSQL 17 has been provisioned or tested end-to-end yet.

---

## 9. Local Setup & Running Instructions

1. Ensure **Node.js >= 22**, **npm >= 10**, and **PostgreSQL 17** (`localhost:5432`) are installed.
2. Install dependencies & configure `.env`:

```powershell
npm install
Copy-Item .env.example .env
# Edit .env with local PostgreSQL credentials targeting ransora_devtrace_l3 & ransora_devtrace_l3_test, plus >=32-char secrets
```

3. Initialize DB, apply migrations, seed dev data, and provision Super Admin:

```powershell
npm run db:create
npm run db:migrate
npm run db:migrate:test
npm run db:verify
npm run db:seed
npm run auth:bootstrap-super-admin
```

4. Run locally:

```powershell
npm run build:server
npm run start --workspace=@ransora/server
# In a second terminal:
npm run dev --workspace=@ransora/client
```

---

## 10. Docker, CI & Documentation References

- [Deployment & Operations Guide](../docs/DEPLOYMENT.md) — Production topology, Docker build/run commands, external managed PostgreSQL, HTTPS/reverse-proxy setup, health checks, and backup/recovery guidance.
- [Demonstration & Verification Guide](DEMO-AND-VERIFICATION.md) — Step-by-step evaluator walkthrough checklist, verification commands, and capture placeholders.
- [REST API Specification](../docs/API.md) | [Socket.IO Architecture](../docs/REALTIME.md) | [Frontend Architecture](../docs/FRONTEND.md) | [Database & Prisma 7 Guide](../docs/DATABASE.md) | [ADR-001 Governance](../docs/ADR-001-ADMINISTRATOR-GOVERNANCE.md).

---

## 11. Known Limitations & Future Improvements

- **Known Limitations:**
  - Single-instance Socket.IO room tracking, rate limits, and in-process refresh-token cleanup scheduler (`tokenCleanupScheduler.ts`) with no Redis pub/sub adapter.
  - Operational Pino stdout logs are redacted JSON rather than tamper-proof WORM audit storage without external log shipping.
  - Already-issued short-lived access JWTs (`15m` default) remain valid until expiry on user logout unless deactivated/changed in DB (`requireAuth` checks DB live on every HTTP call and Socket.IO revalidates periodically / on admin disable).
  - Local Docker build/runtime and remote GitHub Actions CI run remain pending verification in an environment with an active Docker daemon and GitHub remote.
- **Future Improvements:**
  - Add a Redis Socket.IO adapter, distributed rate-limit store, and external scheduler/worker for horizontal multi-replica scaling.
  - Integrate external WORM log aggregation for long-term compliance audit retention.
  - Capture live UI screenshots, screen-recorded walkthroughs, Docker runtime validation, and hosted CI badges/run links once deployed cleanly.
