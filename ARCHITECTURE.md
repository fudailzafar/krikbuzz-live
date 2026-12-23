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

## Auth

- Passwords are hashed with scrypt and a random salt.
- Login returns a signed token (JWT) that lasts 7 days. It holds only the user id.
- The role is read from the database on every request, so removing an admin takes effect at once. This costs one small query per request.
- Admins are created only from server environment variables.
- After 10 wrong passwords for an email from one IP address, login is blocked for 15 minutes.

## Trade-offs

- **Token in `localStorage`:** the contract asks for Bearer tokens, and this keeps fans logged in after a reload. The risk is that an injected script could read it, so user text is only ever rendered as text, never as HTML. Logging out removes the token from the browser but doesn't cancel it on the server.
- **Login limits in memory:** they reset on restart and aren't shared between instances. More instances would keep them in Redis.

- **One process:** the API, hub and simulator share a server. It is simple and fast, but one server limits how many fans can connect. More instances would need Redis pub/sub and a single simulator.
- **Plain `ws`, not Socket.IO:** the required contract is a plain WebSocket at `/ws`.
- **PGlite locally, Postgres in production:** no database to install and fast tests. The risk is small differences between the two, so realtime is also tested on the live link.
