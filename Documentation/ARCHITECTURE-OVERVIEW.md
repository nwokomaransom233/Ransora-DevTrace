# Ransora DevTrace — Architecture Overview

This document distinguishes the frozen historical stage architectures ([`Level-1/`](../Level-1/README.md) and [`Level-2/`](../Level-2/README.md)) from the active production-candidate architecture ([`Level-3/`](../Level-3/README.md)) and explains how the central monorepo keeps them isolated.

---

## 1. Cross-Stage Independence Inside the Monorepo

Each stage directory functions as its own independent sub-repository root:

- **No Shared Root `package.json` or `tsconfig.base.json`:** Commands, dependencies, `node_modules/`, lockfiles, and compiler configurations stay inside their respective stage directories (`Level-1/`, `Level-2/`, `Level-3/`).
- **Zero Code Imports Across Levels:** Nothing in `Level-3/` imports from `Level-2/` or `Level-1/`, and nothing in `Level-2/` imports from `Level-1/`. Shared contracts in Stage 2 (`Level-2/shared/`) and Stage 3 (`Level-3/shared/`) belong strictly to their own workspace trees.
- **Strict Database Isolation:**
  - **Level 1:** No database connection (in-memory store only).
  - **Level 2:** Uses `ransora_devtrace` (dev) and `ransora_devtrace_test` (test).
  - **Level 3:** Uses `ransora_devtrace_l3` (dev) and `ransora_devtrace_l3_test` (test) in non-production environments and explicitly rejects Level 1/2/system databases (`ransora_devtrace`, `ransora_devtrace_test`, `ransora_devtrace_lite`, `postgres`, `template0`, `template1`) and any `*_test` database in production ([`Level-3/server/src/config/env.ts`](../Level-3/server/src/config/env.ts)).

---

## 2. Historical Stage Architectures (Frozen Milestones)

### Level 1 (`Level-1/` — Legacy Milestone)

- **Runtime:** Supporting Node.js/Express `5.3.0` REST backend (`Level-1/backend/`) paired with a separately served HTML5/CSS3/Vanilla JavaScript frontend (`Level-1/frontend/`).
- **State:** In-memory JavaScript data store (`taskStore.js`) seeded with 6 sample tasks; resets on server restart.
- **Architecture Pattern:** Simple client-to-REST CRUD flow (`GET`, `POST`, `PUT`, `PATCH`, `DELETE` on `/api/tasks`, plus `/api/health`) without authentication, database migrations, build tooling, or WebSockets. See [`Level-1/docs/architecture.md`](../Level-1/docs/architecture.md).

### Level 2 (`Level-2/` — Intermediate Milestone)

- **Runtime:** TypeScript npm workspaces (`shared/`, `server/`, `client/`) with Vite dev server proxying `/api` to Express 5.
- **Data Layer:** Two PostgreSQL 17 tables (`projects`, `tasks`), SQL-first migrations (`Level-2/server/db/migrations/`), Prisma ORM `7.10.1` via `@prisma/adapter-pg`.
- **Architecture Pattern:** Layered REST API (`Routes -> Validation middleware -> Controllers -> Services -> Repositories -> Prisma -> PostgreSQL`) serving a single-tenant React 19 UI without user authentication, RBAC, or real-time push updates. See [`Level-2/docs/ARCHITECTURE.md`](../Level-2/docs/ARCHITECTURE.md).

---

## 3. Active Application Architecture (`Level-3/` — Production Candidate)

Level 3 adopts a **single-origin full-stack + real-time architecture** paired with an **external managed PostgreSQL 17 database**:

