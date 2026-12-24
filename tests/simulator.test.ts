import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSimulator, type BallRow } from "../server/cricket/simulator";
import { createMatchScript } from "../server/cricket/script";
import { findTeam } from "../server/cricket/teams";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls, matches } from "../server/db/schema";
import { seedMatches } from "../server/seed";

let database: DbHandle;

beforeEach(async () => {
  database = await openPglite();
  await seedMatches(database.db);
});
afterEach(() => database.close());

const saved = (matchId: string) =>
  database.db.select().from(balls).where(eq(balls.matchId, matchId)).orderBy(asc(balls.seq));
const matchRow = async (id: string) =>
  (await database.db.select().from(matches).where(eq(matches.id, id)))[0]!;
const seqs = (rows: BallRow[]) => rows.map((ball) => ball.seq);
const oneTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const until = (check: () => boolean) =>
  vi.waitFor(() => expect(check()).toBe(true), { timeout: 20_000, interval: 5 });

/** The deliveries the demo should bowl, in order, across rounds. */
const demoScript = (rounds: number) =>
  oneTo(rounds).flatMap((round) =>
    createMatchScript(round, findTeam("Chennai Comets"), findTeam("Mumbai Mariners")),
  );
const facts = ({ innings, over, ballInOver, striker, runsOffBat, extras }: BallRow | ReturnType<typeof demoScript>[number]) =>
  ({ innings, over, ballInOver, striker, runsOffBat, extras });

test("the demo loops into a new round without resetting seq", async () => {
  const heard: BallRow[] = [];
  const simulator = createSimulator({ db: database.db, intervalMs: 0, onBall: (b) => heard.push(b) });
  await simulator.resume();
  await until(() => heard.some((ball) => ball.round === 2 && ball.over === 1));
  await simulator.stop();

  const rows = await saved("demo");
  expect(seqs(rows)).toEqual(oneTo(rows.length));
  expect(heard).toEqual(rows);
  expect(rows.map(facts)).toEqual(demoScript(2).slice(0, rows.length).map(facts));
  expect((await matchRow("demo")).currentRound).toBe(2);
}, 30_000);

test("after a restart the match carries on from the next ball", async () => {
  for (const stopAt of [10, 25]) {
    let bowled = 0;
    const simulator = createSimulator({
      db: database.db,
      intervalMs: 0,
      onBall: (ball) => (bowled = ball.seq),
    });
    await simulator.resume();
    await until(() => bowled >= stopAt);
    await simulator.stop();
  }
  const rows = await saved("demo");
  expect(seqs(rows)).toEqual(oneTo(rows.length));
  expect(rows.map(facts)).toEqual(demoScript(1).slice(0, rows.length).map(facts));
});

test("two servers at once never duplicate, skip or reorder a ball", async () => {
  const heard: [number[], number[]] = [[], []];
  const servers = heard.map((list) =>
    createSimulator({ db: database.db, intervalMs: 1, onBall: (ball) => list.push(ball.seq) }),
  );
  await Promise.all(servers.map((server) => server.resume()));
  await until(() => heard.every((list) => list.length >= 60));
  await Promise.all(servers.map((server) => server.stop()));

  const rows = await saved("demo");
  expect(rows.map(facts)).toEqual(demoScript(1).slice(0, rows.length).map(facts));
  // Each server announced every ball, including those the other one bowled.
  for (const list of heard) expect(list).toEqual(oneTo(list.length));
});

test("a database error doesn't end the match", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const fail = vi.spyOn(database.db, "transaction").mockRejectedValueOnce(new Error("offline"));
  let bowled = 0;
  const simulator = createSimulator({ db: database.db, intervalMs: 0, onBall: () => bowled++ });
  await simulator.resume();
  await until(() => bowled >= 5);
  await simulator.stop();
  expect(log).toHaveBeenCalledOnce();
  expect(seqs(await saved("demo"))).toEqual(oneTo(bowled));
  fail.mockRestore();
  log.mockRestore();
});

test("other matches end, and starting one again plays a new round", async () => {
  const { db } = database;
  const heard: BallRow[] = [];
  const simulator = createSimulator({ db, intervalMs: 0, onBall: (b) => heard.push(b) });
  // Two starts at once must not run the match twice.
  await Promise.all([simulator.start("exhibition"), simulator.start("exhibition")]);
  await vi.waitFor(async () => expect((await matchRow("exhibition")).status).toBe("completed"), {
    timeout: 20_000,
  });
  const firstRound = heard.length;
  expect(seqs(heard)).toEqual(oneTo(firstRound));

  await vi.waitFor(async () => {
    await simulator.start("exhibition");
    expect(heard.length).toBeGreaterThan(firstRound);
  });
  await simulator.stop();
  expect(heard[firstRound]).toMatchObject({ seq: firstRound + 1, round: 2, over: 0, ballInOver: 1 });
}, 30_000);
