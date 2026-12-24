import { useId } from "react";
import type { InningsSummary } from "../../server/summary/summarizer";
import type { Summaries } from "./useMatch";

/** This match's summaries, or the last match's until the first innings ends. */
export function summariesToShow(all: readonly InningsSummary[], round: number) {
  const current = all.filter((summary) => summary.round === round);
  if (current.length > 0) return { heading: "Innings summary", shown: current };
  return { heading: "Last match", shown: all.filter((summary) => summary.round === round - 1) };
}

export function SummaryPanel({ summaries, round }: { summaries: Summaries; round: number }) {
  const titleId = useId();
  const { heading, shown } = summariesToShow(summaries.list, round);
  return (
    <section className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>{heading}</h2>
      {summaries.status === "loading" && <p role="status">Loading the summary…</p>}
      {summaries.status === "error" && (
        <div role="alert">
          <p>Couldn't load the summary.</p>
          <button type="button" onClick={summaries.retry}>
            Try again
          </button>
        </div>
      )}
      {summaries.status === "ready" && shown.length === 0 && (
        <p className="muted">A summary with 3 highlights appears here when an innings ends.</p>
      )}
      {shown.map((summary) => (
        <article key={summary.innings} className="summary">
          <h3>{summary.title}</h3>
          <p>{summary.text}</p>
          <ul>
            {summary.highlights.map((highlight) => (
              <li key={highlight}>{highlight}</li>
            ))}
          </ul>
          <p className="muted small">
            {summary.byAi ? "Written by AI from the ball data" : "Taken straight from the ball data"}
          </p>
        </article>
      ))}
    </section>
  );
}
