import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Llm } from "../server/ai/llm";
import { createApp } from "../server/app";
import { describeResult, scoreInnings } from "../server/cricket/score";
import { createMatchScript } from "../server/cricket/script";
import { findTeam } from "../server/cricket/teams";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls, inningsSummaries, matches } from "../server/db/schema";
import { seedMatches } from "../server/seed";
import { checkDraft, describeInnings, plainStory, type Draft } from "../server/summary/facts";
import { createSummarizer, type InningsSummary } from "../server/summary/summarizer";
import { summariesToShow } from "../web/src/SummaryPanel";
import { addSummaries } from "../web/src/useMatch";
import { idleSimulator, listen, TEST_SECRET } from "./helpers";

const TEAMS = ["Chennai Comets", "Mumbai Mariners"];
const play = (seed: number, teams = TEAMS) => createMatchScript(seed, findTeam(teams[0]!), findTeam(teams[1]!));
const script = play(1);
const firstInnings = script.filter((ball) => ball.innings === 1);
const facts = describeInnings(firstInnings, TEAMS[0]!, null, null);

/** A draft that repeats the facts, so every sentence is right. */
const goodDraft = (from = facts): Draft => ({
  summary: from.overview,
  highlights: [0, 1, 2].map((moment) => ({ moment, text: from.moments[moment]!.fact })),
});

test("the overview matches the scoreboard", () => {
  const score = scoreInnings(firstInnings);
  expect(facts.title).toBe(`Chennai Comets ${score.runs}/${score.wickets} (${score.overs} ov)`);
  expect(facts.overview).toContain(`${score.runs}/${score.wickets}`);
  const top = Math.max(...score.batting.map((row) => row.runs));
  expect(facts.moments[0]!.fact).toContain(`top-scored with ${top} off`);
});

test("every fact in every demo match passes its own check", () => {
  for (const teams of [TEAMS, ["Kolkata Kites", "Bengaluru Blazers"]]) {
    for (let seed = 1; seed <= 10; seed++) {
      const match = play(seed, teams);
      const [first, second] = [1, 2].map((n) => match.filter((ball) => ball.innings === n));
      const target = scoreInnings(first!).runs + 1;
      for (const all of [
        describeInnings(first!, teams[0]!, null, null),
        describeInnings(second!, teams[1]!, target, "x"),
      ]) {
        expect(all.moments.length).toBeGreaterThanOrEqual(3);
        for (let i = 0; i < all.moments.length; i++) {
          const picks = [i, (i + 1) % all.moments.length, (i + 2) % all.moments.length];
          const draft = {
            summary: all.overview,
            highlights: picks.map((moment) => ({ moment, text: all.moments[moment]!.fact })),
          };
          expect(checkDraft(draft, all, teams), JSON.stringify(draft)).not.toBeNull();
        }
      }
    }
  }
});

describe("a draft is rejected when", () => {
  const top = facts.moments[0]!.player!;
  const other = findTeam(TEAMS[0]!).players.find((name) => !facts.moments[0]!.fact.includes(name))!;
  const withSummary = (summary: string): Draft => ({ ...goodDraft(), summary });
  const withHighlight = (text: string): Draft => {
    const draft = goodDraft();
    draft.highlights[0] = { moment: 0, text };
    return draft;
  };
  test.each<[string, Draft]>([
    ["the summary has a number we never gave", withSummary("Chennai Comets piled up 999 runs.")],
    ["a number is written as a word", withSummary("Chennai Comets hit ninety in a flash.")],
    ["part of a decimal is used as a whole number", withSummary(`Chennai Comets hit ${String(scoreInnings(firstInnings).runRate).split(".")[1]} runs.`)],
    ["it names a winner", withSummary("Chennai Comets won with ease.")],
    ["the summary names a player", withSummary(`Chennai Comets relied on ${top}.`)],
    ["the summary names the other team", withSummary("Mumbai Mariners batted well.")],
    ["a highlight leaves out its player", withHighlight("A fine knock at the top.")],
    ["a highlight names somebody else", withHighlight(`${top} and ${other} took charge.`)],
    ["a highlight has a detail we don't record", withHighlight(`${top} drove through the covers.`)],
    ["a highlight invents a feat", withHighlight(`${top} took a hat-trick.`)],
    ["a highlight is empty", withHighlight(" ")],
    ["there are only two highlights", { ...goodDraft(), highlights: goodDraft().highlights.slice(0, 2) }],
    ["a moment is used twice", { ...goodDraft(), highlights: [0, 0, 1].map((n) => goodDraft().highlights[n]!) }],
    ["a moment doesn't exist", { ...goodDraft(), highlights: [...goodDraft().highlights.slice(0, 2), { moment: 99, text: "Wow." }] }],
  ])("%s", (_, draft) => expect(checkDraft(draft, facts, TEAMS)).toBeNull());
});

