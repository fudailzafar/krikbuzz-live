import { useId, useState, type FormEvent } from "react";
import { api, ApiError, type User } from "./api";

const EXAMPLES = ["Who has scored the most runs?", "How many sixes so far?", "How did the last wicket fall?"];

type Props = { matchId: string; user: User | null; onLogIn: () => void };

export function AskPanel({ matchId, user, onLogIn }: Props) {
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<{ question: string; answer: string } | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const titleId = useId();

  async function ask(text: string) {
    if (asking || !text.trim()) return;
    setAsking(true);
    setError("");
    setReply(null);
    try {
      const { answer } = await api<{ answer: string }>(`/matches/${encodeURIComponent(matchId)}/ask`, {
        question: text,
      });
      setReply({ question: text, answer });
      setQuestion("");
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Your login has expired. Log out, then log in again."
          : (err as Error).message,
      );
    } finally {
      setAsking(false);
    }
  }

  return (
    <section id="ask" tabIndex={-1} className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>Ask the match</h2>
      {!user && (
        <>
          <p>Ask the AI about any score, player or over. Every number comes from the match data.</p>
          <button type="button" className="primary" onClick={onLogIn}>
            Log in to ask
          </button>
          <Examples onPick={onLogIn} />
        </>
      )}
      {user && (
        <>
          <form
            className="inline-form"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <input
              aria-label="Your question"
              placeholder="Ask about a score, player or over"
              autoComplete="off"
              enterKeyHint="send"
              maxLength={300}
              value={question}
              readOnly={asking}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button type="submit" className="primary" aria-disabled={asking}>
              Ask
            </button>
          </form>
          <Examples disabled={asking} onPick={(example) => void ask(example)} />
        </>
      )}
      <div role="status">
        {asking && <p className="muted">Checking the match data…</p>}
        {reply && (
          <>
            <p className="muted">{reply.question}</p>
            <p className="answer">{reply.answer}</p>
          </>
        )}
      </div>
      <p role="alert" className="error">
        {error}
      </p>
    </section>
  );
}

function Examples({ disabled = false, onPick }: { disabled?: boolean; onPick: (example: string) => void }) {
  return (
    <div className="examples" role="group" aria-label="Example questions">
      {EXAMPLES.map((example) => (
        <button key={example} type="button" aria-disabled={disabled} onClick={() => onPick(example)}>
          {example}
        </button>
      ))}
    </div>
  );
}
