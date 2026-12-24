import { expect, test } from "vitest";
import type { BallMessage } from "../server/matches/balls";
import { ballMark, ballOutcome } from "../web/src/ballText";
import { addBalls } from "../web/src/useMatch";

const ball = (changes: Partial<BallMessage>): BallMessage => ({
  type: "ball", matchId: "demo", seq: 1, round: 1, innings: 1, over: 0, ballInOver: 1,
  striker: "A", nonStriker: "B", bowler: "C", runsOffBat: 0, extras: 0, extraType: null,
  isLegal: true, wicketKind: null, playerOut: null, commentary: null, createdAt: "",
  ...changes,
});
const seqs = (balls: BallMessage[]) => balls.map((b) => b.seq);

test("repeated balls are ignored", () => {
  const current = [ball({ seq: 1 }), ball({ seq: 2 })];
  expect(seqs(addBalls(current, [ball({ seq: 2 }), ball({ seq: 3 })]))).toEqual([1, 2, 3]);
});

test("a new round clears the old one, even in the middle of a replay", () => {
  const current = [ball({ seq: 8 })];
  const replay = [ball({ seq: 9 }), ball({ seq: 10, round: 2 }), ball({ seq: 11, round: 2 })];
  expect(seqs(addBalls(current, replay))).toEqual([10, 11]);
});

test.each([
  [{}, "0", "no run"],
  [{ runsOffBat: 1 }, "1", "1 run"],
  [{ runsOffBat: 4 }, "4", "FOUR"],
  [{ wicketKind: "run_out", playerOut: "A" }, "W", "OUT, run out"],
  [{ extraType: "wide", extras: 5, isLegal: false }, "5wd", "5 wides"],
  [{ extraType: "no_ball", extras: 1, runsOffBat: 4, isLegal: false }, "5nb", "no-ball, and 4 runs off the bat"],
  [{ extraType: "leg_bye", extras: 1 }, "1lb", "1 leg bye"],
] as const)("%o reads as %s", (changes, mark, outcome) => {
  expect(ballMark(ball(changes))).toBe(mark);
  expect(ballOutcome(ball(changes))).toBe(outcome);
});
