import { useId, useState } from "react";
import { plural } from "../../server/cricket/ballText";
import { OVERS_PER_INNINGS, type Delivery } from "../../server/cricket/score";
import type { TeamInnings } from "./Board";

export type OverTotal = { runs: number; wickets: number };

/** Runs and wickets in each over bowled so far. The first over is at index 0. */
export function overTotals(balls: readonly Delivery[], innings: number): OverTotal[] {
  const overs: OverTotal[] = [];
  for (const ball of balls) {
    if (ball.innings !== innings) continue;
    const total = (overs[ball.over] ??= { runs: 0, wickets: 0 });
    total.runs += ball.runsOffBat + ball.extras;
    if (ball.wicketKind) total.wickets += 1;
  }
  return overs;
}

type Props = { balls: Delivery[]; current: TeamInnings; previous?: TeamInnings };

/** Runs in each over: the chart cricket fans call a Manhattan. */
export function OversChart({ balls, current, previous }: Props) {
  const titleId = useId();
  const [picked, setPicked] = useState<number | null>(null);
  const now = overTotals(balls, previous ? 2 : 1);
  const before = previous ? overTotals(balls, 1) : [];
  // At least 12, so a quiet start doesn't look like a big over.
  const top = Math.max(12, ...[...now, ...before].map((over) => over.runs));
  const height = (runs: number) => `${(runs / top) * 100}%`;
  // A new innings can start while an over from the last one is picked.
  const shown = picked !== null && (now[picked] || before[picked]) ? picked : now.length - 1;

  return (
    <section className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>Runs in each over</h2>
      <p className="chart-detail" aria-hidden="true">
        <strong>Over {shown + 1}</strong> {now[shown] ? describe(now[shown]) : "not bowled yet"}
        {previous && before[shown] && (
          <span className="muted">
            {previous.team} made {before[shown].runs}
          </span>
        )}
      </p>
      <div className="chart" aria-hidden="true" onPointerLeave={() => setPicked(null)}>
        {Array.from({ length: OVERS_PER_INNINGS }, (_, i) => (
          <div
            key={i}
            className={i === shown ? "column picked" : "column"}
            onPointerEnter={() => setPicked(i)}
            onPointerDown={() => setPicked(i)}
          >
            <div className="plot">
              {now[i] && (
                <div className="bar" style={{ height: height(now[i].runs) }}>
                  {now[i].wickets > 0 && <span className="wickets">{now[i].wickets}</span>}
                </div>
              )}
              {before[i] && <div className="tick" style={{ bottom: height(before[i].runs) }} />}
            </div>
            <span className="axis">{(i + 1) % 5 === 0 || i === 0 ? i + 1 : ""}</span>
          </div>
        ))}
      </div>
      <ul className="legend" aria-hidden="true">
        <li className="key-bar">{current.team}</li>
        {previous && <li className="key-tick">{previous.team}</li>}
        <li className="key-wicket">Wickets</li>
      </ul>
      <table className="visually-hidden">
        <caption>{current.team}, runs in each over</caption>
        <thead>
          <tr>
            <th scope="col">Over</th>
            <th scope="col">Runs</th>
            <th scope="col">Wickets</th>
          </tr>
        </thead>
        <tbody>
          {now.map((over, i) => (
            <tr key={i}>
              <th scope="row">{i + 1}</th>
              <td>{over.runs}</td>
              <td>{over.wickets}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export const describe = ({ runs, wickets }: OverTotal) =>
  plural(runs, "run") + (wickets > 0 ? `, ${plural(wickets, "wicket")}` : "");
