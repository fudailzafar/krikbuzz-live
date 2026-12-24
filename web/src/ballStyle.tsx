import { ballMark, ballOutcome } from "../../server/cricket/ballText";
import type { Delivery } from "../../server/cricket/score";

export type BallStyle = "wicket" | "six" | "four" | "plain";

export function ballStyle(ball: Delivery): BallStyle {
  if (ball.wicketKind) return "wicket";
  if (ball.runsOffBat === 6) return "six";
  return ball.runsOffBat === 4 ? "four" : "plain";
}

/** One ball as a round mark: 4, W, 1wd. Screen readers get the words. */
export function BallMark({ ball }: { ball: Delivery }) {
  return (
    <>
      <span className={`mark ${ballStyle(ball)}`} aria-hidden="true">
        {ballMark(ball)}
      </span>
      <span className="visually-hidden">{ballOutcome(ball)}</span>
    </>
  );
}
