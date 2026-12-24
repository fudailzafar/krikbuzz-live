import { and, asc, count, eq, gt, max } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import { scoreOver } from "../predictions/store.js";
import type { Delivery } from "./score.js";
import { createMatchScript } from "./script.js";
import { findTeam } from "./teams.js";

export const DEMO_MATCH_ID = "demo";
// The brief asks for a ball at least every 3 seconds. This leaves room for a slow save.
const BALL_INTERVAL_MS = 2500;
// The demo repeats 10 matches, so AI commentary can be written once and reused.
const SCRIPT_COUNT = 10;

export type BallRow = typeof balls.$inferSelect;
export type Simulator = ReturnType<typeof createSimulator>;
type Options = {
  db: Db;
  onBall?: (ball: BallRow) => void;
  /** Called when the leaderboard changes: an over was scored or a new round began. */
  onStandings?: (matchId: string) => void;
  intervalMs?: number;
};

type Run = {
  matchId: string;
  teamA: string;
  teamB: string;
  round: number;
  /** Position in the script of the next ball to bowl. */
  index: number;
  /** Sequence number of the last ball bowled. */
  seq: number;
  script: Delivery[];
  /** The same balls from the last time this match was played, with their commentary. */
  earlier: BallRow[];
};

const scriptFor = (round: number, teamA: string, teamB: string) =>
  createMatchScript(((round - 1) % SCRIPT_COUNT) + 1, findTeam(teamA), findTeam(teamB));

/** The commentary written for this ball last time, if it really is the same ball. */
function reuseCommentary(earlier: BallRow | undefined, ball: Delivery): string | null {
  const isSame =
    earlier !== undefined &&
    (Object.keys(ball) as (keyof Delivery)[]).every((key) => earlier[key] === ball[key]);
  return isSame ? earlier.commentary : null;
}

/** True for the last ball of an over, including one cut short by the end of the innings. */
function endsOver(script: Delivery[], index: number): boolean {
  const ball = script[index]!;
  const next = script[index + 1];
  return !next || next.over !== ball.over || next.innings !== ball.innings;
}

export function createSimulator({
  db,
  onBall = () => {},
  onStandings = () => {},
  intervalMs = BALL_INTERVAL_MS,
}: Options) {
  const running = new Map<string, Promise<void>>();
  const stopping = new AbortController();

  const loadEarlier = (matchId: string, round: number): Promise<BallRow[]> =>
    db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), eq(balls.round, round - SCRIPT_COUNT)))
      .orderBy(asc(balls.seq));

  /** Marks a match live and works out where it had got to from its saved balls. */
  async function prepare(matchId: string): Promise<Run> {
    const [match] = await db.select().from(matches).where(eq(matches.id, matchId));
    if (!match) throw new Error(`Unknown match: ${matchId}`);
    const { teamA, teamB } = match;
    const round = match.status === "completed" ? match.currentRound + 1 : match.currentRound;
    if (match.status !== "live") {
      await db.update(matches).set({ status: "live", currentRound: round }).where(eq(matches.id, matchId));
    }

    const [last] = await db.select({ seq: max(balls.seq) }).from(balls).where(eq(balls.matchId, matchId));
    const [bowled] = await db
      .select({ count: count() })
      .from(balls)
      .where(and(eq(balls.matchId, matchId), eq(balls.round, round)));
    return {
      matchId,
      teamA,
      teamB,
      round,
      index: bowled?.count ?? 0,
      seq: last?.seq ?? 0,
      script: scriptFor(round, teamA, teamB),
      earlier: await loadEarlier(matchId, round),
    };
  }

  /** Saves the next ball, then announces it. Returns false when the match is over. */
  async function bowl(run: Run): Promise<boolean> {
    let { round, index, script, earlier } = run;
    const startsRound = index >= script.length;
    if (startsRound) {
      if (run.matchId !== DEMO_MATCH_ID) {
        await db.update(matches).set({ status: "completed" }).where(eq(matches.id, run.matchId));
        return false;
      }
      round += 1;
      index = 0;
      script = scriptFor(round, run.teamA, run.teamB);
      earlier = await loadEarlier(run.matchId, round);
    }
    const delivery = script[index]!;
    const commentary = reuseCommentary(earlier[index], delivery);

    const ball = await db.transaction(async (tx) => {
      // Waits for predictions being saved right now, and makes later ones see this ball.
      await tx.select({ id: matches.id }).from(matches).where(eq(matches.id, run.matchId)).for("update");
      const [saved] = await tx
        .insert(balls)
        .values({ ...delivery, commentary, matchId: run.matchId, round, seq: run.seq + 1 })
        .onConflictDoNothing()
        .returning();
      if (saved && startsRound) {
        await tx.update(matches).set({ currentRound: round }).where(eq(matches.id, run.matchId));
      }
      // Together with the ball, so a crash can't leave an over unscored.
      if (saved && endsOver(script, index)) await scoreOver(tx, saved);
      return saved;
    });

    if (ball) {
      Object.assign(run, { round, script, earlier, index, seq: ball.seq });
      announce(run, ball);
    } else {
      await catchUp(run);
    }
    return true;
  }

  /**
   * This ball number is already saved. That happens when two servers overlap
   * during a deploy, or a save worked but its reply was lost. Announce what we
   * missed and carry on from there.
   */
  async function catchUp(run: Run): Promise<void> {
    const missed = await db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, run.matchId), gt(balls.seq, run.seq)))
      .orderBy(asc(balls.seq));
    for (const ball of missed) {
      if (ball.round !== run.round) {
        run.round = ball.round;
        run.index = 0;
        run.script = scriptFor(ball.round, run.teamA, run.teamB);
        run.earlier = await loadEarlier(run.matchId, ball.round);
      }
      run.seq = ball.seq;
      announce(run, ball);
    }
  }

  /** Reports the ball at run.index, then moves on to the next one. */
  function announce(run: Run, ball: BallRow): void {
    const standingsChanged = run.index === 0 || endsOver(run.script, run.index);
    run.index += 1;
    onBall(ball);
    if (standingsChanged) onStandings(run.matchId);
  }

  async function play(run: Run): Promise<void> {
    let nextAt = Date.now();
    while (!stopping.signal.aborted) {
      try {
        if (!(await bowl(run))) return;
      } catch (err) {
        // A database problem must not end the match. The same ball is tried again.
        console.error(`Could not bowl in match ${run.matchId}:`, err);
      }
      // Aim for fixed times, so slow saves don't add up. After a long stall, start afresh.
      nextAt = Math.max(nextAt + intervalMs, Date.now());
      await sleep(nextAt - Date.now(), stopping.signal);
    }
  }

  /** Starts a match, or a new round if it has finished. Does nothing if it is already running. */
  async function start(matchId: string): Promise<void> {
    if (running.has(matchId) || stopping.signal.aborted) return;
    const prepared = prepare(matchId);
    // Recorded before the first await, so two requests can't start it twice.
    const finished = prepared.then(play).finally(() => running.delete(matchId));
    // A failed start is reported to the caller by the last line.
    running.set(matchId, finished.catch(() => {}));
    await prepared;
  }

  return {
    start,
    /** Picks up every live match after a restart. */
    async resume(): Promise<void> {
      const live = await db.select({ id: matches.id }).from(matches).where(eq(matches.status, "live"));
      await Promise.all(live.map((match) => start(match.id)));
    },
    /** Stops after the ball being bowled is saved. */
    async stop(): Promise<void> {
      stopping.abort();
      await Promise.all(running.values());
    },
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}
