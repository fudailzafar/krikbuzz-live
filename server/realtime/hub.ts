import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { BallRow } from "../cricket/simulator.js";
import type { Db } from "../db/client.js";
import { ballsSince, seqParam, toBallMessage } from "../matches/balls.js";

const HEARTBEAT_MS = 10_000;
// A phone on a bad network can't keep up. Past this much unsent data we drop
// it, and it reconnects and catches up, instead of filling the server's memory.
const MAX_UNSENT_BYTES = 1_000_000;
const HEARTBEAT = JSON.stringify({ type: "heartbeat" });

/** Codes from 4000 up are ours. The web app stops retrying when it gets one. */
export const CLOSE_BAD_REQUEST = 4400;
export const CLOSE_NOT_FOUND = 4404;

type Client = {
  socket: WebSocket;
  isAlive: boolean;
  /** Live balls that arrive during a replay wait here. Null once caught up. */
  waiting: BallRow[] | null;
  /** The last ball the replay sent. Announced again up to here, it is a repeat. */
  replayedTo: number;
};

export type Hub = ReturnType<typeof createHub>;

export function createHub({ db, heartbeatMs = HEARTBEAT_MS }: { db: Db; heartbeatMs?: number }) {
  // Fans only listen, so anything they send can be tiny.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const rooms = new Map<string, Set<Client>>();

  function send(client: Client, message: string): void {
    const { socket } = client;
    if (socket.readyState !== socket.OPEN) return;
    if (socket.bufferedAmount > MAX_UNSENT_BYTES) return socket.terminate();
    socket.send(message);
  }

  function join(matchId: string, client: Client): void {
    let room = rooms.get(matchId);
    if (!room) rooms.set(matchId, (room = new Set()));
    room.add(client);
    client.socket.on("close", () => {
      room.delete(client);
      if (room.size === 0 && rooms.get(matchId) === room) rooms.delete(matchId);
    });
  }

  /**
   * Sends every missed ball, then switches to live, with no gap or repeat.
   *
   * The client has already joined the room, so a ball bowled during the
   * database read lands in client.waiting. Balls are saved before they are
   * broadcast, so each one is in the read, in waiting, or in both. The read can
   * even find a ball that is announced after the replay ends, so replayedTo
   * stays on the client.
   */
  async function replay(matchId: string, since: number, client: Client): Promise<boolean> {
    const missed = await ballsSince(db, matchId, since);
    if (!missed) return false;
    for (const ball of missed) send(client, JSON.stringify(toBallMessage(ball)));

    client.replayedTo = missed.at(-1)?.seq ?? 0;
    for (const ball of client.waiting ?? []) {
      if (ball.seq > client.replayedTo) send(client, JSON.stringify(toBallMessage(ball)));
    }
    client.waiting = null;
    return true;
  }

  async function connect(socket: WebSocket, params: URLSearchParams): Promise<void> {
    socket.on("error", (err) => console.warn("WebSocket error:", err.message));

    const matchId = params.get("matchId");
    const since = seqParam.optional().safeParse(params.get("since") ?? undefined);
    if (!matchId || !since.success) {
      return socket.close(CLOSE_BAD_REQUEST, "matchId is required and since must be a number");
    }

    const client: Client = { socket, isAlive: true, waiting: [], replayedTo: 0 };
    socket.on("pong", () => (client.isAlive = true));
    join(matchId, client);
    try {
      // Without "since" the fan wants live balls only. Nothing comes after the
      // highest number, so this checks that the match exists and sends no replay.
      const found = await replay(matchId, since.data ?? 2_147_483_647, client);
      if (!found) socket.close(CLOSE_NOT_FOUND, "Match not found");
    } catch (err) {
      console.error("Replay failed:", err);
      socket.close(1011, "Could not load missed balls");
    }
  }

  // The ping finds dead connections for the server. Browsers can't see pings,
  // so the message lets the web app notice a dead connection too.
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.socket.terminate();
          continue;
        }
        client.isAlive = false;
        client.socket.ping();
        send(client, HEARTBEAT);
      }
    }
  }, heartbeatMs);

  return {
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
      // Without a listener, a client that hangs up early would end the whole process.
      socket.on("error", () => socket.destroy());
      const [path, query] = (req.url ?? "").split("?", 2);
      if (path !== "/ws" && path !== "/ws/") {
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => void connect(ws, new URLSearchParams(query)));
    },

    broadcastBall(ball: BallRow): void {
      const room = rooms.get(ball.matchId);
      if (!room) return;
      // Turned into text once, however many fans are watching.
      const message = JSON.stringify(toBallMessage(ball));
      for (const client of room) {
        if (client.waiting) client.waiting.push(ball);
        else if (ball.seq > client.replayedTo) send(client, message);
      }
    },

    /** Sends any other message to everyone watching a match. Not replayed later. */
    publish(matchId: string, message: { type: string; [key: string]: unknown }): void {
      const text = JSON.stringify(message);
      for (const client of rooms.get(matchId) ?? []) send(client, text);
    },

    close(): void {
      clearInterval(heartbeat);
      for (const socket of wss.clients) socket.close(1012, "Server restarting");
      wss.close();
    },
  };
}
