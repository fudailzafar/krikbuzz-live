import { setTimeout as sleep } from "node:timers/promises";
import { and, asc, desc, eq, gte } from "drizzle-orm";
import { z } from "zod";
import type { Llm } from "../ai/llm.js";
import { BALLS_PER_OVER, describeResult, isInningsOver, OVERS_PER_INNINGS, scoreInnings } from "../cricket/score.js";
import type { BallRow } from "../cricket/simulator.js";
import type { Db } from "../db/client.js";
import { balls, inningsSummaries, matches } from "../db/schema.js";
import type { Hub } from "../realtime/hub.js";
import { checkDraft, describeInnings, plainStory, type InningsFacts, type Story } from "./facts.js";

const MAX_TRIES = 3;
const RETRY_MS = 10_000;
const TIMEOUT_MS = 15_000;

const RULES = `You write a short summary of one finished innings of a T20 cricket match.

The input is JSON with an overview and a numbered list of moments.

"summary": one or two lively sentences, at most 40 words, using only the overview. Name only the batting team. Never name a player, and never say who won or lost, as that is added later.

"highlights": pick the 3 most exciting moments. For each, give its number and one lively sentence of at most 20 words that uses only that moment's fact. If the fact names a player, name them. Never name a team.

Write numbers as digits, exactly as given, and never work out a new one. The data does not record shot types, fielders, the crowd, the weather, partnerships or history, so never mention them.`;

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    highlights: {
      type: "array",
      items: {
        type: "object",
        properties: { moment: { type: "integer" }, text: { type: "string" } },
        required: ["moment", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "highlights"],
  additionalProperties: false,
};
const answer = z.object({
  summary: z.string(),
  highlights: z.array(z.object({ moment: z.int(), text: z.string() })),
});

type SummaryRow = typeof inningsSummaries.$inferSelect;
export type InningsSummary = ReturnType<typeof toSummary>;

/** The JSON sent to fans, by the API and over the WebSocket. */
function toSummary({ round, innings, title, text, highlights, byAi }: SummaryRow) {
  return { round, innings, title, text, highlights, byAi };
}

/** Summaries of the current match and the one before it, newest first. */
export async function recentSummaries(db: Db, matchId: string, currentRound: number): Promise<InningsSummary[]> {
  const rows = await db
    .select()
    .from(inningsSummaries)
    .where(and(eq(inningsSummaries.matchId, matchId), gte(inningsSummaries.round, currentRound - 1)))
    .orderBy(desc(inningsSummaries.round), desc(inningsSummaries.innings));
  return rows.map(toSummary);
}

/** Cheap check, so the innings is only added up when this ball could have ended it. */
const mayEndInnings = (ball: BallRow) =>
  ball.wicketKind !== null ||
  (ball.over === OVERS_PER_INNINGS - 1 && ball.ballInOver === BALLS_PER_OVER) ||
  (ball.innings === 2 && ball.runsOffBat + ball.extras > 0);

type Options = { db: Db; llm: Llm | null; publish: Hub["publish"]; retryMs?: number };

/** Writes a summary when an innings ends. Runs on its own, so it never delays a ball. */
export function createSummarizer({ db, llm, publish, retryMs = RETRY_MS }: Options) {
  const stopping = new AbortController();
  const busy = new Set<string>();

  async function summarize(matchId: string, round: number, innings: number): Promise<void> {
    const key = `${matchId}/${round}/${innings}`;
    if (busy.has(key) || stopping.signal.aborted) return;
    busy.add(key);
    try {
      await write(matchId, round, innings);
    } catch (err) {
      // Stopping early saves nothing. The next start picks this innings up again.
      if (!stopping.signal.aborted) console.error(`Could not summarize ${key}:`, err);
    } finally {
      busy.delete(key);
    }
  }

  async function write(matchId: string, round: number, innings: number): Promise<void> {
    const { matchId: idColumn, round: roundColumn, innings: inningsColumn } = inningsSummaries;
    const thisInnings = and(eq(idColumn, matchId), eq(roundColumn, round), eq(inningsColumn, innings));
    if ((await db.select().from(inningsSummaries).where(thisInnings)).length > 0) return;

    const [match] = await db.select().from(matches).where(eq(matches.id, matchId));
    const played = await db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), eq(balls.round, round)))
      .orderBy(asc(balls.seq));
    const own = played.filter((ball) => ball.innings === innings);
    if (!match || own.length === 0) return;
    const first = scoreInnings(played.filter((ball) => ball.innings === 1));
    const target = innings === 2 ? first.runs + 1 : null;
    const score = scoreInnings(own);
    if (!isInningsOver(score, target)) return;

    const teams = [match.teamA, match.teamB];
    const result = innings === 2 ? describeResult(match.teamA, match.teamB, first, score) : null;
    const facts = describeInnings(own, teams[innings - 1]!, target, result);
    const factsKey = JSON.stringify(facts);

    // The demo repeats its matches. Identical facts mean the old summary still fits.
    const [same] = await db
      .select()
      .from(inningsSummaries)
      .where(and(eq(idColumn, matchId), eq(inningsColumn, innings), eq(inningsSummaries.byAi, true), eq(inningsSummaries.facts, factsKey)))
      .limit(1);
    const written = same ? null : await askAi(facts, teams);
    const story = written ?? plainStory(facts);
    const text = same?.text ?? (result ? `${story.text} ${result}.` : story.text);

    await db
      .insert(inningsSummaries)
      .values({
        matchId,
        round,
        innings,
        title: facts.title,
        text,
        highlights: same?.highlights ?? story.highlights,
        byAi: Boolean(same ?? written),
        facts: factsKey,
      })
      // Another server may have written it during a deploy. The first one stays.
      .onConflictDoNothing();
    const [saved] = await db.select().from(inningsSummaries).where(thisInnings);
    publish(matchId, { type: "summary", summary: toSummary(saved!) });
  }

  /** Null when there is no AI, or it had no accurate summary after a few tries. */
  async function askAi(facts: InningsFacts, teams: string[]): Promise<Story | null> {
    if (!llm) return null;
    const input = JSON.stringify({
      overview: facts.overview,
      moments: facts.moments.map(({ fact }, moment) => ({ moment, fact })),
    });
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      if (attempt > 1) await sleep(retryMs, undefined, { signal: stopping.signal });
      try {
        const reply = await llm.askJson({ system: RULES, input, schema: SCHEMA, timeoutMs: TIMEOUT_MS, careful: true });
        const draft = answer.parse(reply);
        const story = checkDraft(draft, facts, teams);
        if (story) return story;
        console.warn("An innings summary was rejected:", JSON.stringify(draft));
      } catch (err) {
        console.warn("An innings summary failed:", (err as Error).message);
      }
      stopping.signal.throwIfAborted();
    }
    return null;
  }

  return {
    onBall(ball: BallRow): void {
      if (mayEndInnings(ball)) void summarize(ball.matchId, ball.round, ball.innings);
    },
    /** After a restart, writes the summaries that were missed. */
    async resume(): Promise<void> {
      for (const { id, currentRound } of await db.select().from(matches)) {
        for (const round of [currentRound - 1, currentRound]) {
          for (const innings of [1, 2]) void summarize(id, round, innings);
        }
      }
    },
    stop: () => stopping.abort(),
  };
}
