import { dismissalText } from "../cricket/ballText.js";
import {
  BALLS_PER_OVER,
  describeResult,
  isInningsOver,
  OVERS_PER_INNINGS,
  scoreInnings,
  type Delivery,
} from "../cricket/score.js";
import type { MatchTeam, Metric, Query, Reason } from "./query.js";

const CANNOT: Record<Reason, string> = {
  not_recorded: "I can't answer that, because this match's data doesn't include it.",
  opinion: "I can't answer that. I only give facts from this match, not predictions or opinions.",
  off_topic: "I can only answer questions about this match.",
  unclear: "I didn't understand that. Try asking about a score, a player or an over.",
};
const NOT_BOWLED = "That part of the match hasn't been bowled yet.";

const LABELS: Record<Metric, string> = {
  runs: "Runs",
  balls: "Balls",
  wickets: "Wickets",
  fours: "Fours",
  sixes: "Sixes",
  boundaries: "Fours and sixes",
  dot_balls: "Dot balls",
  extras: "Extras",
  wides: "Wides",
  no_balls: "No-balls",
  rate: "Run rate",
};

/** Works out the answer from the saved balls. Every number in the text is calculated here. */
export function answerQuery(query: Query, balls: readonly Delivery[], teams: readonly MatchTeam[]): string {
  if (query.kind === "cannot") return CANNOT[query.reason ?? "unclear"];
  if (balls.length === 0) return "The match hasn't started yet.";

  const innings = teams.map((team, i) => {
    const own = balls.filter((ball) => ball.innings === i + 1);
    return { team: team.name, balls: own, score: own.length > 0 ? scoreInnings(own) : undefined };
  });
  const [first, second] = innings;
  const target = first!.score!.runs + 1;
  const firstDone = Boolean(second!.score) || isInningsOver(first!.score!, null);
  const result = describeResult(first!.team, second!.team, first!.score, second!.score);
  const last = balls.at(-1)!;
  const current = innings[last.innings - 1]!;
  const inPlay = last.innings === 1 ? !firstDone : !result;

  const scoreLine = ({ team, score }: (typeof innings)[number]) =>
    score
      ? `${team} ${score.runs}/${score.wickets} in ${score.overs} overs, run rate ${score.runRate.toFixed(2)}.`
      : `${team} haven't batted yet.`;

  switch (query.kind) {
    case "score": {
      const asked = innings.filter((i) => !query.battingTeam || i.team === query.battingTeam);
      const shown = query.battingTeam ? asked : asked.filter((i) => i.score);
      return [...shown.map(scoreLine), ...(result ? [`${result}.`] : [])].join(" ");
    }

    case "chase": {
      if (!firstDone) return `There is no target yet. ${scoreLine(first!)}`;
      if (result) return `The chase is over. ${second!.team} needed ${target}. ${result}.`;
      const runs = target - (second!.score?.runs ?? 0);
      const left = OVERS_PER_INNINGS * BALLS_PER_OVER - (second!.score?.legalBalls ?? 0);
      const rate = ((runs * BALLS_PER_OVER) / left).toFixed(2);
      return `${second!.team} need ${plural(runs, "run")} from ${plural(left, "ball")} to reach the target of ${target}. Required run rate: ${rate}.`;
    }

    case "result":
      return result ? `${result}.` : `The match isn't over yet. ${scoreLine(current)}`;

    case "now": {
      if (!inPlay) return result ? `The match is over. ${result}.` : "It's the break between innings.";
      const batters = current.score!.batting.filter((row) => !row.out && (row.name === last.striker || row.name === last.nonStriker));
      const bowler = current.score!.bowling.find((row) => row.name === last.bowler)!;
      const batting = batters.map((row) => `${row.name} ${row.runs} (${row.balls})`).join(" and ");
      return `Batting: ${batting}${last.wicketKind ? ", with a new batter coming in" : ""}. Latest bowler: ${bowler.name}, ${bowler.wickets}/${bowler.runs} in ${bowler.overs} overs.`;
    }

    case "last_wicket": {
      const index = balls.map((ball) => ball.wicketKind !== null).lastIndexOf(true);
      if (index < 0) return "No wicket has fallen yet.";
      const ball = balls[index]!;
      const upTo = scoreInnings(balls.slice(0, index + 1).filter((b) => b.innings === ball.innings));
      const out = upTo.batting.find((row) => row.name === ball.playerOut)!;
      const by = ball.wicketKind === "run_out" ? "" : `, bowler ${ball.bowler}`;
      return `${out.name}, ${dismissalText(ball.wicketKind!)}${by}, for ${out.runs} off ${plural(out.balls, "ball")}. ${innings[ball.innings - 1]!.team} were ${upTo.runs}/${upTo.wickets} after ${upTo.overs} overs.`;
    }

    case "player": {
      const name = query.batter ?? query.bowler;
      return name ? playerLine(name, innings, inPlay ? last.innings : 0) : CANNOT.unclear;
    }

    case "total":
    case "rank":
      return count(query, innings.map((i) => i.balls), teams, inPlay ? last : undefined);
  }
}

