import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Credentials } from "./useSession";

type Mode = "login" | "signup";
type Props = {
  onSubmit: (mode: Mode, credentials: Credentials) => Promise<void>;
  onClose: () => void;
};

export function AuthForm({ onSubmit, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isSignup = mode === "signup";

  useEffect(() => {
    dialog.current!.showModal();
    // Otherwise the focus lands on the close button.
    document.getElementById("login-email")?.focus();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "");
    setError("");
    setBusy(true);
    try {
      await onSubmit(mode, {
        email: value("email"),
        password: value("password"),
        ...(isSignup && { name: value("name") }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="auth-title" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="row">
          <h2 id="auth-title">{isSignup ? "Create an account" : "Log in"}</h2>
          <button type="button" className="close" aria-label="Close" onClick={() => dialog.current!.close()}>
            <span aria-hidden="true">×</span>
          </button>
        </div>

        {isSignup && (
          <label>
            Name
            <input name="name" autoComplete="name" required maxLength={60} />
          </label>
        )}
        <label>
          Email
          <input id="login-email" name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={isSignup ? "new-password" : "current-password"}
            required
            minLength={isSignup ? 8 : undefined}
            maxLength={128}
            aria-describedby={isSignup ? "password-hint" : undefined}
          />
        </label>
        {isSignup && (
          <p id="password-hint" className="hint">
            At least 8 characters
          </p>
        )}

        <p role="alert" className="error">
          {error}
        </p>

        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Please wait…" : isSignup ? "Create account" : "Log in"}
        </button>
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => {
            setMode(isSignup ? "login" : "signup");
            setError("");
          }}
        >
          {isSignup ? "Have an account? Log in" : "New here? Create an account"}
        </button>
      </form>
    </dialog>
  );
}
