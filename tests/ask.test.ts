import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { InputRefused, type JsonRequest, type Llm } from "../server/ai/llm";
import { createApp } from "../server/app";
import { answerQuery } from "../server/ask/answer";
import { QUERY_JSON_SCHEMA, querySchema, type Query } from "../server/ask/query";
import { createMatchScript } from "../server/cricket/script";
import { describeResult, scoreInnings, type Delivery } from "../server/cricket/score";
import { findTeam } from "../server/cricket/teams";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls } from "../server/db/schema";
import { seedMatches } from "../server/seed";
import { idleSimulator, listen, TEST_SECRET } from "./helpers";

const TEAMS = [findTeam("Chennai Comets"), findTeam("Mumbai Mariners")];
const [CHENNAI, MUMBAI] = TEAMS.map((team) => team.name) as [string, string];
const script = createMatchScript(1, TEAMS[0]!, TEAMS[1]!);
const first = script.filter((d) => d.innings === 1);
const second = script.filter((d) => d.innings === 2);

const query = (changes: Partial<Query>): Query => ({
  kind: "total", metric: null, batter: null, bowler: null, battingTeam: null, bowlingTeam: null,
  fromOver: null, toOver: null, lastOvers: null, rankBy: null, order: null, reason: null, ...changes,
});
const ask = (changes: Partial<Query>, deliveries: Delivery[] = script) => answerQuery(query(changes), deliveries, TEAMS);
const sum = (list: Delivery[], value: (d: Delivery) => number) => list.reduce((n, d) => n + value(d), 0);

test("totals agree with the scorecard for every player", () => {
  for (const [own, team] of [[first, CHENNAI], [second, MUMBAI]] as const) {
    const card = scoreInnings(own);
    for (const row of card.batting) {
      expect(ask({ metric: "runs", batter: row.name })).toBe(`Runs (${row.name} batting): ${row.runs}.`);
      expect(ask({ metric: "balls", batter: row.name })).toBe(`Balls (${row.name} batting): ${row.balls}.`);
      expect(ask({ metric: "sixes", batter: row.name })).toBe(`Sixes (${row.name} batting): ${row.sixes}.`);
    }
    for (const row of card.bowling) {
      expect(ask({ metric: "runs", bowler: row.name })).toBe(`Runs (${row.name} bowling): ${row.runs}.`);
      expect(ask({ metric: "wickets", bowler: row.name })).toBe(`Wickets (${row.name} bowling): ${row.wickets}.`);
      expect(ask({ metric: "rate", bowler: row.name })).toBe(`Economy (${row.name} bowling): ${row.economy.toFixed(2)}.`);
    }
    expect(ask({ metric: "runs", battingTeam: team })).toBe(`Runs (${team} batting): ${card.runs}.`);
    expect(ask({ metric: "extras", battingTeam: team })).toBe(`Extras (${team} batting): ${card.extras}.`);
  }
});

test("rankings agree with the scorecard", () => {
  const card = scoreInnings(first);
  const top = Math.max(...card.batting.map((row) => row.runs));
  const best = card.batting.filter((row) => row.runs === top).map((row) => row.name).join(", ");
  expect(ask({ kind: "rank", metric: "runs", rankBy: "batter", order: "most", battingTeam: CHENNAI })).toBe(
    `Most runs (${CHENNAI} batting): ${best}, with ${top}.`,
  );
  const tight = [...card.bowling].sort((a, b) => a.economy - b.economy)[0]!;
  expect(ask({ kind: "rank", metric: "rate", rankBy: "bowler", order: "least", bowlingTeam: MUMBAI })).toBe(
    `Lowest economy (${MUMBAI} bowling): ${tight.name}, with ${tight.economy.toFixed(2)}.`,
  );
  const overs = Array.from({ length: 20 }, (_, over) => sum(first.filter((d) => d.over === over), (d) => d.runsOffBat + d.extras));
  expect(ask({ kind: "rank", metric: "runs", rankBy: "over", order: "most", battingTeam: CHENNAI })).toContain(
    `over ${overs.indexOf(Math.max(...overs)) + 1} of ${CHENNAI}'s innings`,
  );
});

