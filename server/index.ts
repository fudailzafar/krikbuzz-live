import { createServer } from "node:http";
import { createLlm } from "./ai/llm.js";
import { createApp } from "./app.js";
import { createCommentator } from "./commentary/commentator.js";
import { aiKeys, isProduction, jwtSecret, port } from "./config.js";
import { createSimulator } from "./cricket/simulator.js";
import { openDatabase } from "./db/client.js";
import { getLeaderboard } from "./predictions/store.js";
import { createHub } from "./realtime/hub.js";
import { seedMatches, seedUsers } from "./seed.js";
import { createSummarizer } from "./summary/summarizer.js";

const { db, close } = await openDatabase(process.env.DATABASE_URL, isProduction);
await seedUsers(db, process.env);
await seedMatches(db);

const hub = createHub({ db });
const llm = createLlm(aiKeys);
if (!llm) console.warn("No AI key is set: no commentary, no Ask the match, plain innings summaries, and chat uses the word list only.");
const commentator = createCommentator({ db, llm, publish: hub.publish });
const summarizer = createSummarizer({ db, llm, publish: hub.publish });
const simulator = createSimulator({
  db,
  onBall: (ball) => {
    // Fans get the ball first. The AI text follows when it is ready.
    hub.broadcastBall(ball);
    commentator.onBall(ball);
    summarizer.onBall(ball);
  },
  // Read once and sent to everyone, instead of every fan asking for it.
  onStandings: (matchId) => {
    getLeaderboard(db, matchId)
      .then((leaderboard) => hub.publish(matchId, { type: "leaderboard", leaderboard }))
      .catch((err) => console.error("Could not send the leaderboard:", err));
  },
});

const app = createApp({
  db,
  jwtSecret,
  simulator,
  llm,
  publish: hub.publish,
});

// The API and the WebSocket hub share one server and one port.
const server = createServer(app);
server.on("upgrade", hub.handleUpgrade);
server.listen(port, () => console.log(`Krikbuzz Live is listening on port ${port}`));
// First, so it finds the balls that were missed and not the new ones.
await commentator.resume();
await summarizer.resume();
await simulator.resume();

async function shutdown() {
  // Don't let a stuck connection block a redeploy.
  setTimeout(() => process.exit(1), 10_000).unref();
  commentator.stop();
  summarizer.stop();
  await simulator.stop();
  // Fans reconnect to the new server and catch up from their last ball.
  hub.close();
  server.close(() => {
    close().finally(() => process.exit(0));
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
