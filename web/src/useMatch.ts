import { useCallback, useEffect, useState } from "react";
import type { BallMessage } from "../../server/matches/balls";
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

export function useMatch(matchId: string) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<Leaderboard>([]);
  const [feed, setFeed] = useState<FeedStatus>("connecting");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let stopFeed = () => {};
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    setState({ status: "loading" });
    setBalls([]);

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
        onStatus: setFeed,
        onMessage: (message) => {
          if (message.type === "leaderboard") setLeaderboard(message.leaderboard);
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
  }, [matchId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, balls, leaderboard, feed, retry };
}
