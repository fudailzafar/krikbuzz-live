import { useCallback, useEffect, useState } from "react";
import type { BallMessage } from "../../server/matches/balls";
import type { ChatMessage } from "../../server/chat/message";
import type { Leaderboard } from "../../server/predictions/store";
import type { InningsSummary } from "../../server/summary/summarizer";
import { api, ApiError } from "./api";
import { followMatch, type FeedStatus } from "./liveFeed";
import { loadSavedMatch, saveMatch } from "./savedMatch";

export type Match = { id: string; title: string; teamA: string; teamB: string; status: string };
type State =
  | { status: "loading" }
  | { status: "error"; message: string; notFound: boolean }
  | {
      status: "ready";
      match: Match;
      hasBalls: boolean;
      /** When this score was saved on the device, or null if it came from the server. */
      savedAt: number | null;
    };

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
// Asked for again after a reconnect, to pick up commentary written meanwhile.
const BALLS_REPEATED = 30;
// More than one whole match, so a page left open for days doesn't keep growing.
const COMMENTARY_KEPT = 400;
// How long a slow connection gets before the saved score is shown.
const SLOW_MS = 4_000;
const RETRY_MS = 5_000;
// How long a replay may take before we draw what has arrived so far.
const REPLAY_LIMIT_MS = 4_000;

