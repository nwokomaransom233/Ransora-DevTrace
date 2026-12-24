# Setup and Verification Guide

## Prerequisites

- Node.js 22 (developed on 22.23; Prisma 7.10.1 requires `^20.19 || ^22.12 || >=24`) and npm 10+
- PostgreSQL 17 running on `localhost:5432` with a role that may create databases
- Git

## 1. Install

```powershell
npm install
```

On Windows networks where IPv6 routing to the npm registry stalls, set `$env:NODE_OPTIONS="--dns-result-order=ipv4first"` before installing.

## 2. Configure the environment

```powershell
Copy-Item .env.example .env
```

Edit `.env` (it is git-ignored) and replace `your_db_user` / `your_db_password` in both `DATABASE_URL` and `TEST_DATABASE_URL`. URL-encode special characters in the password (`@` → `%40`, `#` → `%23`). Keep `DATABASE_URL` pointing at `ransora_devtrace` and `TEST_DATABASE_URL` at `ransora_devtrace_test`.

## 3. Create and migrate the databases

```powershell
npm run db:preflight        # read-only inspection of PostgreSQL
npm run db:create           # creates the two databases only if missing (never drops)
npm run db:migrate          # SQL migrations -> ransora_devtrace
npm run db:migrate:test     # SQL migrations -> ransora_devtrace_test
npm run db:seed             # idempotent baseline: 3 projects, 6 tasks
npm run db:verify           # read-only report: tables, constraints, indexes, row counts
```

Do **not** use `prisma db push` / `prisma migrate *` (see [DATABASE.md](DATABASE.md)).

## 4. Prisma client

The generated client is git-ignored and is regenerated automatically by `build`, `typecheck`, `test` and `dev:server`. To run it manually:

```powershell
npm run prisma:validate
npm run prisma:generate
```

## 5. Run the application

```powershell
npm run dev:server     # terminal 1: http://localhost:5000/api
npm run dev:client     # terminal 2: http://localhost:5173
```

Open `http://localhost:5173`. The header should show **API Connected** with 6 tasks and 3 projects after seeding.

## 6. Automated verification

```powershell
npm run build
npm run typecheck
npm test
```

Last verified results (2026-12-21):

| Check | Result |
|---|---|
| `npm run build` | passed |
| `npm run typecheck` | passed (shared, server, client, tests) |
| `npm test` — shared + server (live PostgreSQL test DB) | 52 passed, 0 failed |
| `npm test` — client (Vitest) | 59 passed, 0 failed |

Server suites snapshot `ransora_devtrace` before and after and assert it is unchanged.

## 7. Manual verification checklist

1. `GET http://localhost:5000/api/health` → 200, `database: "connected"`.
2. UI shows **API Connected**; summary cards are Total 6 · To Do 1 · In Progress 2 · Completed 2.
3. Create a project, then a task in it; change its status inline to **Completed** and confirm the summary updates.
4. Try creating a project with an existing name (any casing) → conflict message, typed text preserved.
5. Try deleting a project that has tasks → blocked (button disabled; API returns 409 `PROJECT_HAS_TASKS`).
6. Stop the API → badge shows **Disconnected** with a Retry option; restart and Retry → recovers.
7. Restart the API → previously created records are still there (PostgreSQL persistence).
8. Delete the temporary task and project, then run `npm run db:verify` and confirm `projects=3, tasks=6`.

## Troubleshooting

- *`password authentication failed` / `client password must be a string`* — `.env` still contains placeholders or an un-encoded special character.
- *Prisma client import errors* — run `npm run prisma:generate`.
- *Port in use* — change `PORT` in `.env` (and the Vite proxy target in `client/vite.config.ts`).
