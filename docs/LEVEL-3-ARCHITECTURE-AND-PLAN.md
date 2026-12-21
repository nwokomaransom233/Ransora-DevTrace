# Ransora DevTrace — Level 3 Proposed Architecture & Implementation Plan

- **Project:** Ransora DevTrace (Level 3 — Advanced)
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Selected Tasks:**
  - **Task 1:** Build a Full-Stack Application (Auth, DB, Frontend/Backend Integration, Authorization/Access Control, Deployment, Performance Optimisation)
  - **Task 2:** WebSockets for Real-Time Communication (Socket.IO, Bidirectional Updates, User-Specific Notifications, Connection/Event Management, Socket Auth/Authorization)
  - **Excluded:** Task 3 (GraphQL API Development) — **zero GraphQL** dependencies or endpoints.
- **Status:** Architecture Approved — **Phase 1 Active** (Monorepo, Shared Contracts, Isolation Guards & Test Foundation)

---

## 1. Architectural Evaluation of Level 2 & Level 3 Direction

Level 2 proved a strong structural foundation (`@ransora/shared`, Express 5 layered pipeline, Prisma ORM 7 + `@prisma/adapter-pg` over a single `pg.Pool`, SQL-first migrations, multi-layer `*_test` DB safety checks, React 19 + CSS design tokens, 111 automated tests).

To meet Level 3's **multi-user full-stack** and **Socket.IO real-time** demands without introducing coupling or breaking invariants:

1. **Retain & Hard-Isolate:** Keep the `shared` / `server` / `client` npm workspace layout, strict `tsconfig.base.json`, `@ransora/shared` contracts + single-pass validators, `'done'` ↔ `'Completed'` UI label contract, UTC `DATE` OID 1082 handling, and SQL-first transactional migrations mirrored by Prisma 7.x (`prisma validate` / `prisma generate` only). Upgrade DB safety guards so `ransora_devtrace` and `ransora_devtrace_test` are explicitly blacklisted.
2. **Extend Domain for Multi-User Collaboration & RBAC:** Move from anonymous single-workspace tables (`projects`, `tasks`) to a relational **Users + Refresh Tokens + Project Memberships + Notifications** model supporting both strict access control (`401`/`403`) and real-time multi-user team collaboration.
3. **Integrate Socket.IO Alongside Express 5 on One `http.Server`:** Keep REST endpoints as the durable, validated persistence boundary for CRUD mutations; pair them with an authenticated Socket.IO server attached to the shared HTTP server that broadcasts domain changes to authorized `project:<id>` / `user:<id>` rooms and handles low-latency bidirectional collaboration events (live presence, editing indicators, room subscriptions, acknowledgment pings).
4. **Resolve Level 2 Technical Debt Upfront:** Add task pagination (`limit`/`offset`), PostgreSQL built-in full-text search with `GIN` indexing, rate limiting, structured request logging (`pino-http`), client URL routing (`react-router-dom`), route-level code splitting (`React.lazy`), HTTP compression/caching headers, and single-origin production containerization.

---

## 2. Proposed Level 3 System Architecture

```mermaid
flowchart TB
  subgraph Client["React 19 + Vite 6 SPA (client/)"]
    Router["react-router-dom (Public & Protected Routes)"]
    AuthCtx["AuthContext (In-Memory Access JWT + Silent Cookie Refresh)"]
    ApiCli["apiClient (Bearer Auth + AbortController)"]
    SockMgr["SocketContext / useSocket (socket.io-client singleton)"]
    UI["Pages, Modals, Live Presence, Notification Inbox"]
  end

  subgraph Edge["HTTP / WebSocket Entry (:5000, Vite proxy /api & /socket.io)"]
    HttpSrv["Node http.Server"]
    ExpressApp["Express 5 (helmet, cors, compression, pino-http, rate-limit)"]
    SocketSrv["Socket.IO Server (JWT handshake auth + room guards)"]
  end

  subgraph Core["Layered Application Core (server/src/)"]
    MW["Auth Middleware (JWT + Role/Membership) + @ransora/shared Validation"]
    Ctl["Controllers (auth, users, projects, tasks, notifications, health)"]
    Svc["Services (Business Rules + Domain Event Bus)"]
    Repo["Repositories (User, RefreshToken, Project, Member, Task, Notification)"]
    Prisma["Prisma ORM 7.x + @prisma/adapter-pg"]
    Pool["pg.Pool Singleton (config/db.ts + OID 1082 UTC DATE)"]
  end

  PG[("PostgreSQL 17: ransora_devtrace_l3 / ransora_devtrace_l3_test")]

  Router --> AuthCtx --> ApiCli --> ExpressApp
  AuthCtx --> SockMgr --> SocketSrv
  HttpSrv --- ExpressApp
  HttpSrv --- SocketSrv
  ExpressApp --> MW --> Ctl --> Svc --> Repo --> Prisma --> Pool --> PG
  Svc -- "Post-commit events" --> SocketSrv
  SocketSrv -- "Auth & room membership check" --> Repo
```

