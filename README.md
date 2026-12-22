# Ransora DevTrace — Level 3 (Advanced)

Full-stack multi-user engineering project and task collaboration platform with authentication, role-based access control, PostgreSQL 17 persistence, performance optimization, single-origin production serving, and real-time Socket.IO communication — built for the **Codveda Technologies Full-Stack Development Internship (Level 3 — Advanced)**.

- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies
- **Selected Codveda Level 3 Tasks:**
  1. **Task 1 — Build a Full-Stack Application** (Authentication & Secure User Management, PostgreSQL Integration, Frontend/Backend Integration, RBAC Authorisation & Access Control, Performance Optimisation, Single-Origin Deployment)
  2. **Task 2 — WebSockets for Real-Time Communication** (Socket.IO, Bidirectional Updates, Live Application Updates, User-Specific Notifications, Efficient Connection/Event Management, Socket Authentication & Authorisation)
- **Excluded:** Task 3 (GraphQL API Development) — zero GraphQL dependencies or endpoints.

> **Strict Workspace & Database Isolation:** This repository (`C:/Users/USER/Downloads/Ransora-DevTrace-Level-3`) is completely independent from Level 1 (`Ransora-DevTrace-Lite`) and Level 2 (`Ransora-DevTrace-Level-2`). Level 3 uses exclusively `ransora_devtrace_l3` (development) and `ransora_devtrace_l3_test` (automated tests) and blocks Level 1/2 databases (`ransora_devtrace`, `ransora_devtrace_test`, `ransora_devtrace_lite`) at configuration, migration, seed, and test verification layers.

## Monorepo Layout (Phase 1 & Phase 2 Complete)

```text
shared/      @ransora/shared — Public DTO contracts, role/status enums, pagination, pure validators & search helpers
server/      @ransora/server — Env/DB guards, SQL-first migrations, Prisma 7.10.1 (@prisma/adapter-pg), repositories & scrypt hashing
client/      @ransora/client — React 19 + Vite 6 + TypeScript foundation, design tokens, UTC formatters & Vitest config
tests/       Automated unit & live PostgreSQL 17 integration tests (shared, server/DB node:test + client Vitest/RTL)
docs/        Handover baseline, Level 3 architecture & plan, and PostgreSQL/Prisma design guide
submission/  Codveda Level 3 submission evidence (compiled in Phase 6)
```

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
npm run db:migrate          # Apply ordered SQL migrations (001..005) to ransora_devtrace_l3
npm run db:migrate:test     # Apply ordered SQL migrations (001..005) to ransora_devtrace_l3_test
npm run db:seed             # Seed repeatable multi-user baseline into ransora_devtrace_l3 ONLY
npm run db:verify           # Inspect live tables, constraints, triggers, indexes & row counts
```

> **Authoritative SQL Migration Rule:** SQL files in `server/db/migrations/` own DDL (`CHECK` constraints, partial/functional indexes, `GIN` full-text index, composite foreign keys, deferred ownership triggers). Never execute `prisma db push`, `prisma migrate dev`, `prisma migrate reset`, or `prisma migrate deploy`.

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

- [Database Architecture, Prisma 7 & Operational Guide](docs/DATABASE.md)
- [Level 1 & Level 2 Technical Handover](docs/LEVEL-1-AND-LEVEL-2-TECHNICAL-HANDOVER.md)
- [Level 3 Architecture & Phased Implementation Plan](docs/LEVEL-3-ARCHITECTURE-AND-PLAN.md)
- [Codveda Level 3 Submission Summary](submission/README.md)

_Current Stage: **Phase 2 Complete** (Database Architecture, Prisma 7.10.1 ORM + `@prisma/adapter-pg`, Authoritative SQL Migrations `001`–`005`, Development-Only Scrypt Seeding, Six Typed Repositories & PostgreSQL 17 Integration Verification). REST API endpoints, Socket.IO real-time communication, React authentication views, and production deployment remain scheduled for Phases 3–6._
