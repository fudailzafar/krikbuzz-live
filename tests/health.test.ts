import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../server/app";
import { openPglite, type Db, type DbHandle } from "../server/db/client";
import { idleSimulator, listen, TEST_SECRET } from "./helpers";

let database: DbHandle;
let api: Awaited<ReturnType<typeof listen>>;

beforeAll(async () => {
  database = await openPglite();
  api = await listen(createApp({ db: database.db, jwtSecret: TEST_SECRET, simulator: idleSimulator }));
});

afterAll(async () => {
  await api.close();
  await database.close();
});

test("GET /api/health returns exactly the contract body", async () => {
  const res = await fetch(`${api.url}/api/health`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok" });
});

test("health reports 503 when the database is down", async () => {
  const broken = { execute: () => Promise.reject(new Error("down")) } as unknown as Db;
  const down = await listen(createApp({ db: broken, jwtSecret: TEST_SECRET, simulator: idleSimulator }));
  const res = await fetch(`${down.url}/api/health`);
  expect(res.status).toBe(503);
  await down.close();
});

test("unknown API routes return JSON, not the web page", async () => {
  const res = await fetch(`${api.url}/api/nope`);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Not found" });
});

test("broken JSON is a 400, not a 500", async () => {
  const res = await fetch(`${api.url}/api/health`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{oops",
  });
  expect(res.status).toBe(400);
});
