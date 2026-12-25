import type { Query } from "./query.js";

const blank: Query = {
  kind: "cannot", metric: null, batter: null, bowler: null, battingTeam: null, bowlingTeam: null,
  fromOver: null, toOver: null, lastOvers: null, rankBy: null, order: null, reason: null,
};

// Each pattern must fit the whole question, so "top scorer in the IPL" is not caught by it.
const COMMON: [RegExp, Partial<Query>][] = [
  [/^(who|whos|who is|who was) (is |are )?(the )?(top|highest|leading) (run )?scorer$|^(top|highest|leading) (run )?scorer$|^who (has )?(scored|made|has) (the )?most runs$/, { kind: "rank", metric: "runs", rankBy: "batter", order: "most" }],
  [/^who (has |took |has taken )?(the )?most wickets$|^(who is |whos )?(the )?(top|leading) wicket taker$/, { kind: "rank", metric: "wickets", rankBy: "bowler", order: "most" }],
  [/^(what is |whats )?(the )?(current |live )?score( now| right now)?$/, { kind: "score" }],
  [/^(what is |whats )?(the )?(target|required run rate|required rate)$|^how many runs (are |do they )?(needed|need)$/, { kind: "chase" }],
  [/^who (won|has won)( the match)?$|^(what is |whats )?(the )?result$/, { kind: "result" }],
  [/^who is (batting|bowling)( now| right now)?$/, { kind: "now" }],
  [/^(who got out last|(what was |who was )?(the )?last wicket)$/, { kind: "last_wicket" }],
  ...(["sixes", "fours", "wickets", "extras", "wides"] as const).map((metric): [RegExp, Partial<Query>] => [
    new RegExp(`^how many ${metric}( so far| in (the|this) match| have been hit| have fallen)*$`),
    { kind: "total", metric },
  ]),
];

/** Reads the commonest questions without the AI. Null means it isn't one of them. */
export function simpleQuery(question: string): Query | null {
  const plain = question.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z]+/g, " ").trim();
  const found = COMMON.find(([pattern]) => pattern.test(plain));
  return found ? { ...blank, ...found[1] } : null;
}