function playerLine(
  name: string,
  innings: { score?: ReturnType<typeof scoreInnings> }[],
  battingNow: number,
): string {
  const parts: string[] = [];
  innings.forEach(({ score }, i) => {
    const bat = score?.batting.find((row) => row.name === name);
    if (bat) {
      const status = bat.out ? `out, ${dismissalText(bat.out)}` : i + 1 === battingNow ? "still batting" : "not out";
      parts.push(`scored ${plural(bat.runs, "run")} off ${plural(bat.balls, "ball")}, with ${plural(bat.fours, "four")} and ${plural(bat.sixes, "six", "sixes")} (${status})`);
    }
    const bowl = score?.bowling.find((row) => row.name === name);
    if (bowl) {
      parts.push(`took ${plural(bowl.wickets, "wicket")} for ${plural(bowl.runs, "run")} in ${bowl.overs} overs, economy ${bowl.economy.toFixed(2)}`);
    }
  });
  return parts.length > 0 ? `${name} ${parts.join(", and ")}.` : `${name} hasn't batted or bowled in this match.`;
}

/** Answers "total" and "rank": picks the balls asked about, then adds them up. */
function count(
  query: Query,
  innings: Delivery[][],
  teams: readonly MatchTeam[],
  /** The latest ball, while an innings is being played. */
  live: Delivery | undefined,
): string {
  const { metric, rankBy, batter, bowler } = query;
  if (!metric || (query.kind === "rank" && !rankBy)) return CANNOT.unclear;
  const byBatter = Boolean(batter) || rankBy === "batter";
  const byBowler = Boolean(bowler) || rankBy === "bowler";
  // These belong to the bowling side, so no batter has a number for them.
  if (byBatter && ["extras", "wides", "no_balls"].includes(metric)) return CANNOT.not_recorded;
  if (rankBy === "batter" && metric === "wickets") return CANNOT.not_recorded;

  // A player bats once and bowls in one innings, so naming one already says which.
  const team = batter || bowler ? null : query.battingTeam;
  const bowlingTeam = batter || bowler ? null : query.bowlingTeam;
  const inScope = innings
    .filter((_, i) => (!team || teams[i]!.name === team) && (!bowlingTeam || teams[1 - i]!.name === bowlingTeam))
    .flat();
  if (inScope.length === 0) return NOT_BOWLED;

  const all = innings.flat();
  if (batter && !all.some((b) => b.striker === batter || b.nonStriker === batter)) return `${batter} hasn't batted in this match.`;
  if (bowler && !all.some((b) => b.bowler === bowler)) return `${bowler} hasn't bowled in this match.`;
  let chosen = inScope.filter((b) => (!batter || isAbout(b, batter, metric)) && (!bowler || b.bowler === bowler));

  let [from, to] = [query.fromOver, query.toOver];
  if (query.lastOvers) {
    // The latest overs of one innings, counting the one being bowled.
    const latest = inScope.at(-1)!;
    to = latest.over + 1;
    from = Math.max(1, to - query.lastOvers + 1);
    chosen = chosen.filter((b) => b.innings === latest.innings);
  }
  from ??= to === null ? null : 1;
  to ??= from === null ? null : OVERS_PER_INNINGS;
  if (from !== null && to !== null) {
    if (from > to) return CANNOT.unclear;
    const inRange = (b: Delivery) => b.over + 1 >= from! && b.over + 1 <= to!;
    if (!inScope.some(inRange)) return NOT_BOWLED;
    chosen = chosen.filter(inRange);
  }

  const measure = (balls: readonly Delivery[]) => measureBalls(balls, metric, byBatter, byBowler);
  const label = metric !== "rate" ? LABELS[metric] : byBatter ? "Strike rate" : byBowler ? "Economy" : LABELS.rate;
  const scope = [
    batter && `${batter} batting`,
    bowler && `${bowler} bowling`,
    team && `${team} batting`,
    bowlingTeam && `${bowlingTeam} bowling`,
    from !== null && (from === to ? `over ${from}` : `overs ${from} to ${to}`),
    live && chosen.some((b) => b.innings === live.innings && b.over === live.over) && "so far",
  ].filter(Boolean);
  const heading = (text: string) => (scope.length > 0 ? `${text} (${scope.join(", ")})` : text);

  if (query.kind === "total") {
    const value = measure(chosen);
    return value === null ? NOT_BOWLED : `${heading(label)}: ${value}.`;
  }

  const groups = new Map<string, Delivery[]>();
  for (const ball of chosen) {
    const key =
      rankBy === "batter" ? ball.striker : rankBy === "bowler" ? ball.bowler : `over ${ball.over + 1} of ${teams[ball.innings - 1]!.name}'s innings`;
    groups.set(key, [...(groups.get(key) ?? []), ball]);
  }
  const rows = [...groups]
    .map(([name, balls]) => ({ name, value: measure(balls) }))
    .filter((row): row is { name: string; value: string } => row.value !== null);
  if (rows.length === 0) return NOT_BOWLED;
  const order = query.order ?? "most";
  const values = rows.map((row) => Number(row.value));
  const best = order === "most" ? Math.max(...values) : Math.min(...values);
  const winners = rows.filter((row) => Number(row.value) === best);
  const title = `${metric === "rate" ? (order === "most" ? "Highest" : "Lowest") : order === "most" ? "Most" : "Fewest"} ${label.toLowerCase()}`;
  if (best === 0 && order === "most") return `${heading(label)}: none.`;
  const names = winners.slice(0, 3).map((row) => row.name).join(", ");
  const more = winners.length > 3 ? ` and ${winners.length - 3} more` : "";
  return `${heading(title)}: ${names}${more}, with ${winners[0]!.value}.`;
}

