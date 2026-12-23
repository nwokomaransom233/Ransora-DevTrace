# ADR-001: Administrator Governance & Single Super Administrator Architecture

- **Status:** Approved (Phase 3 — P3.4)
- **Date:** 2026-12-22
- **Project:** Ransora DevTrace — Level 3 (Advanced)
- **Developer:** Nwokoma Ransom Chidubem
- **Organisation:** Codveda Technologies — Full-Stack Development Internship

---

## 1. Context & Problem Statement

Levels 1–2 introduced project and task tracking without authentication. Phase 3 adds multi-user authentication, project collaboration (`owner | editor | viewer`), and platform governance. A flat `'admin' | 'member'` model leaves unresolved who can safely appoint or revoke other administrators without permitting peer administrators to escalate privileges, remove peers arbitrarily, or leave the platform without clear administrative root governance.

This ADR formalizes a three-tier global role hierarchy (`super_admin`, `admin`, `member`), strict database-level enforcement of a single active `super_admin`, controlled operator-only bootstrapping, and complete separation between global roles and project-level collaboration permissions.

---

## 2. Approved Decisions

### 2.1 Three-Tier Global Account Roles

Every row in `users` holds a canonical global `role` constrained at the database layer (`chk_users_role`):

| Global Role       | Description                                                                                                                   | Public Registration                                     |
| :---------------- | :---------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------ |
| **`super_admin`** | Sole root governance account for administrator appointment/revocation and platform-level administration.                      | **Forbidden** (cannot be registered via HTTP).          |
| **`admin`**       | Appointed platform administrator permitted authorized administrative operations (non-governance tasks as explicitly enabled). | **Forbidden** (cannot be selected during registration). |
| **`member`**      | Default authenticated collaborator role assigned automatically to all registered accounts.                                    | **Mandatory default** (`role = 'member'`).              |

Public registration (`POST /api/auth/register`) rejects any client-supplied `role` field and persists `role = 'member'` inside the registration service regardless of request tampering.

### 2.2 Single-Super-Administrator Invariant & Concurrency Safety

PostgreSQL enforces at most one `super_admin` record across `users` using a constant partial unique index added in forward migration `server/db/migrations/006_add_super_admin_role.sql`:

```sql
ALTER TABLE users DROP CONSTRAINT chk_users_role;
ALTER TABLE users
  ADD CONSTRAINT chk_users_role
  CHECK (role IN ('super_admin', 'admin', 'member'));

CREATE UNIQUE INDEX uq_users_single_super_admin
  ON users ((1))
  WHERE role = 'super_admin';
```

- **Zero Concurrent Bypass:** Any concurrent transactions attempting to insert or promote two rows to `role = 'super_admin'` serialize at PostgreSQL index insertion and fail the duplicate write with SQLSTATE `23505` (mapped to `409 SUPER_ADMIN_ALREADY_EXISTS` in `AppError.ts`).
- **No Silent Promotion During Migration:** Migration `006` preserves all existing accounts as-is (e.g., seeded/existing `admin` and `member` accounts keep their current roles) and never auto-promotes any user.

### 2.3 Super Administrator vs. Administrator Authority Boundaries

| Capability                                                         |          `member`          |               `admin`               |                 `super_admin`                  |
| :----------------------------------------------------------------- | :------------------------: | :---------------------------------: | :--------------------------------------------: |
| Register / Login / Refresh / Logout / Change own password          |            Yes             |                 Yes                 |                      Yes                       |
| Read own profile (`GET /api/auth/me`)                              |            Yes             |                 Yes                 |                      Yes                       |
| View governance user list (`GET /api/admin/users`)                 |         No (`403`)         | No (`403`) in P3.4 governance scope |                      Yes                       |
| Appoint `member` → `admin` (`PATCH /api/admin/users/:userId/role`) |         No (`403`)         |             No (`403`)              |                      Yes                       |
| Revoke `admin` → `member` (`PATCH /api/admin/users/:userId/role`)  |         No (`403`)         |             No (`403`)              |                      Yes                       |
| Promote any user to `super_admin` via HTTP API                     |      No (`400`/`403`)      |          No (`400`/`403`)           |         No (`400` validation blocked)          |
| Self-demotion or modifying `super_admin` via HTTP API              |         No (`403`)         |             No (`403`)              | No (`403` / `409 SELF_MODIFICATION_FORBIDDEN`) |
| Access non-member projects or tasks (`project_members`)            | By project membership only | **Never silent** (membership only)  |       **Never silent** (membership only)       |

