# Ransora DevTrace Level 3 — Deployment & Operations Guide

- **Project:** Ransora DevTrace — Level 3 (Advanced)
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Runtime Model:** Single-Origin Node.js / Express 5 Application Container + External Managed PostgreSQL 17
- **Selected Tasks:** Task 1 (Full-Stack Application) & Task 2 (Socket.IO Real-Time Communication) — _GraphQL is excluded._

---

## 1. System Architecture & Deployment Topology

Ransora DevTrace Level 3 uses a **single-origin production topology**:

- **One Node.js Process (`server/dist/src/server.js`):** Express 5 serves the compiled React SPA (`client/dist`), handles `/api/*` REST JSON endpoints, and shares its underlying `node:http` `Server` with Socket.IO at `/socket.io`.
- **Single-Origin Traffic Flow:** Because the React bundle, REST API, and WebSocket server share one origin behind TLS termination, the browser avoids cross-site cookie friction (`ransora_rt` `HttpOnly; SameSite=Lax; Path=/api/auth` refresh cookies and CSRF Origin checks work directly on the same origin).
- **External Managed PostgreSQL 17:** PostgreSQL always runs externally to the application container. Connections use `pg.Pool` (`max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 15000`) and Prisma 7.10.1 (`@prisma/adapter-pg`).
- **Single-Instance Runtime Scope:** The current Socket.IO server manages `user:<id>` rooms, handshake rate limiters, and event flood limiters in process memory, and refreshes expired-token retention via an in-process scheduler (`server/src/services/tokenCleanupScheduler.ts`, 1-hour interval, 30-day retention, batch size 1000, skipped when PostgreSQL or migrations `001`–`006` are not ready). Horizontal scaling across multiple replicas is not supported without adding an external Socket.IO adapter (e.g., Redis), shared rate-limit storage, sticky sessions, and an external cleanup job.

```text
Internet / Browser (HTTPS / WSS)
        │
        ▼
[ Reverse Proxy / TLS Terminator ]  (Nginx / Caddy / Cloud LB; forwards X-Forwarded-* & Upgrade headers)
        │ HTTP + WebSocket on internal network
        ▼
[ App Container: node server/dist/src/server.js (PORT=5000, non-root `node`) ]
   ├── GET /, /login, /projects/:id, /assets/*  ──▶ Compiled React SPA (`client/dist`, SERVE_CLIENT=true)
   ├── /api/*                                   ──▶ Express 5 REST API (CORS, Helmet, CSRF, JWT, Rate Limits)
   └── /socket.io/*                             ──▶ Socket.IO Server (Origin allowlist + `auth.token` + `user:<id>` rooms)
        │ TCP (+ TLS `sslmode=verify-full` recommended)
        ▼
[ External Managed PostgreSQL 17 ]  (Authoritative SQL migrations 001..006 + schema_migrations)
```

---

## 2. Supported Versions & Runtime Requirements

Verified versions observed in this workspace and CI configuration:

| Component         | Minimum / Supported Version | Verified Locally / Configured In                          |
| ----------------- | --------------------------- | --------------------------------------------------------- |
| **Node.js**       | `>= 22.0.0` (Node `22` LTS) | Verified locally on `v22.23.2`; `node:22-alpine`          |
| **npm**           | `>= 10.0.0`                 | Verified locally on `10.9.8`                              |
| **PostgreSQL**    | PostgreSQL `17`             | Verified locally on `17.12`; `postgres:17-alpine` in CI   |
| **TypeScript**    | `^5.8.2`                    | Root `devDependencies`                                    |
| **Prisma / Pool** | `7.10.1` + `pg` `^8.23.1`   | Keep `pg` on `8.x` for `@prisma/adapter-pg` compatibility |

> **Driver Compatibility Note:** Keep `pg` pinned within `8.x` (`^8.23.1`). Do not upgrade independently to `pg@9` without verified upstream `@prisma/adapter-pg` compatibility.

---

## 3. Local Development Setup

### 3.1 Install Dependencies & Configure Environment

1. From `C:/Users/USER/Downloads/Ransora-DevTrace/Level-3`:

```powershell
npm install
Copy-Item .env.example .env
```

2. Edit `.env` (never commit `.env` to Git):
   - Point `DATABASE_URL` strictly to `ransora_devtrace_l3`.
   - Point `TEST_DATABASE_URL` strictly to `ransora_devtrace_l3_test`.
   - Set distinct random values (`>= 32` characters) for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
   - Keep `CORS_ORIGIN=http://localhost:5173,http://localhost:4173`, `SERVE_CLIENT=false`, `TRUST_PROXY=false`.
   - Optionally set `SEED_DEMO_PASSWORD` (minimum 8 characters) if running `npm run db:seed`.

### 3.2 Initialize PostgreSQL & Run Locally

```powershell
# 1. Inspect PostgreSQL server connectivity (read-only)
npm run db:preflight

# 2. Create missing ransora_devtrace_l3 & ransora_devtrace_l3_test databases
npm run db:create

# 3. Apply authoritative SQL migrations (001..006)
npm run db:migrate
npm run db:migrate:test

# 4. Generate Prisma Client & verify schema state
npm run prisma:generate
npm run db:verify

# 5. Optional: seed local dev demo accounts (never run in production)
npm run db:seed

# 6. Provision sole Super Administrator via SUPER_ADMIN_* env vars in .env
npm run auth:bootstrap-super-admin
```

To run the full-stack application locally in development:

```powershell
# Option A: Build shared + server and run API/Socket.IO on http://127.0.0.1:5000, alongside Vite dev server on :5173
npm run build:server
npm run start --workspace=@ransora/server

# In a second terminal: starts Vite dev server (port 5173) proxying /api and /socket.io (ws: true) to localhost:5000
npm run dev --workspace=@ransora/client
```

Alternatively, during backend TypeScript iteration on Node 22+ from PowerShell, run `npm run build:shared`, `npm run prisma:generate`, and `node server/src/server.ts` sequentially alongside `npm run dev --workspace=@ransora/client` (Bash/POSIX shells may chain them with `&&`, which fails in Windows PowerShell 5.1).

---

## 4. PostgreSQL Setup & Database Isolation Rules

Level 3 enforces strict database isolation guards in [`server/src/config/env.ts`](../server/src/config/env.ts), [`server/src/config/db.ts`](../server/src/config/db.ts), [`server/db/migrate.ts`](../server/db/migrate.ts), and [`server/db/operatorDbSafety.ts`](../server/db/operatorDbSafety.ts):

