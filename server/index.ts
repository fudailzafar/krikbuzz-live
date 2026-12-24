import { createServer } from "node:http";
import { createApp } from "./app.js";
import { isProduction, jwtSecret, port } from "./config.js";
import { createSimulator } from "./cricket/simulator.js";
import { openDatabase } from "./db/client.js";
import { createHub } from "./realtime/hub.js";
import { seedMatches, seedUsers } from "./seed.js";

const { db, close } = await openDatabase(process.env.DATABASE_URL, isProduction);
await seedUsers(db, process.env);
await seedMatches(db);

const hub = createHub({ db });
const simulator = createSimulator({ db, onBall: hub.broadcastBall });

// The API and the WebSocket hub share one server and one port.
const server = createServer(createApp({ db, jwtSecret, simulator }));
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
