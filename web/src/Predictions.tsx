import { useEffect, useId, useState } from "react";
import {
  BALLS_PER_OVER,
  isInningsOver,
  OVERS_PER_INNINGS,
  scoreInnings,
} from "../../server/cricket/score";
import type { BallMessage } from "../../server/matches/balls";
import { BUCKETS, pointsFor, type Bucket } from "../../server/predictions/points";
import type { Leaderboard } from "../../server/predictions/store";
import { api, ApiError, type User } from "./api";

type Over = { innings: number; over: number };
type Prediction = Over & { round: number; bucket: Bucket; points: number | null };

const BUCKET_LABEL: Record<Bucket, string> = { "0-5": "0–5", "6-10": "6–10", "11+": "11+" };
const RESULTS_SHOWN = 5;
const LEADERS_SHOWN = 10;

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

const totalRuns = (balls: readonly BallMessage[]) =>
  balls.reduce((sum, ball) => sum + ball.runsOffBat + ball.extras, 0);

function inningsFinished(balls: readonly BallMessage[], innings: number): boolean {
  const own = balls.filter((ball) => ball.innings === innings);
  const target = innings === 2 ? totalRuns(balls.filter((ball) => ball.innings === 1)) + 1 : null;
  return isInningsOver(scoreInnings(own), target);
}

/** The next over fans can predict, or null when the match is over. */
export function nextOver(balls: readonly BallMessage[]): Over | null {
  const last = balls.at(-1);
  if (!last) return { innings: 1, over: 0 };
  if (inningsFinished(balls, last.innings) || last.over + 1 >= OVERS_PER_INNINGS) {
    return last.innings === 1 ? { innings: 2, over: 0 } : null;
  }
  return { innings: last.innings, over: last.over + 1 };
}

export type OverResult = { state: "open" | "live" | "notPlayed" } | { state: "done"; runs: number };

/** Balls left before the next over starts and predictions for it lock. */
export function ballsToLock(balls: readonly BallMessage[], next: Over): number {
  const last = balls.at(-1);
  if (!last || last.innings !== next.innings || last.over + 1 !== next.over) return 0;
  const own = balls.filter((ball) => ball.innings === last.innings && ball.over === last.over);
  return BALLS_PER_OVER - own.filter((ball) => ball.isLegal).length;
}

/** How an over went, worked out from the balls already on screen. */
export function overResult(balls: readonly BallMessage[], { innings, over }: Over): OverResult {
  const last = balls.at(-1);
  if (!last || last.innings < innings) return { state: "open" };
  const own = balls.filter((ball) => ball.innings === innings && ball.over === over);
  const legal = own.filter((ball) => ball.isLegal).length;
  const inningsDone = last.innings > innings || inningsFinished(balls, innings);
  if (own.length === 0) return { state: inningsDone ? "notPlayed" : "open" };
  if (legal === BALLS_PER_OVER || inningsDone) return { state: "done", runs: totalRuns(own) };
  return { state: "live" };
}

type Props = {
  matchId: string;
  balls: BallMessage[];
  user: User | null;
  onLogIn: () => void;
};

