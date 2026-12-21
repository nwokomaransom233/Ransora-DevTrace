# Ransora DevTrace — Level 3 (Advanced)

Full-stack multi-user engineering project and task collaboration platform with authentication, role-based access control, PostgreSQL 17 persistence, performance optimization, single-origin production serving, and real-time Socket.IO communication — built for the **Codveda Technologies Full-Stack Development Internship (Level 3 — Advanced)**.

- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies
- **Selected Codveda Level 3 Tasks:**
  1. **Task 1 — Build a Full-Stack Application** (Authentication & Secure User Management, PostgreSQL Integration, Frontend/Backend Integration, RBAC Authorisation & Access Control, Performance Optimisation, Single-Origin Deployment)
  2. **Task 2 — WebSockets for Real-Time Communication** (Socket.IO, Bidirectional Updates, Live Application Updates, User-Specific Notifications, Efficient Connection/Event Management, Socket Authentication & Authorisation)
- **Excluded:** Task 3 (GraphQL API Development) — zero GraphQL dependencies or endpoints.

> **Strict Workspace & Database Isolation:** This repository (`C:/Users/USER/Downloads/Ransora-DevTrace-Level-3`) is completely independent from Level 1 (`Ransora-DevTrace-Lite`) and Level 2 (`Ransora-DevTrace-Level-2`). Level 3 uses exclusively `ransora_devtrace_l3` (development) and `ransora_devtrace_l3_test` (automated tests) and blocks Level 2 databases (`ransora_devtrace`, `ransora_devtrace_test`) at configuration and verification layers.

## Monorepo Layout (Phase 1 Foundation)

```text
shared/      @ransora/shared — Public DTO contracts, role/status enums, pagination, pure validators & search helpers
server/      @ransora/server — Environment validation, database isolation guards, AppError & PostgreSQL error mappers
client/      @ransora/client — React 19 + Vite 6 + TypeScript foundation, design tokens, UTC formatters & Vitest config
tests/       Automated tests across shared/ (node:test), server/ (node:test), and client/ (Vitest + RTL)
docs/        Handover baseline and approved Level 3 architecture & phased plan
submission/  Codveda Level 3 submission evidence (compiled in Phase 6)
```

## Prerequisites & Local Setup

- **Node.js** `>= 22.0.0` (verified on `v22.23.2`) and **npm** `>= 10.0.0` (verified on `10.9.8`)
- **PostgreSQL** `17` running on `localhost:5432` (used starting in Phase 2 for `ransora_devtrace_l3` & `ransora_devtrace_l3_test`)
- **Git**

```powershell
# 1. Install workspace dependencies (use ipv4first on Windows networks where IPv6 stalls)
npm install

# 2. Configure local untracked environment file (never commit .env)
Copy-Item .env.example .env
```

Update `.env` with local PostgreSQL credentials targeting `ransora_devtrace_l3` and `ransora_devtrace_l3_test`, and generate distinct >=32-character secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.

## Phase 1 Verification Scripts

| Script                 | Purpose                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `npm run build`        | Builds `@ransora/shared`, `@ransora/server`, and `@ransora/client`                          |
| `npm run typecheck`    | Strict TypeScript verification across `shared`, `server`, `client`, and `tests`             |
| `npm run lint`         | Runs ESLint (`typescript-eslint` type-checked rules) across all workspaces and tests        |
| `npm run format:check` | Verifies Prettier formatting consistency across source, config, and docs                    |
| `npm test`             | Runs `tests/shared/*.test.ts`, `tests/server/*.test.ts`, and `tests/client/*.test.{ts,tsx}` |
| `npm run check`        | Runs `lint`, `format:check`, `typecheck`, `build`, and `test` end-to-end                    |

## Documentation

- [Level 1 & Level 2 Technical Handover](docs/LEVEL-1-AND-LEVEL-2-TECHNICAL-HANDOVER.md)
- [Level 3 Architecture & Phased Implementation Plan](docs/LEVEL-3-ARCHITECTURE-AND-PLAN.md)
- [Codveda Level 3 Submission Summary](submission/README.md)

_Current Stage: **Phase 1** (Monorepo scaffold, shared contracts/validators, database isolation safeguards, engineering standards, and initial test infrastructure). Database migrations, Prisma integration, authentication endpoints, Socket.IO, and UI views are deferred to Phases 2–6._
