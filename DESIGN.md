# Design

How the interface was designed: what fans need, what other apps do, and the system built from that.

## Limits of this research

This is desk research. **No fans were interviewed or watched using the app**, and competitor apps were studied through articles and reviews, not hands-on. Most sources were read as search summaries rather than in full, so follow the links before quoting a number. Treat the fan needs below as informed guesses until real fans have tried it. A cheap next test is to give five fans the live link during a match and ask three things: who is winning, what happened last ball, and make a prediction.

## What the research says

| Finding | Source | What it means here |
|---|---|---|
| About 90% of fans use a second screen during live matches (research paid for by Google, method not published) | [Inc42](https://inc42.com/features/ipl-2026-the-ai-led-second-screen-economy-takes-off/) | The phone gets a quick look between balls. The score must be readable in about a second |
| 85% of surveyed fans browse social media while watching (InMobi and AppsFlyer, January 2026) | Quoted in a search summary, original not found | Chat and predictions belong beside the score, not on another site |
| Too many ads, late scores and notification spam are the complaints repeated across cricket apps | [Unstar, from 1-star reviews](https://unstar.app/blog/cricbuzz-espncricinfo-hotstar-fancode-crex-cricket-apps-ranked-2026) | No ads, pop-ups or notifications. If the connection drops, say so |
| Cricbuzz has a view that enlarges the score for viewing at a glance | [Built for Mars](https://builtformars.com/company/cricbuzz) | The score is the biggest thing on the page |
| ESPNcricinfo calls ball-by-ball text a core product and uses graphs to show turning points | [ESPNcricinfo](https://www.espncricinfo.com/story/_/id/20110074/sambit-bal-redesign-espncricinfo) | Keep the ball feed, and add a runs-per-over chart |

**Market:** [Semrush](https://www.semrush.com/website/top/india/sports/) estimated 192 million visits to cricbuzz.com and 32 million to espncricinfo.com in October 2025. Fans already know how a cricket app works, so the layout stays familiar (Jakob's law). Krikbuzz Live differs by letting fans predict, chat and ask questions around the same score.

## Who it is for

1. **The glancer** is watching TV or working. Wants the score, the chase and the last ball.
2. **The player** predicts every over. Wants recent overs, a countdown to the lock and their rank.
3. **The one who missed it** joins late. Wants the summary, the scorecard and quick answers.

## What was wrong before

- Every section was the same grey card, so nothing stood out and nothing said cricket.
- "This over" didn't show how many balls were left.
- The score left the screen on scrolling, and a phone had one very long page.
- Fans predicted with nothing to go on.
- Logging in pushed the whole match down the page.

## Layout

```
Phone                          Wide screen
+------------------------+     +--------------------------------------------+
| Krikbuzz Live  [Log in]|     | Krikbuzz Live                     [Log in] |
| Teams            Live  |     | [9][5]/[7]     batters        this over    |
| [9][5]/[7]  12.4 overs |     | Need 58 from 44  bowler       last ball    |
| Need 58 from 44 balls  |     +--------------------------------------------+
| batters and bowler     |     | Predict      | Leaderboard  | Fan chat     |
| (1)(1)(0)(0)( )( )     |     |--------------+--------------|              |
| no run                 |     | Runs in each over           |--------------|
+------------------------+     |-----------------------------| Ask          |
| Live Scorecard Chat Ask|     | Ball by ball                |              |
+------------------------+     |-----------------------------|              |
| Predict the next over  |     | Summary, scorecard          |              |
| Leaderboard            |     +--------------------------------------------+
| Runs in each over      |
| Ball by ball, summary  |     Once the board scrolls away, a strip with the
+------------------------+     score stays at the top on both.
```

## The laws behind it

| Principle | Where |
|---|---|
| Von Restorff: the odd one out is remembered | Only wickets are red and only sixes are gold |
| Goal gradient: people speed up near a finish | Six slots fill during an over. "Locks in 3 balls" |
| Hick: fewer choices, faster decisions | Four tabs on phones. Three prediction buttons |
| Miller: chunks are easier to remember | The feed is split by "End of over" lines |
| Fitts: bigger targets are easier to hit | Controls are at least 44 px high. Prediction buttons are 56 px |
| Proximity: near things belong together | Predictions sit with the leaderboard and the chart |

## Added and removed

**Added:** score plates, over slots, required rate, runs-per-over chart, end-of-over lines, score strip, phone tabs, login dialog.
**Removed:** the "Overs" column in the leaderboard, repeated outcome text for ordinary balls, the six-link jump bar.
**Left out on purpose:** a win-probability figure, as nothing here could back it up; sound; team colours, which would compete with wicket red and six gold.

## The system

The main values are variables at the top of [styles.css](web/src/styles.css).

| Colour | Day | Night | Used for |
|---|---|---|---|
| Board | `#0d5237` | same | Header and scoreboard, like a ground's painted board |
| Plate | `#083a26` | same | Score digits |
| Page | `#edf2ec` pale grass | `#0f1a2a` floodlit sky | Background |
| Surface | `#ffffff` | `#182538` | Sections |
| Accent | `#0b5a3a` | `#7ed3a5` | Buttons, fours, "you" |
| Leather | `#b3202c` | same | Wickets. Error text uses a matching red |
| Gold | `#f3c650` | same | Sixes and the "not connected" notice |

Text pairs were calculated at 4.5:1 contrast or better, and control borders at 3:1. Colour never works alone: a wicket also says W, and a six says 6.

**Type:** [Anek Latin](https://github.com/EkType/Anek) by Ek Type, a Mumbai studio (open licence, served from this site). One variable font covers everything: narrow and extra bold on the plates, normal width elsewhere. Numbers are equal width so they don't jump as they change.

**Shape and space:** rounded corners of 6 px on controls and 12 px on the dialog, and full circles only for balls. Spacing goes in steps of 4 px where possible.

**Motion:** a plate swings in only when its digit changes, and FOUR, SIX and OUT land with a short pop. Both take under 300 ms and are off for people who ask for less motion.