---

## 3. Database Design & Isolation Strategy

### 3.1 Independent Databases & Multi-Layer Isolation Guardrails

- **Development DB:** `ransora_devtrace_l3`
- **Test DB:** `ransora_devtrace_l3_test`
- **Protected Blacklist (`PROTECTED_NON_TEST_DATABASES` in `server/src/config/db.ts`):**
  `['postgres', 'template0', 'template1', 'ransora_devtrace', 'ransora_devtrace_test', 'ransora_devtrace_l3']`
- **Additional Startup & Script Guards:**
  1. `env.ts` rejects placeholder tokens, identical `DATABASE_URL` / `TEST_DATABASE_URL`, localhost aliases (`127.0.0.1` vs `localhost`), any test DB name not ending with `_test`, AND any Level 2 database (`ransora_devtrace` / `ransora_devtrace_test`) referenced by Level 3 env config.
  2. `verifySafeTestDatabase()` runs `SELECT current_database()` before every `TRUNCATE` or destructive test reset, confirming `NODE_ENV === 'test'` and live DB equals `ransora_devtrace_l3_test`.
  3. Server test suites snapshot `ransora_devtrace_l3` before and after runs to prove dev data remains untouched.

### 3.2 Relational Schema Evolution (SQL-First Migrations `001`–`005`)

Keeping SQL migrations in `server/db/migrations/` authoritative and mirroring them in `server/prisma/schema.prisma`:

1. **`users` (`001_create_users.sql`):**
   - `id` (Identity PK), `name VARCHAR(80)` (`char_length(btrim(name)) BETWEEN 2 AND 80`), `email VARCHAR(255)` (`uq_users_email_lower` on `LOWER(email)`), `password_hash TEXT` (Node.js built-in `crypto.scrypt` with per-user random salt and strong cost parameters; never returned by repositories/DTOs), `role VARCHAR(20)` (`'admin' | 'member'`, default `'member'`), `is_active BOOLEAN NOT NULL DEFAULT TRUE`, `created_at`, `updated_at`.
