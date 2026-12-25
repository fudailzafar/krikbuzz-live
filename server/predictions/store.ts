import { and, asc, eq, gt, gte, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { balls, matches, predictions, users } from "../db/schema.js";
import { HttpError } from "../errors.js";
import { BUCKETS, pointsFor, type Bucket } from "./points.js";

const LEADERBOARD_SIZE = 200;

/** The database, or a transaction in progress. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Guess = { innings: number; over: number; bucket: Bucket };
export type Leaderboard = Awaited<ReturnType<typeof getLeaderboard>>;

export function placePrediction(db: Db, matchId: string, userId: string, guess: Guess) {
  return db.transaction(async (tx) => {
    // Bowling a ball locks this row too, so an over can't start between the
    // check below and the insert. Fans share the lock and don't block each other.
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for("share");
    if (!match) throw new HttpError(404, "Match not found");
    if (match.status === "completed") throw new HttpError(409, "This match is over");

    const { innings, over, bucket } = guess;
    const [started] = await tx
      .select({ seq: balls.seq })
      .from(balls)
      .where(
        and(
          eq(balls.matchId, matchId),
          eq(balls.round, match.currentRound),
          or(gt(balls.innings, innings), and(eq(balls.innings, innings), gte(balls.over, over))),
        ),
      )
      .limit(1);
    if (started) throw new HttpError(409, "Predictions for this over are locked");

    const [saved] = await tx
      .insert(predictions)
      .values({ matchId, userId, round: match.currentRound, innings, over, bucket })
      .onConflictDoNothing()
      .returning();
    if (!saved) throw new HttpError(409, "You have already predicted this over");
    return toPrediction(saved);
  });
}

const toPrediction = ({ round, innings, over, bucket, points }: typeof predictions.$inferSelect) => ({
  round,
  innings,
  over,
  bucket,
  points,
});

/** Gives points for a finished over. Runs in the same transaction as its last ball. */
export async function scoreOver(
  tx: Tx,
  over: { matchId: string; round: number; innings: number; over: number },
): Promise<void> {
  const [total] = await tx
    .select({ runs: sql<number>`sum(${balls.runsOffBat} + ${balls.extras})::int` })
    .from(balls)
    .where(
      and(
        eq(balls.matchId, over.matchId),
        eq(balls.round, over.round),
        eq(balls.innings, over.innings),
        eq(balls.over, over.over),
      ),
    );
  for (const bucket of BUCKETS) {
    await tx
      .update(predictions)
      .set({ points: pointsFor(bucket, total?.runs ?? 0) })
      .where(
        and(
          eq(predictions.matchId, over.matchId),
          eq(predictions.round, over.round),
          eq(predictions.innings, over.innings),
          eq(predictions.over, over.over),
          eq(predictions.bucket, bucket),
          isNull(predictions.points),
        ),
      );
  }
}

/** Standings for the current round. Fans with equal points share a rank. */
export async function getLeaderboard(db: Db, matchId: string) {
  const points = sql<number>`coalesce(sum(${predictions.points}), 0)::int`;
  return db
    .select({
      rank: sql<number>`(rank() over (order by ${points} desc))::int`,
      userId: users.id,
      name: users.name,
      points,
      // Only overs that have been scored.
      overs: sql<number>`count(${predictions.points})::int`,
    })
    .from(predictions)
    .innerJoin(users, eq(users.id, predictions.userId))
    .innerJoin(
      matches,
      and(eq(matches.id, predictions.matchId), eq(matches.currentRound, predictions.round)),
    )
    .where(eq(predictions.matchId, matchId))
    .groupBy(users.id, users.name)
    .orderBy(sql`1`, asc(users.name), asc(users.id))
    .limit(LEADERBOARD_SIZE);
}

/** One fan's predictions for the current round, in match order. */
export async function getOwnPredictions(db: Db, matchId: string, userId: string) {
  const rows = await db
    .select({ prediction: predictions })
    .from(predictions)
    .innerJoin(
      matches,
      and(eq(matches.id, predictions.matchId), eq(matches.currentRound, predictions.round)),
    )
    .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, userId)))
    .orderBy(asc(predictions.innings), asc(predictions.over));
  return rows.map(({ prediction }) => toPrediction(prediction));
}
