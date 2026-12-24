import type { Delivery } from "./score.js";

const DISMISSALS: Record<string, string> = {
  bowled: "bowled",
  caught: "caught",
  lbw: "lbw",
  run_out: "run out",
};

export const dismissalText = (kind: string) => DISMISSALS[kind] ?? kind;

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const runs = (n: number) => plural(n, "run");

/** The short mark used in "this over": 4, W, 1wd, 2nb, 1lb. */
export function ballMark(ball: Delivery): string {
  if (ball.wicketKind) return "W";
  const total = ball.runsOffBat + ball.extras;
  switch (ball.extraType) {
    case "wide":
      return `${total}wd`;
    case "no_ball":
      return `${total}nb`;
    case "bye":
      return `${total}b`;
    case "leg_bye":
      return `${total}lb`;
    default:
      return String(total);
  }
}

/** What happened, in words. */
export function ballOutcome(ball: Delivery): string {
  if (ball.wicketKind) return `OUT, ${dismissalText(ball.wicketKind)}`;
  const { extras, runsOffBat } = ball;
  switch (ball.extraType) {
    case "wide":
      return extras === 1 ? "wide" : `${extras} wides`;
    case "no_ball":
      return runsOffBat > 0 ? `no-ball, and ${runs(runsOffBat)} off the bat` : "no-ball";
    case "bye":
      return extras === 1 ? "1 bye" : `${extras} byes`;
    case "leg_bye":
      return extras === 1 ? "1 leg bye" : `${extras} leg byes`;
  }
  if (runsOffBat === 4) return "FOUR";
  if (runsOffBat === 6) return "SIX";
  return runsOffBat === 0 ? "no run" : runs(runsOffBat);
}

export function ballKind(ball: Delivery): "wicket" | "boundary" | "plain" {
  if (ball.wicketKind) return "wicket";
  return ball.runsOffBat === 4 || ball.runsOffBat === 6 ? "boundary" : "plain";
}