2. **`refresh_tokens` (`002_create_refresh_tokens.sql`):**
   - `id` (Identity PK), `user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `token_hash CHAR(64) NOT NULL UNIQUE` (SHA-256 of opaque refresh token), `expires_at TIMESTAMPTZ NOT NULL`, `revoked_at TIMESTAMPTZ NULL`, `replaced_by_id INTEGER NULL REFERENCES refresh_tokens(id) ON DELETE SET NULL`, `user_agent VARCHAR(255) NOT NULL DEFAULT ''`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Indexes: `idx_refresh_tokens_user_id`, `idx_refresh_tokens_expires_at`. Enables stateful logout, token rotation, reuse detection, and forced session revocation.
3. **`projects` & `project_members` (`003_create_projects_and_members.sql`):**
   - `projects`: Preserves Level 2 fields (`id`, `name`, `description`, `status`, `created_at`, `updated_at`) + adds `owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT`.
   - Uniqueness (Approved): `uq_projects_owner_name_lower` (`UNIQUE (owner_id, LOWER(name))`) so different users may own projects with identical names while preventing case-insensitive duplicates per owner.
   - `project_members`: `project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE`, `user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `role VARCHAR(20) NOT NULL CHECK (role IN ('owner', 'editor', 'viewer'))`, `added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `PRIMARY KEY (project_id, user_id)`, plus `idx_project_members_user_id`.
   - Every project automatically creates an `'owner'` membership row for `owner_id` inside a single DB transaction.
4. **`tasks` (`004_create_tasks.sql`):**
   - Preserves Level 2 columns + constraints (`project_id FK ON DELETE RESTRICT`, `title`, `description`, `status`, `priority`, `due_date DATE NULL`, `created_at`, `updated_at`).
   - Adds `created_by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT` and relational `assignee_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL` (returning derived `assigneeName` from joined `users` without any second free-text `assignee` source of truth).
   - **Performance Search Optimization (Approved):** Uses PostgreSQL built-in full-text search with a `GIN` index (`to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))`) queried via `websearch_to_tsquery` / `plainto_tsquery`, plus `idx_tasks_assignee_id`. **Index Scope Distinction:** A `to_tsvector` `GIN` index accelerates lexeme/token full-text queries (`@@`) and does **not** accelerate arbitrary `%term%` `ILIKE` substring scans; both behavior and query paths are explicitly separated, documented, and tested.
5. **`notifications` (`005_create_notifications.sql`):**
   - `id` (Identity PK), `recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `actor_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL`, `project_id INTEGER NULL REFERENCES projects(id) ON DELETE CASCADE`, `task_id INTEGER NULL REFERENCES tasks(id) ON DELETE SET NULL`, `type VARCHAR(40)` (`'task_assigned' | 'task_status_changed' | 'task_updated' | 'task_deleted' | 'project_member_added' | 'project_role_updated'`), `message VARCHAR(300) NOT NULL`, `read_at TIMESTAMPTZ NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Index: `idx_notifications_recipient_unread` (`recipient_id, read_at, created_at DESC`).

---

## 4. Authentication, Authorization & API Contract Design

### 4.1 Hybrid Token Strategy (XSS & CSRF Hardened)

- **Access Token (JWT, HS256, 15m TTL):** Stored **only in React memory** (`AuthContext`), never in `localStorage`/`sessionStorage`. Sent via `Authorization: Bearer <accessToken>` on REST calls and `socket.handshake.auth.token` on Socket.IO handshake.
- **Refresh Token (Cryptographically random opaque token, 7d TTL):** Stored in `HttpOnly; SameSite=Lax; Path=/api/auth` cookie (`Secure` enabled automatically when `NODE_ENV=production` or behind TLS proxy). Hashed with SHA-256 in PostgreSQL `refresh_tokens`.
- **Rotation & Reuse Detection:** Calling `POST /api/auth/refresh` rotates the refresh token in a transaction, marks the old row `revoked_at` + `replaced_by_id`, and revokes all active tokens for that user if an already-revoked token is replayed.
- **CSRF Mitigation on Refresh/Logout:** `SameSite=Lax` + strict `CORS_ORIGIN` validation (`credentials: true`) + explicit `Origin`/`Referer` or custom header check on `/api/auth/refresh`.

### 4.2 Role-Based & Resource-Level Access Control Matrix

| Action | Unauth | `viewer` (Member) | `editor` (Member) | `owner` (Project Owner) | Global `admin` |
|---|---|---|---|---|---|
| Register / Login / Refresh / Health | Allow | Allow | Allow | Allow | Allow |
| List/Search/View Own/Member Projects & Tasks | `401` | Allow | Allow | Allow | Allow (all) |
| Create Project | `401` | Allow (`member` becomes `owner`) | Allow | Allow | Allow |
| Update / Delete Project (`PUT/PATCH/DELETE`) | `401` | `403` | `403` | Allow | Allow |
| Manage Project Members (`POST/PATCH/DELETE`) | `401` | `403` | `403` | Allow | Allow |
| Create / Update / Patch / Delete Tasks in Project | `401` | `403` | Allow | Allow | Allow |
| Join Socket.IO `project:<id>` Room | Reject | Allow | Allow | Allow | Allow |
| Manage Users / Global Roles (`/api/admin/users`) | `401` | `403` | `403` | `403` | Allow |

### 4.3 Planned REST Endpoint Surface

- **Health:** `GET /api/health` (public readiness/liveness probe; never leaks credentials).
- **Auth (`/api/auth`):** `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`, `PATCH /me` (update name/password with current password verification).
- **Users / Directory (`/api/users` & `/api/admin/users`):**
  - `GET /api/users/search?q=` (authenticated minimal directory `{ id, name, email }` for inviting project collaborators / task assignment).
  - `GET /api/admin/users`, `PATCH /api/admin/users/:id` (`role`, `isActive` — admin only, prevents self-demotion/self-lockout).
- **Projects (`/api/projects`):** All Level 2 CRUD routes scoped to authenticated member/owner/admin + `GET|POST|PATCH|DELETE /api/projects/:id/members`.
- **Tasks (`/api/tasks`):**
  - `GET /api/tasks` upgraded with `page` / `limit` (or `offset` / `limit`, bounded max `100`, default `20`), `sortBy`, `sortDir`, plus existing filters (`status`, `priority`, `projectId`, `assigneeId`, `search`) and `meta: { count, total, limit, offset, hasMore }`.
  - `GET /api/tasks/summary?projectId=` scoped strictly to projects accessible by the authenticated user.
  - `GET|POST|PUT|PATCH|DELETE /api/tasks/:id` enforcing member `editor`/`owner`/`admin` permissions.
- **Notifications (`/api/notifications`):** `GET /api/notifications?unreadOnly=&limit=`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`.

