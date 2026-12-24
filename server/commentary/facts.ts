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
  eighty: 80, ninety: 90, hundred: 100, century: 100,
};

/** The numbers written as words in a text. */
export const numberWords = (text: string): number[] =>
  Object.entries(NUMBER_WORDS)
    .filter(([word]) => new RegExp(`\\b${word}\\b`, "i").test(text))
    .map(([, n]) => n);

// Things our data doesn't record, so a line that mentions one made it up.
export const NOT_RECORDED =
  /\b(drives?|driven|drove|pull(s|ed)?|hook(s|ed)?|sweeps?|swept|cuts?|flick(s|ed)?|loft(s|ed)?|edge[sd]?|glance[sd]?|yorkers?|bouncers?|googly|full toss|covers?|mid-?(on|off|wicket)|long-?(on|off)|slips?|point|third man|(fine|square) leg|straight|keeper|stumps?|spin(s|ner)?|pace|swing(s|ing)?|crowd|stands|fielders?)\b/i;

/** Checks a line against the ball. A wrong line is thrown away, never shown. */
export function isAccurate(line: string, ball: Delivery, facts: BallFacts, teams: string[]): boolean {
  if (line.length === 0 || line.length > 160 || NOT_RECORDED.test(line)) return false;

  const { id, ...told } = facts;
  const known = new Set(JSON.stringify(told).match(/\d+/g)?.map(Number));
  known.add(ball.runsOffBat).add(ball.extras).add(ball.runsOffBat + ball.extras);
  const said = [...(line.match(/\d+/g) ?? []).map(Number), ...numberWords(line)];
  if (said.some((n) => !known.has(n))) return false;

  // A 6 can also come from the score, so big moments are checked against the ball itself.
  const total = ball.runsOffBat + ball.extras;
  if (/\b(six|sixer|maximum)\b/i.test(line) && ball.runsOffBat !== 6) return false;
  if (/\bfour\b/i.test(line) && ball.runsOffBat !== 4 && total !== 4) return false;
  if (/\bboundary\b/i.test(line) && total < 4) return false;
  if (/\b(out|wicket|departs|dismissed)\b/i.test(line) && !ball.wicketKind) return false;

  const involved = [ball.striker, ball.bowler, ball.playerOut];
  return !teams
    .flatMap((team) => findTeam(team).players)
    .filter((player) => !involved.includes(player))
    .some((player) => player.split(" ").some((name) => new RegExp(`\\b${name}\\b`).test(line)));
}
