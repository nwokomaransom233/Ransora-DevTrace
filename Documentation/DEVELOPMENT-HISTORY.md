# Ransora DevTrace — Development History & Subtree Lineage

All three stages of **Ransora DevTrace** were originally built, tested, and committed in separate standalone repositories before being unified inside `Ransora-DevTrace` using history-preserving `git subtree` imports.

---

## 1. Original Stage Repositories & Preserved Source Commits

| Stage       | Target Prefix                      | Original Standalone Repository | Preserved Branch | Preserved Source HEAD SHA                  | Original Commits           | Tracked Files |
| :---------- | :--------------------------------- | :----------------------------- | :--------------- | :----------------------------------------- | :------------------------- | :------------ |
| **Level 1** | [`Level-1/`](../Level-1/README.md) | `Ransora-DevTrace-Lite`        | `main`           | `133bbb9cfa74b981e047c8e6c5f7fd4f58865e10` | `5` (`c726632`..`133bbb9`) | `55`          |
| **Level 2** | [`Level-2/`](../Level-2/README.md) | `Ransora-DevTrace-Level-2`     | `main`           | `b5b27b9226018734821835e7642228d00c53e5f9` | `9` (`74380de`..`b5b27b9`) | `130`         |
| **Level 3** | [`Level-3/`](../Level-3/README.md) | `Ransora-DevTrace-Level-3`     | `main`           | `96af88c4b27fa77b2878c0357162430e986ceb98` | `8` (`7a4fc95`..`96af88c`) | `221`         |

**Total Original Commits Preserved:** `22` commits (`5 + 9 + 8`), all retained verbatim as ancestors of `main` with original author (`Nwokoma Ransom Chidubem`), timestamps, and commit messages intact.

---

## 2. Stage Evolution Timeline

### Level 1 — Ransora DevTrace Lite (`c726632` → `133bbb9`)

- Initialized the project layout and local environment audit (`docs/environment-audit.md`).
- Implemented the responsive HTML5/CSS3/Vanilla ES Module application, in-memory Express REST API, XSS-safe views, accessibility dialogs, and `27` automated `node:test` assertions.
- Produced Level 1 handover documentation (`Level-1/docs/LEVEL-1-TECHNICAL-HANDOVER.md`) and Codveda submission screenshots/evidence.

### Level 2 — React, TypeScript & PostgreSQL (`74380de` → `b5b27b9`)

- Established a TypeScript monorepo (`shared/`, `server/`, `client/`) and rebuilt the UI in React 19 + Vite 6.
- Added PostgreSQL 17 SQL-first migrations (`projects` and `tasks`), idempotent seeding, Express 5 layered services/repositories, database isolation helpers, Vitest client tests, live PostgreSQL integration suites, and Prisma ORM `7.10.1` (`@prisma/adapter-pg`) integration.
- Produced Level 2 documentation and submission materials.

### Level 3 — Multi-User Collaboration, Security, Real-Time & Deployment Readiness (`7a4fc95` → `96af88c`)

- **Phase 1 (`6c4d289`):** Built isolated Level 3 workspace, shared contracts, and database isolation safeguards.
- **Phase 2 (`715ce2b`):** Engineered the 7-table PostgreSQL 17 schema (`001`–`005` initially, plus deferrable ownership triggers and GIN full-text index), transactional migration runner (`migrate.ts`), and Prisma 7 repositories.
- **Phases 3–5 (`99f61b0`, `6cf6f2e`):** Implemented authentication (`crypto.scrypt`, HS256 JWT, HMAC-SHA256 `refresh_tokens` with reuse detection), single `super_admin` governance (migration `006`, `ADR-001`, operator bootstrap/recovery CLIs), domain services, Express 5 HTTP API, Socket.IO real-time notification engine, React 19 collaborative SPA, and deterministic frontend Vitest config (`fileParallelism: false`).
- **Phase 6 (`961a37f`):** Added single-origin client serving (`SERVE_CLIENT=true`), CLI secret/origin opt-outs for operator DB CLIs, multi-stage `Dockerfile`, `.dockerignore`, GitHub Actions workflow, `DEPLOYMENT.md`, and Codveda Level 3 submission docs.
- **Phase 7 Fixes (`8aace62`, `96af88c`):** Fixed standalone CI step ordering (`npm run build:shared` + `npm run prisma:generate` prior to `npm run lint`) and eliminated a timer race in `tests/server/httpAppAndLifecycleUnit.test.ts` so hosted standalone CI Run `51553005868` passed cleanly across both verification and Docker build jobs.

---

## 3. Central Monorepo Integration (`9baf1f9` → Step 2B)

Rather than squashing or copying files (which erases incremental design decisions and authorship timestamps), each standalone repository was integrated via `git subtree add --prefix=Level-X <source> main` without `--squash`:

1. **Initial Baseline Commit (`9baf1f9e8e45df0b7c2d3f8906315a91f1757c74`):** Committed root `.gitignore` and initial placeholder `README.md`.
2. **Level 1 Subtree Merge (`5fa82f5ced8b377cf177e6e8b144ded53903e185`):** Added `Level-1/` cleanly with `133bbb9cfa74b981e047c8e6c5f7fd4f58865e10` as second parent (`^2`).
3. **Level 2 Subtree Merge (`2045e2ae7396efcb1eb11fc7fe8b380d18c569b5`):** Added `Level-2/` cleanly with `b5b27b9226018734821835e7642228d00c53e5f9` as second parent (`^2`).
4. **Level 3 Subtree Merge (`9d48ab0cc7936b8bfaf2a1dc5cd4fa1f3d22ee15`):** Added `Level-3/` cleanly with `96af88c4b27fa77b2878c0357162430e986ceb98` as second parent (`^2`).
5. **Monorepo Documentation & CI Integration (Step 2B):** Replaced the placeholder root `README.md`, added `Documentation/*.md`, and adapted Level 3's GitHub Actions pipeline to [`.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml) without altering any imported stage files.