---

## 5. Socket.IO Real-Time Architecture (Task 2)

### 5.1 Connection & Auth Lifecycle

1. Socket.IO attaches to the same `http.Server` as Express in `server/src/realtime/socketServer.ts` (`cors: { origin: corsOrigins, credentials: true }`, `pingInterval: 25000`, `pingTimeout: 20000`).
2. **Handshake Middleware (`io.use`):** Extracts JWT from `socket.handshake.auth.token`, verifies signature/expiration, queries `users` (`id`, `role`, `isActive`), attaches `socket.data.user`, and rejects invalid/inactive accounts (`UNAUTHORIZED` / `FORBIDDEN`).
3. **Auto-Joined Personal Room:** Verified socket joins `user:${user.id}` and receives `realtime:ready`.
4. **Authorized Project Rooms (`project:${projectId}`):**
   - Client emits `project:join` (`{ projectId }`) with ack callback.
   - Server validates `projectId` (`parsePositiveIntParam`), verifies membership/admin status via `ProjectRepository`/`ProjectMemberRepository`, joins `project:${projectId}`, updates an in-memory presence map (`projectId -> Map<userId, Set<socketId>>`), and broadcasts `presence:updated` to that room.
   - On `project:leave` or `disconnecting`, server cleanly removes the socket from presence maps and broadcasts updated presence counts (never leaving stale users).
   - If a user's project membership is revoked or account is deactivated via REST, the server emits `project:accessRevoked` / `auth:sessionRevoked` to `user:${userId}` and forces `socket.leave(...)` / `socket.disconnect(true)` on affected sockets!

### 5.2 Bidirectional Event Contracts (`@ransora/shared/contracts/realtime.ts`)

| Direction | Event | Payload | Purpose |
|---|---|---|---|
| `C -> S` (ack) | `project:join` / `project:leave` | `{ projectId }` | Subscribe/unsubscribe to project room with membership authorization |
| `C -> S` | `task:editingStart` / `task:editingStop` | `{ projectId, taskId }` | Ephemeral throttled live editing indicator (no DB writes) |
| `C -> S` (ack) | `presence:heartbeat` | `{ projectId }` | Lightweight bidirectional connection health / presence refresh |
| `S -> C` | `realtime:ready` | `{ userId, connectedAt }` | Confirms authenticated socket session |
| `S -> C` | `project:created \| updated \| deleted` | `{ project, actorId, mutationId }` | Live project updates across authorized users/tabs |
| `S -> C` | `project:membersUpdated` | `{ projectId, actorId }` | Syncs member lists & triggers access check |
| `S -> C` | `task:created \| updated \| deleted` | `{ task / taskId, projectId, actorId, mutationId }` | Live task board & summary updates in `project:<id>` |
| `S -> C` | `notification:new` | `{ notification }` | Instant push to `user:<recipientId>` on assignment/status/invite |
| `S -> C` | `presence:updated` | `{ projectId, activeUsers[] }` | Online collaborators currently viewing a project |
| `S -> C` | `task:editing` | `{ projectId, taskId, user, isEditing }` | Shows `"<Name> is editing..."` indicator in detail/modal views |

