import { and, asc, eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createLlm, type JsonRequest, type Llm } from "../server/ai/llm";
import { createCommentator } from "../server/commentary/commentator";
import { describeBall, isAccurate } from "../server/commentary/facts";
import { createMatchScript } from "../server/cricket/script";
import type { Delivery } from "../server/cricket/score";
import { createSimulator, type BallRow } from "../server/cricket/simulator";
import { findTeam } from "../server/cricket/teams";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls, matches } from "../server/db/schema";
import { seedMatches } from "../server/seed";

const TEAMS = ["Chennai Comets", "Mumbai Mariners"];
const script = createMatchScript(1, findTeam(TEAMS[0]!), findTeam(TEAMS[1]!));

const ball = (changes: Partial<Delivery> = {}): Delivery => ({
  innings: 1, over: 0, ballInOver: 1, striker: "Dev Malhar", nonStriker: "Kabir Sethi", bowler: "Neel Fernandes",
  runsOffBat: 0, extras: 0, extraType: null, isLegal: true, wicketKind: null, playerOut: null, ...changes,
});
const accurate = (line: string, changes: Partial<Delivery> = {}) => {
  const delivery = ball(changes);
  return isAccurate(line, delivery, describeBall(0, [delivery]), TEAMS);
};

test.each([
  ["Fernandes keeps Malhar quiet, no run there.", {}],
  ["SIX! Malhar clears the rope off Fernandes.", { runsOffBat: 6 }],
  ["Four more to Malhar, a boundary!", { runsOffBat: 4 }],
  ["Malhar is out, bowled by Fernandes for 0.", { wicketKind: "bowled", playerOut: "Dev Malhar" }],
  ["That one stays quiet.", {}],
  ["Malhar blocks it out, straight back to Fernandes. A dot.", {}],
  ["Out of the park! Six for Malhar.", { runsOffBat: 6 }],
  ["Malhar is caught off Fernandes for 0.", { wicketKind: "caught", playerOut: "Dev Malhar" }],
  ["No runs off the bat, but a leg bye makes it 1/0.", { extras: 1, extraType: "leg_bye" }],
] as const)("accepts: %s", (line, changes) => expect(accurate(line, changes)).toBe(true));

test.each([
  ["Malhar drives through the covers for no run.", {}], // shot type is not recorded
  ["A searing yorker from Fernandes.", {}],
  ["The crowd goes wild!", { runsOffBat: 6 }],
  ["Malhar moves to 47.", { runsOffBat: 1 }], // wrong number
  ["Malhar brings up his fifty.", { runsOffBat: 1 }],
  ["A century for Malhar.", { runsOffBat: 1 }],
  ["SIX! What a hit.", { runsOffBat: 1 }],
  ["A boundary for Malhar.", { runsOffBat: 2 }],
  ["Malhar is out!", {}],
  ["Malhar takes a quick single.", {}],
  ["Dot ball from Fernandes.", { runsOffBat: 1 }],
  ["Fernandes sends down a wide.", {}],
  ["No-ball from Fernandes, free hit coming.", { extras: 1, extraType: "wide", isLegal: false }],
  ["Bowled him! Malhar goes for 0.", { wicketKind: "caught", playerOut: "Dev Malhar" }],
  ["Malhar is run out for 0.", { wicketKind: "lbw", playerOut: "Dev Malhar" }],
  ["Fernandes completes a maiden.", {}],
  ["Malhar has 1 off 1 and it is 1/1.", { runsOffBat: 1 }], // the score is 1/0
  ["Sethi pushes for a single.", { runsOffBat: 1 }], // the other batter
  ["Kohli would be proud of that. ".repeat(8), {}], // too long
  ["", {}],
] as const)("rejects: %s", (line, changes) => expect(accurate(line, changes)).toBe(false));

test("a batter who passes fifty has reached fifty, on 51 too", () => {
  const before = Array.from({ length: 45 }, () => ball({ runsOffBat: 1 }));
  const innings = [...before, ball({ runsOffBat: 6 })];
  const says = (line: string, balls: Delivery[]) => isAccurate(line, balls.at(-1)!, describeBall(0, balls), TEAMS);
  for (const line of ["Fifty for Malhar with a six!", "SIX! That is his half-century."]) {
    expect(says(line, innings)).toBe(true);
    expect(says(line, [...innings, ball({ runsOffBat: 6 })])).toBe(false);
  }
  expect(says("SIX! That is his century.", innings)).toBe(false);
});

test("the facts match the scoreboard", () => {
  const facts = describeBall(3, [ball({ runsOffBat: 4 }), ball({ ballInOver: 2, runsOffBat: 1 })]);
  expect(facts).toEqual({
    id: 3, over: "0.2", bowler: "Neel Fernandes", batter: "Dev Malhar",
    result: "1 run", score: "5/0", batterScore: "5 off 2",
  });
});

