import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSimulator } from "../server/cricket/simulator";
import { openPostgres, type DbHandle } from "../server/db/client";
import { balls, matches, users } from "../server/db/schema";
import { placePrediction } from "../server/predictions/store";

// The other tests use PGlite, which runs one transaction at a time and so can't
// show whether the locks work. Run these against a real, empty Postgres:
//   TEST_DATABASE_URL=postgres://... npm test
const url = process.env.TEST_DATABASE_URL;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url)("prediction lock on real Postgres", () => {
  let database: DbHandle;
  let userId: string;
  const guess = { innings: 1, over: 0, bucket: "0-5" as const };

  beforeAll(async () => {
    database = await openPostgres(url!);
    const [user] = await database.db
      .insert(users)
      .values({ email: `${randomUUID()}@example.com`, name: "Asha", passwordHash: "x" })
      .returning();
    userId = user!.id;
  });
  afterAll(() => database.close());

  async function newMatch(): Promise<string> {
    const id = `test-${randomUUID()}`;
    await database.db
      .insert(matches)
      .values({ id, title: "Test", teamA: "Chennai Comets", teamB: "Mumbai Mariners" });
    return id;
  }

  test("a prediction waits for the ball being saved, then finds the over locked", async () => {
    const matchId = await newMatch();
    let prediction: Promise<string> | undefined;
    await database.db.transaction(async (tx) => {
      await tx.select().from(matches).where(eq(matches.id, matchId)).for("update");
      await tx.insert(balls).values({
        matchId, seq: 1, innings: 1, over: 0, ballInOver: 1, striker: "A", nonStriker: "B", bowler: "C",
      });
      prediction = placePrediction(database.db, matchId, userId, guess).then(
        () => "saved",
        (err: Error) => err.message,
      );
      await pause(300);
    });
    expect(await prediction).toMatch(/locked/);
  });

  test("a ball waits for the prediction being saved", async () => {
    const matchId = await newMatch();
    const bowled: number[] = [];
    const simulator = createSimulator({
      db: database.db,
      intervalMs: 60_000,
      onBall: (ball) => bowled.push(ball.seq),
    });
    // prepare() marks the match live, which also needs the row, so do that first.
    await database.db.update(matches).set({ status: "live" }).where(eq(matches.id, matchId));
    await database.db.transaction(async (tx) => {
      await tx.select().from(matches).where(eq(matches.id, matchId)).for("share");
      await simulator.start(matchId);
      await pause(300);
      expect(bowled).toEqual([]);
    });
    await simulator.stop();
    expect(bowled).toEqual([1]);
  });
});
