import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { MAX_MESSAGE_LENGTH, type ChatMessage } from "../../server/chat/message";
import { api, ApiError, type User } from "./api";
import type { Chat } from "./useMatch";

const NEAR_BOTTOM_PX = 60;
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

type Props = { matchId: string; chat: Chat; user: User | null; onLogIn: () => void };

export function ChatPanel({ matchId, chat, user, onLogIn }: Props) {
  const titleId = useId();
  return (
    <section id="chat" tabIndex={-1} className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>Fan chat</h2>
      {chat.status === "loading" && <p role="status">Loading the chat…</p>}
      {chat.status === "error" && (
        <div role="alert">
          <p>Couldn't load the chat.</p>
          <button type="button" onClick={chat.retry}>
            Try again
          </button>
        </div>
      )}
      {chat.status === "ready" && <Messages messages={chat.messages} user={user} titleId={titleId} />}
      {user ? (
        <ChatForm matchId={matchId} onSent={chat.add} />
      ) : (
        <button type="button" className="primary" onClick={onLogIn}>
          Log in to chat
        </button>
      )}
    </section>
  );
}

function Messages({ messages, user, titleId }: { messages: ChatMessage[]; user: User | null; titleId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const last = messages.at(-1);
  const isMine = last !== undefined && last.userId === user?.id;

  // Follow new messages, unless the fan has scrolled up to read older ones.
  useLayoutEffect(() => {
    if (box.current && (atBottom.current || isMine)) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.id, isMine]);

  // On phones the chat has no size until its tab opens, so scroll down then too.
  useEffect(() => {
    const el = box.current!;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={box}
      className="messages"
      role="log"
      aria-labelledby={titleId}
      tabIndex={0}
      onScroll={({ currentTarget: el }) => {
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
      }}
    >
      {messages.length === 0 && <p className="muted">No messages yet. Say hello!</p>}
      {messages.map((message) => (
        <div key={message.id} className="message">
          <p className="muted small">
            <strong className={message.userId === user?.id ? "me" : undefined}>
              {message.name}
              {message.userId === user?.id && " (you)"}
            </strong>{" "}
            <time dateTime={message.createdAt}>{time.format(new Date(message.createdAt))}</time>
          </p>
          <p dir="auto">{message.text}</p>
        </div>
      ))}
    </div>
  );
}

function ChatForm({ matchId, onSent }: { matchId: string; onSent: (message: ChatMessage) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const errorId = useId();

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending || !text.trim()) return;
    setSending(true);
    setError("");
    try {
      const { message } = await api<{ message: ChatMessage }>(
        `/matches/${encodeURIComponent(matchId)}/chat`,
        { text },
      );
      onSent(message);
      setText("");
    } catch (err) {
      // The text stays in the box so the fan can change it or send it again.
      setError(
        err instanceof ApiError && err.status === 401
          ? "Your login has expired. Log out, then log in again."
          : (err as Error).message,
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={send}>
      {/* Above the box, as a phone's keyboard covers what is below it. */}
      <p id={errorId} role="alert" className="error">
        {error}
      </p>
      <div className="inline-form">
        <input
          aria-label="Message"
          aria-describedby={errorId}
          placeholder="Message other fans"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={MAX_MESSAGE_LENGTH}
          value={text}
          // Not disabled while sending, which would close a phone's keyboard.
          readOnly={sending}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="primary" aria-disabled={sending}>
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </form>
  );
}