/** Adds messages in the order they were saved, without repeats. */
export function addMessages(current: readonly ChatMessage[], incoming: readonly ChatMessage[]) {
  const byId = new Map([...current, ...incoming].map((message) => [message.id, message]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-CHAT_SHOWN);
}

/** Adds summaries without repeats, newest first. Keeps this match and the last one. */
export function addSummaries(current: readonly InningsSummary[], incoming: readonly InningsSummary[]) {
  const byInnings = new Map([...current, ...incoming].map((s) => [`${s.round}/${s.innings}`, s]));
  return [...byInnings.values()].sort((a, b) => b.round - a.round || b.innings - a.innings).slice(0, 4);
}

export type Summaries = {
  list: InningsSummary[];
  status: "loading" | "ready" | "error";
  retry: () => void;
};

export type Chat = {
  messages: ChatMessage[];
  status: "loading" | "ready" | "error";
  add: (message: ChatMessage) => void;
  retry: () => void;
};

export function useMatch(matchId: string) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [commentary, setCommentary] = useState<Record<number, string>>({});
  const [leaderboard, setLeaderboard] = useState<Leaderboard>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatStatus, setChatStatus] = useState<Chat["status"]>("loading");
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [summaryStatus, setSummaryStatus] = useState<Summaries["status"]>("loading");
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

  const loadSummaries = useCallback(async () => {
    try {
      const path = `/matches/${encodeURIComponent(matchId)}/summaries`;
      const loaded = await api<{ summaries: InningsSummary[] }>(path);
      setSummaries((current) => addSummaries(current, loaded.summaries));
      setSummaryStatus("ready");
    } catch {
      setSummaryStatus((current) => (current === "ready" ? current : "error"));
    }
  }, [matchId]);

  useEffect(() => {
    let cancelled = false;
    let stopFeed = () => {};
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let savedSeq: number | undefined;
    setState({ status: "loading" });
    setBalls([]);
    setCommentary({});
    setMessages([]);
    setChatStatus("loading");
    setSummaries([]);
    setSummaryStatus("loading");

    async function open() {
      const path = `/matches/${encodeURIComponent(matchId)}`;
      const [{ match, roundStartsAfter, lastSeq }, standings] = await Promise.all([
        api<{ match: Match; roundStartsAfter: number; lastSeq: number }>(path),
        api<{ leaderboard: Leaderboard }>(`${path}/leaderboard`),
      ]);
      if (cancelled) return;
      clearTimeout(slowTimer);
      // The server has started again from nothing, so the saved balls are no longer real.
      if (savedSeq !== undefined && lastSeq < savedSeq) {
        setBalls([]);
        setCommentary({});
        setSummaries([]);
      }
      // Later updates arrive over the WebSocket.
      setLeaderboard(standings.leaderboard);
      setState({ status: "ready", match, hasBalls: lastSeq > 0, savedAt: null });

      let since = roundStartsAfter;
      let queue: BallMessage[] = [];
      let lines: Record<number, string> = {};
      // The first replay is drawn in one go, or the old scores would race past.
      let caughtUp = false;
      const flush = () => {
        caughtUp = true;
        const batch = queue;
        const written = lines;
        queue = [];
        lines = {};
        flushTimer = undefined;
        setBalls((current) => addBalls(current, batch));
        // Kept apart from the balls, as a line can arrive before or after its ball.
        setCommentary((current) => {
          const recent = Object.entries({ ...current, ...written }).slice(-COMMENTARY_KEPT);
          return Object.fromEntries(recent);
        });
      };
      stopFeed = followMatch({
        matchId,
        getSince: () => (since === roundStartsAfter ? since : Math.max(0, since - BALLS_REPEATED)),
        onStatus: (status) => {
          setFeed(status);
          // Loaded after joining, so no message falls between the two. Also
          // brings back what was said while a fan was disconnected.
          if (status === "live") {
            void loadChat();
            void loadSummaries();
          }
        },
        onMessage: (message) => {
          if (message.type === "leaderboard") setLeaderboard(message.leaderboard);
          if (message.type === "chat") setMessages((current) => addMessages(current, [message.message]));
          if (message.type === "summary") setSummaries((current) => addSummaries(current, [message.summary]));
          if (message.type === "commentary") {
            for (const line of message.lines) lines[line.seq] = line.text;
          } else if (message.type === "ball") {
            since = Math.max(since, message.seq);
            queue.push(message);
            if (message.commentary) lines[message.seq] = message.commentary;
          } else return;
          if (!caughtUp && since >= lastSeq) {
            caughtUp = true;
            clearTimeout(flushTimer);
            flushTimer = undefined;
          }
          flushTimer ??= setTimeout(flush, caughtUp ? 0 : REPLAY_LIMIT_MS);
        },
      });
    }

    /** Shows the score saved on this device. Returns false if there is none. */
    function showSaved(): boolean {
      if (savedSeq !== undefined) return true;
      const saved = loadSavedMatch(matchId);
      if (!saved) return false;
      savedSeq = saved.balls.at(-1)!.seq;
      setBalls(saved.balls);
      setCommentary(saved.commentary);
      setSummaries(saved.summaries);
      setSummaryStatus("ready");
      setState({ status: "ready", match: saved.match, hasBalls: true, savedAt: saved.savedAt });
      return true;
    }

    const tryOpen = () => {
      retryTimer = undefined;
      open().catch((err: Error) => {
        if (cancelled) return;
        clearTimeout(slowTimer);
        const notFound = err instanceof ApiError && err.status === 404;
        if (!notFound && showSaved()) retryTimer = setTimeout(tryOpen, RETRY_MS);
        else setState({ status: "error", message: err.message, notFound });
      });
    };
    const onOnline = () => {
      if (!retryTimer) return;
      clearTimeout(retryTimer);
      tryOpen();
    };
    const slowTimer = setTimeout(showSaved, SLOW_MS);
    window.addEventListener("online", onOnline);
    tryOpen();
    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
      clearTimeout(retryTimer);
      window.removeEventListener("online", onOnline);
      clearTimeout(flushTimer);
      stopFeed();
    };
  }, [matchId, attempt, loadChat, loadSummaries]);

  // Only while live, so the saved time is the time of the score.
  useEffect(() => {
    if (state.status !== "ready" || state.savedAt !== null || feed !== "live" || balls.length === 0) return;
    saveMatch(matchId, { savedAt: Date.now(), match: state.match, balls, commentary, summaries });
  }, [matchId, state, feed, balls, commentary, summaries]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const add = useCallback(
    (message: ChatMessage) => setMessages((current) => addMessages(current, [message])),
    [],
  );
  const chat: Chat = { messages, status: chatStatus, add, retry: loadChat };
  return {
    state,
    balls,
    commentary,
    leaderboard,
    chat,
    summaries: { list: summaries, status: summaryStatus, retry: loadSummaries } satisfies Summaries,
    feed,
    retry,
  };
}
