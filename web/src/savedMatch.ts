import type { BallMessage } from "../../server/matches/balls";
import type { InningsSummary } from "../../server/summary/summarizer";
import type { Match } from "./useMatch";

// Raise this when the saved shape changes, so old copies are ignored.
const VERSION = 1;
const keyFor = (matchId: string) => `krikbuzz.saved.${matchId}`;

export type SavedMatch = {
  savedAt: number;
  match: Match;
  balls: BallMessage[];
  commentary: Record<number, string>;
  summaries: InningsSummary[];
};

/** Keeps the latest score on this device, for opening the app without a connection. */
export function saveMatch(matchId: string, saved: SavedMatch): void {
  try {
    localStorage.setItem(keyFor(matchId), JSON.stringify({ version: VERSION, ...saved }));
  } catch {
    // Storage is full or turned off. The live page works without it.
  }
}

/** The saved score, or null if there is none we can use. */
export function loadSavedMatch(matchId: string): SavedMatch | null {
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(matchId)) ?? "null");
    return saved?.version === VERSION && saved.balls.length > 0 ? saved : null;
  } catch {
    return null;
  }
}