- **Development DB (`NODE_ENV=development`):** Must be named `ransora_devtrace_l3`.
- **Test DB (`NODE_ENV=test` / `--target=test`):** Must be named `ransora_devtrace_l3_test` and must point to a distinct database target from `DATABASE_URL` (including detecting `localhost` vs `127.0.0.1` aliases).
- **Protected / Forbidden Databases (Rejected in ALL modes, including `production`):**
  - Level 1 & Level 2 databases: `ransora_devtrace`, `ransora_devtrace_test`, `ransora_devtrace_lite`.
  - PostgreSQL system databases: `postgres`, `template0`, `template1`.
- **Production Database Target (`NODE_ENV=production`):**
  - Permits custom managed PostgreSQL database names (for example, `ransora_devtrace_prod`).
  - Rejects any protected database listed above and rejects any database whose name ends in `_test`.
  - Verifies the connected database identity live via `SELECT current_database()` before running migrations or operator commands.

---

## 5. Environment Variable Configuration

All application runtime variables are validated synchronously at startup by `loadServerEnv()` ([`server/src/config/env.ts`](../server/src/config/env.ts)). When `NODE_ENV=production`, `loadServerEnv()` **never** reads a local workspace `.env` file, rejects any `TEST_DATABASE_URL`, and allows DB/operator CLIs to opt out cleanly via `requireAuthSecrets: false` without failing on unrelated web secrets. Never store real secrets in `.env.example`, repository files, Docker images, or logs.

| Variable                                  | Default (Dev)               | Production Requirement                            | Purpose & Validation Rules                                                                                                                                                                                                                                          |
| ----------------------------------------- | --------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                | `development`               | Required: `production`                            | One of `development`, `test`, `production`. Controls `.env` isolation (skipped in prod), DB rules, `SERVE_CLIENT` default, cookie `Secure` flag, `HOST` default, and strict secret/origin checks.                                                                   |
| `HOST`                                    | `127.0.0.1`                 | `0.0.0.0` (in `Dockerfile`)                       | Bind interface. Defaults to `0.0.0.0` when `NODE_ENV=production`, `127.0.0.1` otherwise.                                                                                                                                                                            |
| `PORT`                                    | `5000`                      | Valid integer `1..65535`                          | HTTP + Socket.IO listen port (`EXPOSE 5000` in container; on Render Web Services, let Render inject `PORT` automatically rather than hardcoding it).                                                                                                                |
| `DATABASE_URL`                            | _Required_                  | Required managed PostgreSQL URL                   | Must target a non-forbidden, non-`_test` database. Configure explicit TLS query parameters (`?sslmode=verify-full` where CA-verified e.g. Neon, or `?sslmode=require&uselibpqcompat=true` for self-signed certs). Migrations must use a direct non-pooled endpoint. |
| `TEST_DATABASE_URL`                       | Optional in dev             | **Forbidden when `NODE_ENV=production`**          | Required when `NODE_ENV=test` or `--target=test`. Any value set in `NODE_ENV=production` is rejected with `DatabaseSafetyError`.                                                                                                                                    |
| `JWT_ACCESS_SECRET`                       | _Required on server start_  | Required, distinct, `>= 32` chars                 | HS256 signing key. Placeholder values (e.g., `replace_with_...`, `changeme`) are rejected in production. Ignored by DB/operator CLIs (`requireAuthSecrets: false`).                                                                                                 |
| `JWT_REFRESH_SECRET`                      | _Required on server start_  | Required, distinct, `>= 32` chars                 | HMAC-SHA256 hashing secret for persisted `refresh_tokens.token_hash`. Must differ from `JWT_ACCESS_SECRET`. Ignored by DB/operator CLIs (`requireAuthSecrets: false`).                                                                                              |
| `JWT_ACCESS_EXPIRES_IN`                   | `15m`                       | Short-lived recommended (`<= 86400s`)             | Numeric seconds or `s`/`m`/`h`/`d` format (`<= 1d`).                                                                                                                                                                                                                |
| `JWT_REFRESH_EXPIRES_DAYS`                | `7`                         | Positive integer (`1..90`)                        | Lifetime of opaque refresh tokens and `ransora_rt` cookie `Max-Age`.                                                                                                                                                                                                |
| `CORS_ORIGIN`                             | `http://localhost:5173,...` | **Required non-empty in production web runtime**  | Comma-separated canonical `http(s)://hostname[:port]` origins. Rejects `*`, `null`, trailing slashes/paths, queries, fragments, and embedded credentials; deduplicated.                                                                                             |
| `SERVE_CLIENT`                            | `false` (`true` in prod)    | Recommended `true`                                | Enables serving compiled `client/dist` static files and SPA history fallback from Express.                                                                                                                                                                          |
| `TRUST_PROXY`                             | `false`                     | `true` behind reverse proxy                       | Enables trusted-proxy client IP lookup across Express (`req.ip`), rate limiters, Pino access logging, and Socket.IO handshake limiting.                                                                                                                             |
| `TRUST_PROXY_HOPS`                        | `1`                         | `1` (verify behind multi-hop cloud proxies)       | Integer `1..5` passed as `app.set('trust proxy', N)` and matching `extractHandshakeClientIp` when `TRUST_PROXY=true`. Verify live Render `X-Forwarded-For` hops before raising above `1`.                                                                           |
| `LOG_LEVEL`                               | `info` (`silent` in test)   | Recommended `info` or `warn`                      | Pino JSON logger level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`).                                                                                                                                                                              |
| `SEED_DEMO_PASSWORD`                      | _Unset_                     | **Never set in production**                       | Used only by `npm run db:seed` (`server/db/seeds/seedInitialData.ts`, refuses production).                                                                                                                                                                          |
| `SUPER_ADMIN_NAME` / `EMAIL` / `PASSWORD` | _Unset_                     | Operator-session only (not persistent web env)    | Used only by `auth:bootstrap-super-admin` and `auth:recover-super-admin --mode=replace`.                                                                                                                                                                            |
| `SUPER_ADMIN_RECOVERY_PASSWORD`           | _Unset_                     | Operator-session only (not persistent web env)    | Used only by `auth:recover-super-admin --mode=rotate`.                                                                                                                                                                                                              |
| `OPERATOR_REASON`                         | _Unset_                     | Required (`>= 8` chars) in prod mutating recovery | Recorded in Pino operational audit metadata for `--mode=rotate` / `--mode=replace` when `NODE_ENV=production`.                                                                                                                                                      |

---

## 6. Operational Separation: Startup vs. Migrations vs. Admin Governance

Application runtime, schema migration, and root administrator management are strictly decoupled so container restarts never trigger unexpected schema mutations or accidental privilege escalation.

### 6.1 Normal Application Startup

- **Workspace:** `npm run start --workspace=@ransora/server` (`node server/dist/src/server.js`)
- **Container:** Default `CMD ["node", "server/dist/src/server.js"]`
- **Startup sequence (`server/src/server.ts`):**
  1. Synchronously validates all environment variables (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CORS_ORIGIN` in production, `DATABASE_URL`) and rejects any `TEST_DATABASE_URL` when `NODE_ENV=production`.
  2. Verifies compiled `client/dist/index.html` exists when `SERVE_CLIENT=true`.
  3. Binds Express 5 + Socket.IO on the same `http.Server` and starts the in-process expired refresh-token cleanup scheduler (which skips sweeps automatically if PostgreSQL or required migrations `001`–`006` are not ready).
  4. Executes a bounded background startup PostgreSQL warmup probe (`10_000 ms` default probe timeout, up to 2 attempts separated by `1_000 ms`). Temporary DB wake latency (such as Neon Free scale-to-zero) or missing migrations **never crash the web process**: `/api/health/live` immediately serves `200 OK` while `/api/health/ready` returns `503 Service Unavailable` until PostgreSQL connects and migrations `001`–`006` are verified.
  5. Registers idempotent `SIGINT` / `SIGTERM` graceful shutdown (`10s` default drain timeout cancelling any pending warmup retry wait and aborting any active startup DB probe via `AbortController` -> draining cleanup scheduler -> closing Socket.IO -> closing HTTP server -> waiting briefly within bounded grace for probe settlement -> closing Prisma/`pg.Pool`).
