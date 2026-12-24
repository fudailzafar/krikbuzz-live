export const BALLS_PER_OVER = 6;
export const OVERS_PER_INNINGS = 20;
export const MAX_WICKETS = 10;

export type ExtraType = "wide" | "no_ball" | "bye" | "leg_bye";

export type Delivery = {
  innings: number;
  over: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  wicketKind: string | null;
  playerOut: string | null;
};

export type InningsScore = ReturnType<typeof scoreInnings>;

/** 27 legal balls is "4.3": four overs and three balls. */
export const formatOvers = (legalBalls: number) =>
  `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;

const perOver = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Number(((runs * BALLS_PER_OVER) / legalBalls).toFixed(2));

/** Adds up one innings from its deliveries. No total is stored anywhere else. */
export function scoreInnings(deliveries: readonly Delivery[]) {
  let runs = 0;
  let wickets = 0;
  let extras = 0;
  let legalBalls = 0;
  const batting = new Map<string, { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null }>();
  const bowling = new Map<string, { name: string; runs: number; legalBalls: number; wickets: number }>();

  const batter = (name: string) => {
    let row = batting.get(name);
    if (!row) batting.set(name, (row = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null }));
    return row;
  };
  const bowler = (name: string) => {
    let row = bowling.get(name);
    if (!row) bowling.set(name, (row = { name, runs: 0, legalBalls: 0, wickets: 0 }));
    return row;
  };

  for (const d of deliveries) {
    runs += d.runsOffBat + d.extras;
    extras += d.extras;
    if (d.isLegal) legalBalls += 1;

    const striker = batter(d.striker);
    batter(d.nonStriker);
    striker.runs += d.runsOffBat;
    // A wide is not a ball faced. A no-ball is.
    if (d.extraType !== "wide") striker.balls += 1;
    if (d.runsOffBat === 4) striker.fours += 1;
    if (d.runsOffBat === 6) striker.sixes += 1;

    const figures = bowler(d.bowler);
    if (d.isLegal) figures.legalBalls += 1;
    figures.runs += d.runsOffBat;
    // Byes and leg byes are not charged to the bowler.
    if (d.extraType === "wide" || d.extraType === "no_ball") figures.runs += d.extras;

    if (d.wicketKind && d.playerOut) {
      wickets += 1;
      batter(d.playerOut).out = d.wicketKind;
      if (d.wicketKind !== "run_out") figures.wickets += 1;
    }
  }

  return {
    runs,
    wickets,
    extras,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: perOver(runs, legalBalls),
    batting: [...batting.values()],
    bowling: [...bowling.values()].map(({ legalBalls: balls, ...row }) => ({
      ...row,
      overs: formatOvers(balls),
      economy: perOver(row.runs, balls),
    })),
  };
}

/** target is the score needed to win, or null in the first innings. */
export function isInningsOver(
  score: { runs: number; wickets: number; legalBalls: number },
  target: number | null,
): boolean {
  return (
    score.wickets >= MAX_WICKETS ||
    score.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER ||
    (target !== null && score.runs >= target)
  );
}

/** Returns the result line, or null while the match is still being played. */
export function describeResult(
  teamA: string,
  teamB: string,
  first: InningsScore | undefined,
  second: InningsScore | undefined,
): string | null {
  if (!first || !second || !isInningsOver(second, first.runs + 1)) return null;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (second.runs > first.runs) {
    return `${teamB} won by ${plural(MAX_WICKETS - second.wickets, "wicket")}`;
  }
  if (second.runs === first.runs) return "Match tied";
  return `${teamA} won by ${plural(first.runs - second.runs, "run")}`;
}
