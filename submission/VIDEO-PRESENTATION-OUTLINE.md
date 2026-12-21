# Level 2 Video Presentation Outline

Target length: 4–6 minutes. Show the real running application, not slides. Hide `.env` and any terminal output containing credentials.

## Before you record

- PostgreSQL running; `npm run db:verify` shows 3 projects and 6 tasks.
- Two terminals ready: `npm run dev:server`, `npm run dev:client`.
- Browser at 1440×900, zoom 100%, console closed.
- Have `server/prisma/schema.prisma`, `README.md` and a migration file open in the editor (no `.env`).

## Script

**0:00 — Introduction (20 s)**
"Hi, I'm Nwokoma Ransom Chidubem. This is Ransora DevTrace Level 2, my project for the Codveda Full-Stack Development Internship — a React and PostgreSQL task tracker covering Task 1, Frontend with a JavaScript Framework, and Task 3, Database Integration."

**0:20 — From Level 1 to Level 2 (30 s)**
Level 1 was vanilla JavaScript with an in-memory store. Level 2 rebuilds the interface in React with TypeScript and moves the data into PostgreSQL through Prisma.

**0:50 — The application (60 s)**
- Show the dashboard: **API Connected** badge, summary cards, projects in the sidebar.
- Search a task, filter by status **Completed**, priority and project (point out that filtering happens on the server).
- Open **Details** on a task.

**1:50 — Create, edit, status (60 s)**
- Create a project, then a task in it.
- Change status inline to **Completed**; the summary card updates from the database.
- Try a duplicate project name to show the validation message and preserved input.
- Show that a project with tasks cannot be deleted.

**2:50 — Frontend code (45 s)**
Briefly show `client/src/hooks/useTasks.ts` (debounced search, request cancellation, server-confirmed updates) and the reusable components folder.

**3:35 — Backend and Prisma (60 s)**
- Show the layered folders (routes → controllers → services → repositories).
- Open `server/prisma/schema.prisma`: `Project` and `Task` models and the relation with `onDelete: Restrict`.
- Open a repository to show Prisma queries, and a migration to show constraints and indexes.
- Mention that SQL migrations stay authoritative for PostgreSQL features such as the case-insensitive unique index and `CHECK` constraints.

**4:35 — Reliability (30 s)**
Stop the API: badge turns **Disconnected** with a Retry option. Restart it, click Retry, and show the records persisted.

**5:05 — Testing and wrap-up (30 s)**
Show the passing `npm test` summary (shared, server against a separate test database, and client tests). Close with what you learned and what you would do next.

## Talking points

- Shared TypeScript contracts and validators used by both client and server
- Server-confirmed UI updates (no optimistic state)
- Separate development and test databases with a live `current_database()` safety check
- Honest scope: no authentication at this level
