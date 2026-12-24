import { useCallback, useEffect, useState } from "react";
import type { BallMessage } from "../../server/matches/balls";
import type { ChatMessage } from "../../server/chat/message";
import type { Leaderboard } from "../../server/predictions/store";
import { api } from "./api";
import { followMatch, type FeedStatus } from "./liveFeed";

export type Match = { id: string; title: string; teamA: string; teamB: string; status: string };
type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; match: Match };

/** Adds new balls to the round on screen. A new round replaces the old one. */
export function addBalls(current: readonly BallMessage[], incoming: readonly BallMessage[]) {
  const all = [...current];
  for (const ball of incoming) {
    const last = all.at(-1);
    if (last && ball.seq <= last.seq) continue;
    if (last && ball.round !== last.round) all.length = 0;
    all.push(ball);
  }
  return all;
}

const CHAT_SHOWN = 100;

/** Adds messages in the order they were saved, without repeats. */
export function addMessages(current: readonly ChatMessage[], incoming: readonly ChatMessage[]) {
  const byId = new Map([...current, ...incoming].map((message) => [message.id, message]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-CHAT_SHOWN);
}

export type Chat = {
  messages: ChatMessage[];
  status: "loading" | "ready" | "error";
  add: (message: ChatMessage) => void;
  retry: () => void;
};

export function useMatch(matchId: string) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<Leaderboard>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatStatus, setChatStatus] = useState<Chat["status"]>("loading");
  const [feed, setFeed] = useState<FeedStatus>("connecting");
  const [attempt, setAttempt] = useState(0);

  const loadChat = useCallback(async () => {
    try {
      const path = `/matches/${encodeURIComponent(matchId)}/chat`;
      const history = await api<{ messages: ChatMessage[] }>(path);
      setMessages((current) => addMessages(current, history.messages));
      setChatStatus("ready");
    } catch {
      setChatStatus((current) => (current === "ready" ? current : "error"));
    }
  }, [matchId]);

  useEffect(() => {
    let cancelled = false;
    let stopFeed = () => {};
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    setState({ status: "loading" });
    setBalls([]);
    setMessages([]);
    setChatStatus("loading");

    async function open() {
      const path = `/matches/${encodeURIComponent(matchId)}`;
      const [{ match, roundStartsAfter }, standings] = await Promise.all([
        api<{ match: Match; roundStartsAfter: number }>(path),
        api<{ leaderboard: Leaderboard }>(`${path}/leaderboard`),
      ]);
      if (cancelled) return;
      // Later updates arrive over the WebSocket.
      setLeaderboard(standings.leaderboard);
      setState({ status: "ready", match });

      let since = roundStartsAfter;
      let queue: BallMessage[] = [];
      const flush = () => {
        const batch = queue;
        queue = [];
        flushTimer = undefined;
        setBalls((current) => addBalls(current, batch));
      };
      stopFeed = followMatch({
        matchId,
        getSince: () => since,
        onStatus: (status) => {
          setFeed(status);
          // Loaded after joining, so no message falls between the two. Also
          // brings back what was said while a fan was disconnected.
          if (status === "live") void loadChat();
        },
        onMessage: (message) => {
          if (message.type === "leaderboard") setLeaderboard(message.leaderboard);
          if (message.type === "chat") setMessages((current) => addMessages(current, [message.message]));
          if (message.type !== "ball") return;
          const ball = message;
          since = Math.max(since, ball.seq);
          queue.push(ball);
          // A replay can bring hundreds of balls at once. Draw them together.
          flushTimer ??= setTimeout(flush, 0);
        },
      });
    }

    open().catch((err: Error) => {
      if (!cancelled) setState({ status: "error", message: err.message });
    });
    return () => {
      cancelled = true;
      clearTimeout(flushTimer);
      stopFeed();
    };
  }, [matchId, attempt, loadChat]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const add = useCallback(
    (message: ChatMessage) => setMessages((current) => addMessages(current, [message])),
    [],
  );
  const chat: Chat = { messages, status: chatStatus, add, retry: loadChat };
  return { state, balls, leaderboard, chat, feed, retry };
}