- **Never executes SQL migrations on boot.**

### 6.2 Database Migration Operations (SQL-First Authoritative)

Authoritative DDL lives exclusively in `server/db/migrations/001_create_users.sql` through `006_add_super_admin_role.sql` (defining 7 tables, 44 constraints, 2 deferrable triggers on project ownership, `uq_users_single_super_admin`, `uq_projects_owner_name_lower`, and the `idx_tasks_fts_gin` GIN full-text index).

**Workspace commands:**

```powershell
# Apply pending migrations (001..006) to configured DATABASE_URL
npm run db:migrate

# Apply pending migrations to configured TEST_DATABASE_URL (rejected when NODE_ENV=production)
npm run db:migrate:test

# Verify live schema tables, constraints, triggers, and indexes
# (inspects both dev & test in non-prod; inspects only DATABASE_URL when NODE_ENV=production)
npm run db:verify
```

**Compiled production container / runtime command:**

```bash
node server/dist/db/migrate.js
```

**How the migration runner (`server/db/migrate.ts`) operates safely:**

1. Resolves and validates the migration pool's **effective driver configuration** (`pg@8.23.1` `resolveEffectivePgPoolParameters()` across `connectionString`, `host`, `port`, `database`, `options`, and ambient `PGHOST`/`PGPORT`/`PGDATABASE`/`PGUSER`/`PGOPTIONS` fallbacks) plus `connectionUrl`/`connectionHost` consistency fail-closed via `assertSafeMigrationConnectionUrl()`, `assertSafeMigrationDatabaseName()`, `assertSafeMigrationOptionsValue()`, `assertSafeMigrationProcessOptions()`, and `assertSafeMigrationConnectionHost()` **both before reading migration SQL files and immediately again before calling `pool.connect()`** (blocking TOCTOU drift across async file I/O, rejecting unconfigured pools, custom `pg.Pool` `Client` overrides, pre-warmed `pg.Pool` instances in production, omitted explicit database identity in production, missing/ambiguous/percent-encoded/multi-host targets, `?host=`/`?hostaddr=`/`?port=` query overrides, endpoint-routing `-pooler` options, ambient `PGPORT`/`PGDATABASE`/`PGUSER` fallbacks to protected or mismatched targets, and known Neon `-pooler` endpoints). Once `pool.connect()` returns a real `pg.Client`, `runMigrations()` also re-validates the acquired client's actual `connectionParameters` before executing any SQL query.
2. Connects a single dedicated PostgreSQL client and checks `SELECT current_database()`.
3. Rejects protected DBs, `_test` DBs in production, and `--target=test` in production. Allows omitted `JWT_*` / `CORS_ORIGIN` so pre-deployment migration jobs do not need web runtime secrets (`requireAuthSecrets: false`, `requireCorsOrigins: false`).
4. Acquires session-level advisory lock `pg_advisory_lock(84729303)` on that same client connection (`lockAcquired = true` immediately upon lock acquisition so `finally` always cleans up an acquired lock) and performs a secondary defense-in-depth `pg_locks` (`pid = pg_backend_pid()`, `lock_held === true`) visibility check. Note: `pg_locks` alone is heuristic on idle PgBouncer transaction poolers, so using a direct non-`-pooler` connection remains mandatory.
5. Safely creates `schema_migrations` (`IF NOT EXISTS`).
6. Verifies normalized SHA-256 checksums (`\r\n` -> `\n`) of all historical applied migrations before running anything pending; aborts cleanly on checksum mismatch or missing migration file.
7. Runs each pending `.sql` file plus its `INSERT INTO schema_migrations` inside an explicit `BEGIN ... COMMIT` transaction (rolling back cleanly on error).
8. Releases `pg_advisory_unlock(84729303)` (only when `lockAcquired` is `true`) and releases the client in `finally`.

> **Fresh Checkout Prerequisite:** When running workspace scripts (`npm run db:migrate`, `npm run db:verify`, `npm run auth:bootstrap-super-admin`, `npm run auth:recover-super-admin`) directly with Node from a fresh clone, run `npm ci`, `npm run build:shared`, and `npm run prisma:generate` first so `@ransora/shared` (`shared/dist`) and Prisma Client (`server/src/generated/prisma`) exist (`&&` is Bash syntax — see Section 10 for Windows PowerShell 5.1 commands). Alternatively, execute the compiled `node server/dist/db/*.js` artifacts inside a built workspace or container image.

> **Prohibited Prisma Migration Commands:** Never run `prisma db push`, `prisma migrate dev`, `prisma migrate reset`, or `prisma migrate deploy`. Prisma (`server/prisma/schema.prisma`) is used strictly for typed query generation (`prisma generate` / `prisma validate`), never for schema migration authoring or execution.