export function Predictions({ matchId, balls, user, onLogIn }: Props) {
  const [mine, setMine] = useState<Prediction[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const titleId = useId();

  const round = balls.at(-1)?.round ?? 1;
  const userId = user?.id;
  useEffect(() => {
    setMine([]);
    setError("");
    setLoadFailed(false);
    if (!userId) return;
    let cancelled = false;
    api<{ predictions: Prediction[] }>(`/matches/${encodeURIComponent(matchId)}/predictions`)
      .then(({ predictions }) => {
        // Keep any prediction made while this was loading.
        if (!cancelled) setMine((current) => merge(predictions, current));
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, userId, round, attempt]);

  const next = nextOver(balls);
  const own = mine.filter((p) => p.round === round);
  const chosen = next && own.find((p) => isSameOver(p, next));
  const history = own.filter((p) => !next || !isSameOver(p, next)).slice(-RESULTS_SHOWN).reverse();

  async function predict(bucket: Bucket) {
    if (!next || saving || chosen) return;
    setSaving(true);
    setError("");
    try {
      const { prediction } = await api<{ prediction: Prediction }>(
        `/matches/${encodeURIComponent(matchId)}/predictions`,
        { ...next, bucket },
      );
      setMine((current) => merge(current, [prediction]));
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Your login has expired. Log out, then log in again."
          : (err as Error).message,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="predict" tabIndex={-1} className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>Predict the next over</h2>
      {!next && (
        <p className="muted">
          {inningsFinished(balls, 2)
            ? "This match is over. The next one starts in a moment."
            : "This is the last over. You can predict again when the next match starts."}
        </p>
      )}
      {next && !user && (
        <>
          <p>Guess the runs in each over and climb the leaderboard.</p>
          <button type="button" className="primary" onClick={onLogIn}>
            Log in to predict
          </button>
        </>
      )}
      {next && user && (
        <>
          <p>
            How many runs in the <strong>{ordinal(next.over + 1)} over</strong>
            {next.innings === 2 && next.over === 0 && " (the start of the second innings)"}?
          </p>
          <div className="buckets" role="group" aria-label={`Runs in the ${ordinal(next.over + 1)} over`}>
            {BUCKETS.map((bucket) => (
              <button
                key={bucket}
                type="button"
                aria-pressed={chosen?.bucket === bucket}
                // Not disabled, which would drop the keyboard focus after a pick.
                aria-disabled={saving || Boolean(chosen)}
                onClick={() => predict(bucket)}
              >
                {BUCKET_LABEL[bucket]}
              </button>
            ))}
          </div>
          <p role="status">
            {chosen && `You picked ${BUCKET_LABEL[chosen.bucket]}. Good luck!`}
          </p>
          {!chosen && (
            <p className="muted small">
              {lockText(ballsToLock(balls, next))} You can't change your pick. 10 points for the right
              range, 3 for the one next to it.
            </p>
          )}
        </>
      )}
      <p role="alert" className="error">
        {error || (loadFailed ? "Couldn't load your earlier predictions." : "")}
      </p>
      {loadFailed && (
        <button type="button" onClick={() => setAttempt(attempt + 1)}>
          Load them again
        </button>
      )}
      {user && history.length > 0 && (
        <>
          <h3>Your predictions</h3>
          <ul className="results">
            {history.map((p) => (
              <li key={`${p.innings}/${p.over}`}>
                <span>
                  {ordinal(p.over + 1)} over{p.innings === 2 && ", 2nd innings"}: {BUCKET_LABEL[p.bucket]}
                </span>
                <span>{resultText(p, overResult(balls, p))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const lockText = (left: number) =>
  left > 0 ? `Locks in ${left} ball${left === 1 ? "" : "s"}.` : "Locks when the over starts.";

const isSameOver = (a: Over, b: Over) => a.innings === b.innings && a.over === b.over;

function merge(saved: Prediction[], added: Prediction[]): Prediction[] {
  const isNew = (p: Prediction) => !saved.some((s) => s.round === p.round && isSameOver(s, p));
  return [...saved, ...added.filter(isNew)].sort((a, b) => a.innings - b.innings || a.over - b.over);
}

function resultText(prediction: Prediction, result: OverResult) {
  if (result.state === "done") {
    const points = pointsFor(prediction.bucket, result.runs);
    return (
      <>
        {result.runs} run{result.runs === 1 ? "" : "s"}, <strong>+{points}</strong>
      </>
    );
  }
  return { open: "Waiting", live: "In play", notPlayed: "Not bowled" }[result.state];
}

/** How the match before this one ended, for fans who watched it. */
export type LastMatch = { round: number; result: string; leaderboard: Leaderboard };

type LeaderboardProps = { rows: Leaderboard; user: User | null; lastMatch: LastMatch | null };

export function LeaderboardPanel({ rows, user, lastMatch }: LeaderboardProps) {
  const titleId = useId();
  // The leaders, and the fan's own place if it is further down.
  const shown = rows.filter((row, i) => i < LEADERS_SHOWN || row.userId === user?.id);
  const mine = lastMatch?.leaderboard.find((row) => row.userId === user?.id);
  return (
    <section className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>Leaderboard</h2>
      {lastMatch && (
        <p>
          Last match: {lastMatch.result}.
          {mine && ` You came ${ordinal(mine.rank)} with ${mine.points} points.`}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="muted">Points appear here when a predicted over ends.</p>
      ) : (
        <table className="leaderboard">
          <thead>
            <tr>
              <th scope="col">Rank</th>
              <th scope="col">Fan</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.userId} className={row.userId === user?.id ? "me" : undefined}>
                <td>{row.rank}</td>
                <th scope="row">
                  {row.name}
                  {row.userId === user?.id && " (you)"}
                </th>
                <td>{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
