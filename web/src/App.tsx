import { useEffect, useRef, useState } from "react";
import { AuthForm } from "./AuthForm";
import { MatchCentre } from "./MatchCentre";
import { useSession } from "./useSession";

// /?match=exhibition shows the match an admin can start.
const matchId = new URLSearchParams(location.search).get("match") ?? "demo";

export function App() {
  const { status, user, restore, signIn, signOut } = useSession();
  const [showLogin, setShowLogin] = useState(false);
  // The section the fan was in when they chose to log in.
  const returnTo = useRef("score");

  // The login form has just gone, so put the fan back where they were.
  const userId = user?.id;
  const loggedInHere = useRef(false);
  useEffect(() => {
    if (!userId || !loggedInHere.current) return;
    loggedInHere.current = false;
    const section = document.getElementById(returnTo.current);
    section?.focus({ preventScroll: true });
    section?.scrollIntoView();
  }, [userId, showLogin]);

  return (
    <>
      <header>
        <div>
          <h1>
            <img src="/favicon.svg" alt="" width="28" height="28" />
            Krikbuzz Live
          </h1>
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
            <button
              type="button"
              onClick={() => {
                returnTo.current = "score";
                setShowLogin(true);
              }}
            >
              Log in
            </button>
          )}
          {status === "error" && (
            <button type="button" onClick={restore}>
              Can't load your account. Try again
            </button>
          )}
        </div>
      </header>
      <main>
        {status === "signedOut" && showLogin && (
          <AuthForm
            onClose={() => setShowLogin(false)}
            onSubmit={async (mode, credentials) => {
              await signIn(mode, credentials);
              loggedInHere.current = true;
              setShowLogin(false);
            }}
          />
        )}
        <MatchCentre
          matchId={matchId}
          user={user}
          onLogIn={(section) => {
            returnTo.current = section;
            setShowLogin(true);
          }}
        />
      </main>
    </>
  );
}