### 6.3 Super Administrator Bootstrap & Recovery Operations

Per [`ADR-001`](ADR-001-ADMINISTRATOR-GOVERNANCE.md):

- PostgreSQL guarantees **at most one `super_admin` user** (`uq_users_single_super_admin`).
- Public registration (`POST /api/auth/register`) always assigns `role = 'member'` and rejects tampered `role` payloads.
- Global roles (`super_admin`, `admin`, `member`) **never implicitly grant project membership or ownership**; project permissions remain strictly scoped to `project_members` (`owner`, `editor`, `viewer`).
- **Only the sole `super_admin`** may appoint or revoke additional `admin` accounts (`PATCH /api/admin/users/:userId/role`) or view the governance directory (`GET /api/admin/users`). Ordinary `admin` users can toggle `member` active status (`PATCH /api/admin/users/:userId/status`) while being blocked from mutating themselves, peer `admin` accounts, or the `super_admin`.

**Out-of-Band Operator CLIs (`NODE_ENV=test` forbidden; CLI password flags forbidden):**

> **Environment Note:** Normal production application startup (`node server/dist/src/server.js`) strictly requires `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `CORS_ORIGIN`. Explicitly configured operator CLIs (`migrate.js`, `bootstrapSuperAdmin.js`, and `recoverSuperAdmin.js`) opt out of web-only JWT and `CORS_ORIGIN` checks (`requireAuthSecrets: false`, `requireCorsOrigins: false`) and require only `NODE_ENV=production`, a valid managed `DATABASE_URL`, and their own operation-specific environment variables (`SUPER_ADMIN_*`, `SUPER_ADMIN_RECOVERY_PASSWORD`, and `OPERATOR_REASON`), while enforcing all database identity, protected-DB, uniqueness, scrypt hashing, and confirmation safeguards.

1. **Initial Bootstrap (one-time provisioning; fails safely if any `super_admin` already exists):**

```bash
# Development workspace
npm run auth:bootstrap-super-admin

# Compiled runtime (production container / server)
node server/dist/db/bootstrapSuperAdmin.js
```

Requires `SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL`, and `SUPER_ADMIN_PASSWORD` in environment variables. Passwords are hashed using Node.js `crypto.scrypt` (`$16384$8$1$...`) and never logged.

2. **Inspection & Controlled Recovery (`server/db/recoverSuperAdmin.ts`):**

```bash
# Read-only inspection (default safe mode; zero mutations)
node server/dist/db/recoverSuperAdmin.js --mode=inspect

# Password rotation + revoke all existing sessions (add --reactivate if locked/disabled)
# Requires env: SUPER_ADMIN_RECOVERY_PASSWORD, and in production: OPERATOR_REASON (>=8 chars)
node server/dist/db/recoverSuperAdmin.js \
  --mode=rotate \
  --confirm=ROTATE_SUPER_ADMIN \
  --confirm-production \
  --reactivate

# Controlled atomic replacement of an unusable Super Admin account
# Requires env: SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD, and OPERATOR_REASON
node server/dist/db/recoverSuperAdmin.js \
  --mode=replace \
  --confirm=REPLACE_SUPER_ADMIN \
  --confirm-production \
  --outgoing-email=old-superadmin@example.com \
  --demote-to=member