---

## 6. Dependencies, Security, Performance & Deployment Requirements

### 6.1 Planned New Dependencies

| Workspace | Package | Purpose | Justification |
|---|---|---|---|
| `@ransora/server` | `socket.io` (`^4.8.x`) | WebSocket / real-time server | Task 2 mandatory technology; mature room/ack/handshake middleware |
| `@ransora/server` | `jsonwebtoken` + `@types/jsonwebtoken` | Access JWT sign & verify | Industry-standard stateless access token validation |
| `@ransora/server` | `cookie-parser` + `@types/cookie-parser` | Parse `HttpOnly` refresh cookies | Clean cookie handling on `/api/auth/refresh` & `/logout` |
| `@ransora/server` | `express-rate-limit` | Brute-force & DoS protection | Strict rate limiting on auth routes and write APIs |
| `@ransora/server` | `compression` + `@types/compression` | Gzip/Brotli HTTP responses | Payload size performance optimization |
| `@ransora/server` | `pino` + `pino-http` | Structured JSON request logs | Production observability with automatic header/password redaction |
| `@ransora/server` | Node `node:crypto` (`scrypt`) | Password hashing | Built-in OWASP-compliant KDF with random per-user salts; zero native build dependencies |
| `@ransora/client` | `socket.io-client` (`^4.8.x`) | Browser Socket.IO client | Typed bidirectional WebSocket client |
| `@ransora/client` | `react-router-dom` (`^7.x`) | Declarative SPA routing | Clean separation of Login, Register, Dashboard, Project Detail, Notifications, Profile, Admin |
| Root (devDep) | `concurrently` | Combined `npm run dev` script | Starts server + Vite client smoothly in one command |

*(Explicitly excluded: `graphql`, `apollo-server`, `type-graphql`, `express-graphql`, or any GraphQL client.)*

### 6.2 Security Requirements

- **Credentials & Secrets:** Minimum 32-byte `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` enforced in `env.ts` (startup fails fast in `production` if missing/weak). `.env*` strictly gitignored.
- **Password Policy & Storage:** Minimum 8–128 characters, hashed with per-user salt (`crypto.scrypt` or `bcryptjs` cost >= 12), constant-time comparison (`crypto.timingSafeEqual`), never logged or returned in API/Socket payloads.
- **HTTP & Socket Hardening:** `helmet()`, strict `CORS_ORIGIN` allowlist (`credentials: true`), `express.json({ limit: '100kb' })`, `express-rate-limit` (e.g., 10 req/min on login/register, 120 req/min general API), per-socket event payload validation + throttling, parameterized Prisma queries (SQL injection defense), React JSX escaping (XSS defense), `trust proxy` configurable for reverse proxies.

### 6.3 Performance Optimization Requirements

- **Database:** Built-in PostgreSQL full-text `to_tsvector` + `GIN` index (with explicit separation from `ILIKE` substring matching) + composite `(project_id, status, priority)` and `idx_notifications_recipient_unread` indexes; `SELECT` projection excluding `password_hash`; eliminate redundant `existsById` pre-checks in `taskService.ts`; bounded `limit`/`offset` pagination on `GET /api/tasks` and `GET /api/notifications`.
- **Backend HTTP:** `compression()` middleware; `Cache-Control: no-store` on `/api/auth` and private API responses; hashed Vite static assets with long-lived cache headers in production; single shared `pg.Pool`.
- **Frontend:** Route-level `React.lazy` + `Suspense` code splitting (Auth/Admin/Notifications split from core dashboard bundle); `useMemo` / `useCallback` stability; debounced search (`220ms`) + `AbortController` cancellation; single shared Socket.IO connection; throttled `task:editing` emissions.

### 6.4 Testing Requirements

