# Krikbuzz Live

A real-time cricket match centre: live score, ball-by-ball feed, over predictions, fan chat and AI answers grounded in match data. Built solo for Round 2 of India AI Open (Full Stack Developer, Build level).

How it works: [ARCHITECTURE.md](ARCHITECTURE.md). Why it looks the way it does: [DESIGN.md](DESIGN.md).

**Live link:** https://krikbuzz-live-production-7a7984fa.up.railway.app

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
| `npm test` | All tests. `tests/contract.test.ts` follows the contract line by line. Set `TEST_DATABASE_URL` to an empty Postgres to also test the prediction lock there |
| `npm run test:load` | Realtime test with 50 clients against a running server. Add `-- https://your-site` to test a live link |
| `npm run typecheck` | Type checks |
| `npm run build && npm start` | Production build on http://localhost:3000 |
| `npm run db:generate` | Creates a migration after a schema change |

Migrations run when the server starts.

`.env.example` explains each variable. In production, `DATABASE_URL` and `JWT_SECRET` are required and the server won't start without them. `GEMINI_API_KEY` and `GROQ_API_KEY` are optional. Without them there is no commentary, innings summaries show plain facts, "Ask the match" answers only the commonest questions, and chat is checked by our own word list and patterns only.

## Test logins

Created when the server starts, from the `ADMIN_*` and `FAN_*` variables. With the values in `.env.example`, these work locally:

| Role | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.test` | `local-fan-pass` |
| Admin | `admin@krikbuzz.test` | `local-admin-pass` |

On the live link, log in as a fan with `fan@krikbuzz.test` and `fan-142060`. The live admin password is not in this public repo.

Anyone can also sign up as a fan. Signup can't create an admin.

## The demo match

The match with id `demo` starts with the server and never stops. It bowls a ball every 2.5 seconds, and when a match ends the next one begins. Teams and players are invented.

It cycles through 10 generated matches. The same number always generates the same match, which lets the server carry on from the right ball after a restart.

A second match, `exhibition`, waits for an admin to start it with `POST /api/matches/exhibition/simulate`. It plays once, and can be started again when it ends. Watch it at `/?match=exhibition`.

## Predictions

`over` is zero-based, like the `over` on every ball. While `"over": 6` is being bowled, the next over is `7`. The app shows this to fans as "8th over".

An over can be predicted until its first ball. The app offers the next over; the API also accepts later overs. After the 20th over of the first innings, the next over is innings 2, over 0. Both innings count towards one leaderboard, which starts fresh when the demo begins a new match.

The first over of a new demo match can't be predicted, because the match begins with its first ball.

## Fan chat

Anyone can read the chat. Logged-in fans can post up to 300 characters.

| Response | When |
|---|---|
| `201` | Posted, and sent to everyone watching that match |
| `422` | Blocked as abusive |
| `429` | More than 5 messages in 10 seconds. `Retry-After` gives the seconds to wait. Blocked messages count too |

`GET /api/matches/:id/chat` returns the latest 50 messages. New ones arrive on the WebSocket as `{"type":"chat","message":{...}}`.

## AI

**Commentary:** the AI writes one line for each ball, up to about 20 seconds after it. A line that fails the accuracy checks is never shown. It is in `commentary` on the ball if it is already written. Otherwise it follows on the WebSocket as `{"type":"commentary","lines":[{"seq":1,"text":"..."}]}`.

**Ask the match:** `POST /api/matches/:id/ask` with `{"question":"..."}` returns `{"answer":"..."}`. It needs a login and allows 10 questions a minute. It covers scores, the chase, players, wickets, overs and rankings for the match being played. It refuses predictions, opinions and anything the data doesn't record, such as shot types or the weather. If the AI is down, the commonest questions, such as "who is the top scorer?", are still answered. Others get `503`.

**Innings summary:** when an innings ends, fans get a short summary with 3 highlights. `GET /api/matches/:id/summaries` returns the ones for this match and the one before it. New ones arrive on the WebSocket as `{"type":"summary","summary":{...}}`. `byAi` is `false` when the AI was unavailable or inaccurate and the plain facts are shown instead.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Auth and roles | Built |
| M2 | Live feed | Built |
| M3 | Realtime | Built. Passes the 50-client test locally and on the live link |
| M4 | Predictions | Built |
| M5 | Fan chat | Built. The AI check blocked an insult that isn't on the word list and allowed cricket slang on the live link |
| M6 | AI | Built: commentary and Ask the match. Working on the live link with Gemini. The Groq backup is only tested with fake replies |
| M7 | Product quality | Built: phone and desktop layouts, loading, empty, error and lost-connection states, keyboard use and screen-reader announcements. Not yet tried with a real screen reader. |
| G2 | AI innings summary | Built. Working on the live link with Gemini |
| Bonus | Offline scorecard | Built. Opens the last saved score with the server off. Not yet tried on a real phone |

## AI usage log

Claude Code is the only AI tool used to build this project. It wrote the code, tests and docs. I chose the order of the features, asked for the redesign and the full review, set up the hosting keys and passwords, and checked both logins on the live link. The app itself uses Gemini, with Groq as a backup.

| Date | Tool | Used for |
|---|---|---|
| 23 Dec | Claude Code | Planning the stack and schedule. Wrote the project setup, database schema, health check and tests from that plan. |
| 23 Dec | Claude Code | Wrote signup, login, role checks, the sign-in screen and their tests. |
| 24 Dec | Claude Code | Wrote the ball simulator, scoring rules, match endpoints and their tests. |
| 24 Dec | Claude Code | Wrote the WebSocket hub, reconnect logic, scoreboard, load test and their tests. |
| 24 Dec | Claude Code | Wrote predictions, locking, scoring, the leaderboard and their tests. |
| 24 Dec | Claude Code | Wrote fan chat, the rate limit, moderation, the Gemini and Groq client and their tests. |
| 24 Dec | Claude Code | Wrote AI commentary, the accuracy checks, Ask the match and their tests. |
| 24 Dec | Claude Code | Reviewed the interface, then fixed the layout, page states, keyboard focus and screen-reader gaps. |
| 24 Dec | Claude Code | Wrote the innings summary, its accuracy checks and their tests. |
| 24 Dec | Claude Code | Wrote the offline scorecard, service worker and their tests. |
| 24 Dec | Claude Code | Did desk research on fans and rival apps, then designed and wrote the new interface described in DESIGN.md. |
| 25 Dec | Claude Code | Reviewed the whole project, including on a real Postgres and with thousands of clients. Found and fixed a crash, a repeated ball, a stalled match and gaps in the AI checks. The `fix` commits describe each one. |
| 26 Dec | Claude Code | Tested login, predictions, chat, the 50-client load and the real AI features on the live link, and updated this README. |