```

If container access is completely unavailable, [`ADR-001`](ADR-001-ADMINISTRATOR-GOVERNANCE.md) §3.2 documents the fallback transactional `psql` maintenance procedure (generate an offline `crypto.scrypt` digest, revoke active `refresh_tokens`, update/demote and verify `COUNT(*) = 1` inside `BEGIN ... COMMIT`, and archive incident records out-of-band).

---

## 7. Production Frontend Serving & SPA History Fallback

When `SERVE_CLIENT=true` ([`server/src/app.ts`](../server/src/app.ts)):

1. **Entry Verification:** Resolves `client/dist/index.html` using [`resolveWorkspaceRoot()`](../server/src/config/env.ts) (anchored on `tsconfig.base.json`) and throws `EnvConfigurationError` at startup if missing.
2. **Route Precedence & Boundaries:**
   - `/api/*` routes execute first (`Cache-Control: no-store`), followed immediately by `app.use('/api', notFoundHandler)` so unknown `/api/*` URLs always return JSON `404` (`code: 'NOT_FOUND'`), never SPA HTML.
   - `/socket.io` and `/socket.io/*` pass through untouched to the attached Engine.IO / Socket.IO server.
3. **Static Caching & Security:**
   - Static middleware uses `index: false`, `dotfiles: 'ignore'`, and `fallthrough: true`.
   - Hashed asset files under `/assets/*` receive `Cache-Control: public, max-age=31536000, immutable`.
   - `.html` responses receive `Cache-Control: no-cache` so clients immediately pick up updated Vite manifest chunks on deploy.
4. **SPA History Fallback:**
   - Responds with `index.html` (`Cache-Control: no-cache`) only on `GET` and `HEAD` requests outside `/api`, `/api/*`, `/socket.io`, `/socket.io/*`, `/assets`, `/assets/*`, and dot-prefixed segments (`/(^|\/)\./`), ensuring SPA client routes (`/`, `/login`, `/register`, `/projects`, `/projects/:id`, `/tasks`, `/notifications`, `/profile`, `/admin`) reload cleanly while missing assets or probing requests (`/.env`, `/assets/missing.js`) return `404`.

---

## 8. API & Socket.IO Deployment Considerations

- **Shared HTTP Listener:** Socket.IO (`socket.io` `4.8.4`) attaches to the exact `http.Server` serving Express (`path: /socket.io`, `allowEIO3: false`, transports `['websocket', 'polling']`).
- **Authentication & Rooms:**
  - Client sends the short-lived HS256 access token in `socket.handshake.auth.token`; query-string tokens (`?token=...`, etc.) are rejected (`TOKEN_INVALID`).
  - `validateSocketHandshakeOrigin` enforces exact `Origin` matching on Engine.IO `allowRequest` before upgrade.
  - Sockets join only server-derived `user:<authenticated-user-id>` rooms; client room join/subscribe commands are denied (`FORBIDDEN`).
- **Delivery Guarantee:** Persistent notifications commit inside PostgreSQL first and push post-commit via Socket.IO; rolled-back transactions emit zero events. Disconnected or reconnecting clients recover unread/full state cleanly via `/api/notifications`.
- **Scaling Note:** Because Socket.IO state, connection rate limits (`40` per `60s` per IP), event flood limits (`25` per `5s` per socket), and HTTP rate limiters live in process memory without Redis, run a **single application container instance** until a distributed adapter (e.g., Redis Streams/PubSub) and shared store are introduced.

---

## 9. Docker Multi-Stage Build & Run Instructions

### 9.1 Image Design (`Dockerfile` & `.dockerignore`)

- **`.dockerignore`** excludes `.git`, `.github`, `.env*` (keeping `.env.example`), `node_modules`, `**/dist`, `**/*.tsbuildinfo`, `server/src/generated`, `tests`, `coverage`, `docs`, `submission`, logs, `Dockerfile`, and `.dockerignore`.
- **Stage 1 (`builder`, `node:22-alpine`):** Installs lockfile-pinned dev + prod workspace dependencies (`npm ci`), generates Prisma Client (`npm run prisma:generate`), builds `@ransora/shared`, `@ransora/server`, and `@ransora/client` (`npm run build`), and deletes all emitted `*.map` source map files from `shared/dist`, `server/dist`, and `client/dist`.
- **Stage 2 (`runtime`, `node:22-alpine`):**
  - Sets `NODE_ENV=production`, `PORT=5000`, `HOST=0.0.0.0`, `SERVE_CLIENT=true`.
  - Runs `npm ci --omit=dev --ignore-scripts && npm cache clean --force` (excludes `vitest`, `eslint`, `typescript`, `vite`, `@types/*`, `prisma` CLI).
  - Copies `tsconfig.base.json`, `shared/dist`, `server/dist`, runtime `server/db/migrations`, and `client/dist` (`server/src`, `tests`, and `.env` are absent).
  - Switches to unprivileged `USER node`, sets `EXPOSE 5000`, `STOPSIGNAL SIGTERM`, an internal Node `fetch` `HEALTHCHECK` polling `http://127.0.0.1:${PORT:-5000}/api/health/ready` (`interval=30s`, `timeout=8s`, `start-period=20s`, `retries=3`), and `CMD ["node", "server/dist/src/server.js"]`.

### 9.2 Memory Profile & Render Free (512 MB RAM) Assessment

- **Runtime footprint (local measurement on compiled `server/dist`):**
  - Initial process startup: `62.8 MB` RSS (`19.6 MB` V8 `heapUsed`, `32.4 MB` `heapTotal`).
  - After Express + static SPA + Socket.IO initialization and local HTTP requests: `72.8 MB` RSS (`17.1 MB` `heapUsed`, `35.0 MB` `heapTotal`).
  - After 4 concurrent `hashPassword` (`crypto.scrypt`, `N=16384`, `r=8`, `p=1`) calls matching default `UV_THREADPOOL_SIZE=4` (~64 MiB transient native OpenSSL scratch allocation outside the V8 heap): `67.3 MB` post-burst RSS (`17.2 MB` `heapUsed`).
- **No forced `--max-old-space-size` override:** On 512 MB Linux containers, Node 22 automatically caps V8's heap dynamically (~256 MB) relative to cgroup RAM limits. Hardcoding `--max-old-space-size=320` or `384` in `Dockerfile` would _raise_ the heap ceiling above cgroup defaults and squeeze headroom for concurrent `scrypt` native memory + OpenSSL TLS + `pg.Pool` (`max: 10`), so `Dockerfile` leaves Node's container-aware heap sizing untouched.
- **Unresolved / free-tier risks:** Express HTTP rate limiters now use `BoundedMemoryRateLimitStore` (`10,000`-key cap per limiter, matching `socketRateLimiter` with lazy expired-entry pruning and oldest/LRU eviction), so memory stays bounded on a single container. However, per-limiter state remains process-local (single instance only), and no live 512 MB Render container RSS benchmark has run yet.

### 9.3 Build & Run Commands (Using External Environment File)

> **Docker Verification Status:** `Dockerfile` and `.dockerignore` passed hosted GitHub Actions `docker-build` verification on the baseline central monorepo commit (`6cf46cb` / `7891ef1` in `https://github.com/nwokomaransom233/Ransora-DevTrace`), **while local Docker commands on this Windows workstation were blocked because the Docker Desktop Linux engine daemon was unavailable**, and hosted Docker verification for the uncommitted Phase 7.5A–7.5N changes remains pending until committed and pushed. Run and validate these Bash/Linux container commands once a Docker daemon is active:

```bash
# 1. Build production image locally
docker build --file Dockerfile --tag ransora-devtrace-l3:local .

# 2. Verify non-root runtime user and absence of dev artifacts/source maps
docker image inspect ransora-devtrace-l3:local --format '{{.Config.User}}'
docker run --rm --entrypoint sh ransora-devtrace-l3:local -c 'id -u && test ! -e server/src && test ! -e .env && test -z "$(find shared/dist server/dist client/dist -name "*.map")"'

# 3. Pre-start operator step: apply SQL migrations against external PostgreSQL 17
docker run --rm \
  -e NODE_ENV=production \
  -e DATABASE_URL="postgresql://<db_user>:<url_encoded_password>@<db_host>:5432/<managed_db_name>?sslmode=verify-full" \
  ransora-devtrace-l3:local \
  node server/dist/db/migrate.js

# 4. Initial operator step (first deploy only): provision sole Super Administrator
# Web-only JWT secrets and CORS_ORIGIN are not required for operator bootstrap
docker run --rm \
  -e NODE_ENV=production \
  -e DATABASE_URL="postgresql://<db_user>:<url_encoded_password>@<db_host>:5432/<managed_db_name>?sslmode=verify-full" \
  -e SUPER_ADMIN_NAME="Platform Super Admin" \
  -e SUPER_ADMIN_EMAIL="superadmin@example.com" \
  -e SUPER_ADMIN_PASSWORD="<strong-operator-password>" \
  ransora-devtrace-l3:local \
  node server/dist/db/bootstrapSuperAdmin.js

# 5. Start the long-running web/API/Socket.IO application container
docker run -d \
  --name ransora-devtrace-l3-app \
  --restart unless-stopped \
  -p 5000:5000 \
  --env-file /path/to/prod-app.env \
  ransora-devtrace-l3:local
```

When connecting from a Docker container on Linux/Windows to a PostgreSQL service on the host machine during local container testing, use `host.docker.internal` (Linux requires `--add-host=host.docker.internal:host-gateway`) rather than `localhost` inside `DATABASE_URL`. In real managed cloud deployments, PostgreSQL runs on its own managed endpoint.

---

## 10. External Managed PostgreSQL Configuration (Including Neon Direct vs. Pooled Endpoints)

- **Runtime URL vs. Migration/Operator URL (Neon & PgBouncer):**
  - **Application runtime (`server/dist/src/server.js`):** May use Neon's **pooled** (`-pooler`) endpoint for standard Prisma / `pg.Pool` queries (`max: 10`), or Neon's direct endpoint on low-concurrency single-instance free deployments. `loadServerEnv()` intentionally permits `-pooler` endpoints for normal web traffic.
  - **Authoritative migrations (`db:migrate`) and operator CLIs (`db:verify`, `auth:bootstrap-super-admin`, `auth:recover-super-admin`):** **Must use a direct, non-pooled connection string** (on Neon, toggle Connection Pooling _off_ in the Connect modal to obtain the endpoint without `-pooler`). `server/db/migrate.ts` acquires session-level `pg_advisory_lock(84729303)` and holds it across schema checksum checks and DDL transactions; transaction-mode poolers (such as Neon `-pooler` / PgBouncer transaction mode) can reassign or drop backend sessions between statements, silently breaking session advisory locks. To enforce this fail-closed against `pg-connection-string` parser differentials, `pg@8.23.1` ambient environment fallbacks, mutable pool/env TOCTOU races, pre-warmed pools, and custom `Client` implementations, `migrate.ts` enforces the Phase 7.5N contract: rejecting custom `pg.Pool` `Client` overrides, rejecting pre-warmed `pg.Pool` instances in production, requiring explicit intended database identity (`connectionString`, `pool.options.database`, `connectionUrl`, or `expectedDatabaseName`) in production so `PGUSER`/OS-user fallbacks cannot implicitly pick a target, re-validating `resolveEffectivePgPoolParameters()` both before reading migration SQL files and immediately before `pool.connect()`, verifying acquired `pg.Client` `connectionParameters` prior to executing any SQL query, and running a secondary defense-in-depth `pg_locks` check (`lock_held === true`) after acquiring `pg_advisory_lock`. Note that `pg_locks` alone is heuristic on idle PgBouncer instances (two consecutive statements can reach the same idle backend), so using a direct non-`-pooler` connection URL remains mandatory.
- **Network & TLS (`pg@8.23.1` / `pg-connection-string@2.14.1`):** Keep PostgreSQL TLS enabled and restrict access where supported. Because [`server/src/config/db.ts`](../server/src/config/db.ts) passes `DATABASE_URL` directly to `pg.Pool`, understand `pg-connection-string@2.14.1` SSL mode behavior:
  - Where a provider presents a CA-verifiable certificate chain (such as **Neon**, or a custom CA passed via `sslrootcert`), prefer `?sslmode=verify-full`.
  - Without `uselibpqcompat=true`, `pg-connection-string@2.14.1` treats bare `?sslmode=require` with strict certificate verification semantics—which fails against managed providers using self-signed certificates (such as Render PostgreSQL, where `DEPTH_ZERO_SELF_SIGNED_CERT` occurs unless using Render's internal network or libpq-compatible encryption).
  - For Render PostgreSQL external/TLS connections without a provider root CA, use `?sslmode=require&uselibpqcompat=true` (encrypts transport without modifying driver code or disabling TLS globally).
  - **Important verification disclosure:** Live cloud Neon TLS connectivity (including Neon's optional `&channel_binding=require` parameter) and live Render PostgreSQL connections have **not** yet been tested against provisioned cloud instances.
- **Schema `search_path` Limitation:** Readiness checks resolve required tables on the connection's active `current_schema()` (`public` by default on PostgreSQL, Render, and Neon). Custom non-`public` schemas are only supported if the PostgreSQL role/connection URL configures `search_path` explicitly to match where migrations were applied.
- **Database Naming:** Use a dedicated application database (e.g., `neondb` or `ransora_devtrace_prod`). Avoid reserved names (`postgres`, `template0`, `template1`, `ransora_devtrace`, `ransora_devtrace_test`, `ransora_devtrace_lite`) and never end production database names with `_test`.
- **Least-Privilege Roles:** Separate the migration/DDL role (used only during CI/CD or operator release migration jobs) from the normal runtime application database role if required by your organization's security baseline (ensure the runtime role holds `SELECT`, `INSERT`, `UPDATE`, `DELETE` and sequence `USAGE` on all 7 tables).

### Zero-Budget Deployment Runbook (Render Free + Neon Free PostgreSQL 17)

Render Free Web Services provide `512 MB` RAM, spin down after `15 minutes` of inactivity (disrupting idle WebSocket connections until reconnect), have **no Pre-Deploy Commands or SSH shell**, and Render Free PostgreSQL databases expire after `30 days` (plus 14-day grace deletion) with no automated backups. Render Free remains the planned application host and Neon Free remains the planned PostgreSQL provider (₦0 / $0 budget); **neither live service has been provisioned or verified yet**, and live TLS, proxy-hop, and deployment checks remain pending.

1. **Provision Neon Free PostgreSQL 17** in the same cloud region as your planned Render Free Web Service (minimizing RTT; note `5 minute` scale-to-zero sleep incurs ~300–500 ms+ wake latency).
2. **Run initial DB setup out-of-band from a local operator terminal** using `NODE_ENV=production` and Neon's **direct (non-`-pooler`)** TLS `DATABASE_URL` (`?sslmode=verify-full`). Local `.env` files are ignored in production mode, and `TEST_DATABASE_URL` must be unset.
   - **Windows PowerShell 5.1 Warning:** Do **not** run Unix-only syntax (`NODE_ENV=production cmd`, `cmd1 && cmd2`, trailing `\` line continuations, `export`, or `unset`) in Windows PowerShell 5.1 — PowerShell 5.1 rejects `&&`, inline env prefixes, and backslash continuations. Use the verified PowerShell 5.1 script below (never pass secrets on CLI flags and never print secret values):

```powershell
# Run from: C:\Users\USER\Downloads\Ransora-DevTrace\Level-3
Set-Location 'C:\Users\USER\Downloads\Ransora-DevTrace\Level-3'

# 1. Install dependencies & build workspace prerequisites (`build:server` only needed if running compiled dist/*.js)
npm ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
npm run build:shared
if ($LASTEXITCODE -ne 0) { throw 'build:shared failed' }
npm run prisma:generate
if ($LASTEXITCODE -ne 0) { throw 'prisma:generate failed' }

# 2. Read Neon DIRECT (non-pooler) URL securely without echoing to terminal or history
$secDbUrl = Read-Host -Prompt 'Paste Neon DIRECT DATABASE_URL (?sslmode=verify-full)' -AsSecureString
$bstrDbUrl = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secDbUrl)

try {
  $env:NODE_ENV = 'production'
  Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
  $env:DATABASE_URL = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstrDbUrl)

  # 3. Apply SQL-first migrations (001..006), verify schema, and bootstrap sole Super Admin
  npm run db:migrate
  if ($LASTEXITCODE -ne 0) { throw 'db:migrate failed' }

  npm run db:verify
  if ($LASTEXITCODE -ne 0) { throw 'db:verify failed' }

  $env:SUPER_ADMIN_NAME = Read-Host -Prompt 'Super Admin Display Name'
  $env:SUPER_ADMIN_EMAIL = Read-Host -Prompt 'Super Admin Email'
  $secAdminPw = Read-Host -Prompt 'Super Admin Password' -AsSecureString
  $bstrAdminPw = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secAdminPw)
  try {
    $env:SUPER_ADMIN_PASSWORD = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstrAdminPw)
    npm run auth:bootstrap-super-admin
    if ($LASTEXITCODE -ne 0) { throw 'auth:bootstrap-super-admin failed' }
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstrAdminPw)
    Remove-Item Env:SUPER_ADMIN_PASSWORD, Env:SUPER_ADMIN_NAME, Env:SUPER_ADMIN_EMAIL -ErrorAction SilentlyContinue
  }
} finally {
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstrDbUrl)
  Remove-Item Env:DATABASE_URL, Env:NODE_ENV -ErrorAction SilentlyContinue
}
```

- **Bash equivalent (Linux / macOS / Git Bash):** Ensure `unset TEST_DATABASE_URL`, export `NODE_ENV=production` and Neon's direct `DATABASE_URL` via prompt (`read -r -s`), run `npm ci && npm run build:shared && npm run prisma:generate`, then run `npm run db:migrate && npm run db:verify && npm run auth:bootstrap-super-admin` (clear sensitive env vars after completion).

3. **Create the Render Free Docker Web Service** (`Root Directory: Level-3`, `Health Check Path: /api/health/ready` or `/api/health/live` during cold starts, let Render inject `PORT` automatically without hardcoding it, `HOST=0.0.0.0`, `SERVE_CLIENT=true`, `TRUST_PROXY=true`, `TRUST_PROXY_HOPS=1`, `CORS_ORIGIN=https://<your-service>.onrender.com`, strong `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`, and Neon `DATABASE_URL` with `?sslmode=verify-full`; never set `SUPER_ADMIN_*` or `TEST_DATABASE_URL` on the web service).

---

## 11. Health & Readiness Endpoints

All three endpoints are unauthenticated and explicitly exempt from `apiRateLimiter` ([`docs/API.md`](API.md)):

| Endpoint                | Behavior                                                                                                                                                 | Success Response                                                            | Failure Response                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET /api/health/live`  | Process liveness only (does not query PostgreSQL; stays `200 OK` even during degraded startup or DB sleep)                                               | `200 OK` `{ status: 'ok', check: 'liveness', ... }`                         | Non-2xx if event loop unresponsive                                                               |
| `GET /api/health/ready` | Bounded (`5000ms` timeout) read-only PostgreSQL connectivity + active-schema 7-table check + verified migrations `001`–`006` (also Docker `HEALTHCHECK`) | `200 OK` `{ status: 'ok', check: 'readiness', database: 'connected', ... }` | `503 Service Unavailable` `{ success: false, error: { code: 'DATABASE_UNAVAILABLE', message } }` |
| `GET /api/health`       | Alias of readiness check                                                                                                                                 | `200 OK`                                                                    | `503 Service Unavailable`                                                                        |

Neither endpoint exposes database names, connection URLs, hostnames, missing migration names, driver error codes, or environment names.

---

## 12. Reverse Proxy, HTTPS, `TRUST_PROXY`, `TRUST_PROXY_HOPS`, and `CORS_ORIGIN` Considerations

- **HTTPS Termination & HSTS / Cookies:** Serve external clients exclusively over HTTPS (`https://your-domain.example`). In `NODE_ENV=production`, the backend sets `Secure` on the `HttpOnly; SameSite=Lax; Path=/api/auth` `ransora_rt` refresh cookie—browser cookie storage and refresh rotation **will fail over plain HTTP** if `NODE_ENV=production`.
- **Proxy Headers & Hop Count (`TRUST_PROXY=true`, `TRUST_PROXY_HOPS`):** When Nginx, Caddy, Traefik, or a cloud load balancer terminates TLS and proxies to the container:
  - Forward `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto`.
  - Forward WebSocket upgrade headers (`Upgrade: $http_upgrade`, `Connection: "upgrade"`) on `/socket.io/`.
  - Set `TRUST_PROXY=true` so Express configures `app.set('trust proxy', env.trustProxyHops)` (`1` by default, configurable `1..5` via `TRUST_PROXY_HOPS`). `express-rate-limit`, Pino request logs (`req.raw.ip`), audit logs, and Socket.IO's `extractHandshakeClientIp` all apply this exact `N`-hop right-to-left formula without trusting arbitrary spoofed leftmost entries. Never enable `TRUST_PROXY=true` when Node is directly exposed without a sanitizing proxy.
  - **Render Proxy Verification Requirement:** Incoming Render requests pass through Cloudflare and Render's load balancer, which often appends multiple addresses to `X-Forwarded-For` alongside `True-Client-IP` / `CF-Connecting-IP`. Because the exact hop count observed inside a live deployed Render container cannot be verified locally before deployment, `TRUST_PROXY_HOPS` safely remains at default `1` until verified on a real deployed Render instance (setting it blindly to `2` without verification is unsafe if fewer proxies append entries).
- **`CORS_ORIGIN` & `Origin` Alignment:** Configure `CORS_ORIGIN` to the exact browser origin (no trailing slash, path, wildcard, or credentials—for example, `https://devtrace.example.com`). Both REST CSRF Origin checks and Socket.IO `allowRequest` validate against this allowlist.
- **Helmet CSP (`helmet@9`):** Express enables Helmet's default CSP (`default-src 'self'`, `upgrade-insecure-requests`), which matches same-origin assets (`/assets/*`), `/api/*`, and `/socket.io/*` (`'self'`). Do not weaken CSP unless adding external asset CDNs.

---

## 13. Backup, Retention & Audit Log Considerations

- **Database Backups:** Enable automated daily snapshots and Point-in-Time Recovery (PITR) on managed PostgreSQL, plus mandatory pre-migration snapshots (`pg_dump --format=custom --no-owner` or provider snapshot) before deploying new `server/db/migrations/*.sql` changes.
- **Refresh-Token Cleanup:** `server/src/server.ts` runs [`createTokenCleanupScheduler`](../server/src/services/tokenCleanupScheduler.ts) in-process (`1h` interval, removes expired/revoked tokens beyond `30` days in batches of `1000` only for quiescent families so active replay-detection chains stay intact).
- **Audit Log Shipping Limitation:** `auditLogger` emits structured JSON audit events (`admin.*`, `operator.super_admin.*`) with secret/token/cookie redaction via Pino to standard output. Because stdout container logs alone are **not immutable or cryptographically tamper-proof**, ship container logs to external append-only / WORM storage and archive out-of-band operator execution transcripts (including manual `psql` recovery steps) alongside incident tickets.

---

## 14. Troubleshooting, Operational Limitations & Current Verification Status

### 14.1 Common Failure Modes

- **Startup fails with `EnvConfigurationError: CORS_ORIGIN must configure one or more canonical HTTP/HTTPS origins in production.`:** Ensure `CORS_ORIGIN` is set without trailing `/` (e.g., `https://app.example.com`, not `https://app.example.com/`).
- **Startup fails with `EnvConfigurationError: SERVE_CLIENT is enabled but compiled frontend entry point was not found`:** Ensure `@ransora/client` was built (`client/dist/index.html` exists) or set `SERVE_CLIENT=false` when serving only API/Socket.IO.
- **Migration aborts with `DatabaseSafetyError`:** Confirm `NODE_ENV=production` is set for custom managed DB names, verify the database name does not end in `_test` and is not a protected Level 1/2/system DB, and never run `--target=test` in production.
- **Migration aborts with `MigrationIntegrityError`:** A historical migration file in `server/db/migrations/` was modified or removed after being applied. Historical migrations are immutable; add a new forward `00N_*.sql` migration instead of editing committed files.
- **Browser refresh cookie fails over HTTP in local container test:** `NODE_ENV=production` marks `ransora_rt` `Secure`; test production TLS behind a local HTTPS proxy or localhost secure-context handling as supported by the browser.

### 14.2 Explicit Limitations & Verification Transparency

**Published Central Repository & Baseline CI History:**

- **GitHub Repository:** `https://github.com/nwokomaransom233/Ransora-DevTrace` (branch `main`, baseline commit `7891ef16eaefd75ab7b1c7b87748b11479f5a9e7`).
- **Previously Passed Hosted CI (Baseline `6cf46cb` / `7891ef1`):** Hosted GitHub Actions workflow `.github/workflows/level-3-ci.yml` previously passed on the committed baseline (Quality Gates, Migrations, Tests covering 92 Node + 14 Vitest = 106 tests against `postgres:17-alpine`, and `docker-build` production image verification).
- **Pending Hosted CI for Uncommitted Phase 7.5A–7.5N Work:** The local Phase 7.5A, 7.5B, 7.5D, 7.5F, 7.5H, 7.5J, 7.5L, and 7.5N reliability and hardening changes (inventory totaling **99** Node tests across 23 suites + **14** Vitest frontend tests across 5 files = **113** combined tests) have **not** yet been committed, pushed, or verified in a new hosted GitHub Actions CI run.

**Locally Verified in Phase 7.5N (`C:/Users/USER/Downloads/Ransora-DevTrace/Level-3`):**

- `npx prettier --check --end-of-line auto .` — Passed.
- `npm run prisma:validate` — Passed.
- `npm run lint` — Passed (`0` errors, `0` warnings).
- `npm run typecheck` — Passed across `@ransora/shared`, `@ransora/server`, `@ransora/client`, `tests/tsconfig.json`, and `tests/client/tsconfig.json`.
- `npm run build` — Passed (`shared/dist`, `server/dist`, `client/dist`).
- `git diff --check` — Passed (`0` whitespace errors).
- **Non-DB Node unit suites & Vitest client suite:** **69** Node unit tests passed across **16** non-DB suites (shared validators, error mapping, DB isolation & Neon pooler/options/effective driver `pg@8.23.1`/`PG*`/TOCTOU/acquired-client enforcement, domain unit rules, HTTP lifecycle/shutdown/rate-limiter store, logging/audit, middleware, production static serving, Socket.IO unit tests, security tokens/env) + **14** Vitest frontend tests across **5** files (**83** locally executed tests passed out of **113** total inventory tests, `0` failed, `0` skipped).
- **PostgreSQL integration suites during local monorepo run:** The **7** live-PostgreSQL integration suites (**30** tests across `dbMigrationsAndIsolation`, `dbTasksSearchAndNotifications`, `dbUsersTokensAndProjects`, `domainServicesDb`, `httpAuthAndAdminGovernance`, `httpFullApiDb`, `realtimeIntegrationDb`) were **not** executed locally in `C:/Users/USER/Downloads/Ransora-DevTrace/Level-3` because no untracked local `.env` / `DATABASE_URL` exists in the central monorepo checkout; they require an operator-configured `.env` (for local `ransora_devtrace_l3` / `ransora_devtrace_l3_test`) or execution via hosted GitHub Actions CI (`postgres:17-alpine`).

**Unverified / Pending Live Cloud Operational Items (do not treat as tested/live):**

1. **Local Docker Daemon Verification:** Local Docker image builds remain untested on this Windows workstation because Docker Desktop's Linux engine daemon is unavailable; hosted CI `docker-build` verification of the uncommitted Phase 7.5A–7.5N changes is pending commit/push.
2. **Planned Render Free & Neon Free Deployment Pending:** Render Free remains the planned application host and Neon Free remains the planned PostgreSQL 17 database provider (₦0 / $0 budget); **neither live cloud service has been provisioned or deployed yet**.
3. **Live Cloud Runtime Checks Pending:** Live Neon direct vs. `-pooler` TLS handshake (`?sslmode=verify-full` and `&channel_binding=require`), Render `PORT` binding and `/api/health/ready` cold-start behavior, live `X-Forwarded-For` proxy-hop count verification (`TRUST_PROXY_HOPS`), and full end-to-end HTTPS/WSS smoke testing remain unverified until deployment.
