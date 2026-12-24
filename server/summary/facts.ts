import { NOT_RECORDED, numberWords } from "../commentary/facts.js";
import { plural } from "../cricket/ballText.js";
import { BALLS_PER_OVER, OVERS_PER_INNINGS, scoreInnings, type Delivery } from "../cricket/score.js";
import { findTeam } from "../cricket/teams.js";

/** One thing worth telling. The fact is a full sentence, so it can be shown without the AI. */
type Moment = { fact: string; player?: string };
export type InningsFacts = {
  /** Shown above the summary, and never written by the AI. */
  title: string;
  /** Added after the summary, so the AI can't get the winner wrong. */
  result: string | null;
  overview: string;
  /** At least three, the most important first. */
  moments: Moment[];
};
export type Story = { text: string; highlights: string[] };

const POWERPLAY = 6;
const DEATH = 5;
const whole = (overs: string) => overs.replace(/\.0$/, "");

/** Works out everything the summary may say. balls: one finished innings. */
export function describeInnings(
  balls: readonly Delivery[],
  team: string,
  target: number | null,
  result: string | null,
): InningsFacts {
  const score = scoreInnings(balls);
  const total = `${score.runs}/${score.wickets}`;
  const batters = [...score.batting].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...score.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const overs = [...new Set(balls.map((ball) => ball.over))].map((over) => {
    const own = balls.filter((ball) => ball.over === over);
    return { over, bowler: own[0]!.bowler, runs: scoreInnings(own).runs };
  });
  const biggest = overs.reduce((best, over) => (over.runs > best.runs ? over : best));
  const phase = (from: number, to: number) => {
    const { runs, wickets } = scoreInnings(balls.filter((ball) => ball.over >= from && ball.over < to));
    return `${plural(runs, "run")} and ${plural(wickets, "wicket")}`;
  };

  const [top, second] = batters;
  const best = bowlers[0]!;
  const moments: Moment[] = [
    {
      player: top!.name,
      fact: `${top!.name} top-scored with ${top!.runs} off ${plural(top!.balls, "ball")}, including ${plural(top!.fours, "four")} and ${plural(top!.sixes, "six", "sixes")}.`,
    },
  ];
  if (best.wickets > 0) {
    moments.push({
      player: best.name,
      fact: `${best.name} took ${plural(best.wickets, "wicket")} for ${plural(best.runs, "run")} in ${whole(best.overs)} overs.`,
    });
  }
  moments.push({
    player: biggest.bowler,
    fact: `Over ${biggest.over + 1}, bowled by ${biggest.bowler}, was the biggest of the innings, with ${plural(biggest.runs, "run")}.`,
  });
  if (second && second.runs >= 20) {
    moments.push({ player: second.name, fact: `${second.name} made ${second.runs} off ${plural(second.balls, "ball")}.` });
  }
  if (score.legalBalls >= POWERPLAY * BALLS_PER_OVER) {
    moments.push({ fact: `The first ${POWERPLAY} overs brought ${phase(0, POWERPLAY)}.` });
  }
  if (score.legalBalls === OVERS_PER_INNINGS * BALLS_PER_OVER) {
    moments.push({ fact: `The last ${DEATH} overs brought ${phase(OVERS_PER_INNINGS - DEATH, OVERS_PER_INNINGS)}.` });
  }
  const count = (runs: number) => balls.filter((ball) => ball.runsOffBat === runs).length;
  moments.push({ fact: `The innings had ${plural(count(4), "four")} and ${plural(count(6), "six", "sixes")}.` });

  return {
    title: `${team} ${total} (${score.overs} ov)`,
    result,
    overview: `${team} made ${total} in ${whole(score.overs)} overs, a run rate of ${score.runRate}.${target === null ? "" : ` They were chasing ${target}.`}`,
    moments,
  };
}

/** The summary without any AI. */
export function plainStory({ overview, moments }: InningsFacts): Story {
  return { text: overview, highlights: moments.slice(0, 3).map((moment) => moment.fact) };
}

// Claims our facts never make, so a sentence with one made it up. Winning is
// here because we add the result ourselves.
const NOT_KNOWN =
  /\b(won|wins?|winning|winners?|victory|victorious|beat|beaten|defeat(ed)?|triumph(ed)?|lost (by|the)|hat-?trick|maidens?|partnerships?|records?|debut|captain|career|season)\b/i;

const numbersIn = (text: string) => [...(text.match(/\d+(\.\d+)?/g) ?? []).map(Number), ...numberWords(text)];
const mentions = (text: string, name: string) =>
  name.split(" ").some((part) => new RegExp(`\\b${part}\\b`, "i").test(text));

/** Checks one sentence against the only fact it may use. */
function fits(text: string, fact: string, limit: number, teams: string[], mustName?: string): boolean {
  if (text.length === 0 || text.length > limit || NOT_RECORDED.test(text) || NOT_KNOWN.test(text)) return false;
  const known = new Set(numbersIn(fact));
  if (numbersIn(text).some((n) => !known.has(n))) return false;
  if (mustName && !mentions(text, mustName)) return false;
  const people = [...teams, ...teams.flatMap((team) => findTeam(team).players)];
  return !people.some((name) => !fact.includes(name) && mentions(text, name));
}

export type Draft = { summary: string; highlights: { moment: number; text: string }[] };

/** Turns the AI's draft into a story, or returns null if any sentence is wrong. */
export function checkDraft(draft: Draft, facts: InningsFacts, teams: string[]): Story | null {
  const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
  const text = tidy(draft.summary);
  if (!fits(text, facts.overview, 300, teams)) return null;
  if (draft.highlights.length !== 3 || new Set(draft.highlights.map((h) => h.moment)).size !== 3) return null;

  const highlights: string[] = [];
  for (const highlight of draft.highlights) {
    const moment = facts.moments[highlight.moment];
    const line = tidy(highlight.text);
    if (!moment || !fits(line, moment.fact, 180, teams, moment.player)) return null;
    highlights.push(line);
  }
  return { text, highlights };
}
