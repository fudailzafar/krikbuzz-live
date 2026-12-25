import { and, asc, eq } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { InputRefused, type Llm } from "../ai/llm.js";
import { findTeam } from "../cricket/teams.js";
import type { Db } from "../db/client.js";
import { balls } from "../db/schema.js";
import { HttpError } from "../errors.js";
import { findMatch } from "../matches/find.js";
import { createRateLimiter } from "../rateLimiter.js";
import { answerQuery } from "./answer.js";
import { simpleQuery } from "./simple.js";
import { QUERY_JSON_SCHEMA, queryRules, querySchema } from "./query.js";

const TIMEOUT_MS = 8_000;
const MAX_QUESTIONS = 10;
const WINDOW_MS = 60_000;

const askBody = z.object({
  question: z
    .string("Ask a question")
    .trim()
    .min(1, "Ask a question")
    .max(300, "Use at most 300 characters"),
});

type Options = { db: Db; signedIn: RequestHandler; llm: Llm | null };

export function askRoutes({ db, signedIn, llm }: Options): Router {
  const router = Router();
  const limiter = createRateLimiter(MAX_QUESTIONS, WINDOW_MS);

  router.post("/:id/ask", signedIn, async (req, res) => {
    const { question } = askBody.parse(req.body);
    const match = await findMatch(db, String(req.params.id));
    const wait = limiter.take(req.user!.id);
    if (wait > 0) {
      res.set("Retry-After", String(wait));
      throw new HttpError(429, `That's a lot of questions. Try again in ${wait} second${wait === 1 ? "" : "s"}.`);
    }
    const teams = [findTeam(match.teamA), findTeam(match.teamB)];
    const readBalls = () =>
      db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, match.id), eq(balls.round, match.currentRound)))
        .orderBy(asc(balls.seq));

    // Without a working AI, the commonest questions can still be answered.
    const answerWithoutAi = async () => {
      const query = simpleQuery(question);
      if (!query) throw new HttpError(503, "Ask the match isn't available right now. Try again in a moment.");
      res.json({ answer: answerQuery(query, await readBalls(), teams) });
    };
    if (!llm) return void (await answerWithoutAi());

    const before = await readBalls();
    const battingNow = teams[(before.at(-1)?.innings ?? 1) - 1]!.name;
    let reply;
    try {
      reply = await llm.askJson({
        system: queryRules(teams, battingNow),
        input: JSON.stringify({ question }),
        schema: QUERY_JSON_SCHEMA,
        timeoutMs: TIMEOUT_MS,
        careful: true,
      });
    } catch (err) {
      if (err instanceof InputRefused) {
        return void res.json({ answer: "I can only answer questions about this match." });
      }
      return void (await answerWithoutAi());
    }

    // A reply that doesn't fit the form is refused, not guessed at.
    const plan = querySchema(teams).safeParse(reply);
    if (!plan.success) {
      console.warn("Ask: the AI's query was not valid:", plan.error.issues[0]?.message);
      return void res.json({ answer: "I couldn't match that to this match's data. Try asking about a score, a player or an over." });
    }
    // Read again: balls were bowled while the AI was thinking.
    const now = await readBalls();
    const answers = plan.data.queries.map((query) => answerQuery(query, now, teams));
    res.json({ answer: [...new Set(answers)].join(" ") });
  });

  return router;
}
