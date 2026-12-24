# Ransora DevTrace — Repository Guide

Use this guide to navigate the central monorepo, run setup commands for any stage, understand which CI workflow executes on GitHub Actions, and inspect preserved commit histories.

---

## 1. Top-Level Directory Map

| Path                                                                      | Contents                                                                                                                                                      | Maintenance Policy                                                                       |
| :------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------- |
| [`Level-3/`](../Level-3/README.md)                                        | Active Level 3 full-stack + real-time production candidate (`shared/`, `server/`, `client/`, `tests/`, `docs/`, `submission/`, `Dockerfile`, `.dockerignore`) | **Actively maintained** (all new code, bug fixes, tests, and deployment updates go here) |
| [`Level-2/`](../Level-2/README.md)                                        | Completed Level 2 TypeScript/React/PostgreSQL milestone (`shared/`, `server/`, `client/`, `tests/`, `docs/`, `submission/`)                                   | **Historical archive** (keep unchanged)                                                  |
| [`Level-1/`](../Level-1/README.md)                                        | Completed Level 1 HTML/CSS/Vanilla JS + Express Lite milestone (`backend/`, `frontend/`, `tests/`, `docs/`, `submission/`)                                    | **Historical archive** (keep unchanged)                                                  |
| [`Documentation/`](PROJECT-OVERVIEW.md)                                   | Central monorepo overview, architecture, history, and repository guides                                                                                       | **Maintained** at central monorepo level                                                 |
| [`.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml) | Executable monorepo CI workflow for `Level-3/`                                                                                                                | **Authoritative CI workflow**                                                            |
| [`.gitignore`](../.gitignore)                                             | Central defensive ignore rules (`.env`, `node_modules/`, logs, OS/editor artifacts)                                                                           | **Maintained** at central monorepo level                                                 |
| [`README.md`](../README.md)                                               | Central monorepo entry point and cross-stage navigation                                                                                                       | **Maintained** at central monorepo level                                                 |

---

## 2. Where Setup & Operations Instructions Live

Each stage manages its own dependencies, scripts, and environment configuration from inside its subdirectory:

- **Active Application (`Level-3/`):**
  - Local setup, SQL migrations (`001`–`006`), Super Admin bootstrap, and test execution: [`Level-3/README.md`](../Level-3/README.md)
  - Production serving, Docker commands, managed PostgreSQL rules, and reverse proxy / TLS setup: [`Level-3/docs/DEPLOYMENT.md`](../Level-3/docs/DEPLOYMENT.md)
  - Environment template: [`Level-3/.env.example`](../Level-3/.env.example) (copy to `Level-3/.env` locally; never commit `.env`)
- **Level 2 Reference (`Level-2/`):**
  - Quick start & scripts: [`Level-2/README.md`](../Level-2/README.md) and [`Level-2/docs/SETUP-AND-VERIFICATION.md`](../Level-2/docs/SETUP-AND-VERIFICATION.md)
- **Level 1 Reference (`Level-1/`):**
  - Install, run, and testing instructions: [`Level-1/README.md`](../Level-1/README.md) and [`Level-1/docs/setup-guide.md`](../Level-1/docs/setup-guide.md)

> **Docker Build Context Rule:** When building the Level 3 container image locally or configuring a PaaS provider (such as Render), set the build context / Root Directory to **`Level-3`**:
>
> ```bash
> docker build --file Level-3/Dockerfile --tag ransora-devtrace-l3:local Level-3
> ```

---

## 3. Authoritative CI Workflow vs. Historical Archive

- **Executable Monorepo CI:** [`.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml) sits in the repository root `.github/workflows/` directory, triggers on pushes and pull requests to `main` touching `Level-3/**` or `.github/workflows/level-3-ci.yml`, runs all Level 3 quality gates (`working-directory: Level-3`, cache path `Level-3/package-lock.json`), verifies SQL migrations and tests against `postgres:17-alpine`, and builds/verifies the production Docker image using context `Level-3`.
- **Archived Standalone CI:** [`Level-3/.github/workflows/ci.yml`](../Level-3/.github/workflows/ci.yml) is preserved byte-for-byte from the imported Level 3 repository as historical project record. GitHub Actions only executes workflow YAML files located directly inside root `.github/workflows/`.

---

## 4. Inspecting Preserved Git Histories

Because all three stages were imported with `git subtree add` (without `--squash`), every original commit remains reachable on `main`:

```bash
# View complete unified commit graph across central baseline, subtree merges, and original histories
git log --oneline --graph --decorate --all

# Inspect original pre-import commits for each stage via subtree merge second parent (^2)
git log --oneline 5fa82f5^2    # Level 1 (5 original commits, c726632..133bbb9)
git log --oneline 2045e2a^2    # Level 2 (9 original commits, 74380de..b5b27b9)
git log --oneline 9d48ab0^2    # Level 3 (8 original commits, 7a4fc95..96af88c)
```

> **Path-Filter Behavior Note:** Standard `git log -- Level-3/` starts showing commits from the subtree import (`9d48ab0`) forward because original pre-import commits recorded paths relative to each standalone repository root (`package.json`, `server/`, etc.) prior to adding the `Level-3/` prefix. Use `git log --graph` or the `^2` parent commands above to view every historical pre-import commit.
