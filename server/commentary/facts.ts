import { ballOutcome } from "../cricket/ballText.js";
import { scoreInnings, type Delivery } from "../cricket/score.js";
import { findTeam } from "../cricket/teams.js";

/** Everything the AI is told about a ball. It may not say anything else. */
export type BallFacts = ReturnType<typeof describeBall>;

/** innings: every ball of the innings up to and including this one. */
export function describeBall(id: number, innings: readonly Delivery[]) {
  const ball = innings.at(-1)!;
  const score = scoreInnings(innings);
  const batter = score.batting.find((row) => row.name === ball.striker)!;
  return {
    id,
    over: `${ball.over}.${ball.ballInOver}`,
    bowler: ball.bowler,
    batter: ball.striker,
    result: ballOutcome(ball),
    score: `${score.runs}/${score.wickets}`,
    batterScore: `${batter.runs} off ${batter.balls}`,
  };
}

// "one" is left out: it is usually not a number, as in "that one".
const NUMBER_WORDS: Record<string, number> = {
  zero: 0, duck: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90, hundred: 100, century: 100, "half[- ]century": 50,
};

/** The numbers written as words in a text. */
export const numberWords = (text: string): number[] =>
  Object.entries(NUMBER_WORDS)
    // The "century" in "half-century" is not a hundred.
    .filter(([word]) => new RegExp(`(?<!half[- ])\\b${word}\\b`, "i").test(text))
    .map(([, n]) => n);

// Things our data doesn't record, so a line that mentions one made it up.
export const NOT_RECORDED =
  /\b(drives?|driven|drove|pull(s|ed)?|hook(s|ed)?|sweeps?|swept|cuts?|flick(s|ed)?|loft(s|ed)?|edge[sd]?|glance[sd]?|yorkers?|bouncers?|googly|full toss|covers?|mid-?(on|off|wicket)|long-?(on|off)|slips?|point|third man|(fine|square) leg|straight|keeper|stumps?|spin(s|ner)?|pace|swing(s|ing)?|crowd|stands|fielders?)\b/i;

// Everyday phrases that hold a word we reject. They are taken out before checking.
const HARMLESS =
  /\b(straight (away|back)|(at|by) this point|(picks?|picked|picking) up the pace|sets? the pace|stands (at|on|tall|firm)|(blocks?|keeps?|shuts?|digs?|closes?) (it |him |that |one )?out)\b/gi;

/** Takes out harmless phrases, so only real claims are left to check. */
const withoutHarmless = (text: string): string => text.replace(HARMLESS, " ");

const WICKET_WORDS: Record<string, RegExp> = {
  bowled: /\bbowled\b/i,
  caught: /\bcaught\b/i,
  lbw: /\blbw\b/i,
  run_out: /\brun[- ]out\b/i,
};

/** Words that say what happened, each with whether it is true of this ball. */
function hasFalseClaim(line: string, ball: Delivery, facts: BallFacts): boolean {
  const { runsOffBat, extras, extraType, wicketKind } = ball;
  const total = runsOffBat + extras;
  const batterRuns = Number.parseInt(facts.batterScore, 10);
  const justReached = (runs: number) => batterRuns >= runs && batterRuns - runsOffBat < runs;
  const claims: [RegExp, boolean][] = [
    [/\bdot\b/i, total === 0],
    [/\bno runs?\b/i, runsOffBat === 0],
    [/(?<!\b(not a|every) )\bsingles?\b/i, total === 1],
    [/\b(couple|brace)\b/i, total === 2],
    [/\bwides?\b/i, extraType === "wide"],
    [/\b(no[- ]balls?|free hit)\b/i, extraType === "no_ball"],
    [/\bbyes?\b/i, extraType === "bye" || extraType === "leg_bye"],
    [/\bleg[- ]byes?\b/i, extraType === "leg_bye"],
    [/\bout of (here|the park)\b/i, runsOffBat === 6],
    [/\b(caught|lbw|run[- ]out|stumped|clean bowled|bowled him)\b/i, wicketKind !== null],
    [/\bhalf[- ]century\b/i, justReached(50)],
    [/(?<!half[- ])\bcentury\b/i, justReached(100)],
    // These need earlier balls, which the AI is not given.
    [/\b(maidens?|hat-?tricks?|partnerships?)\b/i, false],
  ];
  if (claims.some(([words, isTrue]) => words.test(line) && !isTrue)) return true;

  const kinds = Object.keys(WICKET_WORDS).filter((kind) => WICKET_WORDS[kind]!.test(line));
  if (wicketKind && kinds.length > 0 && !kinds.includes(wicketKind)) return true;

  // "45/2" must be the score, and "18 off 10" the batter's.
  const pairs = (pattern: RegExp) => [...line.matchAll(pattern)].map(([, a, b]) => `${a} ${b}`);
  return (
    pairs(/(\d+)\/(\d+)/g).some((pair) => pair !== facts.score.replace("/", " ")) ||
    pairs(/(\d+) off (?:just |only )?(\d+)/g).some((pair) => pair !== facts.batterScore.replace(" off", ""))
  );
}

/** Checks a line against the ball. A wrong line is thrown away, never shown. */
export function isAccurate(text: string, ball: Delivery, facts: BallFacts, teams: string[]): boolean {
  const line = withoutHarmless(text);
  if (text.length === 0 || text.length > 160 || NOT_RECORDED.test(line)) return false;
  if (hasFalseClaim(line, ball, facts)) return false;

  const { id, ...told } = facts;
  const known = new Set(JSON.stringify(told).match(/\d+/g)?.map(Number));
  known.add(ball.runsOffBat).add(ball.extras).add(ball.runsOffBat + ball.extras);
  // A batter who has just passed 50 or 100 has "reached fifty", even on 51.
  const batterRuns = Number.parseInt(facts.batterScore, 10);
  for (const mark of [50, 100]) {
    if (batterRuns >= mark && batterRuns - ball.runsOffBat < mark) known.add(mark);
  }
  const said = [...(line.match(/\d+/g) ?? []).map(Number), ...numberWords(line)];
  if (said.some((n) => !known.has(n))) return false;

  // A 6 can also come from the score, so big moments are checked against the ball itself.
  const total = ball.runsOffBat + ball.extras;
  if (/\b(six|sixer|maximum)\b/i.test(line) && ball.runsOffBat !== 6) return false;
  if (/\bfour\b/i.test(line) && ball.runsOffBat !== 4 && total !== 4) return false;
  if (/\bboundary\b/i.test(line) && total < 4) return false;
  if (/\b(out(?! of (here|the park))|wicket|departs|dismissed)\b/i.test(line) && !ball.wicketKind) return false;

  const involved = [ball.striker, ball.bowler, ball.playerOut];
  return !teams
    .flatMap((team) => findTeam(team).players)
    .filter((player) => !involved.includes(player))
    .some((player) => player.split(" ").some((name) => new RegExp(`\\b${name}\\b`).test(line)));
}
