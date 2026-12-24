const MAX_MESSAGES = 5;
const WINDOW_MS = 10_000;

/** Allows 5 messages in any 10 seconds for each fan. */
export function createChatLimiter(now: () => number = Date.now) {
  const sent = new Map<string, number[]>();

  return {
    /** Counts the message and returns 0, or returns the seconds left to wait. */
    take(userId: string): number {
      const time = now();
      const recent = (sent.get(userId) ?? []).filter((at) => at > time - WINDOW_MS);
      if (recent.length >= MAX_MESSAGES) {
        return Math.ceil((recent[0]! + WINDOW_MS - time) / 1000);
      }
      // Forget quiet fans so the map can't grow forever.
      if (sent.size >= 10_000) {
        for (const [id, times] of sent) if (times.at(-1)! <= time - WINDOW_MS) sent.delete(id);
      }
      sent.set(userId, [...recent, time]);
      return 0;
    },
  };
}
