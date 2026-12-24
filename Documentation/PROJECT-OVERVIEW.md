# Ransora DevTrace — Project Overview

- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship
- **Monorepo Layout:** [`Level-1/`](../Level-1/README.md) | [`Level-2/`](../Level-2/README.md) | [`Level-3/`](../Level-3/README.md) | [`Documentation/`](REPOSITORY-GUIDE.md)

---

## 1. Purpose

**Ransora DevTrace** is an engineering project and task-tracking web application built to organize engineering work across projects (`active`, `completed`, `archived`), multi-status tasks (`todo`, `in-progress`, `in-review`, `done`), priorities (`low`, `medium`, `high`), due dates, multi-criteria filtering, and (in Level 3) team collaboration, role-based access control, and real-time user notifications.

The central `Ransora-DevTrace` repository unifies all three standalone Codveda internship deliverables under one top-level project without discarding commit history or merging independent dependencies into one global package graph.

---

## 2. Three-Stage Development Model

### Stage 1 — Level 1 (Basic): [`Level-1/`](../Level-1/README.md)

- **Internship Scope:** Task 1 (Setup Development Environment) and Task 3 (Frontend with HTML, CSS and JavaScript).
- **Focus:** Semantic HTML5, responsive CSS3 design tokens and grid/flexbox layouts, accessible modal `<dialog>` workflows, Vanilla ES Module client architecture, XSS-safe DOM rendering, and Fetch API communication with a supporting Node.js/Express REST API backed by an in-memory store.
- **Explicit Boundaries:** PostgreSQL `17.12` was installed and audited for environment readiness only; persistent databases, user authentication, and single-origin bundling were intentionally out of scope.

### Stage 2 — Level 2 (Intermediate): [`Level-2/`](../Level-2/README.md)

- **Internship Scope:** Task 1 (Frontend with a JavaScript Framework) and Task 3 (Database Integration).
- **Focus:** Migration to strict TypeScript across npm workspaces (`shared`, `server`, `client`), React 19 + Vite 6 SPA UI, Express 5 REST API following `Routes -> Validation -> Controllers -> Services -> Repositories`, SQL-first PostgreSQL 17 migrations (`projects` and `tasks` tables), Prisma ORM `7.10.1` via `@prisma/adapter-pg`, and automated tests running against a dedicated `ransora_devtrace_test` PostgreSQL database.
- **Explicit Boundaries:** Multi-user authentication, RBAC permissions, real-time Socket.IO events, and production container packaging were deferred to Level 3.

### Stage 3 — Level 3 (Advanced — Active Candidate): [`Level-3/`](../Level-3/README.md)

- **Internship Scope:** Task 1 (Build a Full-Stack Application) and Task 2 (WebSockets for Real-Time Communication via Socket.IO). Task 3 (GraphQL API Development) was not selected and is excluded.
- **Focus:** Multi-user accounts and `crypto.scrypt` password hashing, HS256 JWT access tokens + HMAC-SHA256 refresh-token families with reuse detection and quiescent token cleanup, single `super_admin` governance (`ADR-001`), project membership roles (`owner`, `editor`, `viewer`), relational task assignment (`tasks(project_id, assignee_id)` -> `project_members`), PostgreSQL GIN full-text search, persistent user notifications delivered post-commit over authenticated Socket.IO `user:<id>` rooms, single-origin Express SPA serving, hardened multi-stage `Dockerfile`, and PostgreSQL-backed GitHub Actions CI.

---

## 3. Current Repository Status

- **Stage Code Integrity:** `Level-1/`, `Level-2/`, and `Level-3/` exist as self-contained directories preserving the exact file trees and Git commit histories of the original repositories.
- **Local Verification vs. Monorepo Status:**
  - Prior to import into this monorepo, Level 3 passed local formatting, ESLint, TypeScript typechecking, workspace production builds, SQL migration verification, and `106` automated tests (`92` Node tests + `14` Vitest frontend tests), as well as standalone hosted GitHub Actions CI.
  - Inside `Ransora-DevTrace`, the central documentation and root CI workflow ([`.github/workflows/level-3-ci.yml`](../.github/workflows/level-3-ci.yml)) have been authored locally. **Hosted CI in this central repository has not yet executed**, and **no cloud or Render deployment has been performed**.
- **Active Development Policy:** All ongoing application hardening, CI execution, and deployment preparation target [`Level-3/`](../Level-3/README.md) and root integration files only. [`Level-1/`](../Level-1/README.md) and [`Level-2/`](../Level-2/README.md) remain frozen historical references.
