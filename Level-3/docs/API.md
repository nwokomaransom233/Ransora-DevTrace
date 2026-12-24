# Ransora DevTrace Level 3 — REST API & HTTP Lifecycle Specification

- **Base Path:** `/api`
- **Transport & Middleware Stack ([`server/src/app.ts`](../server/src/app.ts)):**
  1. `x-powered-by` disabled; `trust proxy` hop count configured from `TRUST_PROXY` (`1` when enabled so `express-rate-limit` uses trusted proxy headers safely without permissive bypass).
  2. `helmet()` HTTP security headers.
  3. `cors()` strict allowlist resolved from `CORS_ORIGIN` (`credentials: true` for the `HttpOnly` refresh cookie).
  4. `compression()` gzip/deflate HTTP compression.
  5. Pino HTTP request logging (`X-Request-Id` correlation IDs; authorization and cookie headers omitted/redacted).
  6. `express.json({ limit: '100kb' })` + `cookieParser()`.
  7. Modular `/api` routers setting `Cache-Control: no-store`.
  8. `notFoundHandler` (`404 NOT_FOUND`) and centralized `errorHandler` (domain mapping via `AppError.ts`; zero stack traces, SQL text, or secrets in responses).

---

## Response Envelopes

All endpoints use canonical envelopes from [`shared/src/contracts/api.ts`](../shared/src/contracts/api.ts):

- **Success:** `{ success: true, data: TData, meta?: TMeta, message?: string }`
- **Error:** `{ success: false, error: { code: ApiErrorCode, message: string, details?: string[] } }`
- **Paginated Collections:** `meta` uses `PaginationMeta` (`count`, `total`, `limit`, `offset`, `page`, `totalPages`, `hasMore`).
- **Notifications Collection (`GET /api/notifications`):** Extends `PaginationMeta` with `unreadCount` via `NotificationListMeta` (`{ ...PaginationMeta, unreadCount: number }`) inside `meta`.
- **Deletions (`DELETE /api/projects/:id`, `DELETE /api/tasks/:id`):** Return `DeleteConfirmationPayload` (`{ id: number, deleted: true }`).

---

## Operational Health Endpoints

- `GET /api/health/live` — Unauthenticated process liveness (`200 OK`, `{ status: 'ok', check: 'liveness', service, uptimeSeconds, timestamp }`). Does not query PostgreSQL.
- `GET /api/health/ready` & `GET /api/health` — Unauthenticated readiness probing PostgreSQL connectivity (`200 OK` when connected with `{ status: 'ok', check: 'readiness', service, database: 'connected', uptimeSeconds, timestamp }`; `503 Service Unavailable` with `{ success: false, error: { code: 'DATABASE_UNAVAILABLE', message } }` when disconnected). Never exposes database names, connection strings, error codes, or environment names.
- All three health endpoints are exempt from `apiRateLimiter`.

---

## Endpoint Summary

### Authentication (`/api/auth`)

- `POST /api/auth/register` — Public user registration (always creates `role = 'member'`; rejects client-supplied `role`; sets `HttpOnly; SameSite=Lax; Path=/api/auth` refresh cookie `ransora_rt`).
- `POST /api/auth/login` — Credential verification (`crypto.scrypt`), active check, issues access JWT + refresh cookie.
- `POST /api/auth/refresh` — CSRF Origin/Referer guarded; transactionally locks user + token (`FOR UPDATE`), rotates refresh token, and revokes entire session family on reuse detection.
- `POST /api/auth/logout` — CSRF Origin/Referer guarded; revokes presented refresh token and clears `ransora_rt`.
- `POST /api/auth/logout-all` — Bearer authenticated; revokes all active refresh sessions for the user.
- `GET /api/auth/me` — Bearer authenticated (DB-authoritative `UserPublic`).
- `POST /api/auth/change-password` — Bearer authenticated; verifies current password under row lock, updates `scrypt` hash, revokes all refresh sessions atomically, clears `ransora_rt`.

