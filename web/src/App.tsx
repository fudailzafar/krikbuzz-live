import { useEffect, useState } from "react";

type ServerState = "checking" | "online" | "offline";

const LABEL: Record<ServerState, string> = {
  checking: "Connecting to the server…",
  online: "Server is online. The live scoreboard is coming next.",
  offline: "Can't reach the server. Refresh to try again.",
};

export function App() {
  const [server, setServer] = useState<ServerState>("checking");

  useEffect(() => {
    fetch("/api/health")
      .then((res) => setServer(res.ok ? "online" : "offline"))
      .catch(() => setServer("offline"));
  }, []);

  return (
    <main>
      <h1>Krikbuzz Live</h1>
      <p role="status">{LABEL[server]}</p>
    </main>
  );
}
