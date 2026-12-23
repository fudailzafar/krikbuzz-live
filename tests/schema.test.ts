import { afterAll, beforeAll, expect, test } from "vitest";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls, matches, predictions, users } from "../server/db/schema";

let database: DbHandle;
let userId: string;

const ball = {
  matchId: "demo",
  seq: 1,
  innings: 1,
  over: 0,
  ballInOver: 1,
  striker: "A",
  nonStriker: "B",
  bowler: "C",
};

beforeAll(async () => {
  database = await openPglite();
  const { db } = database;
  await db.insert(matches).values({ id: "demo", title: "A v B", teamA: "A", teamB: "B" });
  const [user] = await db
    .insert(users)
    .values({ email: "asha@example.com", name: "Asha", passwordHash: "x" })
    .returning();
  userId = user!.id;
});

afterAll(() => database.close());

test("new users are fans", async () => {
  const [user] = await database.db.select().from(users);
  expect(user!.role).toBe("fan");
});

test("the same email in different case is rejected", async () => {
  await expect(
    database.db.insert(users).values({ email: "ASHA@example.com", name: "B", passwordHash: "x" }),
  ).rejects.toThrow();
});

test("two balls can't share a sequence number", async () => {
  await database.db.insert(balls).values(ball);
  await expect(database.db.insert(balls).values(ball)).rejects.toThrow();
});

test("a fan gets one prediction per over, and a fresh one next round", async () => {
  const guess = { userId, matchId: "demo", innings: 1, over: 3, bucket: "6-10" as const };
  await database.db.insert(predictions).values(guess);
  await expect(
    database.db.insert(predictions).values({ ...guess, bucket: "11+" }),
  ).rejects.toThrow();
  await database.db.insert(predictions).values({ ...guess, round: 2 });
});