test("overs count from 1, and overs still to come are not guessed", () => {
  const powerplay = sum(first.filter((d) => d.over < 6), (d) => d.runsOffBat + d.extras);
  const overs = { metric: "runs", battingTeam: CHENNAI, fromOver: 1, toOver: 6 } as const;
  expect(ask(overs)).toBe(`Runs (${CHENNAI} batting, overs 1 to 6): ${powerplay}.`);

  const early = first.filter((d) => d.over < 3);
  expect(ask(overs, early)).toContain("so far");
  expect(ask({ ...overs, fromOver: 9, toOver: 9 }, early)).toMatch(/hasn't been bowled/);
  expect(ask({ metric: "runs", battingTeam: MUMBAI }, early)).toMatch(/hasn't been bowled/);
  expect(ask({ metric: "runs", batter: "Neel Fernandes" }, early)).toMatch(/hasn't batted/);
  expect(ask({ metric: "runs", lastOvers: 2, battingTeam: CHENNAI }, early)).toContain("overs 2 to 3");
  expect(ask({ kind: "score", battingTeam: MUMBAI }, early)).toMatch(/haven't batted/);
});

test("score, chase, result and last wicket", () => {
  const [a, b] = [scoreInnings(first), scoreInnings(second)];
  const result = describeResult(CHENNAI, MUMBAI, a, b)!;
  expect(ask({ kind: "result" })).toBe(`${result}.`);
  expect(ask({ kind: "score" })).toContain(`${CHENNAI} ${a.runs}/${a.wickets} in ${a.overs} overs`);
  expect(ask({ kind: "score" }, [])).toMatch(/hasn't started/);

  expect(ask({ kind: "chase" }, first.slice(0, 20))).toMatch(/no target yet/);
  const chasing = [...first, ...second.slice(0, 12)];
  const now = scoreInnings(second.slice(0, 12));
  expect(ask({ kind: "chase" }, chasing)).toContain(
    `need ${a.runs + 1 - now.runs} runs from ${120 - now.legalBalls} balls to reach the target of ${a.runs + 1}`,
  );
  expect(ask({ kind: "chase" }, first)).toContain(`from 120 balls`);
  expect(ask({ kind: "now" }, first)).toMatch(/break between innings/);
  expect(ask({ kind: "now" })).toContain("The match is over");

  const wicket = script.filter((d) => d.wicketKind).at(-1)!;
  expect(ask({ kind: "last_wicket" })).toContain(wicket.playerOut);
});

test("run outs are not the bowler's wicket", () => {
  const out = { ...first[0]!, wicketKind: "run_out", playerOut: first[0]!.striker };
  expect(ask({ metric: "wickets", bowler: out.bowler }, [out])).toContain(": 0.");
  expect(ask({ metric: "wickets", battingTeam: CHENNAI }, [out])).toContain(": 1.");
});

test("what the data can't answer is refused, without a number", () => {
  for (const reason of ["not_recorded", "opinion", "off_topic", "unclear"] as const) {
    expect(ask({ kind: "cannot", reason })).not.toMatch(/\d/);
  }
  expect(ask({ metric: "wides", batter: "Dev Malhar" })).toMatch(/can't answer/);
  expect(ask({})).toMatch(/didn't understand/);
});

/** What the AI sends when nothing else is needed. */
const blank = {
  kind: "total", metric: "none", batter: "", bowler: "", battingTeam: "", bowlingTeam: "",
  fromOver: 0, toOver: 0, lastOvers: 0, rankBy: "none", order: "none", reason: "none",
};

test("the form sent to the AI has the same fields as the one we check", () => {
  const fields = QUERY_JSON_SCHEMA.properties.queries.items.required;
  expect(Object.keys(blank).sort()).toEqual([...fields].sort());
  expect(querySchema(TEAMS).parse({ queries: [blank] }).queries[0]).toEqual(query({}));
});

describe("POST /ask", () => {
  let database: DbHandle;
  let api: Awaited<ReturnType<typeof listen>>;
  let llm: Llm | null;
  let token: string;
  let requests: JsonRequest[];
  const reply = (...queries: object[]) => {
    llm = { askJson: async (request) => (requests.push(request), { queries: queries.map((q) => ({ ...blank, ...q })) }) };
  };

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    requests = [];
    llm = null;
    database = await openPglite();
    await seedMatches(database.db);
    await database.db.insert(balls).values(script.map((d, i) => ({ ...d, matchId: "demo", seq: i + 1 })));
    await start({ askJson: (request) => llm!.askJson(request) });
    token = (await post("/auth/signup", { email: "a@example.com", password: "password-1", name: "Asha" })).body.token;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await api.close();
    await database.close();
  });

  async function start(using: Llm | null) {
    api = await listen(createApp({ db: database.db, jwtSecret: TEST_SECRET, simulator: idleSimulator, llm: using }));
  }
  async function post(path: string, body: unknown, auth = "") {
    const res = await fetch(`${api.url}/api${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${auth}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }
  const question = (text: unknown, id = "demo", auth = token) => post(`/matches/${id}/ask`, { question: text }, auth);

  test("answers come from our calculation, not from the AI", async () => {
    reply({ metric: "sixes", battingTeam: CHENNAI }, { kind: "result" });
    const sixes = first.filter((d) => d.runsOffBat === 6).length;
    const { status, body } = await question("How many sixes did Chennai hit, and who won?");
    expect(status).toBe(200);
    expect(body.answer).toContain(`Sixes (${CHENNAI} batting): ${sixes}.`);
    expect(body.answer).toContain(ask({ kind: "result" }));
    // The AI is never told the score, so it has no number to repeat or change.
    expect(requests[0]!.system).not.toContain(String(scoreInnings(first).runs));
  });

  test("an invented player or field is refused", async () => {
    for (const bad of [{ batter: "Virat Kohli", metric: "runs" }, { kind: "weather" }, { metric: "speed" }, { fromOver: 50 }]) {
      reply(bad);
      const { status, body } = await question("How many?");
      expect(status).toBe(200);
      expect(body.answer).toMatch(/couldn't match/);
    }
  });

  test("a short or lower-case name is matched to one player", async () => {
    reply({ kind: "player", batter: "sethi" });
    expect((await question("How did Sethi do?")).body.answer).toMatch(/^Kabir Sethi/);
  });

  test("AI problems give a clear reply", async () => {
    llm = { askJson: async () => Promise.reject(new Error("down")) };
    expect((await question("How did Sethi do?")).status).toBe(503);
    // The commonest questions don't need the AI.
    expect((await question("Who is the top scorer?")).body.answer).toBe(
      ask({ kind: "rank", metric: "runs", rankBy: "batter", order: "most" }),
    );
    expect((await question("Who is the top scorer in the IPL?")).status).toBe(503);
    llm = { askJson: async () => Promise.reject(new InputRefused("x")) };
    expect((await question("something awful")).body.answer).toMatch(/only answer questions about this match/);
    await api.close();
    await start(null);
    expect((await question("How did Sethi do?")).status).toBe(503);
    expect((await question("score?")).body.answer).toBe(ask({ kind: "score" }));
  });

  test("bad requests are refused, and questions are limited", async () => {
    reply({ kind: "score" });
    expect((await question("score?", "demo", "")).status).toBe(401);
    expect((await question(" ")).status).toBe(400);
    expect((await question("a".repeat(301))).status).toBe(400);
    expect((await question("score?", "nope")).status).toBe(404);
    const results = await Promise.all(Array.from({ length: 12 }, () => question("score?")));
    expect(results.filter((r) => r.status === 200)).toHaveLength(10);
    expect(results.filter((r) => r.status === 429)).toHaveLength(2);
  });
});
