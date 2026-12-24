import { expect, test } from "vitest";
import type { BallMessage } from "../server/matches/balls";
import { ballMark, ballOutcome } from "../server/cricket/ballText";
import { scoreInnings } from "../server/cricket/score";
import { ballStyle } from "../web/src/ballStyle";
import { chase } from "../web/src/Board";
import { overTotals } from "../web/src/OversChart";
import { ballsToLock, nextOver, overResult } from "../web/src/Predictions";
import { addBalls, addMessages } from "../web/src/useMatch";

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

test("the next over follows the innings", () => {
  const six = Array.from({ length: 6 }, (_, i) => ball({ seq: i + 1, ballInOver: i + 1 }));
  expect(nextOver([])).toEqual({ innings: 1, over: 0 });
  expect(nextOver(six)).toEqual({ innings: 1, over: 1 });
  expect(nextOver([ball({ over: 19 })])).toEqual({ innings: 2, over: 0 });
  expect(nextOver([ball({ over: 19 }), ball({ seq: 2, innings: 2, over: 19 })])).toBeNull();
  // The chase succeeds in over 1, so there is nothing left to predict.
  expect(nextOver([ball({ over: 19 }), ball({ seq: 2, innings: 2, runsOffBat: 4 })])).toBeNull();
});

test("an over's result comes from its balls", () => {
  const over = Array.from({ length: 6 }, (_, i) => ball({ seq: i + 1, ballInOver: i + 1, runsOffBat: 2 }));
  const first = { innings: 1, over: 0 };
  expect(overResult(over.slice(0, 5), first)).toEqual({ state: "live" });
  expect(overResult(over, first)).toEqual({ state: "done", runs: 12 });
  expect(overResult(over, { innings: 1, over: 1 })).toEqual({ state: "open" });
  // The innings ended after over 0, so over 1 was never bowled.
  const nextInnings = [...over, ball({ seq: 7, innings: 2 })];
  expect(overResult(nextInnings, { innings: 1, over: 1 })).toEqual({ state: "notPlayed" });
});

test("chat stays in order without repeats when history and live messages mix", () => {
  const message = (id: number) => ({ id, matchId: "demo", userId: "u", name: "A", text: "hi", createdAt: "" });
  const ids = addMessages([message(3), message(5)], [message(1), message(3), message(4)]).map((m) => m.id);
  expect(ids).toEqual([1, 3, 4, 5]);
});

test("the over chart adds up runs, extras and wickets for one innings", () => {
  const balls = [
    ball({ runsOffBat: 4 }),
    ball({ extraType: "wide", extras: 1, isLegal: false }),
    ball({ over: 1, wicketKind: "bowled", playerOut: "A" }),
    ball({ innings: 2, runsOffBat: 6 }),
  ];
  expect(overTotals(balls, 1)).toEqual([{ runs: 5, wickets: 0 }, { runs: 0, wickets: 1 }]);
  expect(overTotals(balls, 2)).toEqual([{ runs: 6, wickets: 0 }]);
});

test("predictions say how many balls are left before they lock", () => {
  const next = { innings: 1, over: 1 };
  expect(ballsToLock([ball({}), ball({ extraType: "wide", extras: 1, isLegal: false })], next)).toBe(5);
  expect(ballsToLock([], { innings: 1, over: 0 })).toBe(0);
  // Between innings there are no balls to count down.
  expect(ballsToLock([ball({ over: 19 })], { innings: 2, over: 0 })).toBe(0);
});

test("a chase needs one run more than the first innings", () => {
  const first = scoreInnings([ball({ runsOffBat: 6 }), ball({ runsOffBat: 6 })]);
  const second = scoreInnings([ball({ innings: 2, runsOffBat: 1 })]);
  expect(chase(first, second)).toEqual({ runs: 12, balls: 119, rate: (12 * 6) / 119 });
});

test("a run out is marked as a wicket even when runs were scored", () => {
  expect(ballStyle(ball({ runsOffBat: 6 }))).toBe("six");
  expect(ballStyle(ball({ runsOffBat: 4, wicketKind: "run_out", playerOut: "A" }))).toBe("wicket");
});
