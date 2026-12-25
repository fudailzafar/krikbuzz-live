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
  Sim -. 3. commentary and summaries, later .-> LLM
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
| `innings_summaries` | `match_id, round, innings` | The summary, its 3 highlights and the facts it was written from. |
| `chat_messages` | `id` | Only messages that pass moderation are saved. |

**`seq` and `round`:** the demo match loops forever. `seq` keeps increasing across loops, so a reconnecting client always knows what it missed. `round` counts the loops, so over 3 of one loop is separate from over 3 of the next.

## Simulator

- **Matches are generated from a seed.** The server knows where a match had got to by counting its saved balls, so a restart needs no extra saved state.
- **Save first, then broadcast.** A fan can never see a ball that a reconnecting fan couldn't get from the database.
- **Two servers can overlap safely.** During a deploy, both may try to save the same `seq`. The primary key lets one win. The other reads what it missed, broadcasts that, and carries on.
- **Database errors don't end the match.** The same ball is tried again 2.5 seconds later. A connection that is silent for 15 seconds is closed, because otherwise the match would wait for it.

## Realtime

Fans connect to `/ws?matchId=<id>&since=<seq>`. Every ball is saved, then sent to everyone watching that match.

**How a returning fan misses nothing:**

1. The browser reconnects with the `seq` of the last ball it has.
2. The server adds the fan to the match first, but holds new balls in a waiting list for them.
3. It reads the missed balls from the database and sends them in order.
4. It sends the waiting balls, skipping any that were already sent, and switches the fan to live.
5. It remembers the last ball the replay sent. The replay can read a ball just before it is announced, and this stops it being sent twice.

Joining before reading is what closes the gap. If the server read first, a ball bowled between the two steps would be lost.

**Bad connections:**

- The server pings every 10 seconds and drops fans who don't answer. It also sends a heartbeat message, so the browser can tell when a connection has died silently.
- A fan with more than 1 MB of unsent data is dropped, so slow phones can't fill the server's memory. They reconnect and catch up.
- Browsers wait longer after each failed try, with some randomness, so fans don't all return at once after a restart.

Without `since`, a client gets live balls only.

## Offline scorecard

After one visit, the app opens without a connection and shows the last score it had. It has two parts:

- **The app itself:** a service worker keeps the page and its files. It always tries the network first, so a new version is never hidden. It uses the saved page only if the network fails or takes more than 4 seconds. A new version is saved only once all its files have arrived.
- **The score:** the page saves the balls in `localStorage` as they arrive. A service worker can't do this, because it doesn't see WebSocket messages.

The page always says that a saved score is not live, and when it was saved. It hides predictions, chat and questions, which need the server. It tries again every 5 seconds, and goes live without a reload.

Only public match data is saved. The API is never cached, so an old answer can't look like a new one.

## Predictions

- **Locking:** an over is locked once its first ball is saved. Bowling a ball and saving a prediction both lock the match row, so an over can't start halfway through a prediction being checked. Predictions share the lock, so fans don't block each other.
- **No doubles:** the table's primary key allows one prediction per fan per over, even with simultaneous requests.
- **Scoring:** points are given in the same transaction as the over's last ball. A crash can't leave an over unscored or score it twice. If an innings ends partway through an over, it is scored on the runs made. Overs that are never bowled get no points.
- **Live leaderboard:** the server reads it once per over and sends it to every fan, instead of every fan asking for it. It holds the top 200. The page shows the top 10 and the fan's own place.

## Fan chat

Each message goes through these steps in order, cheapest first:

1. **Rate limit:** 5 messages in any 10 seconds for each fan. Blocked messages count, so nobody can flood the AI.
2. **Word list:** blocks words that are abusive in any sentence, in English, Hindi and Tamil. It sees through tricks such as `sh1t`, `f*ck` and `f u c k`. It blocks strong swearing too, even when it isn't aimed at anyone. Signup names are checked with it too.
3. **AI check:** Gemini judges what a list can't, such as insults made of ordinary words. Groq is the backup. Each gets 2 seconds.
4. **Save, then send** to everyone watching the match.

- **If both AI providers fail,** patterns block clear insults and threats, such as "you idiot", and the rest is posted. An outage then weakens moderation instead of stopping the chat. The patterns are only for outages, because the AI judges a whole sentence better.
- **Prompt injection:** the message is sent as data, separate from the rules, and the AI can only answer `allow` or `block`. The worst a trick can do is get one message past the AI check.
- **Reconnecting:** the browser loads the latest 50 messages after it joins the match, and drops repeats by id. A fan who was away for more than 50 messages sees only the latest ones. That is fine for chat, but not for balls, which are replayed in full.

## AI commentary

