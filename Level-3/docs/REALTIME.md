# Ransora DevTrace Level 3 — Real-Time Socket.IO Architecture (Phase 4)

- **Server Entry:** [`server/src/realtime/socketServer.ts`](../server/src/realtime/socketServer.ts) attached to the single `http.Server` in [`server/src/server.ts`](../server/src/server.ts)
- **Shared Contracts:** [`shared/src/contracts/realtime.ts`](../shared/src/contracts/realtime.ts)
- **Endpoint Path:** `/socket.io`

---

## 1. Transport, CORS & Explicit Origin Validation

- **Transports:** `['websocket', 'polling']` (`allowEIO3: false`, Engine.IO v4). Supporting HTTP long-polling alongside WebSocket improves compatibility behind restrictive corporate proxies and local dev environments.
- **Timers & Buffers:** `pingInterval = 25000ms`, `pingTimeout = 20000ms`, `connectTimeout = 15000ms`, `maxHttpBufferSize = 16384` bytes (`16 KB`), and per-event serialized JSON cap `8192` bytes (`8 KB`).
- **Dual-Layer Origin Protection ([`socketOriginGuard.ts`](../server/src/realtime/socketOriginGuard.ts)):**
  - Socket.IO CORS (`credentials: true`) never uses wildcards (`*`); allowed origins derive from `resolveCsrfAllowedOrigins` (`CORS_ORIGIN`, plus local dev server origins outside `production`).
  - Engine.IO `allowRequest` explicitly enforces `validateSocketHandshakeOrigin(req.headers.origin, allowedOriginSet)` **before** completing polling or WebSocket upgrades—rejecting missing `Origin`, duplicated array `Origin`, `"null"`, malformed URLs, credentialed origins (`user:pass@`), paths, and lookalike/untrusted domains.

---

## 2. Authentication Handshake ([`socketAuthMiddleware.ts`](../server/src/realtime/socketAuthMiddleware.ts))

1. **Handshake Payload Only:** Expects the existing short-lived HS256 access JWT at `socket.handshake.auth.token`.
2. **Query Token Rejection:** Rejects connections supplying `token`, `access_token`, `accessToken`, `jwt`, `auth`, or `bearer` query parameters (`TOKEN_INVALID`) to avoid leaking credentials into access logs/history.
3. **JWT + Database-Authoritative Verification:** Verifies signature, `type === 'access'` (refresh tokens rejected), `sub`, `jti`, `iat`, and `exp` using `accessTokenService.verifyAccessToken()`, then loads live DB user state via `userRepository.findById(claims.userId)`.
4. **Live Account & Role Authority:** Rejects missing (`TOKEN_INVALID`) or disabled (`ACCOUNT_DISABLED`) accounts, uses the live PostgreSQL `role` (never trusting stale JWT `role` claims), and never logs JWTs or secrets.

---

## 3. Server-Controlled Private Rooms & Event Contracts

- **Private Rooms ([`userRooms.ts`](../server/src/realtime/userRooms.ts)):** Authenticated sockets join only server-derived `user:<authenticated-user-id>`. Arbitrary client room-subscription events (`join`, `leave`, `subscribe`, `project:join`, etc.) are not exposed and trigger `realtime:error` (`FORBIDDEN`). Global `admin` and `super_admin` accounts cannot subscribe to or read another user's `user:<id>` room.
- **Typed Events (`shared/src/contracts/realtime.ts`):**
  - `S -> C` `realtime:ready` — `{ user: UserPublic, room, connectedAt, expiresAt }`
  - `S -> C` `realtime:error` — `{ code: ApiErrorCode, message }`
  - `S -> C` `notification:created` — `{ notification: Notification }` (strictly sanitized DTO via `sanitizeNotificationDto`)
  - `S -> C` `notification:updated` — `{ notification: Notification }` (single notification read sync)
  - `S -> C` `notification:read-all` — `{ recipientId, updatedCount }` (bulk read sync)
  - `C -> S` `realtime:ping` — optional `{ clientTime?: string }`, validated ack `{ ok: true, serverTime, userId }`

