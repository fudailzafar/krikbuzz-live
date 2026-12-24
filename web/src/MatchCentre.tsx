import { useMemo, useState, type ReactNode } from "react";
import {
  BALLS_PER_OVER,
  describeResult,
  OVERS_PER_INNINGS,
  scoreInnings,
  type InningsScore,
} from "../../server/cricket/score";
import type { BallMessage } from "../../server/matches/balls";
import { ballKind, ballMark, ballOutcome, dismissalText } from "../../server/cricket/ballText";
import type { FeedStatus } from "./liveFeed";
import type { User } from "./api";
import { AskPanel } from "./AskPanel";
import { ChatPanel } from "./ChatPanel";
import { LeaderboardPanel, Predictions } from "./Predictions";
import { SummaryPanel } from "./SummaryPanel";
import { useMatch, type Match } from "./useMatch";

const FEED_FIRST = 6;
const FEED_STEP = 30;
const savedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

type Props = {
  matchId: string;
  user: User | null;
  /** Called with the id of the section to come back to. */
  onLogIn: (section: string) => void;
};

export function MatchCentre({ matchId, user, onLogIn }: Props) {
  const { state, balls, commentary, leaderboard, chat, summaries, feed, retry } = useMatch(matchId);

  if (state.status === "loading") return <p role="status">Loading the match…</p>;
  if (state.status === "error") {
    return (
      <div role="alert" className="panel">
        <p>{state.message}</p>
        {state.notFound ? (
          <a href="/">Go to the live match</a>
        ) : (
          <button type="button" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    );
  }
  const chatPanel = (
    <ChatPanel matchId={matchId} chat={chat} user={user} onLogIn={() => onLogIn("chat")} />
  );
  if (balls.length === 0) {
    return (
      <>
        <section id="score" tabIndex={-1} className="panel" aria-labelledby="match-title">
          <h2 id="match-title">{state.match.title}</h2>
          <p role="status">{emptyText(state, feed)}</p>
        </section>
        {chatPanel}
      </>
    );
  }
  const summary = <SummaryPanel summaries={summaries} round={balls.at(-1)!.round} />;
  const shared = { match: state.match, balls, commentary, feed, savedAt: state.savedAt, summary };
  // Predictions, chat and questions need the server.
  if (state.savedAt !== null) return <LiveMatch {...shared} />;
  return (
    <LiveMatch
      {...shared}
      predictions={
        <Predictions matchId={matchId} balls={balls} user={user} onLogIn={() => onLogIn("predict")} />
      }
      side={
        <>
          {chatPanel}
          <AskPanel matchId={matchId} user={user} onLogIn={() => onLogIn("ask")} />
          <LeaderboardPanel rows={leaderboard} user={user} />
        </>
      }
    />
  );
}

/** What to say while there are no balls on screen. */
function emptyText({ match, hasBalls }: { match: Match; hasBalls: boolean }, feed: FeedStatus): string {
  if (feed === "reconnecting") return "Can't reach the live score. Trying again…";
  if (hasBalls) return "Loading the score…";
  return match.status === "upcoming" ? "This match hasn't started yet." : "Waiting for the first ball…";
}

const SECTIONS = [
  ["score", "Score"],
  ["predict", "Predict"],
  ["balls", "Balls"],
  ["chat", "Chat"],
  ["ask", "Ask"],
  ["scorecard", "Card"],
] as const;
const NEEDS_SERVER: string[] = ["predict", "chat", "ask"];

/** Shown on phones, where the sections are stacked in one long page. */
function JumpNav({ offline }: { offline: boolean }) {
  const shown = SECTIONS.filter(([id]) => !offline || !NEEDS_SERVER.includes(id));
  return (
    <nav className="jump" aria-label="Match sections">
      {shown.map(([id, label]) => (
        <a key={id} href={`#${id}`}>
          {label}
        </a>
      ))}
    </nav>
  );
}

type LiveProps = {
  match: Match;
  balls: BallMessage[];
  /** AI lines by ball number. A ball has none until its line is written. */
  commentary: Record<number, string>;
  feed: FeedStatus;
  /** When this score was saved on the device, or null if it is live. */
  savedAt: number | null;
  predictions?: ReactNode;
  summary: ReactNode;
  /** Beside the match on wide screens, below the ball feed on phones. */
  side?: ReactNode;
};

function LiveMatch({ match, balls, commentary, feed, savedAt, predictions, summary, side }: LiveProps) {
  const last = balls.at(-1)!;
  const { innings, result } = useMemo(() => {
    const [first, second] = [1, 2].map((number) => {
      const own = balls.filter((ball) => ball.innings === number);
      return own.length > 0 ? scoreInnings(own) : undefined;
    });
    return {
      innings: [
        ...(first ? [{ team: match.teamA, score: first }] : []),
        ...(second ? [{ team: match.teamB, score: second }] : []),
      ],
      result: describeResult(match.teamA, match.teamB, first, second),
    };
  }, [balls, match]);

  const current = innings.at(-1)!;
  const previous = innings.length > 1 ? innings[0] : undefined;
  const latestLine = balls.slice(-BALLS_PER_OVER).reverse().find((ball) => commentary[ball.seq]);
  const thisOver = balls.filter((ball) => ball.innings === last.innings && ball.over === last.over);

  return (
    <div className="match">
      <JumpNav offline={savedAt !== null} />
      <div className="stack live-part">
        <section id="score" tabIndex={-1} className="panel scoreboard" aria-labelledby="match-title">
          <div className="row">
            <h2 id="match-title">{match.title}</h2>
            <FeedBadge feed={feed} finished={result !== null} saved={savedAt !== null} />
          </div>
          {savedAt !== null && (
            <p className="stale">
              You're not connected. This score was saved on {savedTime.format(savedAt)}. It goes live
              again when the connection is back.
            </p>
          )}
          {savedAt === null && feed === "reconnecting" && (
            <p className="stale">Connection lost. This score may be out of date.</p>
          )}

          {previous && (
            <p className="muted">
              {previous.team} {previous.score.runs}/{previous.score.wickets} ({previous.score.overs} ov)
            </p>
          )}
          <p className="batting-team">{current.team}</p>
          <p className="score">
            {current.score.runs}/{current.score.wickets}{" "}
            <span className="overs">({current.score.overs} ov)</span>
          </p>
          <p className="muted">
            Run rate {current.score.runRate.toFixed(2)}
            {previous && !result && ` · ${chaseText(previous.score, current.score)}`}
          </p>
          {result && <p className="result">{result}</p>}

          <Crease last={last} score={current.score} />

          <h3>This over</h3>
          <ol className="over">
            {thisOver.map((ball) => (
              <li key={ball.seq} className={`mark ${ballKind(ball)}`}>
                <span aria-hidden="true">{ballMark(ball)}</span>
                <span className="visually-hidden">{ballOutcome(ball)}</span>
              </li>
            ))}
          </ol>
          {latestLine && (
            <p className="latest-line">
              <span className="ball-number">
                {latestLine.over}.{latestLine.ballInOver}
              </span>{" "}
              {commentary[latestLine.seq]}
            </p>
          )}
          <Announcer balls={balls} score={current.score} team={current.team} />
        </section>

        {predictions}
        <BallFeed balls={balls} commentary={commentary} />
        {summary}
      </div>

      {side && <div className="stack side">{side}</div>}

      <section id="scorecard" tabIndex={-1} className="panel scorecard" aria-labelledby="scorecard-title">
        <h2 id="scorecard-title">Scorecard</h2>
        {innings.map(({ team, score }) => (
          <Scorecard key={team} team={team} score={score} open={team === current.team} />
        ))}
      </section>
    </div>
  );
}

function chaseText(first: InningsScore, second: InningsScore): string {
  const needed = first.runs + 1 - second.runs;
  const left = OVERS_PER_INNINGS * BALLS_PER_OVER - second.legalBalls;
  return `Need ${needed} from ${left} ball${left === 1 ? "" : "s"}`;
}

function FeedBadge({ feed, finished, saved }: { feed: FeedStatus; finished: boolean; saved: boolean }) {
  const live = finished ? "Finished" : "Live";
  const text = saved ? "Offline" : { live, connecting: "Connecting…", reconnecting: "Reconnecting…" }[feed];
  // Always the same element, as screen readers only announce changes to one they know.
  return (
    <span className={feed === "live" ? "badge live" : "badge"} role="status">
      {text}
    </span>
  );
}

/** The two batters and the bowler from the latest ball. */
function Crease({ last, score }: { last: BallMessage; score: InningsScore }) {
  const batters = score.batting.filter(
    ({ name }) => name === last.striker || name === last.nonStriker,
  );
  const bowler = score.bowling.find(({ name }) => name === last.bowler);
  return (
    <dl className="crease">
      {batters.map((batter) => (
        <div key={batter.name}>
          <dt>
            {batter.name}
            {batter.out && <span className="out"> out</span>}
          </dt>
          <dd>
            {batter.runs} ({batter.balls})
          </dd>
        </div>
      ))}
      {bowler && (
        <div className="bowler">
          <dt>{bowler.name}, bowling</dt>
          <dd>
            {bowler.wickets}/{bowler.runs} ({bowler.overs})
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Tells screen readers about wickets and finished overs, not all 24 balls a minute. */
function Announcer({ balls, score, team }: { balls: BallMessage[]; score: InningsScore; team: string }) {
  const last = balls.at(-1)!;
  const overEnded = last.isLegal && last.ballInOver === BALLS_PER_OVER;
  const [text, setText] = useState({ seq: 0, message: "" });
  if ((last.wicketKind || overEnded) && text.seq !== last.seq) {
    const total = `${team} ${score.runs} for ${score.wickets} after ${score.overs} overs.`;
    const wicket = last.wicketKind
      ? `Wicket. ${last.playerOut} ${dismissalText(last.wicketKind)}. `
      : "";
    setText({ seq: last.seq, message: wicket + total });
  }
  return (
    <p className="visually-hidden" aria-live="polite">
      {text.message}
    </p>
  );
}

function BallFeed({ balls, commentary }: Pick<LiveProps, "balls" | "commentary">) {
  const [limit, setLimit] = useState(FEED_FIRST);
  return (
    <section id="balls" tabIndex={-1} className="panel" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      <ol className="feed">
        {balls
          .slice(-limit)
          .reverse()
          .map((ball) => (
            <li key={ball.seq}>
              <span className="ball-number">
                {ball.over}.{ball.ballInOver}
              </span>
              <span>
                {ball.bowler} to {ball.striker}, <strong className={ballKind(ball)}>{ballOutcome(ball)}</strong>
                {commentary[ball.seq] && <span className="line">{commentary[ball.seq]}</span>}
              </span>
            </li>
          ))}
      </ol>
      {balls.length > limit && (
        <button type="button" onClick={() => setLimit(limit + FEED_STEP)}>
          Show earlier balls
        </button>
      )}
    </section>
  );
}

function Scorecard({ team, score, open }: { team: string; score: InningsScore; open: boolean }) {
  return (
    <details open={open}>
      <summary>
        {team} {score.runs}/{score.wickets} ({score.overs} ov)
      </summary>
      <table>
        <caption className="visually-hidden">{team} batting</caption>
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th scope="col">Runs</th>
            <th scope="col">Balls</th>
            <th scope="col">4s</th>
            <th scope="col">6s</th>
          </tr>
        </thead>
        <tbody>
          {score.batting.map((batter) => (
            <tr key={batter.name}>
              <th scope="row">
                {batter.name}
                <span className="muted small">{batter.out ? dismissalText(batter.out) : "not out"}</span>
              </th>
              <td>{batter.runs}</td>
              <td>{batter.balls}</td>
              <td>{batter.fours}</td>
              <td>{batter.sixes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Extras {score.extras}</p>
      <table>
        <caption className="visually-hidden">Bowling against {team}</caption>
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th scope="col">Overs</th>
            <th scope="col">Runs</th>
            <th scope="col">Wkts</th>
            <th scope="col">Econ</th>
          </tr>
        </thead>
        <tbody>
          {score.bowling.map((bowler) => (
            <tr key={bowler.name}>
              <th scope="row">{bowler.name}</th>
              <td>{bowler.overs}</td>
              <td>{bowler.runs}</td>
              <td>{bowler.wickets}</td>
              <td>{bowler.economy.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
