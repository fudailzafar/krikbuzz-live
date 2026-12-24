import { createServer } from "node:http";
import { createLlm } from "./ai/llm.js";
import { createApp } from "./app.js";
import { createModerator } from "./chat/moderation.js";
import { aiKeys, isProduction, jwtSecret, port } from "./config.js";
import { createSimulator } from "./cricket/simulator.js";
import { openDatabase } from "./db/client.js";
import { getLeaderboard } from "./predictions/store.js";
import { createHub } from "./realtime/hub.js";
import { seedMatches, seedUsers } from "./seed.js";

const { db, close } = await openDatabase(process.env.DATABASE_URL, isProduction);
await seedUsers(db, process.env);
await seedMatches(db);

const hub = createHub({ db });
const simulator = createSimulator({
  db,
  onBall: hub.broadcastBall,
  // Read once and sent to everyone, instead of every fan asking for it.
  onStandings: (matchId) => {
    getLeaderboard(db, matchId)
      .then((leaderboard) => hub.publish(matchId, { type: "leaderboard", leaderboard }))
      .catch((err) => console.error("Could not send the leaderboard:", err));
  },
});

const llm = createLlm(aiKeys);
if (!llm) console.warn("No AI key is set. Chat is checked by the word list only.");
const app = createApp({
  db,
  jwtSecret,
  simulator,
  moderate: createModerator(llm),
  publish: hub.publish,
});

// The API and the WebSocket hub share one server and one port.
const server = createServer(app);
server.on("upgrade", hub.handleUpgrade);
server.listen(port, () => console.log(`Krikbuzz Live is listening on port ${port}`));
await simulator.resume();

async function shutdown() {
  // Don't let a stuck connection block a redeploy.
  setTimeout(() => process.exit(1), 10_000).unref();
  await simulator.stop();
  // Fans reconnect to the new server and catch up from their last ball.
  hub.close();
  server.close(() => {
    close().finally(() => process.exit(0));
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
