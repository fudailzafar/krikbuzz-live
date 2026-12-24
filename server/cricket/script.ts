import { BALLS_PER_OVER, isInningsOver, type Delivery } from "./score.js";
import type { Team } from "./teams.js";

type Outcome = Pick<Delivery, "runsOffBat" | "extras" | "extraType" | "wicketKind">;

const run = (runsOffBat: number): Outcome => ({ runsOffBat, extras: 0, extraType: null, wicketKind: null });
const extra = (extraType: Delivery["extraType"], extras: number, runsOffBat = 0): Outcome => ({ runsOffBat, extras, extraType, wicketKind: null });
const wicket = (wicketKind: string): Outcome => ({ ...run(0), wicketKind });

// How often each thing happens, per 1,000 balls. Gives T20-like scores.
const OUTCOMES: readonly (readonly [weight: number, outcome: Outcome])[] = [
  [342, run(0)],
  [358, run(1)],
  [68, run(2)],
  [5, run(3)],
  [108, run(4)],
  [48, run(6)],
  [24, wicket("caught")],
  [11, wicket("bowled")],
  [6, wicket("lbw")],
  [4, wicket("run_out")],
  [15, extra("leg_bye", 1)],
  [5, extra("bye", 1)],
  [2, extra("bye", 4)],
  [33, extra("wide", 1)],
  [2, extra("wide", 5)],
  [3, extra("no_ball", 1)],
  [3, extra("no_ball", 1, 1)],
  [2, extra("no_ball", 1, 4)],
];
const TOTAL_WEIGHT = OUTCOMES.reduce((sum, [weight]) => sum + weight, 0);

/** mulberry32: random-looking numbers that are always the same for the same seed. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOutcome(random: () => number): Outcome {
  let roll = random() * TOTAL_WEIGHT;
  for (const [weight, outcome] of OUTCOMES) {
    roll -= weight;
    if (roll < 0) return outcome;
  }
  return run(0);
}

function playInnings(
  innings: number,
  batting: Team,
  bowling: Team,
  target: number | null,
  random: () => number,
): Delivery[] {
  const deliveries: Delivery[] = [];
  // Five bowlers in turn: four overs each, and never two in a row.
  const bowlers = bowling.players.slice(-5);
  const score = { runs: 0, wickets: 0, legalBalls: 0 };
  let striker = batting.players[0]!;
  let nonStriker = batting.players[1]!;
  let nextBatter = 2;
  let freeHit = false;

  while (!isInningsOver(score, target)) {
    const over = Math.floor(score.legalBalls / BALLS_PER_OVER);
    let outcome = pickOutcome(random);
    // A free hit follows a no-ball. Only a run out can dismiss the batter.
    if (freeHit && outcome.wicketKind && outcome.wicketKind !== "run_out") outcome = run(0);

    const isLegal = outcome.extraType !== "wide" && outcome.extraType !== "no_ball";
    deliveries.push({
      ...outcome,
      innings,
      over,
      ballInOver: (score.legalBalls % BALLS_PER_OVER) + 1,
      striker,
      nonStriker,
      bowler: bowlers[over % bowlers.length]!,
      isLegal,
      playerOut: outcome.wicketKind ? striker : null,
    });

    score.runs += outcome.runsOffBat + outcome.extras;
    if (isLegal) score.legalBalls += 1;
    // The free hit is used up by a legal ball, not by a wide.
    if (outcome.extraType === "no_ball") freeHit = true;
    else if (isLegal) freeHit = false;

    if (outcome.wicketKind) {
      score.wickets += 1;
      striker = batting.players[nextBatter++] ?? striker;
    }

    // The one-run penalty for a wide or no-ball isn't run, so it doesn't swap the batters.
    const runsRun = outcome.runsOffBat + outcome.extras - (isLegal ? 0 : 1);
    const overEnded = isLegal && score.legalBalls % BALLS_PER_OVER === 0;
    if ((runsRun % 2 === 1) !== overEnded) [striker, nonStriker] = [nonStriker, striker];
  }
  return deliveries;
}

/**
 * Plays a whole T20 match in advance. The same seed and teams always give the
 * same match, so after a restart the simulator can carry on from the same ball.
 */
export function createMatchScript(seed: number, teamA: Team, teamB: Team): Delivery[] {
  const random = seededRandom(seed);
  const first = playInnings(1, teamA, teamB, null, random);
  const firstRuns = first.reduce((sum, d) => sum + d.runsOffBat + d.extras, 0);
  return [...first, ...playInnings(2, teamB, teamA, firstRuns + 1, random)];
}
