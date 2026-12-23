const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

/** Blocks password guessing: 10 wrong passwords per email and IP in 15 minutes. */
export function createLoginLimiter(now: () => number = Date.now) {
  const failures = new Map<string, { count: number; resetAt: number }>();

  return {
    isBlocked(key: string): boolean {
      const entry = failures.get(key);
      return entry !== undefined && entry.resetAt > now() && entry.count >= MAX_FAILURES;
    },
    recordFailure(key: string): void {
      const time = now();
      const entry = failures.get(key);
      if (entry && entry.resetAt > time) {
        entry.count += 1;
        return;
      }
      // Drop old entries so the map can't grow forever.
      if (failures.size >= 10_000) {
        for (const [k, v] of failures) if (v.resetAt <= time) failures.delete(k);
      }
      failures.set(key, { count: 1, resetAt: time + WINDOW_MS });
    },
    clear(key: string): void {
      failures.delete(key);
    },
  };
}
