# Ransora DevTrace — Level 2

A full-stack engineering task tracker built for the **Codveda Technologies Full-Stack Development Internship (Level 2 — Intermediate)**.

- **Developer:** Nwokoma Ransom Chidubem
- **Codveda tasks covered:** Task 1 — Frontend with a JavaScript Framework (React) · Task 3 — Database Integration (PostgreSQL + Prisma ORM)
- **Level 1 relationship:** Level 2 is a separate project. It re-implements the Level 1 product (projects, tasks, filtering, status tracking) on a production-style stack and does not depend on the Level 1 repository.

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 6, TypeScript (strict), custom hooks, Vitest + React Testing Library |
| Backend | Node.js 22, Express 5, TypeScript (strict), Helmet, CORS |
| Database | PostgreSQL 17 |
| ORM | Prisma ORM 7.10.1 with `@prisma/adapter-pg` (driver adapter over `pg`) |
| Shared code | `@ransora/shared` — TypeScript contracts and validators used by client and server |
| Testing | `node:test` (shared + server, live PostgreSQL) and Vitest (client) |

## Repository Layout

```text
shared/   @ransora/shared — API contracts, enums, validators
server/   Express 5 API, Prisma schema, SQL migrations, seed scripts
client/   React + Vite frontend
tests/    shared/, server/ (live DB), client/ (Vitest)
docs/     Architecture, database, API, setup and verification guides
submission/  Codveda Level 2 submission summary, video outline, LinkedIn draft
```

## Backend Architecture

`Routes → Validation middleware → Controllers → Services → Repositories (Prisma) → PostgreSQL`

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Database and Prisma

- Two tables, `projects` and `tasks`, with a one-to-many relationship (`ON DELETE RESTRICT`, `ON UPDATE CASCADE`), 7 `CHECK` constraints, a case-insensitive unique index on project names, and 9 indexes in total.
- **The authoritative schema is the SQL migrations in `server/db/migrations/`**, applied by a transactional migration runner.
- Prisma (`server/prisma/schema.prisma`) maps onto those existing tables and provides the typed models, relations and all runtime CRUD, filtering and aggregation queries.
- Prisma Migrate is deliberately **not** used. Never run `prisma db push`, `prisma migrate dev` or `prisma migrate reset` in this project: they would treat the SQL-managed constraints as drift.

Details: [docs/DATABASE.md](docs/DATABASE.md).

## Quick Start

See [docs/SETUP-AND-VERIFICATION.md](docs/SETUP-AND-VERIFICATION.md) for the full guide.

```powershell
npm install
Copy-Item .env.example .env        # then fill in your local PostgreSQL credentials
npm run db:create                  # creates ransora_devtrace and ransora_devtrace_test (if missing)
npm run db:migrate                 # applies SQL migrations to the development database
npm run db:migrate:test            # applies SQL migrations to the test database
npm run db:seed                    # idempotent baseline data (3 projects, 6 tasks)
npm run dev:server                 # terminal 1 — API on http://localhost:5000/api
npm run dev:client                 # terminal 2 — UI on http://localhost:5173
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run build` | Builds shared, server (generates Prisma client first) and client |
| `npm run typecheck` | Strict type-check of shared, server, client and tests |
| `npm test` | Shared + server (live PostgreSQL test database) + client tests |
| `npm run prisma:validate` / `prisma:generate` | Validate the Prisma schema / generate the client (no database writes) |
| `npm run db:verify` | Read-only schema, constraint, index and row-count report for both databases |

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database schema and Prisma mapping](docs/DATABASE.md)
- [REST API reference](docs/API.md)
- [Setup and verification guide](docs/SETUP-AND-VERIFICATION.md)
- [Codveda Level 2 submission summary](submission/README.md)

## Security Notes

- Real credentials live only in the git-ignored `.env`. `.env.example` contains placeholders.
- Automated tests run against `ransora_devtrace_test`. Destructive test helpers verify the live `SELECT current_database()` before any `TRUNCATE`.
- API errors never include SQL, stack traces or connection strings.