- **Shared (`node:test`):** Validators for auth (register/login/password/profile), membership roles, pagination bounds, notification contracts, realtime event payload guards, plus all preserved Level 2 contract tests (`done` ↔ `Completed`, UTC dates).
- **Server (`node:test` against `ransora_devtrace_l3_test`):**
  - Auth lifecycle (register, duplicate email `409`, login, invalid credentials `401`, refresh rotation, token reuse revocation, logout, inactive user rejection).
  - RBAC & ownership matrix (`401` unauthenticated, `403` `viewer` mutation, `403` non-member project/task read/write, `owner` vs `editor` permissions, `admin` management).
  - Pagination, `pg_trgm` search behavior, rate limiter `429` behavior, and DB safety snapshot assertions proving `ransora_devtrace_l3` (and Level 2 DBs) are untouched.
  - **Socket.IO Integration Tests (`socket.io-client` against ephemeral `httpServer`):** Unauthenticated handshake rejection, authenticated `realtime:ready`, unauthorized `project:join` denial, cross-client live `task:created`/`updated`/`deleted` broadcasts, user-specific `notification:new` delivery, `task:editing` broadcast, and presence cleanup on disconnect.
- **Client (Vitest + RTL):** Auth forms & protected route redirects, `apiClient` bearer + silent refresh retry on `401`, `useSocket` connection/reconnection & event reconciliation, notification inbox & unread badge, pagination controls, presence indicators, and accessibility (`<dialog>`, keyboard nav, reduced motion).

### 6.5 Deployment Requirements

- **Production Build & Serving (Approved Single-Origin Topology):** `npm run build` compiles `@ransora/shared`, `@ransora/server` (`tsc` + generated Prisma client), and `@ransora/client` (`vite build` → `client/dist`). Express serves `client/dist`, `/api`, and `/socket.io` from a single origin in `NODE_ENV=production` (SPA fallback excluding `/api` and `/socket.io`), while production PostgreSQL runs separately as an external managed database service (`DATABASE_URL`).
- **Containerization & CI:** Multi-stage application `Dockerfile` (Node 22 Alpine, non-root user, healthcheck on `GET /api/health` — decoupled from external production PostgreSQL), optional local `docker-compose.yml` for local production-parity testing, `.dockerignore`, `.github/workflows/ci.yml` (lint, format, typecheck, build, automated test suite with PostgreSQL 17 service), and `docs/DEPLOYMENT.md`.

---

## 7. Phased Implementation Plan

Each phase ends with strict verification (`npm run build && npm run typecheck && npm test`, DB schema/safety checks where applicable) and clean Git commits on Level 3 `main`:

1. **Phase 1 — Monorepo Scaffold, Shared Contracts & DB Isolation Guards:**
   - Initialize workspace `package.json` (`shared`, `server`, `client`), `tsconfig.base.json`, `.env.example`, `client/.env.example`.
   - Build `@ransora/shared` Level 3 contracts (`auth`, `user`, `membership`, `notification`, `pagination`, `realtime`, plus preserved `project`/`task`/`health`/`api` contracts) and pure validators.
   - Implement `env.ts` & `db.ts` with explicit cross-level isolation blocking `ransora_devtrace` / `ransora_devtrace_test`.
2. **Phase 2 — PostgreSQL 17 Schema, Prisma 7 ORM & Migrations (`ransora_devtrace_l3` & `_test`):**
   - Implement SQL migrations `001`–`005` (`users`, `refresh_tokens`, `projects` + `project_members`, `tasks` + `pg_trgm` GIN indexes, `notifications`), transactional `migrate.ts`, `createDatabases.ts`, `preflight.ts`, `verifySchema.ts`, and idempotent dev/test seed data (demo users + owned projects/tasks).
   - Mirror schema in `server/prisma/schema.prisma`, generate Prisma client, and verify `dbSafetyAndMigration` + Prisma repository tests.
3. **Phase 3 — Authentication, RBAC Middleware, Core REST API & Performance Hardening:**
   - Implement auth service (scrypt/bcryptjs, JWT access tokens, rotating DB-backed refresh cookies), auth/RBAC middleware, `User` / `ProjectMember` / `Notification` / paginated `Task` repositories & services, `express-rate-limit`, `compression`, `pino-http`, and `taskService` pre-check removal.
   - Verify full REST + RBAC + pagination integration tests against `ransora_devtrace_l3_test`.
4. **Phase 4 — Socket.IO Real-Time Server & Bidirectional Event Bus:**
   - Attach Socket.IO to `http.Server` in `server.ts`, implement JWT handshake authentication, room authorization (`user:<id>`, `project:<id>`), live presence tracking, throttled `task:editing` events, post-commit domain event emissions from services, and graceful shutdown (`io.close()` → `httpServer.close()` → Prisma → Pool).
   - Verify end-to-end Socket.IO auth, authorization, room isolation, notification push, and disconnect cleanup tests.
