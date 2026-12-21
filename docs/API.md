# REST API Reference

Base URL (development): `http://localhost:5000/api`. The Vite dev server proxies `/api` to it, so the frontend calls `/api/...`.

## Envelopes

Success:

```json
{ "success": true, "data": {}, "meta": { "count": 6 }, "message": "optional" }
```

`meta.count` is returned on collection endpoints; `message` on deletes.

Error:

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Task validation failed.", "details": ["title must be between 3 and 120 characters."] } }
```

## Error Codes

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Invalid body, query or id (all problems reported in `details`). |
| `INVALID_JSON` | 400 | Malformed JSON body. |
| `PAYLOAD_TOO_LARGE` | 413 | Body over 100 kb. |
| `NOT_FOUND` | 404 | Unknown route. |
| `TASK_NOT_FOUND` | 404 | No task with that id. |
| `PROJECT_NOT_FOUND` | 404 | No project with that id. |
| `PROJECT_NAME_CONFLICT` | 409 | Project name already exists (case-insensitive). |
| `PROJECT_HAS_TASKS` | 409 | Cannot delete a project that still has tasks. |
| `DATABASE_UNAVAILABLE` | 503 | PostgreSQL unreachable. |
| `INTERNAL_SERVER_ERROR` | 500 | Unexpected error (details never exposed). |

## Health

| Method | Path | Description |
|---|---|---|
| GET | `/health` | `{ status, service, environment, database, uptimeSeconds, timestamp }`. Returns 503 `DATABASE_UNAVAILABLE` if the database check fails. |

## Projects

| Method | Path | Description |
|---|---|---|
| GET | `/projects?status=` | List projects (sorted by name, case-insensitive) with `taskCount` and `completedTaskCount`. |
| GET | `/projects/:id` | One project. |
| POST | `/projects` | Create. Body: `name` (2–80, required), `description` (≤500), `status`. |
| PUT | `/projects/:id` | Full replacement; omitted optional fields reset to defaults. |
| PATCH | `/projects/:id` | Partial update; at least one recognized field required. |
| DELETE | `/projects/:id` | Delete an empty project; 409 `PROJECT_HAS_TASKS` otherwise. |

Project: `{ id, name, description, status, taskCount, completedTaskCount, createdAt, updatedAt }` — `status` is `active | completed | archived`.

## Tasks

| Method | Path | Description |
|---|---|---|
| GET | `/tasks?status=&priority=&projectId=&search=` | List tasks, newest first, with joined `projectName`. All filters optional and combinable. |
| GET | `/tasks/summary?projectId=` | `{ total, todo, inProgress, inReview, done }` from a single grouped query; optional project scope. |
| GET | `/tasks/:id` | One task. |
| POST | `/tasks` | Create. Body: `projectId`, `title` (3–120) required; `description`, `status`, `priority`, `assignee`, `dueDate` (`YYYY-MM-DD`) optional. |
| PUT | `/tasks/:id` | Full replacement (may move the task to another project). |
| PATCH | `/tasks/:id` | Partial update, e.g. `{ "status": "done" }`. |
| DELETE | `/tasks/:id` | Delete a task. |

Task: `{ id, projectId, projectName, title, description, status, priority, assignee, dueDate, createdAt, updatedAt }`.

- `status`: `todo | in-progress | in-review | done` (the UI labels `done` as **Completed**; sending `"Completed"` is rejected).
- `priority`: `low | medium | high`.
- `dueDate`: `YYYY-MM-DD` or `null`; impossible dates such as `2026-02-31` are rejected.
- `search` matches title, description, assignee and project name, case-insensitively; `%` and `_` are treated literally.
- `:id` must be a positive integer, otherwise 400 `VALIDATION_ERROR`.