describe("the commentator", () => {
  let database: DbHandle;
  const published: { seq: number; text: string }[] = [];
  const publish = (_: string, message: { type: string; [key: string]: unknown }) => {
    published.push(...(message.lines as typeof published));
  };
  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    published.length = 0;
    database = await openPglite();
    await seedMatches(database.db);
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await database.close();
  });

  const save = (n: number) =>
    database.db.insert(balls).values(script.slice(0, n).map((d, i) => ({ ...d, matchId: "demo", seq: i + 1 }))).returning();
  const written = () =>
    database.db.select().from(balls).where(and(eq(balls.matchId, "demo"), isNotNull(balls.commentary))).orderBy(asc(balls.seq));

  /** Writes a harmless line for each ball, or whatever is given for its id. */
  function fakeLlm(special: (request: JsonRequest, call: number) => Record<number, string> | Error = () => ({})) {
    const batches: { id: number }[][] = [];
    const llm: Llm = {
      async askJson(request) {
        const facts = JSON.parse(request.input) as { id: number }[];
        batches.push(facts);
        const own = special(request, batches.length);
        if (own instanceof Error) throw own;
        return { lines: facts.map(({ id }) => ({ id, text: own[id] ?? "Here we go." })) };
      },
    };
    return { llm, batches };
  }

  test("balls bowled while the AI is busy share the next request, and every ball gets a line", async () => {
    const rows = await save(9);
    const { llm, batches } = fakeLlm();
    const commentator = createCommentator({ db: database.db, llm, publish, gapMs: 50 });
    rows.forEach(commentator.onBall);
    await vi.waitFor(() => expect(published).toHaveLength(9));
    expect(batches).toHaveLength(1);
    expect(published.map((line) => line.seq)).toEqual(rows.map((row) => row.seq));
    expect((await written()).map((row) => row.seq)).toEqual(rows.map((row) => row.seq));
    commentator.stop();
  });

  test("an inaccurate line is never shown. It is asked for again, then given up", async () => {
    const rows = await save(2);
    const { llm, batches } = fakeLlm((_, call) =>
      call === 1 ? { 0: "He has 999 runs!" } : { 0: "He still has 999 runs!" },
    );
    const commentator = createCommentator({ db: database.db, llm, publish, gapMs: 10 });
    rows.forEach(commentator.onBall);
    await vi.waitFor(() => expect(batches).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(batches).toHaveLength(3);
    expect(published).toEqual([{ seq: 2, text: "Here we go." }]);
    commentator.stop();
  });

  test("a stuck AI never delays the balls", async () => {
    const llm: Llm = { askJson: () => new Promise(() => {}) };
    const commentator = createCommentator({ db: database.db, llm, publish, gapMs: 0 });
    let bowled = 0;
    const simulator = createSimulator({
      db: database.db,
      intervalMs: 5,
      onBall: (row) => {
        bowled++;
        commentator.onBall(row);
      },
    });
    await simulator.resume();
    await vi.waitFor(() => expect(bowled).toBeGreaterThan(30), 5000);
    await simulator.stop();
    commentator.stop();
    expect(published).toEqual([]);
  });

  test("after a failure the balls wait and are written later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const rows = await save(2);
    const { llm, batches } = fakeLlm((_, call) => (call === 1 ? new Error("HTTP 429") : {}));
    const commentator = createCommentator({ db: database.db, llm, publish, gapMs: 10 });
    rows.forEach(commentator.onBall);
    await vi.advanceTimersByTimeAsync(5);
    while (batches.length === 0) await new Promise((resolve) => setImmediate(resolve));
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(batches).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(published).toHaveLength(2));
    commentator.stop();
  });

  test("after a restart, recent balls without a line are picked up", async () => {
    await save(5);
    await database.db.update(balls).set({ commentary: "Done." }).where(eq(balls.seq, 5));
    const commentator = createCommentator({ db: database.db, llm: fakeLlm().llm, publish, gapMs: 10 });
    await commentator.resume();
    await vi.waitFor(() => expect(published.map((line) => line.seq)).toEqual([1, 2, 3, 4]));
    commentator.stop();
  });

  test("when a match repeats, its lines are reused only for the same balls", async () => {
    // Round 11 plays the same match as round 1.
    await save(3);
    await database.db.update(balls).set({ commentary: "Line one." }).where(eq(balls.seq, 1));
    await database.db.update(balls).set({ commentary: "Line two.", runsOffBat: 5 }).where(eq(balls.seq, 2));
    await database.db.update(matches).set({ currentRound: 11 }).where(eq(matches.id, "demo"));
    const heard: BallRow[] = [];
    const simulator = createSimulator({ db: database.db, intervalMs: 0, onBall: (row) => heard.push(row) });
    await simulator.resume();
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(3));
    await simulator.stop();
    // The second ball was changed, so its line no longer fits.
    expect(heard.slice(0, 3).map((row) => row.commentary)).toEqual(["Line one.", null, null]);
  });
});

test("commentary never uses the backup AI", async () => {
  const called: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    called.push(new URL(url).host);
    return new Response("{}", { status: 429 });
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const llm = createLlm({ geminiKey: "g", groqKey: "q" })!;
  const request = { system: "", input: "", schema: {}, timeoutMs: 100 };
  await expect(llm.askJson({ ...request, background: true })).rejects.toThrow();
  expect(called).toEqual(["generativelanguage.googleapis.com"]);
  await expect(llm.askJson(request)).rejects.toThrow();
  expect(called).toHaveLength(3);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
