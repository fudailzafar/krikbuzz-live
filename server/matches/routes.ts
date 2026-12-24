import { and, asc, eq, gt, gte } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth/middleware.js";
import { describeResult, scoreInnings } from "../cricket/score.js";
import type { BallRow, Simulator } from "../cricket/simulator.js";
import type { Db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import { HttpError } from "../errors.js";

const sinceQuery = z.coerce.number().int().min(0).max(2_147_483_647).default(0);

/** The JSON sent for a ball, both here and over the WebSocket. */
export function toBallMessage({ matchId, createdAt, ...ball }: BallRow) {
  return { type: "ball" as const, matchId, ...ball, createdAt: createdAt.toISOString() };
}

/**
 * Balls after a sequence number, oldest first. Covers the current and previous
 * round only: the demo never ends, so its full history would grow without limit.
 */
export async function ballsSince(db: Db, match: { id: string; currentRound: number }, since: number) {
  return db
    .select()
    .from(balls)
    .where(
      and(eq(balls.matchId, match.id), gt(balls.seq, since), gte(balls.round, match.currentRound - 1)),
    )
    .orderBy(asc(balls.seq));
}

export async function findMatch(db: Db, id: string) {
  const [match] = await db.select().from(matches).where(eq(matches.id, id));
  if (!match) throw new HttpError(404, "Match not found");
  return match;
}

type Options = { db: Db; signedIn: RequestHandler; simulator: Pick<Simulator, "start"> };

export function matchRoutes({ db, signedIn, simulator }: Options): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    res.json({ matches: await db.select().from(matches).orderBy(asc(matches.createdAt), asc(matches.id)) });
  });

  router.get("/:id", async (req, res) => {
    const match = await findMatch(db, req.params.id);
    const deliveries = await db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, match.id), eq(balls.round, match.currentRound)))
      .orderBy(asc(balls.seq));

    const [first, second] = [1, 2].map((innings) => {
      const own = deliveries.filter((ball) => ball.innings === innings);
      return own.length > 0 ? scoreInnings(own) : undefined;
    });
    res.json({
      match,
      lastSeq: deliveries.at(-1)?.seq ?? 0,
      innings: [
        ...(first ? [{ team: match.teamA, ...first }] : []),
        ...(second ? [{ team: match.teamB, ...second }] : []),
      ],
      result: describeResult(match.teamA, match.teamB, first, second),
    });
  });

  router.get("/:id/balls", async (req, res) => {
    const since = sinceQuery.safeParse(req.query.since);
    if (!since.success) throw new HttpError(400, "since must be a whole number, 0 or more");
    const match = await findMatch(db, req.params.id);
    res.json({ balls: (await ballsSince(db, match, since.data)).map(toBallMessage) });
  });

  router.post("/:id/simulate", signedIn, requireAdmin, async (req, res) => {
    const { id } = await findMatch(db, String(req.params.id));
    await simulator.start(id);
    res.json({ match: await findMatch(db, id) });
  });

  return router;
}
