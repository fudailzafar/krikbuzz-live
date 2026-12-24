import { useState } from "react";
import { AuthForm } from "./AuthForm";
import { MatchCentre } from "./MatchCentre";
import { useSession } from "./useSession";

// /?match=exhibition shows the match an admin can start.
const matchId = new URLSearchParams(location.search).get("match") ?? "demo";

export function App() {
  const { status, user, restore, signIn, signOut } = useSession();
  const [showLogin, setShowLogin] = useState(false);

  return (
    <>
      <header>
        <h1>Krikbuzz Live</h1>
        {status === "signedIn" && (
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
        {status === "signedOut" && (
          <button type="button" aria-expanded={showLogin} onClick={() => setShowLogin(!showLogin)}>
            {showLogin ? "Close" : "Log in"}
          </button>
        )}
        {status === "error" && (
          <button type="button" onClick={restore}>
            Can't load your account. Try again
          </button>
        )}
      </header>
      <main>
        {status === "signedOut" && showLogin && (
          <AuthForm
            onSubmit={async (mode, credentials) => {
              await signIn(mode, credentials);
              setShowLogin(false);
            }}
          />
        )}
        <MatchCentre
          matchId={matchId}
          user={user}
          onLogIn={() => {
            setShowLogin(true);
            scrollTo({ top: 0 });
          }}
        />
      </main>
    </>
  );
}