- Future explicitly authorized platform moderation routes for `admin` (if added in later phases) must enforce least privilege, exclude administrator appointment/revocation, and protect the `super_admin` row from modification, deactivation, or deletion by any `admin`.

### 2.4 Separation Between Global Roles and Project Permissions

Global roles (`super_admin`, `admin`, `member`) and project roles (`owner`, `editor`, `viewer` in `project_members`) remain strictly orthogonal:

- Neither `admin` nor `super_admin` grants implicit membership, read access, or `'owner'` authority on any project or task where that user lacks a row in `project_members`.
- Notification ownership remains strictly scoped to `recipient_id = authUser.id`.

---

## 3. Controlled Bootstrap, Operational Recovery & Replacement

### 3.1 Controlled Initial Provisioning (`auth:bootstrap-super-admin`)

- **No Public Bootstrap Route:** There is no HTTP route to create a `super_admin`.
- **Operator CLI Only:** Provisioning runs out-of-band via `npm run auth:bootstrap-super-admin` (`server/db/bootstrapSuperAdmin.ts`), executing against verified Level 3 database targets only.
- **Zero Hardcoded Credentials:** Reads `SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL`, and `SUPER_ADMIN_PASSWORD` from operator environment variables, validates via shared `@ransora/shared` registration rules, hashes with `crypto.scrypt`, and never prints credentials or hashes to logs.
- **Explicit Single-Shot Safety:** Before inserting, queries existing `super_admin` accounts inside a transaction. If any `super_admin` row already exists (even if inactive), the script aborts cleanly without overwriting, promoting, or escalating any existing account.

### 3.2 Operational Recovery & Controlled Replacement Procedure

Because PostgreSQL enforces at most one `super_admin` row via `uq_users_single_super_admin`, all recovery and replacement paths run exclusively out-of-band without any HTTP backdoor:

