# Ransora DevTrace (Level 3) — Frontend Architecture & Integration Specification

This document describes the Phase 5 React 19 + TypeScript + Vite 6 frontend integration connected to the Express 5 REST API (`/api/*`) and Socket.IO (`/socket.io`) server in `C:\Users\USER\Downloads\Ransora-DevTrace-Level-3`.

## 1. Module Structure (`client/src/`)

| Layer                     | Location                                                                                                    | Responsibility                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entry & Routing           | `main.tsx`, `App.tsx`, `app/RouteGuards.tsx`                                                                | Router composition, `AuthProvider` / `RealtimeProvider` nesting, route guards (`ProtectedRoute`, `GuestOnlyRoute`, `RoleRoute`), `React.lazy` route splitting                              |
| Design System             | `styles/tokens.css`, `styles/layout.css`, `styles/components.css`, `components/ui/*`                        | Reusable navy sidebar + light workspace tokens, buttons, accessible form inputs, modal/confirm dialogs, status/role badges, alerts, pagination, toasts                                     |
| Services                  | `services/httpClient.ts`, `services/*Api.ts`, `services/socketClient.ts`                                    | Centralized fetch client (`credentials: 'include'`, Bearer headers, AbortSignal forwarding, single-flight retry), modular domain API wrappers, typed Socket.IO client factory              |
| Session & Real-Time State | `context/AuthContext.tsx`, `context/RealtimeContext.tsx`                                                    | In-memory access JWT & `UserPublic` state, single-flight refresh mutex with session-epoch guard, single Socket.IO connection lifecycle, notification baseline sync + live deduplication    |
| Feature Views             | `pages/*`, `features/projects/*`, `features/tasks/*`                                                        | Login, Register, Dashboard, Projects, Project Detail (members + ownership transfer), Tasks (FTS + pagination + inspector), Notifications, Profile/Security, and role-scoped Administration |
| Helpers                   | `lib/env.ts`, `lib/errors.ts`, `hooks/useDebouncedValue.ts`, `hooks/useApiHealth.ts`, `utils/formatters.ts` | Configurable same-origin URL resolution, structured error normalization, debounced search, readiness polling, and UTC date/status formatters (`done` → `Completed`)                        |

## 2. Authentication & Session Security

- **Zero Browser Storage for Tokens:** Access JWTs stay strictly in React memory (`AuthContext`), and refresh tokens stay exclusively in the backend `HttpOnly` `SameSite=Lax` cookie (`ransora_rt`, `Path=/api/auth`). Neither `localStorage` nor `sessionStorage` stores credentials.
- **Startup Session Restoration:** On initial load, `AuthProvider` triggers one `POST /api/auth/refresh` request (`credentials: 'include'`). Route guards hold on a loading state while `status === 'initializing'` to avoid flashing `/login` on active browser sessions.
- **Single-Flight Refresh Mutex:** Concurrent `401 TOKEN_EXPIRED` HTTP responses and Socket.IO `realtime:error` (`TOKEN_EXPIRED` / `UNAUTHORIZED`) events share a single in-flight `refreshSession()` promise. A monotonically incremented `sessionEpochRef` discards stale refresh completions across rapid sign-in/sign-out transitions.
- **Loop Prevention:** Authentication endpoints (`/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/logout`) set `skipAuthRefresh: true`, and regular API calls attempt refresh at most once before throwing `ApiClientError`.
- **Password Change Handling:** Because `POST /api/auth/change-password` revokes all refresh sessions and clears `ransora_rt` on the backend, `ProfilePage` cleanly terminates the client session after success and routes to `/login` with a confirmation notice.

## 3. Real-Time Socket.IO Integration

- **Transport & Proxy:** `client/vite.config.ts` proxies both `/api` and `/socket.io` (`ws: true`, `changeOrigin: true`) to `http://localhost:5000` in development and preview modes, matching production single-origin serving.
- **Authenticated Handshake Only:** `createRealtimeSocket` supplies `{ auth: { token } }` and never appends access tokens to URL query parameters or emits unpermitted client room join requests (`user:<id>` membership is assigned strictly server-side).
- **HTTP + Socket Synchronization:** On authentication and reconnect, `RealtimeProvider` hydrates the persisted list and `meta.unreadCount` from `GET /api/notifications`. Incoming `notification:created` events are deduplicated by `notification.id`, `notification:updated` reconciles unread counts cleanly, and `notification:read-all` synchronizes unread indicators across tabs.
- **Immediate Invalidations:** Receiving `realtime:error` with `ACCOUNT_DISABLED` terminates the local session, removes socket listeners, disconnects the socket, and surfaces the deactivation notice on `/login`. Sign out and unmount likewise remove all listeners and close the socket cleanly.

## 4. Backend-Authoritative Authorization & Search Notes

- **Global Roles (`ADR-001`):** Public registration (`RegisterPage`) never sends `role`. The `Administration` sidebar item appears only for `super_admin` and `admin`. On `/admin`:
  - `super_admin` manages the paginated directory (`GET /api/admin/users`), appoints/revokes `admin` or `member` roles (`PATCH /api/admin/users/:userId/role`, excluding `super_admin` and self), and toggles active status.
  - Ordinary `admin` accounts do not call `GET /api/admin/users` (backend enforces `403`) and instead use `GET /api/users/search` plus `PATCH /api/admin/users/:userId/status` for permitted member moderation.
- **Project Permissions (`owner` / `editor` / `viewer`):** `ProjectDetailPage` reads `GET /api/projects/:id/members/me` permissions to tailor controls (edit, collaborator management, ownership transfer, delete), while the backend enforces every rule authoritatively.
- **Task Assignment & Full-Text Search:** Assignees are chosen exclusively from active members returned by `GET /api/projects/:id/members`. Task search calls `GET /api/tasks/search` backed by PostgreSQL GIN full-text matching (`to_tsvector`), so punctuation-only or non-stemmed queries truthfully display an empty state.

## 5. Verification

Automated Vitest + React Testing Library specs under `tests/client/` verify routing guards, `AuthProvider` single-flight refresh and loop guards, `RegisterPage` payload safety, `ProfilePage` password revocation flow, project permission gating, `409 PROJECT_HAS_TASKS` confirmation feedback, task status updates, pagination, empty GIN search states, Socket.IO notification deduplication and disconnect lifecycles, and role-scoped `/admin` behavior.
