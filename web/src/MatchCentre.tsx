import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  BALLS_PER_OVER,
  describeResult,
  scoreInnings,
  type InningsScore,
} from "../../server/cricket/score";
import type { BallMessage } from "../../server/matches/balls";
import { ballOutcome, dismissalText } from "../../server/cricket/ballText";
import type { FeedStatus } from "./liveFeed";
import type { User } from "./api";
import { AskPanel } from "./AskPanel";
import { BallMark, ballStyle } from "./ballStyle";
import { Board, ScoreStrip } from "./Board";
import { ChatPanel } from "./ChatPanel";
import { describe, OversChart, overTotals } from "./OversChart";
import { LeaderboardPanel, Predictions, type LastMatch } from "./Predictions";
import { SummaryPanel } from "./SummaryPanel";
import { useMatch, type Match } from "./useMatch";

const FEED_FIRST = 6;
const FEED_STEP = 30;
/** Height of the score strip in styles.css. */
const STRIP_PX = 44;

type Props = {
  matchId: string;
  user: User | null;
  /** Called with the id of the section to come back to. */
  onLogIn: (section: string) => void;
};

export function MatchCentre({ matchId, user, onLogIn }: Props) {
  const { state, balls, commentary, leaderboard, chat, summaries, feed, retry } = useMatch(matchId);
  const match = state.status === "ready" ? state.match : null;
  const finished = useMemo(() => match && finalResult(match, balls), [match, balls]);
  // Kept when the next match starts, which clears the balls and the leaderboard.
  const [lastMatch, setLastMatch] = useState<LastMatch | null>(null);
  useEffect(() => {
    if (finished) setLastMatch({ ...finished, leaderboard });
  }, [finished, leaderboard]);

  if (state.status === "loading") return <p role="status" className="page-note">Loading the match…</p>;
  if (state.status === "error") {
    return (
      <div role="alert" className="panel page-note">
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
        <section id="score" tabIndex={-1} className="board" aria-labelledby="match-title">
          <div className="board-inner">
            <h2 id="match-title">{state.match.title}</h2>
            <p role="status">{emptyText(state, feed)}</p>
          </div>
        </section>
        <div className="page-note">{chatPanel}</div>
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
      online={{
        predict: (
          <>
            <Predictions matchId={matchId} balls={balls} user={user} onLogIn={() => onLogIn("predict")} />
            <LeaderboardPanel
              rows={leaderboard}
              user={user}
              lastMatch={lastMatch?.round === balls.at(-1)!.round - 1 ? lastMatch : null}
            />
          </>
        ),
        chat: chatPanel,
        ask: <AskPanel matchId={matchId} user={user} onLogIn={() => onLogIn("ask")} />,
      }}
    />
  );
}

/** The result and round of a finished match, or null while it is being played. */
function finalResult(match: Match, balls: BallMessage[]) {
  const last = balls.at(-1);
  if (last?.innings !== 2) return null;
  const [first, second] = [1, 2].map((n) => scoreInnings(balls.filter((ball) => ball.innings === n)));
  const result = describeResult(match.teamA, match.teamB, first, second);
  return result && { round: last.round, result };
}

/** What to say while there are no balls on screen. */
function emptyText({ match, hasBalls }: { match: Match; hasBalls: boolean }, feed: FeedStatus): string {
  if (feed === "reconnecting") return "Can't reach the live score. Trying again…";
  if (hasBalls) return "Loading the score…";
  return match.status === "upcoming" ? "This match hasn't started yet." : "Waiting for the first ball…";
}

const TABS = [
  ["live", "Live"],
  ["scorecard", "Scorecard"],
  ["chat", "Chat"],
  ["ask", "Ask"],
] as const;
type Tab = (typeof TABS)[number][0];

type LiveProps = {
  match: Match;
  balls: BallMessage[];
  /** AI lines by ball number. A ball has none until its line is written. */
  commentary: Record<number, string>;
  feed: FeedStatus;
  /** When this score was saved on the device, or null if it is live. */
  savedAt: number | null;
  summary: ReactNode;
  /** The parts that need the server. Missing when showing a saved score. */
  online?: { predict: ReactNode; chat: ReactNode; ask: ReactNode };
};

function LiveMatch({ match, balls, commentary, feed, savedAt, summary, online }: LiveProps) {
  const [chosenTab, setTab] = useState<Tab>("live");
  const boardEnd = useRef<HTMLDivElement>(null);
  const boardGone = useScrolledPast(boardEnd);
  const { innings, result } = useMemo(() => {
    const [first, second] = [1, 2].map((number) => {
      const own = balls.filter((ball) => ball.innings === number);
      return own.length > 0 ? scoreInnings(own) : undefined;
    });
    // Who took each wicket. A run out is nobody's.
    const wicketsBy = (number: number) =>
      Object.fromEntries(
        balls
          .filter((ball) => ball.innings === number && ball.wicketKind && ball.wicketKind !== "run_out")
          .map((ball) => [ball.playerOut, ball.bowler]),
      );
    return {
      innings: [
        ...(first ? [{ team: match.teamA, score: first, wicketsBy: wicketsBy(1) }] : []),
        ...(second ? [{ team: match.teamB, score: second, wicketsBy: wicketsBy(2) }] : []),
      ],
      result: describeResult(match.teamA, match.teamB, first, second),
    };
  }, [balls, match]);

  const current = innings.at(-1)!;
  const previous = innings.length > 1 ? innings[0] : undefined;
  const tabs = TABS.filter(([id]) => online || id === "live" || id === "scorecard");
  const tab = tabs.some(([id]) => id === chosenTab) ? chosenTab : "live";

  return (
    <>
      <Board
        title={match.title}
        {...{ current, previous, result, balls, commentary, feed, savedAt }}
      />
      <div ref={boardEnd} className="board-end" />
      <ScoreStrip current={current} last={balls.at(-1)!} shown={boardGone} />

      {/* Phones show one tab at a time. Wide screens have room for everything. */}
      <nav className="tabs" aria-label="Match sections">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id || undefined}
            onClick={() => {
              setTab(id);
              // Chat and Ask need the height. The strip keeps the score in sight.
              if (boardGone || id === "chat" || id === "ask") boardEnd.current?.scrollIntoView();
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="match" data-tab={tab}>
        <div className="column-main">
          <div className="view-live">
            {online && <div className="play">{online.predict}</div>}
            <OversChart balls={balls} current={current} previous={previous} />
            <BallFeed balls={balls} commentary={commentary} />
            {summary}
          </div>
          <section
            id="scorecard"
            tabIndex={-1}
            className="panel view-scorecard"
            aria-labelledby="scorecard-title"
          >
            <h2 id="scorecard-title">Scorecard</h2>
            {innings.map((own) => (
              <Scorecard key={own.team} {...own} open={own.team === current.team} />
            ))}
          </section>
        </div>
        {online && (
          <div className="column-side">
            <div className="view-chat">{online.chat}</div>
            <div className="view-ask">{online.ask}</div>
          </div>
        )}
      </div>
    </>
  );
}

/** True once an element has scrolled up behind the score strip. */
function useScrolledPast(ref: RefObject<HTMLElement | null>): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setPast(entry!.boundingClientRect.top <= STRIP_PX),
      { rootMargin: `-${STRIP_PX}px 0px 0px` },
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [ref]);
  return past;
}

