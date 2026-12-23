import { useCallback, useEffect, useState } from "react";
import { api, ApiError, clearToken, getToken, saveToken, type User } from "./api";

export type Credentials = { email: string; password: string; name?: string };
type Session =
  | { status: "loading" | "error" | "signedOut"; user: null }
  | { status: "signedIn"; user: User };

const SIGNED_OUT: Session = { status: "signedOut", user: null };

export function useSession() {
  const [session, setSession] = useState<Session>(() =>
    getToken() ? { status: "loading", user: null } : SIGNED_OUT,
  );

  const restore = useCallback(async () => {
    if (!getToken()) return;
    setSession({ status: "loading", user: null });
    try {
      const { user } = await api<{ user: User }>("/auth/me");
      setSession({ status: "signedIn", user });
    } catch (err) {
      // Only a rejected token signs you out. Losing network must not.
      if (err instanceof ApiError && err.status === 401) {
        clearToken();
        setSession(SIGNED_OUT);
      } else {
        setSession({ status: "error", user: null });
      }
    }
  }, []);

  useEffect(() => void restore(), [restore]);

  const signIn = async (mode: "login" | "signup", credentials: Credentials) => {
    const { token, user } = await api<{ token: string; user: User }>(`/auth/${mode}`, credentials);
    saveToken(token);
    setSession({ status: "signedIn", user });
  };

  const signOut = () => {
    clearToken();
    setSession(SIGNED_OUT);
  };

  return { ...session, restore, signIn, signOut };
}
