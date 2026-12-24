import { and, asc, eq } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { requireAdmin } from "../auth/middleware.js";
import { describeResult, scoreInnings } from "../cricket/score.js";
import type { Simulator } from "../cricket/simulator.js";
import type { Db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import { HttpError } from "../errors.js";
import { recentSummaries } from "../summary/summarizer.js";
import { ballsSince, seqParam, toBallMessage } from "./balls.js";
import { findMatch } from "./find.js";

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
      // Connect to /ws with this as "since" to receive the whole current round.
      roundStartsAfter: (deliveries[0]?.seq ?? 1) - 1,
      innings: [
        ...(first ? [{ team: match.teamA, ...first }] : []),
        ...(second ? [{ team: match.teamB, ...second }] : []),
      ],
      result: describeResult(match.teamA, match.teamB, first, second),
    });
  });

  router.get("/:id/balls", async (req, res) => {
    const since = seqParam.default(0).safeParse(req.query.since);
    if (!since.success) throw new HttpError(400, "since must be a whole number, 0 or more");
    const rows = await ballsSince(db, req.params.id, since.data);
    if (!rows) throw new HttpError(404, "Match not found");
    res.json({ balls: rows.map(toBallMessage) });
  });

  router.get("/:id/summaries", async (req, res) => {
    const match = await findMatch(db, req.params.id);
    res.json({ summaries: await recentSummaries(db, match.id, match.currentRound) });
  });

  router.post("/:id/simulate", signedIn, requireAdmin, async (req, res) => {
    const { id } = await findMatch(db, String(req.params.id));
    await simulator.start(id);
    res.json({ match: await findMatch(db, id) });
  });

  return router;
}
