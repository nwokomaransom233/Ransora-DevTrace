# Ransora DevTrace

- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Active Production Candidate:** [`Level-3/`](Level-3/README.md) (Full-Stack Collaboration & Real-Time Platform)
- **Live Demo (Level 3):** [https://ransora-devtrace.onrender.com](https://ransora-devtrace.onrender.com) _(Render Free + Neon Free PostgreSQL 17; free instances spin down when idle and may take ~50s to wake on first visit)_
- **Central Executable CI Workflow:** [`.github/workflows/level-3-ci.yml`](.github/workflows/level-3-ci.yml)

---

## 1. What Ransora DevTrace Is

**Ransora DevTrace** is an engineering project and task-tracking web application developed progressively across the three levels (**Basic**, **Intermediate**, and **Advanced**) of the **Codveda Technologies Full-Stack Development Internship**.

Across those stages, the product grew from a lightweight browser task monitor backed by an in-memory API into a TypeScript + PostgreSQL + Prisma engineering tracker, and finally into an authenticated, multi-user collaborative workspace featuring project role-based access control, PostgreSQL full-text search, administrative governance, and real-time Socket.IO notifications.

This central monorepo (`Ransora-DevTrace`) preserves all three standalone internship submissions cleanly under [`Level-1/`](Level-1/README.md), [`Level-2/`](Level-2/README.md), and [`Level-3/`](Level-3/README.md) with their original Git commit histories intact via non-squashed `git subtree` imports.

---

## 2. Why Three Stages?

Each Codveda internship level required distinct engineering deliverables, architectural complexity, and isolated verification:

1. **Level 1 (`Level-1/` — Basic):** Focused on local environment auditing (including verifying PostgreSQL 17 readiness) and semantic HTML5, CSS3, and Vanilla ES Module frontend craftsmanship communicating over `fetch()` with a supporting Express REST API.
2. **Level 2 (`Level-2/` — Intermediate):** Re-implemented the workspace cleanly using React 19, TypeScript, npm workspaces (`@ransora/shared`, `@ransora/server`, `@ransora/client`), SQL-first PostgreSQL 17 migrations, Prisma ORM 7 (`@prisma/adapter-pg`), and live PostgreSQL integration testing.
3. **Level 3 (`Level-3/` — Advanced):** Built the active production candidate around multi-user authentication (`crypto.scrypt`, HS256 JWTs, HMAC-SHA256 refresh-token families), single `super_admin` governance, project-scoped permissions (`owner`, `editor`, `viewer`), relational task assignment, PostgreSQL GIN full-text search, Socket.IO real-time user notifications, single-origin Express SPA serving, and production Docker packaging.

Historical stages ([`Level-1/`](Level-1/README.md) and [`Level-2/`](Level-2/README.md)) are retained independently as complete historical milestones and are **not** linked together through a root `package.json` or shared `node_modules`.

---

## 3. Technical Progression Across Stages

| Dimension             | [`Level-1/`](Level-1/README.md) (Basic)                      | [`Level-2/`](Level-2/README.md) (Intermediate)                                                  | [`Level-3/`](Level-3/README.md) (Advanced — Active)                                                                                     |
| :-------------------- | :----------------------------------------------------------- | :---------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| **Codveda Tasks**     | Task 1 (Env Setup), Task 3 (HTML/CSS/JS Frontend)            | Task 1 (React Frontend), Task 3 (Database Integration)                                          | Task 1 (Full-Stack App), Task 2 (Socket.IO WebSockets); _GraphQL excluded_                                                              |
| **Frontend**          | HTML5, CSS3, Vanilla ES Modules                              | React 19, Vite 6, TypeScript (strict), Vitest + RTL                                             | React 19, Vite 6, TypeScript (strict), declarative routing, Socket.IO client, Vitest + RTL                                              |
| **Backend**           | Node.js `v22.23.2`, Express `5.3.0`, in-memory store         | Node.js `22`, Express `5`, TypeScript, Helmet, CORS                                             | Node.js `>= 22`, Express `5.1.0`, Helmet, CORS, compression, rate limiting, Pino + audit logs                                           |
| **Database & ORM**    | In-memory task store _(PostgreSQL `17.12` env-audited only)_ | PostgreSQL `17`, Prisma `7.10.1` (`@prisma/adapter-pg` + `pg`), SQL-first (`projects`, `tasks`) | PostgreSQL `17`, Prisma `7.10.1` (`@prisma/adapter-pg` + `pg ^8.23.1`), 7 tables, SQL migrations `001..006`, GIN FTS                    |
| **Auth & Governance** | None                                                         | None                                                                                            | `crypto.scrypt`, HS256 JWT + HMAC-SHA256 `refresh_tokens`, CSRF guard, single `super_admin` (`ADR-001`), project RBAC                   |
| **Real-Time Layer**   | None                                                         | None                                                                                            | Socket.IO `4.8.4` (`user:<id>` rooms, handshake Origin + JWT guard, post-commit persistence delivery)                                   |
| **Packaging & CI**    | Separate local backend + static HTTP server                  | Multi-terminal Vite + Express dev servers                                                       | Single-origin Express (`SERVE_CLIENT=true`), multi-stage `Dockerfile`, monorepo CI [`level-3-ci.yml`](.github/workflows/level-3-ci.yml) |

---

## 4. Active Production Candidate Architecture (`Level-3/`)

The active application in [`Level-3/`](Level-3/README.md) uses a **single-origin production topology**:

- **Shared Package (`Level-3/shared/`):** Zero-dependency TypeScript DTOs, role/status enums, pagination bounds, real-time payload types, and pure validators shared by server, client, and tests.
- **Backend Server (`Level-3/server/`):** Express 5 HTTP application (`server/src/app.ts`) and lifecycle bootstrap (`server/src/server.ts`) mounting `/api/*` REST routes, Socket.IO (`socket.io` `4.8.4`) on `/socket.io/*` over the shared `http.Server`, single-flight expired refresh-token retention cleanup (`tokenCleanupScheduler.ts`), static SPA serving (`client/dist`) with `SERVE_CLIENT=true`, and operator-only SQL migration (`001`–`006`), Super Admin bootstrap, and recovery CLIs.
- **Frontend SPA (`Level-3/client/`):** React 19 + Vite 6 single-page application consuming the REST API and real-time `user:<id>` notification stream via an in-memory access token and single-flight cookie refresh flow.
- **Database Isolation:** Authoritative DDL lives strictly in `Level-3/server/db/migrations/` (transactional runner verified with SHA-256 checksums and session-level `pg_advisory_lock`). Development (`ransora_devtrace_l3`) and test (`ransora_devtrace_l3_test`) databases are strictly isolated from Level 2 (`ransora_devtrace`, `ransora_devtrace_test`) and Level 1 (`ransora_devtrace_lite`).

> **Live Status:** Level 3 is deployed live at **[https://ransora-devtrace.onrender.com](https://ransora-devtrace.onrender.com)** (Render Free Docker Web Service + Neon Free PostgreSQL 17, Frankfurt) on commit `35bf963`. Hosted GitHub Actions workflow [`.github/workflows/level-3-ci.yml`](.github/workflows/level-3-ci.yml) passed both jobs in run [`52116250238`](https://github.com/nwokomaransom233/Ransora-DevTrace/actions/runs/52116250238) (formatting, Prisma validation, ESLint, TypeScript, production builds, SQL migrations `001`–`006`, schema verification, automated tests, and non-root Docker production image checks). Render Free instances spin down after inactivity, so the first visit after idle may take ~50 seconds to wake.

---

## 5. Live Production Screenshots (`Level-3/`)

| Sign-In (`01-login.png`) | Dashboard (`02-dashboard.png`) |
| :--: | :--: |
| ![Sign-in screen](Level-3/docs/screenshots/01-login.png) | ![Dashboard overview](Level-3/docs/screenshots/02-dashboard.png) |

| Projects Workspace (`03-projects.png`) | Task Board & Full-Text Search (`04-tasks.png`) |
| :--: | :--: |
| ![Projects workspace](Level-3/docs/screenshots/03-projects.png) | ![Task Board](Level-3/docs/screenshots/04-tasks.png) |

| Real-Time Notifications (`05-notifications.png`) | Administrator Governance (`06-admin.png`) |
| :--: | :--: |
| ![Notifications inbox](Level-3/docs/screenshots/05-notifications.png) | ![Administrator governance](Level-3/docs/screenshots/06-admin.png) |

### Responsive Mobile Dashboard (Scoped `Editor` Role with Live `Inbox (1)` Alert)

![Mobile dashboard](Level-3/docs/screenshots/07-mobile-dashboard.png)

---

## 6. Repository Navigation

| Path                                                                   | Role                                                                                                                  | Maintenance Status                                    |
| :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------- |
| [`Level-3/`](Level-3/README.md)                                        | Full-stack + real-time production application (`@ransora/shared`, `@ransora/server`, `@ransora/client`, `Dockerfile`) | **Actively maintained** (active production candidate) |
| [`Level-2/`](Level-2/README.md)                                        | React + Express + PostgreSQL/Prisma intermediate milestone                                                            | **Historical snapshot** (frozen, independent)         |
| [`Level-1/`](Level-1/README.md)                                        | HTML/CSS/Vanilla JS + Express Lite foundation milestone                                                               | **Historical snapshot** (frozen, independent)         |
| [`Documentation/`](Documentation/PROJECT-OVERVIEW.md)                  | Central monorepo architecture, history, and repository guides                                                         | **Maintained** at central monorepo level              |
| [`.github/workflows/level-3-ci.yml`](.github/workflows/level-3-ci.yml) | Authoritative executable GitHub Actions workflow targeting `Level-3/`                                                 | **Authoritative monorepo CI**                         |
| [`.gitignore`](.gitignore)                                             | Central root ignore rules for `.env`, `node_modules/`, logs, and editor artifacts                                     | **Maintained** at central monorepo level              |

---

## 7. Central & Stage Documentation Links

### Central Monorepo Guides

- [Project Overview](Documentation/PROJECT-OVERVIEW.md) — Product scope, three-stage internship model, and current status
- [Architecture Overview](Documentation/ARCHITECTURE-OVERVIEW.md) — Cross-stage independence vs. active Level 3 single-origin architecture
- [Development History](Documentation/DEVELOPMENT-HISTORY.md) — Preserved Git commits, source SHAs, and subtree merge lineage
- [Repository Guide](Documentation/REPOSITORY-GUIDE.md) — Directory map, setup entry points, CI authority, and history inspection commands

### Stage READMEs

- [Level 1 README (`Level-1/README.md`)](Level-1/README.md)
- [Level 2 README (`Level-2/README.md`)](Level-2/README.md)
- [Level 3 README (`Level-3/README.md`)](Level-3/README.md)

### Active Level 3 Technical Documentation

- [Database Architecture & Prisma 7 Guide](Level-3/docs/DATABASE.md)
- [REST API Specification](Level-3/docs/API.md)
- [Real-Time Socket.IO Specification](Level-3/docs/REALTIME.md)
- [Frontend Architecture & Integration](Level-3/docs/FRONTEND.md)
- [ADR-001: Administrator Governance & Single Super Administrator](Level-3/docs/ADR-001-ADMINISTRATOR-GOVERNANCE.md)
- [Deployment & Operations Guide](Level-3/docs/DEPLOYMENT.md)
- [Codveda Level 3 Submission Overview](Level-3/submission/README.md)
