import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createApp } from "../server/app";
import { createMatchScript } from "../server/cricket/script";
import { findTeam } from "../server/cricket/teams";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls, matches } from "../server/db/schema";
import { seedMatches, seedUsers } from "../server/seed";
import { listen, TEST_SECRET } from "./helpers";

let database: DbHandle;
let api: Awaited<ReturnType<typeof listen>>;
const start = vi.fn(async () => {});
const script = createMatchScript(1, findTeam("Chennai Comets"), findTeam("Mumbai Mariners"));

const get = (path: string) => fetch(`${api.url}/api/matches${path}`);
const ballsAfter = async (since: string) => (await (await get(`/demo/balls${since}`)).json()).balls;

beforeAll(async () => {
  database = await openPglite();
  const { db } = database;
  await seedMatches(db);
  await seedUsers(db, {
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "admin-pass-1",
    FAN_EMAIL: "fan@example.com",
    FAN_PASSWORD: "fan-pass-1",
  });
  await db.insert(balls).values(script.map((d, i) => ({ ...d, matchId: "demo", seq: i + 1 })));
  api = await listen(createApp({ db, jwtSecret: TEST_SECRET, simulator: { start } }));
});

afterAll(async () => {
  await api.close();
  await database.close();
});

test("the match list includes the live demo", async () => {
  const { matches: list } = await (await get("")).json();
  expect(list).toContainEqual(expect.objectContaining({ id: "demo", status: "live" }));
});

test("balls?since returns every later ball, in order", async () => {
  const all = await ballsAfter("");
  expect(all).toHaveLength(script.length);
  expect(all[0]).toMatchObject({ type: "ball", seq: 1, matchId: "demo" });
  const later = await ballsAfter("?since=100");
  expect(later).toEqual(all.slice(100));
  expect(await ballsAfter(`?since=${script.length}`)).toEqual([]);
});

test.each(["-1", "abc", "1.5", "99999999999"])("since=%s is a 400", async (since) => {
  expect((await get(`/demo/balls?since=${since}`)).status).toBe(400);
});

test("the match page has both innings and the result", async () => {
  const body = await (await get("/demo")).json();
  expect(body.lastSeq).toBe(script.length);
  expect(body.innings.map((i: { team: string }) => i.team)).toEqual(["Chennai Comets", "Mumbai Mariners"]);
  const runs = script.reduce((sum, d) => sum + d.runsOffBat + d.extras, 0);
  expect(body.innings[0].runs + body.innings[1].runs).toBe(runs);
  expect(body.result).toMatch(/won by|tied/);
});

test("unknown matches are a 404", async () => {
  expect((await get("/nope")).status).toBe(404);
  expect((await get("/nope/balls")).status).toBe(404);
});

test("only an admin can simulate", async () => {
  const simulate = async (email?: string, password?: string, id = "exhibition") => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (email) {
      const login = await fetch(`${api.url}/api/auth/login`, {
        method: "POST",
        headers,
        body: JSON.stringify({ email, password }),
      });
      headers.authorization = `Bearer ${(await login.json()).token}`;
    }
    return (await fetch(`${api.url}/api/matches/${id}/simulate`, { method: "POST", headers })).status;
  };
  expect(await simulate()).toBe(401);
  expect(await simulate("fan@example.com", "fan-pass-1")).toBe(403);
  expect(start).not.toHaveBeenCalled();
  expect(await simulate("admin@example.com", "admin-pass-1")).toBe(200);
  expect(start).toHaveBeenCalledExactlyOnceWith("exhibition");
  expect(await simulate("admin@example.com", "admin-pass-1", "nope")).toBe(404);
});

test("replay covers the current and previous round", async () => {
  await database.db.update(matches).set({ currentRound: 3 }).where(eq(matches.id, "demo"));
  expect(await ballsAfter("")).toEqual([]);
  await database.db.update(matches).set({ currentRound: 2 }).where(eq(matches.id, "demo"));
  expect(await ballsAfter("")).toHaveLength(script.length);
});
