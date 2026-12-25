# Ransora DevTrace — Level 3 (Advanced)

Full-stack multi-user engineering project and task collaboration platform with authentication, role-based access control, PostgreSQL 17 persistence, performance optimization, single-origin production serving, and real-time Socket.IO communication — built for the **Codveda Technologies Full-Stack Development Internship (Level 3 — Advanced)**.

- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies
- **Selected Codveda Level 3 Tasks:**
  1. **Task 1 — Build a Full-Stack Application** (Authentication & Secure User Management, PostgreSQL Integration, Frontend/Backend Integration, RBAC Authorisation & Access Control, Performance Optimisation, Single-Origin Deployment)
  2. **Task 2 — WebSockets for Real-Time Communication** (Socket.IO, Bidirectional Updates, Live Application Updates, User-Specific Notifications, Efficient Connection/Event Management, Socket Authentication & Authorisation)
- **Excluded:** Task 3 (GraphQL API Development) — zero GraphQL dependencies or endpoints.

> **Strict Workspace & Database Isolation:** This Level 3 application inside the central monorepo (`C:/Users/USER/Downloads/Ransora-DevTrace/Level-3`) is completely independent from `Level-1/` (`Ransora-DevTrace-Lite`) and `Level-2/` (`Ransora-DevTrace-Level-2`). Level 3 uses exclusively `ransora_devtrace_l3` (development) and `ransora_devtrace_l3_test` (automated tests) in local/CI mode, and blocks Level 1/2/system databases (`ransora_devtrace`, `ransora_devtrace_test`, `ransora_devtrace_lite`, `postgres`, `template0`, `template1`) at configuration, migration, seed, operator CLI, and test verification layers.

## Monorepo Layout (Phase 6 Production-Ready Full-Stack & Real-Time Application)

```text
shared/      @ransora/shared — Public DTO contracts, role/status enums, pagination, realtime events, pure validators & search helpers
server/      @ransora/server — Env/DB guards, SQL-first migrations (001..006), Prisma 7.10.1 (@prisma/adapter-pg), repositories, domain services, Express 5 app (incl. SERVE_CLIENT SPA static serving), modular HTTP routes, Socket.IO real-time notification engine & graceful server lifecycle
client/      @ransora/client — React 19 + Vite 6 + TypeScript SPA with declarative routing, in-memory JWT + single-flight refresh, REST integration, Socket.IO real-time notifications, design system UI & Vitest/RTL tests
tests/       Automated unit & live PostgreSQL 17 integration tests (shared, server/service/HTTP/realtime/production-static/DB node:test + client Vitest/RTL)
docs/        Handover baseline, Level 3 architecture & plan, PostgreSQL/Prisma guide, REST API spec, Real-Time Socket.IO spec, Frontend spec, ADR-001, and Deployment guide
submission/  Codveda Level 3 internship submission overview and demonstration verification guide
```

