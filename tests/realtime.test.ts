import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import WebSocket from "ws";
import { createSimulator, type BallRow } from "../server/cricket/simulator";
import { openPglite, type DbHandle } from "../server/db/client";
import { balls } from "../server/db/schema";
import { ballsSince } from "../server/matches/balls";
import { createHub, type Hub } from "../server/realtime/hub";
import { seedMatches } from "../server/seed";

// The real function, but a test can do something before the hub gets the result.
vi.mock("../server/matches/balls", async (original) => {
  const real = await original<typeof import("../server/matches/balls")>();
  return { ...real, ballsSince: vi.fn(real.ballsSince) };
});

let database: DbHandle;
let hub: Hub;
let server: Server;
let base: string;

beforeEach(async () => {
  database = await openPglite();
  await seedMatches(database.db);
  // Faster than the real 10 seconds, but slow enough that a busy computer can answer in time.
  hub = createHub({ db: database.db, heartbeatMs: 2000 });
  server = createServer().on("upgrade", hub.handleUpgrade).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `ws://localhost:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  hub.close();
  await new Promise((resolve) => server.close(resolve));
  await database.close();
});

type Message = { type: string; seq: number; createdAt: string };

function watch(query: string, options?: WebSocket.ClientOptions) {
  const socket = new WebSocket(`${base}/ws?${query}`, options);
  const heard: (Message & { delay: number })[] = [];
  socket.on("message", (data) => {
    const message = JSON.parse(String(data)) as Message;
    if (message.type === "ball") {
      heard.push({ ...message, delay: Date.now() - Date.parse(message.createdAt) });
    }
  });
  const opened = new Promise((resolve) => socket.once("open", resolve));
  const closed = new Promise<number>((resolve) => socket.once("close", resolve));
  return { socket, heard, seqs: () => heard.map((m) => m.seq), opened, closed };
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

test("50 fans each get every ball, in order, within a second", async () => {
  const fans = range(1, 50).map(() => watch("matchId=demo&since=0"));
  await Promise.all(fans.map((fan) => fan.opened));
  const simulator = createSimulator({ db: database.db, intervalMs: 20, onBall: hub.broadcastBall });
  await simulator.resume();
  await vi.waitFor(() => expect(fans.every((fan) => fan.heard.length >= 40)).toBe(true), 10_000);
  await simulator.stop();

  for (const fan of fans) {
    expect(fan.seqs()).toEqual(range(1, fan.heard.length));
    expect(Math.max(...fan.heard.map((m) => m.delay))).toBeLessThan(1000);
  }
});

test("fans who join while balls are being bowled miss nothing and see no repeats", async () => {
  let last = 0;
  const simulator = createSimulator({
    db: database.db,
    intervalMs: 0,
    onBall: (ball) => {
      last = ball.seq;
      hub.broadcastBall(ball);
    },
  });
  await simulator.resume();
  const fans: { since: number; fan: ReturnType<typeof watch> }[] = [];
  for (let i = 0; i < 40; i++) {
    const since = Math.max(0, last - (i % 7));
    const fan = watch(`matchId=demo&since=${since}`);
    fans.push({ since, fan });
    await fan.opened;
  }
  await simulator.stop();
  await vi.waitFor(() => {
    for (const { since, fan } of fans) expect(fan.seqs()).toEqual(range(since + 1, last));
  }, 10_000);
});

const save = async (seq: number): Promise<BallRow> =>
  (
    await database.db
      .insert(balls)
      .values({
        matchId: "demo", seq, innings: 1, over: 0, ballInOver: seq,
        striker: "A", nonStriker: "B", bowler: "C",
      })
      .returning()
  )[0]!;

test("a ball bowled after the replay's read, but before its result, is not lost", async () => {
  await save(1);
  const { ballsSince: real } = await vi.importActual<typeof import("../server/matches/balls")>(
    "../server/matches/balls",
  );
  vi.mocked(ballsSince).mockImplementationOnce(async (...args) => {
    const missed = await real(...args);
    hub.broadcastBall(await save(2));
    return missed;
  });
  const fan = watch("matchId=demo&since=0");
  await vi.waitFor(() => expect(fan.heard.length).toBeGreaterThan(0));
  hub.broadcastBall(await save(3));
  await vi.waitFor(() => expect(fan.seqs()).toContain(3));
  expect(fan.seqs()).toEqual([1, 2, 3]);
});

test("a ball the replay found before it was announced is not sent again", async () => {
  await save(1);
  const second = await save(2);
  const fan = watch("matchId=demo&since=0");
  await vi.waitFor(() => expect(fan.seqs()).toEqual([1, 2]));
  hub.broadcastBall(second);
  hub.broadcastBall(await save(3));
  await vi.waitFor(() => expect(fan.seqs()).toContain(3));
  expect(fan.seqs()).toEqual([1, 2, 3]);
});

test("a client that hangs up early on a wrong address doesn't stop the server", async () => {
  const { port } = server.address() as AddressInfo;
  for (let i = 0; i < 20; i++) {
    await new Promise<void>((resolve) => {
      const socket = connect(port, "localhost", () => {
        socket.write("GET /nope HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n", () => {
          socket.resetAndDestroy();
          resolve();
        });
      });
      socket.on("error", () => resolve());
    });
  }
  // A crash would show up here as an uncaught error and fail the run.
  await watch("matchId=demo").opened;
});

test("a ball bowled during the replay arrives once, after the missed ones", async () => {
  await save(1);
  const second = await save(2);

  const fan = watch("matchId=demo&since=0");
  // Announce ball 2, which the replay also finds, at the moment the fan joins.
  const upgraded = new Promise<void>((resolve) =>
    server.once("upgrade", () => {
      hub.broadcastBall(second);
      resolve();
    }),
  );
  await upgraded;
  await fan.opened;
  hub.broadcastBall(await save(3));
  await vi.waitFor(() => expect(fan.seqs()).toEqual([1, 2, 3]));
});

test("without since, a fan gets live balls only", async () => {
  const { db } = database;
  const simulator = createSimulator({ db, intervalMs: 5, onBall: hub.broadcastBall });
  await simulator.resume();
  await vi.waitFor(async () => expect((await db.select().from(balls)).length).toBeGreaterThan(20));
  const fan = watch("matchId=demo");
  await vi.waitFor(() => expect(fan.heard.length).toBeGreaterThan(5));
  await simulator.stop();
  const first = fan.seqs()[0]!;
  expect(first).toBeGreaterThan(20);
  expect(fan.seqs()).toEqual(range(first, first + fan.heard.length - 1));
});

test("fans only hear their own match", async () => {
  const fan = watch("matchId=exhibition&since=0");
  await fan.opened;
  const simulator = createSimulator({ db: database.db, intervalMs: 5, onBall: hub.broadcastBall });
  await simulator.start("demo");
  await vi.waitFor(async () =>
    expect(await database.db.$count(balls, eq(balls.matchId, "demo"))).toBeGreaterThan(10),
  );
  await simulator.stop();
  expect(fan.heard).toEqual([]);
});

test("bad requests are closed with a clear code", async () => {
  expect(await watch("matchId=nope&since=0").closed).toBe(4404);
  expect(await watch("matchId=nope").closed).toBe(4404);
  expect(await watch("matchId=demo&since=abc").closed).toBe(4400);
  expect(await watch("since=0").closed).toBe(4400);

  const wrongPath = new WebSocket(`${base}/other`);
  const error = await new Promise<Error>((resolve) => wrongPath.once("error", resolve));
  expect(error.message).toContain("404");
});

test("a connection that stops answering is dropped", async () => {
  const dead = watch("matchId=demo", { autoPong: false });
  const healthy = watch("matchId=demo");
  await dead.closed;
  expect(healthy.socket.readyState).toBe(WebSocket.OPEN);
});

test("a slash after /ws is accepted", async () => {
  const socket = new WebSocket(`${base}/ws/?matchId=demo&since=0`);
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  socket.close();
});
