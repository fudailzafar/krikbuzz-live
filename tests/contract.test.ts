/** The contract from the brief, line by line, against the API and /ws on one server. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import WebSocket from "ws";
import type { Llm } from "../server/ai/llm";
import { createApp } from "../server/app";
import { createSimulator } from "../server/cricket/simulator";
import { openPglite, type DbHandle } from "../server/db/client";
import { createHub, type Hub } from "../server/realtime/hub";
import { seedMatches, seedUsers } from "../server/seed";
import { TEST_SECRET } from "./helpers";

// Stands in for the AI: it allows every chat message and reads every question as "how many sixes?".
const sixes = {
  kind: "total", metric: "sixes", batter: "", bowler: "", battingTeam: "", bowlingTeam: "",
  fromOver: 0, toOver: 0, lastOvers: 0, rankBy: "none", order: "none", reason: "none",
};
const llm: Llm = {
  askJson: async ({ input }) => ("message" in JSON.parse(input) ? { verdict: "allow" } : { queries: [sixes] }),
};

let database: DbHandle;
let hub: Hub;
let simulator: ReturnType<typeof createSimulator>;
let host: string;
let closeServer: () => Promise<unknown>;
let fan: string;

beforeAll(async () => {
  database = await openPglite();
  const { db } = database;
  await seedMatches(db);
  await seedUsers(db, { ADMIN_EMAIL: "admin@example.com", ADMIN_PASSWORD: "admin-pass-1" });
  hub = createHub({ db });
  simulator = createSimulator({ db, intervalMs: 100, onBall: hub.broadcastBall });
  const app = createApp({ db, jwtSecret: TEST_SECRET, simulator, llm, publish: hub.publish });
  const server = createServer(app).on("upgrade", hub.handleUpgrade).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  host = `localhost:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => server.close(resolve));
  await simulator.resume();
  fan = (await call("/auth/signup", { email: "fan@example.com", password: "fan-pass-1", name: "Fan" })).body.token;
});

afterAll(async () => {
  await simulator.stop();
  hub.close();
  await closeServer();
  await database.close();
});

async function call(path: string, body?: unknown, token?: string) {
  const res = await fetch(`http://${host}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test("GET /api/health returns { status: ok }", async () => {
  expect(await call("/health")).toEqual({ status: 200, body: { status: "ok" } });
});

test("POST /api/auth/signup and /login return { token, user }", async () => {
  const account = { email: "new@example.com", password: "new-pass-1" };
  const shape = { token: expect.any(String), user: expect.objectContaining({ email: account.email, role: "fan" }) };
  expect((await call("/auth/signup", { ...account, name: "New" })).body).toEqual(shape);
  expect((await call("/auth/login", account)).body).toEqual(shape);
});

test("GET /api/matches lists the live demo match", async () => {
  const { matches } = (await call("/matches")).body;
  expect(matches).toContainEqual(expect.objectContaining({ id: "demo", status: "live" }));
});

test("GET /api/matches/:id/balls?since=<seq> returns every ball after seq", async () => {
  await vi.waitFor(async () => {
    const { balls } = (await call("/matches/demo/balls?since=2")).body;
    expect(balls.slice(0, 3).map((ball: { seq: number }) => ball.seq)).toEqual([3, 4, 5]);
  }, 5000);
});

test("WebSocket /ws?matchId=<id>&since=<seq> sends missed balls, then live ones, in order", async () => {
  const socket = new WebSocket(`ws://${host}/ws?matchId=demo&since=1`);
  const seqs: number[] = [];
  socket.on("message", (data) => {
    const message = JSON.parse(String(data));
    if (message.type === "ball") seqs.push(message.seq);
  });
  await vi.waitFor(() => expect(seqs.length).toBeGreaterThan(8), 10_000);
  socket.close();
  expect(seqs).toEqual(seqs.map((_, i) => i + 2));
}, 15_000);

test("POST /api/matches/:id/predictions takes one { innings, over, bucket } per over", async () => {
  const guess = { innings: 2, over: 19, bucket: "6-10" };
  expect((await call("/matches/demo/predictions", guess)).status).toBe(401);
  expect((await call("/matches/demo/predictions", guess, fan)).status).toBe(201);
  expect((await call("/matches/demo/predictions", { ...guess, bucket: "11+" }, fan)).status).toBe(409);
  expect((await call("/matches/demo/predictions", { ...guess, over: 18, bucket: "7-9" }, fan)).status).toBe(400);
});

test("GET /api/matches/:id/leaderboard returns a list", async () => {
  expect((await call("/matches/demo/leaderboard")).body).toEqual({ leaderboard: expect.any(Array) });
});

test("POST /api/matches/:id/chat posts text, blocks abuse with 422 and limits 5 per 10 seconds", async () => {
  const say = async (text: string) => (await call("/matches/demo/chat", { text }, fan)).status;
  expect(await say("What a match")).toBe(201);
  expect(await say("you bastard")).toBe(422);
  for (let i = 0; i < 3; i += 1) expect(await say("Good over")).toBe(201);
  expect(await say("One too many")).toBe(429);
});

test("POST /api/matches/:id/ask returns { answer } from the saved balls", async () => {
  const { status, body } = await call("/matches/demo/ask", { question: "How many sixes?" }, fan);
  expect(status).toBe(200);
  expect(body).toEqual({ answer: expect.stringMatching(/^Sixes .*\d+\.$/) });
});

test("POST /api/matches/:id/simulate is admin only", async () => {
  const login = { email: "admin@example.com", password: "admin-pass-1" };
  const admin = (await call("/auth/login", login)).body.token;
  expect((await call("/matches/exhibition/simulate", {})).status).toBe(401);
  expect((await call("/matches/exhibition/simulate", {}, fan)).status).toBe(403);
  expect((await call("/matches/exhibition/simulate", {}, admin)).status).toBe(200);
});