1. **Operator CLI Utility (`npm run auth:recover-super-admin` / `server/db/recoverSuperAdmin.ts`):**
   - Verifies live `current_database()` safety via `verifyOperatorDatabaseTarget` (using the caller's environment source consistently, rejecting Level 1/2/system/unexpected targets) and forbids passing passwords on CLI flags (`assertNoSecretCliArguments`) so secrets never expose via process listings.
   - **Read-Only Inspection (`--mode=inspect` / `--dry-run`, default):** Reports non-sensitive `super_admin` status (`id`, `email`, `isActive`, active refresh-token count) with zero database mutations.
   - **Credential Rotation & Accidental Lockout Recovery (`--mode=rotate --confirm=ROTATE_SUPER_ADMIN [--reactivate]`):** Reads `SUPER_ADMIN_RECOVERY_PASSWORD` from operator env, validates strength via `@ransora/shared` `validateStrongPassword`, hashes with `crypto.scrypt`, locks the sole `super_admin` row `FOR UPDATE` inside a PostgreSQL transaction, updates `password_hash` (and optionally sets `is_active = TRUE` when `--reactivate` is passed), atomically revokes all active `refresh_tokens` belonging to that `super_admin`, and emits a structured audit log event (`operator.super_admin.credential_rotated`). Requires additional `--confirm-production` + `OPERATOR_REASON` (>= 8 chars) in `NODE_ENV=production`.
   - **Controlled Replacement of Unusable Account (`--mode=replace --confirm=REPLACE_SUPER_ADMIN --outgoing-email=<email> [--demote-to=member|admin] [--keep-outgoing-active]`):** Never runs automatically during `rotate` or `bootstrap`. Inside one atomic PostgreSQL transaction (`BEGIN ... COMMIT`), locks the outgoing `super_admin` `FOR UPDATE`, verifies `--outgoing-email`, revokes all active `refresh_tokens`, demotes (and by default disables) the outgoing account, and inserts the replacement `super_admin` from `SUPER_ADMIN_NAME` / `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` env vars while preserving `uq_users_single_super_admin` (rolling back cleanly on email conflict or constraint error). Requires `--confirm-production` + `OPERATOR_REASON` in `NODE_ENV=production`.
2. **Manual DBA Maintenance Window Procedure (Fallback):** If executing directly via `psql` when application runtime access is unavailable:
   - First generate a compliant `scrypt$16384$8$1$<saltHex>$<hashHex>` digest offline via Node (`server/src/security/passwordHash.ts`).
   - Execute `BEGIN;`: revoke all active `refresh_tokens` for the outgoing/locked `super_admin`, either update `password_hash` (and `is_active = TRUE`) OR demote outgoing `role` before inserting/promoting the replacement `super_admin` row, verify `SELECT COUNT(*) FROM users WHERE role = 'super_admin' = 1`, then `COMMIT;`.
   - Archive the incident ticket, operator identity, UTC timestamp, and SQL transaction transcript separately because manual `psql` execution bypasses Pino `auditLogger`.

---

## 4. Security, Session & Audit Guarantees

- **Database-Authoritative Verification:** Every authenticated request verifies an HS256 access JWT and then queries `userRepository.findById()` so live `role` and `is_active` override potentially stale JWT claims immediately.
- **Password & Session Revocation:** Updating one's password (`POST /api/auth/change-password`) verifies `currentPassword`, updates `password_hash` with `crypto.scrypt`, transactionally revokes all active `refresh_tokens` for that user, and clears the `ransora_rt` `HttpOnly` cookie.
- **Structured Audit Logging:** Every administrative governance query/mutation (`allowed` and `denied`) emits a structured JSON audit record via `auditLogger` (`pino`) capturing `audit: true`, `event`, `actorAdminId`, `actorEmail`, `targetType`, `targetId`, `previousValues`, `newValues`, `outcome`, `requestId`, `ipAddress`, `userAgent`, and UTC `timestamp`. All passwords, secrets, cookies, JWTs, and token hashes are excluded/redacted. As noted in `docs/DATABASE.md` §9.3, standard Pino operational logs are operational stdout streams and do not provide standalone cryptographic immutability; deployment log shipping to append-only / WORM storage and external incident-ticket archiving for out-of-band operator actions are required for tamper-resistant audit retention.

### 4.1 Access-Token Revocation Design & Trade-Off Evaluation

- **Current Design:** Access tokens are short-lived HS256 JWTs (`JWT_ACCESS_EXPIRES_IN`, defaulting to `15m`), paired with opaque HMAC-SHA256 `refresh_tokens` persisted in PostgreSQL:
  - After `POST /api/auth/logout`, `POST /api/auth/logout-all`, or `POST /api/auth/change-password`, **all targeted `refresh_tokens` rows are revoked transactionally** so sessions cannot be renewed or rotated once expired or replayed.
  - Because no server-side JWT deny-list or per-user `token_version` claim exists on `users`, an already-issued access JWT stays cryptographically valid until its short `exp` window elapses (`<= 15m`) after `logout`, `logout-all`, or `changePassword`.
  - Crucially, **account disablement (`is_active = FALSE`), deletion, and global role updates take effect immediately on the very next protected request** because `requireAuth` ([authenticate.ts](../server/src/middleware/authenticate.ts)) queries `userRepository.findById()` on every protected API call.
- **Trade-Off Evaluation (`token_version` / Deny-List vs. Current Design):**
  - Introducing a `token_version` column on `users` would require an additional schema migration (`007`) and would invalidate _every_ concurrent device session whenever a user logs out of one browser unless per-session JTI allow-lists or Redis/SQLite deny-lists were maintained alongside every request.
  - Maintaining a SQL/Redis JTI deny-list adds storage cleanup, cache invalidation, and write/read overhead on every logout and authenticated request.
  - **Decision:** Keep the `15m` access TTL + database-authoritative `requireAuth` lookup + stateful refresh-token family revocation for Level 3 P3.4; this cleanly balances low infrastructure complexity with immediate disablement/role enforcement and bounded exposure windows. If future threat models mandate immediate sub-second single-JWT revocation upon user-initiated password changes or `logout-all`, an indexed/in-memory JTI deny-list (or targeted `token_version` bump strictly for `changePassword`/`logout-all`) can be layered behind `requireAuth` cleanly without altering client contracts.

---

## 5. Consequences

- **Positive:** Prevents peer admin escalation/coup scenarios, ensures deterministic single root governance via PostgreSQL constraints rather than application-only checks, preserves complete separation from tenant project ownership, and avoids fragile auto-promotion logic during migrations.
- **Trade-offs:** Operators must provision the first `super_admin` out-of-band before using `PATCH /api/admin/users/:userId/role`, and rotating/replacing the sole `super_admin` requires an explicit transactional maintenance step rather than an API call.
