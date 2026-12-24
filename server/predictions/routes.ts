import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { OVERS_PER_INNINGS } from "../cricket/score.js";
import type { Db } from "../db/client.js";
import { findMatch } from "../matches/find.js";
import { BUCKETS } from "./points.js";
import { getLeaderboard, getOwnPredictions, placePrediction } from "./store.js";

const predictionBody = z.object({
  innings: z.int("innings must be 1 or 2").min(1, "innings must be 1 or 2").max(2, "innings must be 1 or 2"),
  // Zero-based, like the "over" on every ball: the over after 6.x is 7.
  over: z
    .int("over must be a whole number")
    .min(0, "over must be 0 to 19")
    .max(OVERS_PER_INNINGS - 1, "over must be 0 to 19"),
  bucket: z.enum(BUCKETS, "bucket must be 0-5, 6-10 or 11+"),
});

export function predictionRoutes({ db, signedIn }: { db: Db; signedIn: RequestHandler }): Router {
  const router = Router();

  router.post("/:id/predictions", signedIn, async (req, res) => {
    const guess = predictionBody.parse(req.body);
    const prediction = await placePrediction(db, String(req.params.id), req.user!.id, guess);
    res.status(201).json({ prediction });
  });

  router.get("/:id/predictions", signedIn, async (req, res) => {
    const match = await findMatch(db, String(req.params.id));
    res.json({ predictions: await getOwnPredictions(db, match.id, req.user!.id) });
  });

  router.get("/:id/leaderboard", async (req, res) => {
    const match = await findMatch(db, req.params.id);
    res.json({ leaderboard: await getLeaderboard(db, match.id) });
  });

  return router;
}