```text
Browser (HTTPS / WSS)
  │
  ▼
[ Reverse Proxy / TLS Terminator ] (TRUST_PROXY=true when behind 1 proxy hop)
  │
  ▼
[ Single Node.js Process: node server/dist/src/server.js (PORT=5000, non-root USER node) ]
  ├── Static & SPA Routes   (GET /, /login, /projects/:id, /assets/* when SERVE_CLIENT=true)
  ├── /api/*                (Express 5 REST API — Helmet, CORS, Compression, Pino, Rate Limits,
  │                          CSRF Origin Guard, JWT Auth, RBAC, Controllers -> Services -> Repos)
  └── /socket.io/*          (Socket.IO 4.8.4 sharing http.Server — Origin allowlist, JWT handshake,
                             server-derived user:<id> rooms, post-commit notification emission)
  │
  ▼
[ External PostgreSQL 17 ] (pg.Pool max:10 + Prisma 7.10.1 @prisma/adapter-pg; SQL migrations 001..006)
```

### Key Architectural Pillars in Level 3

1. **Workspace Packages:**
   - `@ransora/shared` (`Level-3/shared/`): Shared TypeScript DTO contracts, validation functions, pagination/search normalization, and Socket.IO event schemas.
   - `@ransora/server` (`Level-3/server/`): Configuration/safety guards, PostgreSQL repositories, transactionally coordinated domain services, Express 5 app factory (`createConfiguredApp`), Socket.IO real-time engine, and graceful lifecycle manager (`startServer`).
   - `@ransora/client` (`Level-3/client/`): React 19 + Vite 6 SPA using in-memory JWT storage, serialized single-flight `401` refresh recovery over `HttpOnly; SameSite=Lax; Path=/api/auth` refresh cookies, route guards, project/task/admin views, and Socket.IO notification synchronization.

2. **Database & Migration Authority:**
   - Seven normalized tables (`users`, `refresh_tokens`, `projects`, `project_members`, `tasks`, `notifications`, `schema_migrations`), `44` constraints, `32` indexes (including `uq_users_single_super_admin`, `uq_projects_owner_name_lower`, and the `idx_tasks_fts_gin` full-text GIN index), and `2` deferrable initially-deferred project-ownership consistency triggers.
   - SQL files under `Level-3/server/db/migrations/` (`001`–`006`) remain the sole DDL authority executed by `Level-3/server/db/migrate.ts` under session advisory lock `84729303` and normalized SHA-256 checksum validation. Prisma Migrate (`db push`, `migrate dev`, `migrate deploy`) is never used.

3. **Security & Governance Invariants:**
   - Passwords hashed with Node.js `crypto.scrypt` and never returned in public DTOs.
   - Opaque refresh tokens stored solely as HMAC-SHA256 hashes with per-session `family_id` tracking and atomic reuse/replay revocation.
   - Single `super_admin` invariant enforced in PostgreSQL; out-of-band operator CLIs (`bootstrapSuperAdmin.ts`, `recoverSuperAdmin.ts`, `migrate.ts`) execute independently of web startup and opt out of web-only JWT/CORS requirements without exposing public recovery routes.
   - Zero GraphQL packages, schemas, or endpoints.

4. **Packaging & CI Boundaries in the Monorepo:**
   - **Docker Build Context:** [`Level-3/Dockerfile`](../Level-3/Dockerfile) and [`Level-3/.dockerignore`](../Level-3/.dockerignore) assume `Level-3` is the Docker build context (`docker build --file Level-3/Dockerfile Level-3`). No changes to `Level-3/Dockerfile` are required when root CI or deployment platforms target Root Directory / context `Level-3`.
   - **CI Authority:** In the central monorepo, [`.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml) is the authoritative executable CI workflow targeting `Level-3/`. The historical workflow at [`Level-3/.github/workflows/ci.yml`](../Level-3/.github/workflows/ci.yml) is left untouched and is ignored by GitHub Actions because GitHub only executes workflows placed in root `.github/workflows/`.
   - **Operational Scale Scope:** In-process HTTP/Socket.IO rate limiters, Socket.IO `user:<id>` rooms, and `tokenCleanupScheduler.ts` target single-instance container runtime; multi-instance horizontal scaling would require external shared state (e.g., Redis adapter and coordinated cleanup worker).
