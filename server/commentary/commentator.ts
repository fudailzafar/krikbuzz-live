import { and, asc, desc, eq, gte, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Llm } from "../ai/llm.js";
import type { BallRow } from "../cricket/simulator.js";
import type { Db } from "../db/client.js";
import { balls, matches } from "../db/schema.js";
import type { Hub } from "../realtime/hub.js";
import { describeBall, isAccurate } from "./facts.js";

// Balls that arrive in between share the next request. That is 4 requests
// a minute instead of 24. All 10 demo matches need about 400, which should fit
// in one day of the free AI limit.
const GAP_MS = 15_000;
const GAP_AFTER_FAILURE_MS = 30_000;
const TIMEOUT_MS = 15_000;
const BATCH_SIZE = 12;
const MAX_WAITING = 60;
const MAX_TRIES = 3;

const RULES = `You write live text commentary for a T20 cricket match.

The input is a JSON list of balls. Write one line for each ball, with the same id. Each line is one lively sentence of at most 18 words.

Use only the facts given for that ball. The data does not record the type of shot or delivery, where the ball went, fielders, the crowd, the weather or the past, so never mention them. Use a number only if it is in the facts for that ball, and only name the batter and bowler given. Vary the wording between balls.

Say what happened exactly as "result" says it: a leg bye is not a single, and "caught" is not "bowled". Use the word "out" only for a wicket.`;

const SCHEMA = {
  type: "object",
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, text: { type: "string" } },
        required: ["id", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["lines"],
  additionalProperties: false,
};
const answer = z.object({ lines: z.array(z.object({ id: z.int(), text: z.string() })) });

export type CommentaryLine = { seq: number; text: string };
type Waiting = { ball: BallRow; tries: number };
type Desk = { waiting: Waiting[]; timer?: NodeJS.Timeout; busy: boolean; nextAt: number };
type Options = { db: Db; llm: Llm | null; publish: Hub["publish"]; gapMs?: number };

/**
 * Writes commentary after a ball has been saved and sent. It works on its own
 * queue, so a slow or broken AI can't delay the next ball.
 */
export function createCommentator({ db, llm, publish, gapMs = GAP_MS }: Options) {
  const desks = new Map<string, Desk>();
  let stopped = false;

  function onBall(ball: BallRow): void {
    // A ball that already has a line was bowled in an earlier loop of the demo.
    if (!llm || stopped || ball.commentary) return;
    let desk = desks.get(ball.matchId);
    if (!desk) desks.set(ball.matchId, (desk = { waiting: [], busy: false, nextAt: 0 }));
    desk.waiting.push({ ball, tries: 0 });
    // During a long outage, old balls give way to new ones.
    desk.waiting.splice(0, desk.waiting.length - MAX_WAITING);
    schedule(ball.matchId, desk);
  }

  function schedule(matchId: string, desk: Desk): void {
    if (stopped || desk.busy || desk.timer || desk.waiting.length === 0) return;
    desk.timer = setTimeout(() => {
      desk.timer = undefined;
      void work(matchId, desk);
    }, Math.max(0, desk.nextAt - Date.now()));
  }

  async function work(matchId: string, desk: Desk): Promise<void> {
    desk.busy = true;
    desk.nextAt = Date.now() + gapMs;
    const batch = desk.waiting.splice(0, BATCH_SIZE);
    try {
      const lines = await write(matchId, batch.map(({ ball }) => ball));
      if (lines.length > 0) publish(matchId, { type: "commentary", lines });
      const done = new Set(lines.map((line) => line.seq));
      const again = batch
        .filter(({ ball }) => !done.has(ball.seq))
        .map(({ ball, tries }) => ({ ball, tries: tries + 1 }))
        .filter(({ tries }) => tries < MAX_TRIES);
      desk.waiting.unshift(...again);
    } catch (err) {
      console.warn("Commentary is delayed:", (err as Error).message);
      desk.waiting.unshift(...batch);
      desk.nextAt = Date.now() + Math.max(gapMs, GAP_AFTER_FAILURE_MS);
    } finally {
      desk.busy = false;
      schedule(matchId, desk);
    }
  }

  /** Asks for lines, keeps the accurate ones and saves them. */
  async function write(matchId: string, batch: BallRow[]): Promise<CommentaryLine[]> {
    const [match] = await db.select().from(matches).where(eq(matches.id, matchId));
    const history = await db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), gte(balls.round, batch[0]!.round)))
      .orderBy(asc(balls.seq));
    const facts = batch.map((ball, id) =>
      describeBall(
        id,
        history.filter((b) => b.round === ball.round && b.innings === ball.innings && b.seq <= ball.seq),
      ),
    );

    const { lines } = answer.parse(
      await llm!.askJson({
        system: RULES,
        input: JSON.stringify(facts),
        schema: SCHEMA,
        timeoutMs: TIMEOUT_MS,
        background: true,
      }),
    );

    const saved: CommentaryLine[] = [];
    for (const [id, ball] of batch.entries()) {
      const text = lines.find((line) => line.id === id)?.text.replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (!isAccurate(text, ball, facts[id]!, [match!.teamA, match!.teamB])) {
        console.warn(`Commentary for ball ${ball.seq} was rejected: ${text}`);
        continue;
      }
      const updated = await db
        .update(balls)
        .set({ commentary: text })
        // Another server may have written this line during a deploy. The first one stays.
        .where(and(eq(balls.matchId, matchId), eq(balls.seq, ball.seq), isNull(balls.commentary)))
        .returning({ seq: balls.seq });
      if (updated.length > 0) saved.push({ seq: ball.seq, text });
    }
    return saved;
  }

  return {
    onBall,
    /** After a restart, picks up recent balls that have no line yet. */
    async resume(): Promise<void> {
      const recent = await db
        .select({ ball: balls })
        .from(balls)
        .innerJoin(matches, and(eq(matches.id, balls.matchId), eq(matches.currentRound, balls.round)))
        .where(and(eq(matches.status, "live"), isNull(balls.commentary)))
        .orderBy(desc(balls.seq))
        .limit(BATCH_SIZE);
      for (const { ball } of recent.reverse()) onBall(ball);
    },
    stop(): void {
      stopped = true;
      for (const desk of desks.values()) clearTimeout(desk.timer);
    },
  };
}
