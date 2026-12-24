/** Allows a number of actions in any window of time, for each fan. */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const used = new Map<string, number[]>();

  return {
    /** Counts the action and returns 0, or returns the seconds left to wait. */
    take(userId: string): number {
      const time = now();
      const recent = (used.get(userId) ?? []).filter((at) => at > time - windowMs);
      if (recent.length >= max) {
        return Math.ceil((recent[0]! + windowMs - time) / 1000);
      }
      // Forget quiet fans so the map can't grow forever.
      if (used.size >= 10_000) {
        for (const [id, times] of used) if (times.at(-1)! <= time - windowMs) used.delete(id);
      }
      used.set(userId, [...recent, time]);
      return 0;
    },
  };
}
