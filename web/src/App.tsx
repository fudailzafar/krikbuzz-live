import { AuthForm } from "./AuthForm";
import { useSession } from "./useSession";

export function App() {
  const { status, user, restore, signIn, signOut } = useSession();

  return (
    <>
      <header>
        <h1>Krikbuzz Live</h1>
        {user && (
          <div className="account">
            <span>
              {user.name}
              {user.role === "admin" && " (admin)"}
            </span>
            <button type="button" onClick={signOut}>
              Log out
            </button>
          </div>
        )}
      </header>
      <main>
        {status === "loading" && <p role="status">Loading…</p>}
        {status === "error" && (
          <div role="alert">
            <p>Can't reach the server. You're still logged in.</p>
            <button type="button" onClick={restore}>
              Try again
            </button>
          </div>
        )}
        {status === "signedOut" && <AuthForm onSubmit={signIn} />}
        {status === "signedIn" && <p>You're logged in. The live scoreboard is coming next.</p>}
      </main>
    </>
  );
}