5. **Phase 5 — React 19 Client: Routing, Auth Flows, Real-Time UI & Optimization:**
   - Port and extend Level 2 CSS design system, `ModalDialog`, `LoadingOverlay`, and core components.
   - Add `react-router-dom` with `React.lazy` code splitting, `AuthContext` (in-memory JWT + silent refresh + 401 retry), Login/Register/Profile/Admin views, Project Collaborator manager, paginated Task board, `SocketContext` (`socket.io-client` singleton), live presence indicators, real-time notifications inbox, and auto-clearing outage banners.
   - Verify client unit & integration tests via Vitest + React Testing Library.
6. **Phase 6 — Deployment Packaging, CI Pipeline, Live Verification & Submission Prep:**
   - Add `SERVE_CLIENT` production SPA serving, `TRUST_PROXY` support, multi-stage `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, and `docs/` (`ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `REALTIME.md`, `DEPLOYMENT.md`, `SETUP-AND-VERIFICATION.md`).
   - Run full automated suite, live browser responsive/realtime E2E verification (`1440px` to `320px`), capture fresh screenshots, and prepare Codveda Level 3 `submission/` materials.

---

## 8. Key Risks and Mitigation Strategies

| Risk | Impact | Mitigation Strategy |
|---|---|---|
| **Accidental mutation of Level 1/2 workspaces or DBs** | Corrupts submitted internship evidence | Explicit DB blacklist (`ransora_devtrace`, `ransora_devtrace_test`) in `env.ts`/`db.ts`; independent Git repo; strict read-only rule on earlier folders. |
| **Token theft (XSS) or CSRF on auth cookies** | Unauthorized account takeover | Access JWT in memory only (no `localStorage`); `HttpOnly; SameSite=Lax` refresh cookie with rotation + reuse detection; strict `CORS_ORIGIN`; React escaping + `helmet`. |
| **Socket.IO privilege escalation or stale rooms** | Unauthorized user receives live project events | Enforce JWT verification on `io.use`, authorize DB membership before `socket.join('project:<id>')`, and force-leave/disconnect sockets on membership revocation or deactivation. |
| **Echo / race conditions between REST and Socket.IO** | Duplicate list rows or stale overwrites | Carry `mutationId` + `actorId` on socket events, update state deterministically via `id`/`updatedAt`, keep `AbortController` guards on REST fetches, and avoid optimistic drift on critical state. |
| **Extension-free FTS vs. `ILIKE` expectations** | Misleading search benchmarks or host extension errors | Use PostgreSQL built-in `to_tsvector` + `GIN` index (zero extensions needed) and explicitly document/test that `GIN` accelerates `tsquery` FTS, not `ILIKE '%...%'` substring scans. |
| **Native dependency build failures on Windows (`argon2`)** | Blocks `npm install` or CI | Approved use of Node.js built-in `crypto.scrypt` with random per-user salts (zero native build dependencies). |

---

## 9. Approved Architecture Decisions (Review Complete)

All six pre-implementation architecture decisions have been approved:

1. **Project Collaboration & Ownership Scope:** Global roles `admin | member` paired with project roles `owner | editor | viewer`, enforced strictly on the backend.
2. **Project Name Uniqueness:** `UNIQUE (owner_id, LOWER(name))` — different users may own projects with identical names.
3. **Task Assignee Model:** Relational `assignee_id` (`FK -> users(id)`) returning derived `assigneeName` where appropriate, with no second free-text `assignee` source of truth.
4. **Password Hashing Mechanism:** Node.js built-in `crypto.scrypt` with secure random salts and OWASP-appropriate cost parameters; plaintext passwords never stored or returned.
5. **Full-Text Search Index Strategy:** PostgreSQL built-in full-text search (`to_tsvector` / `tsquery`) with a `GIN` index; explicitly documented and tested that this index does not accelerate `ILIKE` substring searches.
6. **Production Deployment Target:** Single-origin deployment where Express serves the React frontend, REST API, and Socket.IO; production PostgreSQL is managed separately from the application container.
