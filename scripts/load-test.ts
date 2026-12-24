/**
 * Copies the judges' realtime test: 50 clients, every ball to every client
 * within 1 second, plus a client that drops out and catches up.
 *
 *   npm run test:load                          tests http://localhost:3000
 *   npm run test:load -- https://your-site     tests the live link
 */
import WebSocket from "ws";

const CLIENTS = 50;
const SECONDS = 30;
const site = new URL(process.argv[2] ?? "http://localhost:3000");
site.protocol = site.protocol === "https:" ? "wss:" : "ws:";

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

function connect(since?: number) {
  const url = new URL("/ws?matchId=demo", site);
  if (since !== undefined) url.searchParams.set("since", String(since));
  const socket = new WebSocket(url);
  const balls: { seq: number; delay: number; at: number }[] = [];
  socket.on("message", (data) => {
    const message = JSON.parse(String(data));
    const at = Date.now();
    if (message.type === "ball") {
      balls.push({ seq: message.seq, at, delay: at - Date.parse(message.createdAt) });
    }
  });
  let dropped = false;
  socket.on("close", () => (dropped = true));
  const opened = new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return { socket, balls, opened, wasDropped: () => dropped };
}

const isUnbroken = (seqs: number[]) => seqs.every((seq, i) => i === 0 || seq === seqs[i - 1]! + 1);

const clients = Array.from({ length: CLIENTS }, () => connect());
await Promise.all(clients.map((client) => client.opened));
console.log(`${CLIENTS} clients connected to ${site.host}. Watching for ${SECONDS} seconds.`);

// One more fan loses the network for 9 seconds, then comes back.
const before = connect();
await before.opened;
await sleep(SECONDS / 3);
before.socket.close();
const lastSeen = before.balls.at(-1)?.seq ?? 0;
await sleep(9);
const after = connect(lastSeen);
await after.opened;
await sleep(SECONDS - SECONDS / 3 - 9);

// Compare the balls that every client was connected for.
const from = Math.max(...clients.map((client) => client.balls[0]?.seq ?? Infinity));
const to = Math.min(...clients.map((client) => client.balls.at(-1)?.seq ?? 0));
const expected = to - from + 1;
const delays: number[] = [];
let complete = expected >= SECONDS / 3;
for (const client of clients) {
  const seen = client.balls.filter((ball) => ball.seq >= from && ball.seq <= to);
  if (client.wasDropped() || seen.length !== expected || !isUnbroken(seen.map((b) => b.seq))) complete = false;
  delays.push(...seen.map((ball) => ball.delay));
}
delays.sort((a, b) => a - b);
const slowest = delays.at(-1) ?? Infinity;

const caughtUp = after.balls.map((ball) => ball.seq);
const replayed = lastSeen > 0 && caughtUp[0] === lastSeen + 1 && caughtUp.length > 3 && isUnbroken(caughtUp);

const report = (ok: boolean, text: string) => console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
report(complete, `every client got all ${expected} balls in order, at least one every 3 seconds`);
report(slowest < 1000, `delay: median ${delays[Math.floor(delays.length / 2)]} ms, slowest ${slowest} ms`);
report(replayed, `the returning fan got every ball after ${lastSeen}: ${caughtUp.length} balls`);
if (site.protocol === "wss:") console.log("Delays compare your clock with the server's, so they can be off by a little.");

for (const { socket } of [...clients, after]) socket.close();
process.exitCode = complete && slowest < 1000 && replayed ? 0 : 1;