- **The feed never waits for it.** A ball is saved and sent first, then joins a separate queue. If the AI is slow or down, balls keep coming and lines arrive later.
- **Balls are written in small batches,** at most one request every 15 seconds. That is 4 requests a minute instead of 24. All 10 demo matches need about 400, to stay inside a free daily limit.
- **Lines are written once and reused.** The demo repeats 10 matches, about 2,500 balls. When a match repeats, its saved lines are copied in with the balls, after checking that each ball is the same.
- **Only facts from the ball go in:** who bowled, who faced, the result and the score after it.
- **Every line is checked before anyone sees it.** It is thrown away if it has a number that isn't in the facts, a player who wasn't involved, something that didn't happen, such as a single on a dot ball or "bowled" for a catch, or a detail we don't record, such as the type of shot. It is tried up to 3 times. After that the feed shows only the plain result. The check is a set of rules, so it isn't perfect: an odd phrase, or a real number used in the wrong place, could still get past it.

## Innings summary

1. When an innings ends, our code works out its key moments, such as the top scorer, the best bowler and the biggest over. Each one becomes a plain sentence.
2. The AI picks 3 and rewrites them, and sums up the innings from the total, overs and run rate. It never sees the balls.
3. Each sentence is checked against the one fact it came from: its numbers, its names, and claims we have no data for. One wrong sentence rejects the whole draft.
4. Our code adds the title and the result, so the AI can't name the wrong winner.

- **There is always a summary.** After 3 failed tries, or with no AI key, the plain sentences are shown. The page says whether the AI wrote it.
- **It can't delay a ball.** It runs after the ball is sent. A restart picks up any summary that was missed.
- **It is reused.** When a match repeats and the facts are identical, the saved AI summary is used again. The demo needs only about 20, so Groq can be the backup here.
- **Limit:** a real number used in the wrong place could still get past the check.

## Ask the match

**The AI never writes the answer or sees the score.** That is how it is stopped from inventing a stat:

1. The AI gets the question, the team and player names, and a form to fill in, such as "sixes, by this batter, in overs 1 to 6". It has no field for an answer.
2. Our code checks the form. Names must match a player or team in this match, or the query is refused.
3. Our code adds up the saved balls and writes the answer from a template.

The remaining risk is that the AI misreads the question. So answers to counting questions say what was counted, for example "Sixes (Dev Malhar batting, overs 1 to 6): 2."

Questions the form can't express are marked "cannot", and the fan gets a fixed refusal. The cost is that some fair questions, such as partnerships, are refused too.

**Without the AI,** a few patterns recognise the commonest questions, such as "who is the top scorer?", and fill in the same form. A pattern must match the whole question, so it never guesses. Other questions get `503`.

**Limits:** Groq is the backup for chat, questions and innings summaries. Commentary doesn't use it, because its free daily limit is small.

## Scoring

The web app uses the same scoring code as the server, so the scoreboard and the API agree.

Scores are never stored. They are added up from the balls, so they can't disagree with the feed. A T20 match is about 250 balls, which is cheap to add up. Wides and no-balls count as runs but not towards the over.

## Auth

- Passwords are hashed with scrypt and a random salt.
- Login returns a signed token (JWT) that lasts 7 days. It holds only the user id.
- The role is read from the database on every request, so removing an admin takes effect at once. This costs one small query per request.
- Admins are created only from server environment variables.
- After 10 wrong passwords for an email from one IP address, login is blocked for 15 minutes. The address comes from `X-Real-IP`, which Railway sets. Another host may let visitors fake it, so check this line before moving.
- At most 3 passwords are hashed at once. Hashing shares Node's 4 worker threads with token checks, so a login rush would otherwise slow every signed-in request.

## What breaks first with more fans

Measured on a laptop, with one server and test clients on the same machine. The figures for 100,000 are calculated from these, not tested.

1. **Chat.** Every message goes to every fan, so the work grows with the square of the crowd. With one message a minute from each fan, 3,000 fans used 63% of one processor core.
2. **Sending each ball.** One message costs about 12 microseconds per fan. 8,000 fans got each ball within 0.6 seconds, but 100,000 would take over a second on one process.
3. **Everyone reconnecting at once.** Each returning fan reads their missed balls from the database. With 2,000 or more returning together, live balls were up to 1.7 seconds late.

The next steps would be several WebSocket servers fed by Redis pub/sub, one simulator, recent balls kept in memory for replays, and chat split into rooms.

## Trade-offs

- **Replay covers two rounds:** `GET /balls?since=` returns balls from the current and previous round, at least the last full match. The demo adds about 34,500 balls a day, so an unlimited replay would keep growing. A fan who was away longer should load the match again.
- **Token in `localStorage`:** the contract asks for Bearer tokens, and this keeps fans logged in after a reload. The risk is that an injected script could read it, so user text is only ever rendered as text, never as HTML. Logging out removes the token from the browser but doesn't cancel it on the server.
- **Login, chat and question limits in memory:** they reset on restart and aren't shared between instances. More instances would keep them in Redis.
- **The demo can be worked out in advance:** its 10 matches repeat and their seeds are in this repo. That is fine for a demo, but real matches would come from a live feed.
- **One process:** the API, hub and simulator share a server. It is simple and fast, but one server limits how many fans can connect. More instances would need Redis pub/sub and a single simulator.
- **Plain `ws`, not Socket.IO:** the required contract is a plain WebSocket at `/ws`.
- **PGlite locally, Postgres in production:** no database to install and fast tests. The risk is small differences between the two, so the over lock has its own tests for a real Postgres, and overlapping servers were checked there by hand.
