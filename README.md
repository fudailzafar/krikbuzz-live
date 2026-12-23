# Krikbuzz Live

A real-time cricket match centre: live score, ball-by-ball feed, over predictions, fan chat and AI answers grounded in match data. Built solo for Round 2 of India AI Open (Full Stack Developer, Build level).

**Live link:** not deployed yet

## Setup

Needs Node 20.19 or newer. You don't need to install a database: without a `DATABASE_URL`, the server uses [PGlite](https://pglite.dev), which is Postgres running inside Node.

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:5173.

| Command | What it does |
|---|---|
| `npm run dev` | Server and web app, with reload |
| `npm test` | All tests |
| `npm run typecheck` | Type checks |
| `npm run build && npm start` | Production build on http://localhost:3000 |
| `npm run db:generate` | Creates a migration after a schema change |

Migrations run when the server starts.

## Test logins

Added with authentication.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Auth and roles | Tables only |
| M2 | Live feed | Tables only |
| M3 | Realtime | Not started |
| M4 | Predictions | Tables only |
| M5 | Fan chat | Tables only |
| M6 | AI | Not started |
| M7 | Product quality | Not started |

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 23 Dec | Claude Code | Planning the stack and schedule. Wrote the project setup, database schema, health check and tests from that plan. |