function BallFeed({ balls, commentary }: Pick<LiveProps, "balls" | "commentary">) {
  const [limit, setLimit] = useState(FEED_FIRST);
  return (
    <section id="balls" tabIndex={-1} className="panel" aria-labelledby="feed-title">
      <div className="row">
        <h2 id="feed-title">Ball by ball</h2>
        {Object.keys(commentary).length > 0 && <span className="muted small">AI commentary</span>}
      </div>
      <ol className="feed">
        {balls
          .slice(-limit)
          .reverse()
          .map((ball) => (
            <li key={ball.seq}>
              {ball.isLegal && ball.ballInOver === BALLS_PER_OVER && <OverEnd balls={balls} last={ball} />}
              <div className="ball">
                <span className="ball-number">
                  {ball.over}.{ball.ballInOver}
                </span>
                <BallMark ball={ball} />
                <p>
                  {ball.bowler} to {ball.striker}
                  {ballStyle(ball) !== "plain" && (
                    <strong className={ballStyle(ball)} aria-hidden="true">
                      {" "}
                      {ballOutcome(ball)}
                    </strong>
                  )}
                  {commentary[ball.seq] && <span className="line">{commentary[ball.seq]}</span>}
                </p>
              </div>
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

/** The line between overs: what the over cost and where that left the score. */
function OverEnd({ balls, last }: { balls: BallMessage[]; last: BallMessage }) {
  const soFar = balls.filter((ball) => ball.innings === last.innings && ball.seq <= last.seq);
  const { runs, wickets } = scoreInnings(soFar);
  return (
    <p className="over-end">
      <strong>End of over {last.over + 1}</strong>
      <span>{describe(overTotals(soFar, last.innings)[last.over]!)}</span>
      <strong>
        {runs}/{wickets}
      </strong>
    </p>
  );
}

type ScorecardProps = {
  team: string;
  score: InningsScore;
  /** The bowler who got each batter out. */
  wicketsBy: Record<string, string>;
  open: boolean;
};

/** "caught b Ansari", the way a scorecard puts it. */
function howOut(kind: string, bowler: string | undefined): string {
  if (!bowler) return dismissalText(kind);
  const by = `b ${bowler.split(" ").at(-1)}`;
  return kind === "bowled" ? by : `${dismissalText(kind)} ${by}`;
}

function Scorecard({ team, score, wicketsBy, open }: ScorecardProps) {
  return (
    <details open={open}>
      <summary>
        {team} {score.runs}/{score.wickets} ({score.overs} ov)
      </summary>
      <table className="figures">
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
                <span className="muted small">
                  {batter.out ? howOut(batter.out, wicketsBy[batter.name]) : "not out"}
                </span>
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
      <table className="figures bowling">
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
