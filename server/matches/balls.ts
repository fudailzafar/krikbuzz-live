import { and, asc, eq, gt, gte } from "drizzle-orm";
import { z } from "zod";
import type { BallRow } from "../cricket/simulator.js";
import type { Db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";

/** A ball number sent by a client: a whole number, 0 or more. */
export const seqParam = z.coerce.number().int().min(0).max(2_147_483_647);

export type BallMessage = ReturnType<typeof toBallMessage>;

/** The JSON sent for a ball, both by the API and over the WebSocket. */
export function toBallMessage({ createdAt, ...ball }: BallRow) {
  return { type: "ball" as const, ...ball, createdAt: createdAt.toISOString() };
}

/**
 * Balls after a sequence number, oldest first, or null if there is no such
 * match. Covers the current and previous round only: the demo never ends, so
 * its full history would grow without limit.
 */
export async function ballsSince(db: Db, matchId: string, since: number): Promise<BallRow[] | null> {
  const [match] = await db
    .select({ currentRound: matches.currentRound })
    .from(matches)
    .where(eq(matches.id, matchId));
  if (!match) return null;
  return db
    .select()
    .from(balls)
    .where(
      and(eq(balls.matchId, matchId), gt(balls.seq, since), gte(balls.round, match.currentRound - 1)),
    )
    .orderBy(asc(balls.seq));
}
