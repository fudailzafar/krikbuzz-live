import type { BallMessage } from "../../server/matches/balls";
import type { CommentaryLine } from "../../server/commentary/commentator";
import type { ChatMessage } from "../../server/chat/message";
import type { Leaderboard } from "../../server/predictions/store";
import type { InningsSummary } from "../../server/summary/summarizer";

export type FeedStatus = "connecting" | "live" | "reconnecting";

export type ServerMessage =
  | BallMessage
  | { type: "leaderboard"; leaderboard: Leaderboard }
  | { type: "chat"; message: ChatMessage }
  | { type: "commentary"; lines: CommentaryLine[] }
  | { type: "summary"; summary: InningsSummary }
  | { type: "heartbeat" };

type Options = {
  matchId: string;
  /** The last ball we have. Read again on every reconnect. */
  getSince: () => number;
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: FeedStatus) => void;
};

// The server sends a heartbeat every 10 seconds, so this much silence means the
// connection is dead, even if the browser hasn't noticed.
const SILENCE_LIMIT_MS = 25_000;
const MAX_RETRY_MS = 10_000;

/** Stays connected to a match until the returned function is called. */
export function followMatch({ matchId, getSince, onMessage, onStatus }: Options): () => void {
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false;

  function connect() {
    clearTimeout(timer);
    const url = new URL("/ws", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams({ matchId, since: String(getSince()) }).toString();

    const current = new WebSocket(url);
    socket = current;
    // Restarted by every message.
    const expectMessage = () => {
      clearTimeout(timer);
      timer = setTimeout(lost, SILENCE_LIMIT_MS);
    };
    expectMessage();

    current.onopen = () => {
      failures = 0;
      onStatus("live");
      expectMessage();
    };
    current.onmessage = (event) => {
      expectMessage();
      onMessage(JSON.parse(event.data));
    };
    current.onclose = lost;
  }

  function drop() {
    clearTimeout(timer);
    if (!socket) return;
    // An old socket must not trigger another reconnect.
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
    socket = null;
  }

  function lost() {
    drop();
    if (stopped) return;
    onStatus("reconnecting");
    // Wait longer each time, with some randomness, so thousands of fans don't
    // all come back at the same moment after a restart.
    const wait = Math.min(MAX_RETRY_MS, 500 * 2 ** failures) * (0.5 + Math.random() / 2);
    failures += 1;
    timer = setTimeout(connect, wait);
  }

  const reconnectNow = () => {
    if (!socket) connect();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") reconnectNow();
  };
  window.addEventListener("online", reconnectNow);
  window.addEventListener("offline", lost);
  document.addEventListener("visibilitychange", onVisible);
  connect();

  return () => {
    stopped = true;
    drop();
    window.removeEventListener("online", reconnectNow);
    window.removeEventListener("offline", lost);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
