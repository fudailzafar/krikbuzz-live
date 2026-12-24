import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../server/app";
import { createMatchScript } from "../server/cricket/script";
import { createSimulator } from "../server/cricket/simulator";
import { findTeam } from "../server/cricket/teams";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls, matches, predictions } from "../server/db/schema";
import { BUCKETS, bucketFor, pointsFor, type Bucket } from "../server/predictions/points";
import { seedMatches } from "../server/seed";
import { idleSimulator, listen, TEST_SECRET } from "./helpers";

let database: DbHandle;
let api: Awaited<ReturnType<typeof listen>>;
const script = createMatchScript(1, findTeam("Chennai Comets"), findTeam("Mumbai Mariners"));

beforeEach(async () => {
  database = await openPglite();
  await seedMatches(database.db);
  api = await listen(createApp({ db: database.db, jwtSecret: TEST_SECRET, simulator: idleSimulator }));
});
afterEach(async () => {
  await api.close();
  await database.close();
});

async function request(path: string, token?: string, body?: unknown) {
  const res = await fetch(`${api.url}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function fan(name: string): Promise<string> {
  const email = `${name.toLowerCase()}@example.com`;
  return (await request("/auth/signup", undefined, { email, password: "password-1", name })).body.token;
}

const predict = (token: string | undefined, innings: number, over: number, bucket = "6-10", id = "demo") =>
  request(`/matches/${id}/predictions`, token, { innings, over, bucket });

/** Saves the first n balls of the demo without a simulator. */
const bowlFirst = (n: number) =>
  database.db.insert(balls).values(script.slice(0, n).map((d, i) => ({ ...d, matchId: "demo", seq: i + 1 })));
const firstBallOf = (innings: number, over: number) =>
  script.findIndex((d) => d.innings === innings && d.over === over);
const runsIn = (innings: number, over: number) =>
  script
    .filter((d) => d.innings === innings && d.over === over)
    .reduce((sum, d) => sum + d.runsOffBat + d.extras, 0);

test("buckets and points", () => {
  expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(["0-5", "0-5", "6-10", "6-10", "11+", "11+"]);
  expect(BUCKETS.map((b) => pointsFor(b, 4))).toEqual([10, 3, 0]);
  expect(BUCKETS.map((b) => pointsFor(b, 8))).toEqual([3, 10, 3]);
  expect(BUCKETS.map((b) => pointsFor(b, 15))).toEqual([0, 3, 10]);
});

test("the next over is open until its first ball, then locked", async () => {
  const [asha, ben] = [await fan("Asha"), await fan("Ben")];
  const start = firstBallOf(1, 1);
  await bowlFirst(start);
  expect((await predict(asha, 1, 0)).status).toBe(409);
  expect(await predict(asha, 1, 1)).toEqual({
    status: 201,
    body: { prediction: { round: 1, innings: 1, over: 1, bucket: "6-10", points: null } },
  });

  await database.db.insert(balls).values({ ...script[start]!, matchId: "demo", seq: start + 1 });
  const late = await predict(ben, 1, 1);
  expect(late.status).toBe(409);
  expect(late.body.error).toMatch(/locked/);
});

test("in the second innings, every first-innings over is locked", async () => {
  await bowlFirst(firstBallOf(2, 0) + 1);
  const token = await fan("Asha");
  expect((await predict(token, 1, 19)).status).toBe(409);
  expect((await predict(token, 2, 0)).status).toBe(409);
  expect((await predict(token, 2, 1)).status).toBe(201);
});

test("ten requests at once save one prediction", async () => {
  const token = await fan("Asha");
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => predict(token, 1, 3, BUCKETS[i % 3])),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, ...Array(9).fill(409)]);
  expect(await database.db.$count(predictions)).toBe(1);
});

test("bad requests are refused", async () => {
  const token = await fan("Asha");
  expect((await predict(undefined, 1, 3)).status).toBe(401);
  expect((await predict(token, 1, 3, "7-9")).status).toBe(400);
  expect((await predict(token, 3, 3)).status).toBe(400);
  expect((await predict(token, 1, 20)).status).toBe(400);
  expect((await predict(token, 1, 1.5)).status).toBe(400);
  expect((await predict(token, 1, 3, "6-10", "nope")).status).toBe(404);
  await database.db.update(matches).set({ status: "completed" }).where(eq(matches.id, "exhibition"));
  expect((await predict(token, 2, 19, "6-10", "exhibition")).status).toBe(409);
});

test("a whole match is scored correctly, and the leaderboard adds up", async () => {
  const names = ["Low", "Mid", "High"];
  const tokens = await Promise.all(names.map(fan));
  // Each fan picks the same bucket for every over of both innings.
  for (const innings of [1, 2]) {
    for (let over = 0; over < 20; over++) {
      await Promise.all(tokens.map((token, i) => predict(token, innings, over, BUCKETS[i])));
    }
  }

  let standings = 0;
  let round = 1;
  const simulator = createSimulator({
    db: database.db,
    intervalMs: 0,
    onStandings: () => standings++,
    onBall: (ball) => (round = ball.round),
  });
  // Stop on the last ball, before round 2 clears the leaderboard.
  await simulator.start("demo");
  await vi.waitFor(async () => expect(await database.db.$count(balls)).toBeGreaterThanOrEqual(script.length), {
    timeout: 20_000,
    interval: 2,
  });
  await simulator.stop();
  if (round > 1) await database.db.update(matches).set({ currentRound: 1 });

  const overs = [...new Set(script.map((d) => `${d.innings}/${d.over}`))].map((key) => key.split("/").map(Number));
  const expected = BUCKETS.map((bucket: Bucket) =>
    overs.reduce((sum, [innings, over]) => sum + pointsFor(bucket, runsIn(innings!, over!)), 0),
  );
  const { leaderboard } = (await request("/matches/demo/leaderboard")).body;
  const points = Object.fromEntries(leaderboard.map((row: { name: string; points: number }) => [row.name, row.points]));
  expect(points).toEqual({ Low: expected[0], Mid: expected[1], High: expected[2] });
  expect(leaderboard.map((row: { points: number }) => row.points)).toEqual([...expected].sort((a, b) => b - a));
  expect(leaderboard[0]).toMatchObject({ rank: 1, overs: overs.length });
  expect(standings).toBeGreaterThanOrEqual(overs.length);
  // Overs that were never bowled stay without points.
  const unscored = (await request("/matches/demo/predictions", tokens[0])).body.predictions.filter(
    (p: { points: number | null }) => p.points === null,
  );
  expect(unscored).toHaveLength(40 - overs.length);
}, 30_000);

test("equal points share a rank, and a new round starts a fresh leaderboard", async () => {
  for (const name of ["Asha", "Ben", "Cat"]) await predict(await fan(name), 1, 2);
  await database.db.update(predictions).set({ points: 10 });
  const cat = and(eq(predictions.points, 10), eq(predictions.over, 2));
  const [last] = await database.db.select().from(predictions).where(cat).orderBy(predictions.createdAt);
  await database.db.update(predictions).set({ points: 3 }).where(eq(predictions.userId, last!.userId));

  const board = async () => (await request("/matches/demo/leaderboard")).body.leaderboard;
  expect((await board()).map((row: { rank: number; points: number }) => [row.rank, row.points])).toEqual([
    [1, 10],
    [1, 10],
    [3, 3],
  ]);
  await database.db.update(matches).set({ currentRound: 2 }).where(eq(matches.id, "demo"));
  expect(await board()).toEqual([]);
});