### Users (`/api/users`)

- `GET /api/users/search?q=&limit=` — Authenticated collaborator lookup returning active `UserSummary[]` excluding self.
- `PATCH /api/users/me` — Authenticated display-name update (`validateUpdateProfileNameInput`).

### Projects, Memberships & Ownership (`/api/projects`)

- `GET /api/projects` (`?status=&search=`) & `GET /api/projects/search` (`?q=&status=`)
- `POST /api/projects` (creator becomes `owner`)
- `GET /api/projects/:id`, `PUT /api/projects/:id`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id` (`owner` only; returns `409 PROJECT_HAS_TASKS` if tasks remain)
- `POST /api/projects/:id/transfer-ownership` (`owner` only; transfers ownership atomically to an existing active member and demotes previous owner to `editor`)
- `GET /api/projects/:id/members`, `GET /api/projects/:id/members/me`
- `POST /api/projects/:id/members` (`owner` only; invites active collaborator as `editor` or `viewer`)
- `PATCH /api/projects/:id/members/:userId` (`owner` only; toggles `editor`/`viewer`, blocks `owner` change with `409 OWNER_ROLE_IMMUTABLE`)
- `DELETE /api/projects/:id/members/:userId` (`owner` only; unassigns member's tasks cleanly via `ON DELETE SET NULL (assignee_id)`)

### Tasks (`/api/tasks`)

- `GET /api/tasks/summary?projectId=` — Scoped to user's authorized project memberships.
- `GET /api/tasks/search?q=` & `GET /api/tasks` — Paginated, membership-scoped, using PostgreSQL `to_tsvector` + GIN index (`idx_tasks_fts_gin`) for full-text search (returning empty items for punctuation-only queries).
- `POST /api/tasks`, `GET /api/tasks/:id`, `PUT /api/tasks/:id`, `PATCH /api/tasks/:id`, `PATCH /api/tasks/:id/status`, `PATCH /api/tasks/:id/assignee`, `DELETE /api/tasks/:id` — Enforces `owner | editor` write access, `viewer` read-only limits, relational active-member `assigneeId`, and dual-project permission checks on cross-project moves.

### Notifications (`/api/notifications`)

- `GET /api/notifications`, `GET /api/notifications/unread-count`, `POST /api/notifications/read-all`, `GET /api/notifications/:id`, `PATCH /api/notifications/:id/read` — Strictly isolated to `recipientId = authUser.id` (including blocking cross-user access by `admin` and `super_admin` with `403 FORBIDDEN`).

### Administration Governance (`/api/admin`)

- `GET /api/admin/users` — Restricted strictly to `super_admin` (emits Pino audit record).
- `PATCH /api/admin/users/:userId/role` — Restricted strictly to `super_admin`; appoints or revokes `admin | member` (`super_admin` is immutable via HTTP; self-modification blocked with `409 SELF_MODIFICATION_FORBIDDEN`).
- `PATCH /api/admin/users/:userId/status` — Restricted to `super_admin | admin`; updates active status (`admin` cannot modify self, peer `admin`, or `super_admin`; deactivation atomically revokes refresh tokens).

---

## Background Refresh-Token Cleanup Lifecycle

[`server/src/server.ts`](../server/src/server.ts) starts [`createTokenCleanupScheduler`](../server/src/services/tokenCleanupScheduler.ts) (default interval `1h`, retention `30` days, batch `1000`) wrapping `refreshTokenRepository.cleanupQuiescentExpiredTokens`:

- Enforces single-flight execution (skips overlapping ticks while a sweep is running).
- Logs sweep failures safely without unhandled promise rejections.
- During `SIGINT` / `SIGTERM` graceful shutdown, stops scheduling new sweeps and awaits any in-flight sweep before closing the HTTP server (`10s` drain timeout) and shutting down Prisma + `pg.Pool`.
- _Single-instance scope:_ In-process intervals fit single-instance deployments; multi-replica production deployments should move retention sweeps to an external coordinator or scheduled database job.