---

## 4. Post-Commit Delivery Mechanism & Guarantees

- Services ([`projectMembershipService.ts`](../server/src/services/projectMembershipService.ts), [`projectOwnershipService.ts`](../server/src/services/projectOwnershipService.ts), [`taskService.ts`](../server/src/services/taskService.ts), [`notificationService.ts`](../server/src/services/notificationService.ts)) inject an abstract `RealtimePublisher` interface (`realtimeTypes.ts`) lazily bound to the Socket.IO server in `app.ts` / `server.ts` with zero circular imports.
- Persistent notifications are always written inside PostgreSQL `runInTransaction` transactions first. Real-time events emit **only after the database transaction resolves/commits**; rolled-back transactions emit zero events.
- **Delivery Model:** **Best-effort real-time push backed by durable PostgreSQL persistence and HTTP retrieval (`/api/notifications`)**. Exactly-once or guaranteed delivery across arbitrary client network drops is intentionally not claimed without a transactional outbox table, and disconnected/offline users retrieve all persisted notifications cleanly over HTTP upon reconnect.

---

## 5. Token Expiration, Account Deactivation & Rate Limits

- **JWT Expiration Enforcement:** Each socket schedules a bounded `setTimeout` matching `claims.expiresAt * 1000 - Date.now()`. Upon expiry, the server emits `realtime:error` (`TOKEN_EXPIRED`) and calls `socket.disconnect(true)`—requiring fresh HTTP authentication before reconnecting.
- **Account Deactivation Invalidation:**
  1. **Immediate Targeted Invalidation:** After `adminGovernanceService.updateUserActiveStatus(..., false)` commits in PostgreSQL, it invokes `realtimePublisher.disconnectUserSockets(userId, { code: 'ACCOUNT_DISABLED', ... })`, closing all open sockets in `user:<id>` immediately.
  2. **Defense-in-Depth Revalidation:** A single-flight periodic sweep (`DEFAULT_SOCKET_REVALIDATION_INTERVAL_MS = 60_000`) queries live DB status for connected users—disconnecting accounts deleted or disabled out-of-band (e.g., direct SQL / CLI) and updating live DB roles in memory (bounded worst-case propagation delay equal to `revalidationIntervalMs` for non-HTTP DB edits).
- **Rate Limits & Abuse Guards ([`socketRateLimiter.ts`](../server/src/realtime/socketRateLimiter.ts), [`socketEvents.ts`](../server/src/realtime/socketEvents.ts)):**
  - Sliding-window per-IP Engine.IO handshake rate limit (`DEFAULT_SOCKET_HANDSHAKE_MAX_ATTEMPTS = 40` per `60s`, honoring `TRUST_PROXY` consistently).
  - Sliding-window per-socket incoming event flood limit (`DEFAULT_SOCKET_EVENT_MAX_COUNT = 25` per `5s`), emitting `RATE_LIMITED` and disconnecting abusive clients.
  - Strict argument JSON validation and payload size checks (`8 KB` event limit, `16 KB` transport `maxHttpBufferSize`).

---

## 6. Shutdown Sequence & Scaling Limitations

- Graceful shutdown (`SIGINT` / `SIGTERM` in `server.ts`) runs idempotently inside `shutdownTimeoutMs`:
  1. Stops `TokenCleanupScheduler`.
  2. Closes idle HTTP keep-alive connections and calls `socketServer.close()` (rejects new handshakes, clears revalidation & expiry timers, disconnects active sockets via `io.disconnectSockets(true)`, closes Socket.IO engine).
  3. Closes `http.Server` (if still open) and shuts down Prisma + `pg.Pool` (`shutdownDatabase()`).
- **Single-Instance Scope:** `socketsByUser`, handshake rate limits, and event limiters run in-process for single-origin / single-instance deployment. Multi-instance horizontal scaling requires a distributed Socket.IO adapter (e.g., Redis Streams/PubSub), shared rate-limit storage, and sticky sessions (explicitly out of scope for Phase 4).
