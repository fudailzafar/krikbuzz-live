# Architecture

This describes the design. The feature status table in the README says what is built so far.

## Diagram

```mermaid
flowchart LR
  Fan[Web client] -- REST --> API
  Fan <-- WebSocket --> Hub
  subgraph One Node process
    API[Express API]
    Hub[WebSocket hub]
    Sim[Ball simulator]
  end
  Sim -- 1. save ball --> DB[(Postgres)]
  Sim -- 2. broadcast --> Hub
  Sim -. 3. commentary, later .-> LLM
  API --> DB
  API --> LLM
```

## Data model

| Table | Key | Notes |
|---|---|---|
| `users` | `id` | Email is unique, ignoring case. Role is `fan` or `admin`. |
| `matches` | `id` | Text id, because the demo match must be `demo`. |
| `balls` | `match_id, seq` | One row per delivery. The score is always calculated from these rows. |
| `predictions` | `match_id, round, innings, over, user_id` | The key itself stops a second prediction. |
| `chat_messages` | `id` | Only messages that pass moderation are saved. |

**`seq` and `round`:** the demo match loops forever. `seq` keeps increasing across loops, so a reconnecting client always knows what it missed. `round` counts the loops, so over 3 of one loop is separate from over 3 of the next.

## Simulator

- **Matches are generated from a seed.** The server knows where a match had got to by counting its saved balls, so a restart needs no extra saved state.
- **Save first, then broadcast.** A fan can never see a ball that a reconnecting fan couldn't get from the database.
- **Two servers can overlap safely.** During a deploy, both may try to save the same `seq`. The primary key lets one win. The other reads what it missed, broadcasts that, and carries on.
- **Database errors don't end the match.** The same ball is tried again 2.5 seconds later.

## Scoring

Scores are never stored. They are added up from the balls, so they can't disagree with the feed. A T20 match is about 250 balls, which is cheap to add up. Wides and no-balls count as runs but not towards the over.

## Auth

- Passwords are hashed with scrypt and a random salt.
- Login returns a signed token (JWT) that lasts 7 days. It holds only the user id.
- The role is read from the database on every request, so removing an admin takes effect at once. This costs one small query per request.
- Admins are created only from server environment variables.
- After 10 wrong passwords for an email from one IP address, login is blocked for 15 minutes.

## Trade-offs

- **Replay covers two rounds:** `GET /balls?since=` returns balls from the current and previous round, at least the last full match. The demo adds about 34,500 balls a day, so an unlimited replay would keep growing. A fan who was away longer should load the match again.
- **Token in `localStorage`:** the contract asks for Bearer tokens, and this keeps fans logged in after a reload. The risk is that an injected script could read it, so user text is only ever rendered as text, never as HTML. Logging out removes the token from the browser but doesn't cancel it on the server.
- **Login limits in memory:** they reset on restart and aren't shared between instances. More instances would keep them in Redis.

- **One process:** the API, hub and simulator share a server. It is simple and fast, but one server limits how many fans can connect. More instances would need Redis pub/sub and a single simulator.
- **Plain `ws`, not Socket.IO:** the required contract is a plain WebSocket at `/ws`.
- **PGlite locally, Postgres in production:** no database to install and fast tests. The risk is small differences between the two, so realtime is also tested on the live link.
