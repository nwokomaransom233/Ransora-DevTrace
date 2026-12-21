# LinkedIn Post Draft — Level 2

> Draft only. Nothing has been posted. Edit it in your own voice, attach the demo video, and add the repository link only if you decide to publish the code. Check the official Codveda instructions for any required tags or wording.

---

I've completed **Level 2** of my Full-Stack Development Internship at Codveda Technologies, and the project is **Ransora DevTrace**.

I rebuilt my Level 1 task tracker as a production-style full-stack app:

⚛️ **Frontend:** React 19 + TypeScript + Vite, with functional components, custom hooks, loading and error states, and reusable UI components
🛠️ **Backend:** Node.js + Express 5 with a layered architecture (routes → controllers → services → repositories)
🗄️ **Database:** PostgreSQL 17 with Prisma ORM — Project and Task models, a one-to-many relationship, indexes, constraints and validation before saving
✅ **Quality:** shared TypeScript validation between client and server, and 100+ automated tests running against a separate test database

What I learned along the way:
• Keeping the SQL migrations as the source of truth while adding Prisma on top, so database features like check constraints and a case-insensitive unique index stayed intact
• Designing the UI around server-confirmed data instead of optimistic updates
• Protecting the development database from tests with a live `current_database()` check

Thank you to Codveda Technologies for the opportunity to build and learn.

🎥 Demo video: [attach video]

#CodvedaAchievements #CodvedaProjects #FullStackDevelopment #React #TypeScript #NodeJS #ExpressJS #PostgreSQL #Prisma #WebDevelopment #SoftwareEngineering

---

**Before posting:** tag the Codveda Technologies page in the way their instructions ask, confirm the test count in your final run, and review the video for any visible credentials.
