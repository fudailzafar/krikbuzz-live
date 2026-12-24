import { useState } from "react";
import { ballMark, ballOutcome, dismissalText } from "../../server/cricket/ballText";
import {
  BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  type InningsScore,
} from "../../server/cricket/score";
import type { BallMessage } from "../../server/matches/balls";
import { BallMark, ballStyle } from "./ballStyle";
import type { FeedStatus } from "./liveFeed";

export type TeamInnings = { team: string; score: InningsScore };

const savedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** "Chennai Comets" is CHE, for places too small for the full name. */
export const teamCode = (team: string) => team.slice(0, 3).toUpperCase();

/** What the team batting second still has to do. */
export function chase(first: InningsScore, second: InningsScore) {
  const runs = first.runs + 1 - second.runs;
  const balls = OVERS_PER_INNINGS * BALLS_PER_OVER - second.legalBalls;
  return { runs, balls, rate: balls > 0 ? (runs * BALLS_PER_OVER) / balls : null };
}

type Props = {
  title: string;
  current: TeamInnings;
  previous?: TeamInnings;
  result: string | null;
  balls: BallMessage[];
  commentary: Record<number, string>;
  feed: FeedStatus;
  /** When this score was saved on the device, or null if it is live. */
  savedAt: number | null;
};

/** The scoreboard at the top of the page. */
export function Board({ title, current, previous, result, balls, commentary, feed, savedAt }: Props) {
  const last = balls.at(-1)!;
  const { team, score } = current;
  const thisOver = balls.filter((ball) => ball.innings === last.innings && ball.over === last.over);
  const toCome = result ? 0 : BALLS_PER_OVER - thisOver.filter((ball) => ball.isLegal).length;

  return (
    <section id="score" tabIndex={-1} className="board" aria-labelledby="match-title">
      <div className="board-inner">
        <div className="board-top">
          <h2 id="match-title">{title}</h2>
          <FeedBadge feed={feed} finished={result !== null} saved={savedAt !== null} />
        </div>
        {savedAt !== null && (
          <p className="notice">
            You're not connected. This score was saved on {savedTime.format(savedAt)}. It goes live
            again when the connection is back.
          </p>
        )}
        {savedAt === null && feed === "reconnecting" && (
          <p className="notice">Connection lost. This score may be out of date.</p>
        )}

        <div className="board-score">
          <p className="batting-team">{team}</p>
          <p className="score">
            <span className="visually-hidden">
              {score.runs} for {score.wickets}
            </span>
            <Plates value={score.runs} />
            <span className="slash" aria-hidden="true">
              /
            </span>
            <Plates value={score.wickets} />
          </p>
          <p className="score-side">
            <strong>{score.overs}</strong> overs
            <br />
            <strong>{score.runRate.toFixed(2)}</strong> run rate
          </p>
          <Situation current={current} previous={previous} result={result} />
        </div>

        <Crease last={last} score={score} />

        <div className="board-over">
          <h3>This over</h3>
          <ol className="over">
            {thisOver.map((ball) => (
              <li key={ball.seq}>
                <BallMark ball={ball} />
              </li>
            ))}
            {Array.from({ length: toCome }, (_, i) => (
              <li key={`to-come-${i}`} className="slot" aria-hidden="true" />
            ))}
          </ol>
          <LastBall ball={last} line={commentary[last.seq]} />
        </div>
      </div>
      <Announcer last={last} score={score} team={team} />
    </section>
  );
}

/** Digits on hanging plates, like a hand-worked scoreboard. Only a changed digit swings. */
function Plates({ value }: { value: number }) {
  const digits = [...String(value)];
  return (
    <span className="plates" aria-hidden="true">
      {digits.map((digit, i) => (
        <span key={`${digits.length - i}-${digit}`} className="plate">
          {digit}
        </span>
      ))}
    </span>
  );
}

function Situation({ current, previous, result }: Pick<Props, "current" | "previous" | "result">) {
  if (result) return <p className="situation">{result}</p>;
  if (!previous) return null;
  const { runs, balls, rate } = chase(previous.score, current.score);
  return (
    <p className="situation">
      Need {runs} from {balls} ball{balls === 1 ? "" : "s"}
      <span>
        {rate !== null && `${rate.toFixed(2)} an over. `}
        {previous.team} made {previous.score.runs}/{previous.score.wickets}
      </span>
    </p>
  );
}

function LastBall({ ball, line }: { ball: BallMessage; line?: string }) {
  return (
    <p className={`last-ball ${ballStyle(ball)}`}>
      <strong key={ball.seq}>{ballOutcome(ball)}</strong>
      <span>{line ?? `${ball.bowler} to ${ball.striker}`}</span>
    </p>
  );
}

function FeedBadge({ feed, finished, saved }: { feed: FeedStatus; finished: boolean; saved: boolean }) {
  const live = finished ? "Finished" : "Live";
  const text = saved ? "Offline" : { live, connecting: "Connecting…", reconnecting: "Reconnecting…" }[feed];
  // Always the same element, as screen readers only announce changes to one they know.
  return (
    <span className={text === "Live" ? "badge live" : "badge"} role="status">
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
            <strong>{batter.runs}</strong> ({batter.balls})
          </dd>
        </div>
      ))}
      {bowler && (
        <div className="bowler">
          <dt>{bowler.name}, bowling</dt>
          <dd>
            <strong>
              {bowler.wickets}/{bowler.runs}
            </strong>{" "}
            ({bowler.overs})
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Tells screen readers about wickets and finished overs, not all 24 balls a minute. */
function Announcer({ last, score, team }: { last: BallMessage; score: InningsScore; team: string }) {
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

/** Keeps the score in sight once the board has scrolled away. Repeats it, so it is hidden from screen readers. */
export function ScoreStrip({ current, last, shown }: { current: TeamInnings; last: BallMessage; shown: boolean }) {
  const { team, score } = current;
  return (
    <div className={shown ? "strip shown" : "strip"} aria-hidden="true">
      <div>
        <span>{teamCode(team)}</span>
        <strong>
          {score.runs}/{score.wickets}
        </strong>
        <span>({score.overs})</span>
        <span className={`mark ${ballStyle(last)}`}>{ballMark(last)}</span>
      </div>
    </div>
  );
}