/** Whether a ball counts for a batter: the ball that got them out, or one they faced. */
const isAbout = (ball: Delivery, batter: string, metric: Metric) =>
  metric === "wickets" ? ball.playerOut === batter : ball.striker === batter;

/** Null when there is nothing to divide by. */
function measureBalls(balls: readonly Delivery[], metric: Metric, byBatter: boolean, byBowler: boolean): string | null {
  const sum = (value: (ball: Delivery) => number) => balls.reduce((total, ball) => total + value(ball), 0);
  const how = (test: (ball: Delivery) => boolean) => String(balls.filter(test).length);
  const isBowlersExtra = (b: Delivery) => b.extraType === "wide" || b.extraType === "no_ball";
  const runs = () =>
    sum((b) => b.runsOffBat + (byBatter || (byBowler && !isBowlersExtra(b)) ? 0 : b.extras));
  const legal = balls.filter((b) => b.isLegal).length;
  const faced = balls.filter((b) => b.extraType !== "wide").length;

  switch (metric) {
    case "runs":
      return String(runs());
    case "balls":
      return String(byBatter ? faced : legal);
    case "wickets":
      // A run out is not the bowler's wicket.
      return how((b) => b.wicketKind !== null && !(byBowler && b.wicketKind === "run_out"));
    case "fours":
      return how((b) => b.runsOffBat === 4);
    case "sixes":
      return how((b) => b.runsOffBat === 6);
    case "boundaries":
      return how((b) => b.runsOffBat === 4 || b.runsOffBat === 6);
    case "dot_balls":
      return how((b) => b.isLegal && b.runsOffBat + b.extras === 0);
    case "extras":
      return String(sum((b) => (byBowler && !isBowlersExtra(b) ? 0 : b.extras)));
    case "wides":
      return how((b) => b.extraType === "wide");
    case "no_balls":
      return how((b) => b.extraType === "no_ball");
    case "rate": {
      const against = byBatter ? faced : legal;
      return against === 0 ? null : ((runs() * (byBatter ? 100 : BALLS_PER_OVER)) / against).toFixed(2);
    }
  }
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
