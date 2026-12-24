import { expect, test } from "vitest";
import { describeResult, formatOvers, scoreInnings, type Delivery } from "../server/cricket/score";
import { createMatchScript } from "../server/cricket/script";
import { findTeam } from "../server/cricket/teams";

const teamA = findTeam("Chennai Comets");
const teamB = findTeam("Mumbai Mariners");
const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);

const ball = (changes: Partial<Delivery> = {}): Delivery => ({
  innings: 1,
  over: 0,
  ballInOver: 1,
  striker: "A",
  nonStriker: "B",
  bowler: "Z",
  runsOffBat: 0,
  extras: 0,
  extraType: null,
  isLegal: true,
  wicketKind: null,
  playerOut: null,
  ...changes,
});

test("an over worked out by hand scores correctly", () => {
  const score = scoreInnings([
    ball({ runsOffBat: 4 }),
    ball({ extras: 1, extraType: "wide", isLegal: false }),
    ball({ extras: 1, extraType: "no_ball", isLegal: false, runsOffBat: 6 }),
    ball({ extras: 1, extraType: "leg_bye" }),
    ball({ striker: "B", nonStriker: "A", wicketKind: "run_out", playerOut: "B" }),
    ball({ striker: "C", nonStriker: "A", wicketKind: "bowled", playerOut: "C" }),
  ]);
  // 4 + 1 wide + 7 off the no-ball + 1 leg bye = 13, from four legal balls.
  expect(score).toMatchObject({ runs: 13, wickets: 2, extras: 3, overs: "0.4", runRate: 19.5 });
  // The wide is not a ball faced; the no-ball is.
  expect(score.batting[0]).toEqual({ name: "A", runs: 10, balls: 3, fours: 1, sixes: 1, out: null });
  // The bowler isn't charged for the leg bye or credited with the run out.
  expect(score.bowling).toEqual([{ name: "Z", runs: 12, wickets: 1, overs: "0.4", economy: 18 }]);
});

test("overs count six legal balls", () => {
  expect([0, 5, 6, 27, 120].map(formatOvers)).toEqual(["0.0", "0.5", "1.0", "4.3", "20.0"]);
});

test("results read correctly", () => {
  const innings = (runs: number, wickets: number, legalBalls: number) => ({
    ...scoreInnings([]),
    runs,
    wickets,
    legalBalls,
  });
  const result = (second: ReturnType<typeof innings>) =>
    describeResult("Reds", "Blues", innings(150, 5, 120), second);
  expect(result(innings(100, 3, 60))).toBeNull();
  expect(result(innings(151, 9, 119))).toBe("Blues won by 1 wicket");
  expect(result(innings(150, 9, 120))).toBe("Match tied");
  expect(result(innings(120, 10, 100))).toBe("Reds won by 30 runs");
});

test("the same seed always gives the same match", () => {
  expect(createMatchScript(7, teamA, teamB)).toEqual(createMatchScript(7, teamA, teamB));
  expect(createMatchScript(7, teamA, teamB)).not.toEqual(createMatchScript(8, teamA, teamB));
});

test("200 generated matches follow the laws", () => {
  for (const seed of SEEDS) {
    const script = createMatchScript(seed, teamA, teamB);
    const first = scoreInnings(script.filter((d) => d.innings === 1));
    const second = scoreInnings(script.filter((d) => d.innings === 2));
    expect(describeResult("A", "B", first, second)).not.toBeNull();

    for (const score of [first, second]) {
      expect(score.wickets).toBeLessThanOrEqual(10);
      expect(score.legalBalls).toBeLessThanOrEqual(120);
      const batRuns = score.batting.reduce((sum, b) => sum + b.runs, 0);
      expect(batRuns + score.extras).toBe(score.runs);
      for (const b of score.bowling) expect(parseFloat(b.overs)).toBeLessThanOrEqual(4);
    }

    // Plain checks: expect() is slow when called for each of 50,000 balls.
    const check = (ok: boolean, rule: string, i: number) => {
      if (!ok) throw new Error(`Match ${seed}, ball ${i + 1}: ${rule}`);
    };
    const out = new Set<string>();
    let freeHit = false;
    script.forEach((d, i) => {
      const previous = script[i - 1];
      if (previous?.innings !== d.innings) {
        out.clear();
        freeHit = false;
      } else {
        const newOver = previous.over !== d.over;
        const expectedBall = newOver ? 1 : previous.ballInOver + (previous.isLegal ? 1 : 0);
        check((previous.bowler !== d.bowler) === newOver, "bowlers change every over", i);
        check(d.ballInOver === expectedBall, "only legal balls count", i);

        // After a wicket the new batter takes the place of the one who is out.
        if (!previous.wicketKind) {
          const run = previous.runsOffBat + previous.extras - (previous.isLegal ? 0 : 1);
          const crossed = run % 2 === 1;
          check((d.striker === previous.striker) === (crossed === newOver), "strike changes", i);
        }
      }
      check(d.striker !== d.nonStriker, "two different batters", i);
      check(!out.has(d.striker) && !out.has(d.nonStriker), "nobody bats after getting out", i);
      if (freeHit) check(!d.wicketKind || d.wicketKind === "run_out", "free hit", i);
      if (d.playerOut) out.add(d.playerOut);
      if (d.extraType === "no_ball") freeHit = true;
      else if (d.isLegal) freeHit = false;
    });
  }
});

test("scores look like T20 cricket", () => {
  const totals = SEEDS.map((seed) => {
    const script = createMatchScript(seed, teamA, teamB);
    return scoreInnings(script.filter((d) => d.innings === 1)).runs;
  });
  const average = totals.reduce((a, b) => a + b) / totals.length;
  expect(average).toBeGreaterThan(140);
  expect(average).toBeLessThan(185);
});