_(Packaging & CI files: `Level-3/Dockerfile`, `Level-3/.dockerignore`, standalone `.github/workflows/ci.yml`, and central monorepo CI [`../.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml).)_

## Prerequisites & Local Setup

- **Node.js** `>= 22.0.0` (verified on `v22.23.2`) and **npm** `>= 10.0.0` (verified on `10.9.8`)
- **PostgreSQL** `17` running on `localhost:5432` (verified on `PostgreSQL 17.12`)
- **Git**

```powershell
# 1. Install workspace dependencies (use ipv4first on Windows networks where IPv6 stalls)
npm install

# 2. Configure local untracked environment file (never commit .env)
Copy-Item .env.example .env
```

Update `.env` with local PostgreSQL 17 credentials targeting `ransora_devtrace_l3` (`DATABASE_URL`) and `ransora_devtrace_l3_test` (`TEST_DATABASE_URL`), generate distinct `>= 32`-character secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, and optionally set `SEED_DEMO_PASSWORD` (min 8 chars) for `npm run db:seed`.

## Database Setup, Migrations & Seeding (PostgreSQL 17 + Prisma 7)

```powershell
npm run db:preflight        # Read-only PostgreSQL 17 & cluster inspection
npm run db:create           # Non-destructively create missing ransora_devtrace_l3 & _test DBs
npm run prisma:validate     # Validate server/prisma/schema.prisma
npm run prisma:generate     # Generate Prisma Client to gitignored server/src/generated/prisma
npm run db:migrate                # Apply ordered SQL migrations (001..006) to ransora_devtrace_l3
npm run db:migrate:test           # Apply ordered SQL migrations (001..006) to ransora_devtrace_l3_test
npm run db:seed                   # Seed repeatable multi-user baseline (admin/member) into ransora_devtrace_l3 ONLY
npm run auth:bootstrap-super-admin # Provision the sole super_admin via SUPER_ADMIN_* env vars
npm run auth:recover-super-admin   # Restricted operator inspection, rotation (--mode=rotate), or controlled replacement (--mode=replace)
npm run db:verify                 # Inspect live tables, constraints, triggers, indexes & row counts
```

> **Authoritative SQL Migration Rule:** SQL files in `server/db/migrations/` own DDL (`CHECK` constraints, partial/functional indexes including `uq_users_single_super_admin`, `GIN` full-text index, composite foreign keys, deferred ownership triggers). Never execute `prisma db push`, `prisma migrate dev`, `prisma migrate reset`, or `prisma migrate deploy`.

### Operator Bootstrap & Recovery Security Rules

- Supply operator credentials strictly via `.env` / shell environment (`SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_RECOVERY_PASSWORD`, and `OPERATOR_REASON` in production). Never pass secrets on command-line arguments.
- `auth:recover-super-admin` defaults to read-only `--mode=inspect`; mutating recovery requires explicit `--confirm=ROTATE_SUPER_ADMIN` or `--confirm=REPLACE_SUPER_ADMIN` (plus `--confirm-production` and `OPERATOR_REASON` in `NODE_ENV=production`).
- Operational Pino audit logs emitted to stdout are not independently immutable/WORM without external log shipping; periodic cleanup of expired `refresh_tokens` (`cleanupQuiescentExpiredTokens`) is wired into `server/src/server.ts` via an in-process single-flight scheduler (`tokenCleanupScheduler.ts`).

### Running Locally

After installing dependencies, creating `.env`, running migrations, and bootstrapping the sole Super Administrator:

```powershell
# Terminal 1: Start Express API + Socket.IO server on http://127.0.0.1:5000
npm run build:server
npm run start --workspace=@ransora/server

# Terminal 2: Start Vite React SPA dev server on http://localhost:5173 (proxies /api & /socket.io)
npm run dev --workspace=@ransora/client
```

For single-origin production serving (`SERVE_CLIENT=true`), Docker packaging, and external managed PostgreSQL setup, see [Deployment & Operations Guide](docs/DEPLOYMENT.md).

## Verification & Quality Scripts

| Script                 | Purpose                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run build`        | Builds `@ransora/shared`, `@ransora/server` (incl. `prisma:generate`), and `@ransora/client`     |
| `npm run typecheck`    | Strict TypeScript verification across `shared`, `server`, `client`, and `tests`                  |
| `npm run lint`         | Runs ESLint (`typescript-eslint` type-checked rules) across all workspaces and tests             |
| `npm run format:check` | Verifies Prettier formatting consistency across source, config, and docs                         |
| `npm run test:db`      | Runs Phase 2 database isolation, migration, constraint, FTS & repository tests (`_test` DB only) |
| `npm test`             | Runs all `tests/shared/*.test.ts`, `tests/server/*.test.ts`, and `tests/client/*.test.{ts,tsx}`  |
| `npm run check`        | Runs `lint`, `format:check`, `typecheck`, `build`, and `test` end-to-end                         |

## Documentation

- [Deployment & Operations Guide](docs/DEPLOYMENT.md)
- [Codveda Level 3 Submission Overview](submission/README.md)
- [Demonstration & Verification Guide](submission/DEMO-AND-VERIFICATION.md)
- [Frontend Architecture & Integration Specification](docs/FRONTEND.md)
- [Real-Time Socket.IO Architecture & Security Specification](docs/REALTIME.md)
- [REST API & HTTP Lifecycle Specification](docs/API.md)
- [ADR-001: Administrator Governance & Single Super Administrator (Authoritative)](docs/ADR-001-ADMINISTRATOR-GOVERNANCE.md)
- [Database Architecture, Prisma 7 & Operational Guide](docs/DATABASE.md)
- [Level 1 & Level 2 Technical Handover](docs/LEVEL-1-AND-LEVEL-2-TECHNICAL-HANDOVER.md)
- [Level 3 Architecture & Phased Implementation Plan](docs/LEVEL-3-ARCHITECTURE-AND-PLAN.md)

_Current Stage: **Phases 1–7.5N Implemented Locally (Production Hardening Complete; Pending Commit, Hosted CI & Cloud Deployment)** (Full-stack Express 5 + PostgreSQL 17 + Prisma 7 + Socket.IO + React 19 application, single-origin production serving, schema-aware readiness probing, bounded HTTP/Socket rate limiting, Render Free + Neon Free migration/driver safety hardening, multi-stage `Dockerfile`, central GitHub Actions CI [`../.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml), deployment guide, and Codveda submission materials. Baseline monorepo commit `7891ef1` previously passed hosted CI (`106` tests + `docker-build`); locally after Phase 7.5N edits inside `C:/Users/USER/Downloads/Ransora-DevTrace/Level-3`, formatting, Prisma schema validation, linting, TypeScript, production builds, **69** non-DB Node unit tests across **16** suites, and **14** Vitest frontend tests across **5** files (**83** locally executed tests passed out of **113** total test inventory) passed, while the **7** live-PostgreSQL integration suites (**30** tests) remain pending local `.env` credentials or committed/pushed hosted CI execution on `postgres:17-alpine`, and local Docker execution plus live Render Free / Neon Free cloud deployment remain pending.)_