describe("the summarizer", () => {
  let database: DbHandle;
  const published: InningsSummary[] = [];
  const publish = (_: string, message: { type: string; [key: string]: unknown }) => {
    published.push(message.summary as InningsSummary);
  };
  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    published.length = 0;
    database = await openPglite();
    await seedMatches(database.db);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await database.close();
  });

  const save = (from: number, to: number, round = 1) =>
    database.db
      .insert(balls)
      .values(script.slice(from, to).map((d, i) => ({ ...d, matchId: "demo", round, seq: (round - 1) * 1000 + from + i + 1 })))
      .returning();
  const saved = () => database.db.select().from(inningsSummaries).orderBy(asc(inningsSummaries.round), asc(inningsSummaries.innings));

  /** Repeats the facts it is given, unless told to answer something else. */
  function fakeLlm(special: (call: number) => unknown = () => undefined) {
    const state = { calls: 0 };
    const llm: Llm = {
      async askJson({ input }) {
        const own = special(++state.calls);
        if (own instanceof Error) throw own;
        const { overview, moments } = JSON.parse(input) as { overview: string; moments: { moment: number; fact: string }[] };
        return own ?? { summary: overview, highlights: moments.slice(-3).map(({ moment, fact }) => ({ moment, text: fact })) };
      },
    };
    return { llm, state };
  }

  test("an innings gets one summary, only once it is over", async () => {
    const rows = await save(0, firstInnings.length);
    const { llm, state } = fakeLlm();
    const summarizer = createSummarizer({ db: database.db, llm, publish });
    rows.forEach(summarizer.onBall);
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(state.calls).toBe(1);
    expect(published[0]).toMatchObject({ round: 1, innings: 1, title: facts.title, byAi: true });
    expect(published[0]!.highlights).toHaveLength(3);
    summarizer.stop();
  });

  test("an unfinished innings gets none", async () => {
    await save(0, firstInnings.length - 1);
    const { llm, state } = fakeLlm();
    const summarizer = createSummarizer({ db: database.db, llm, publish });
    const wicket = (await database.db.select().from(balls)).find((ball) => ball.wicketKind)!;
    summarizer.onBall(wicket);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(state.calls).toBe(0);
    expect(await saved()).toEqual([]);
    summarizer.stop();
  });

  test("our code adds the result to the second innings", async () => {
    await save(0, script.length);
    const summarizer = createSummarizer({ db: database.db, llm: fakeLlm().llm, publish });
    await summarizer.resume();
    await vi.waitFor(() => expect(published).toHaveLength(2));
    const second = published.find((summary) => summary.innings === 2)!;
    const [a, b] = [1, 2].map((n) => scoreInnings(script.filter((ball) => ball.innings === n)));
    expect(second.text.endsWith(` ${describeResult(TEAMS[0]!, TEAMS[1]!, a, b)}.`)).toBe(true);
    summarizer.stop();
  });

  test("a wrong or failed answer is asked for again", async () => {
    await save(0, firstInnings.length);
    const { llm, state } = fakeLlm((call) =>
      call === 1 ? { ...goodDraft(), summary: "They made 999." } : call === 2 ? new Error("HTTP 429") : undefined,
    );
    const summarizer = createSummarizer({ db: database.db, llm, publish, retryMs: 5 });
    await summarizer.resume();
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(state.calls).toBe(3);
    expect(published[0]!.byAi).toBe(true);
    summarizer.stop();
  });

  test.each([
    ["the AI keeps getting it wrong", () => fakeLlm(() => ({ summary: "999!", highlights: [] })).llm],
    ["there is no AI", () => null],
  ])("the plain facts are shown when %s", async (_, makeLlm) => {
    await save(0, firstInnings.length);
    const summarizer = createSummarizer({ db: database.db, llm: makeLlm(), publish, retryMs: 5 });
    await summarizer.resume();
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(published[0]).toMatchObject({ ...plainStory(facts), byAi: false });
    summarizer.stop();
  });

  test("stopping during a retry saves nothing, and the next start writes it", async () => {
    await save(0, firstInnings.length);
    const failing = fakeLlm(() => new Error("down"));
    const stopped = createSummarizer({ db: database.db, llm: failing.llm, publish, retryMs: 60_000 });
    await stopped.resume();
    await vi.waitFor(() => expect(failing.state.calls).toBe(1));
    stopped.stop();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await saved()).toEqual([]);

    const next = createSummarizer({ db: database.db, llm: fakeLlm().llm, publish });
    await next.resume();
    await vi.waitFor(() => expect(published).toHaveLength(1));
    next.stop();
  });

  test("a repeated match reuses its AI summary, but a changed one doesn't", async () => {
    await save(0, firstInnings.length);
    const { llm, state } = fakeLlm();
    const summarizer = createSummarizer({ db: database.db, llm, publish });
    await summarizer.resume();
    await vi.waitFor(() => expect(published).toHaveLength(1));

    const again = await save(0, firstInnings.length, 11);
    summarizer.onBall(again.at(-1)!);
    await vi.waitFor(() => expect(published).toHaveLength(2));
    expect(state.calls).toBe(1);
    expect(published[1]).toEqual({ ...published[0], round: 11 });

    const changed = await save(0, firstInnings.length, 21);
    await database.db.update(balls).set({ runsOffBat: 5 }).where(eq(balls.seq, changed[0]!.seq));
    summarizer.onBall(changed.at(-1)!);
    await vi.waitFor(() => expect(published).toHaveLength(3));
    expect(state.calls).toBe(2);
    summarizer.stop();
  });

  test("the API returns this match and the last one, newest first", async () => {
    const row = { matchId: "demo", title: "t", text: "x", highlights: ["a", "b", "c"], byAi: true, facts: "{}" };
    await database.db.insert(inningsSummaries).values([1, 2, 3].flatMap((round) => [1, 2].map((innings) => ({ ...row, round, innings }))));
    await database.db.update(matches).set({ currentRound: 3 }).where(eq(matches.id, "demo"));
    const site = await listen(createApp({ db: database.db, jwtSecret: TEST_SECRET, simulator: idleSimulator }));
    const { summaries } = (await (await fetch(`${site.url}/api/matches/demo/summaries`)).json()) as { summaries: InningsSummary[] };
    expect(summaries.map((s) => [s.round, s.innings])).toEqual([[3, 2], [3, 1], [2, 2], [2, 1]]);
    expect(summaries[0]).not.toHaveProperty("facts");
    expect((await fetch(`${site.url}/api/matches/nope/summaries`)).status).toBe(404);
    await site.close();
  });
});

test("the page shows the last match until this one has a summary", () => {
  const make = (round: number, innings: number): InningsSummary => ({ round, innings, title: "", text: "", highlights: [], byAi: true });
  const last = addSummaries([], [make(1, 1), make(1, 2)]);
  expect(summariesToShow(last, 2)).toMatchObject({ heading: "Last match", shown: [{ innings: 2 }, { innings: 1 }] });
  const both = addSummaries(last, [make(2, 1), make(2, 1)]);
  expect(both).toHaveLength(3);
  expect(summariesToShow(both, 2)).toMatchObject({ heading: "Innings summary", shown: [{ round: 2 }] });
});
