import { createServer } from "node:http";
import { createApp } from "./app.js";
import { isProduction, jwtSecret, port } from "./config.js";
import { createSimulator } from "./cricket/simulator.js";
import { openDatabase } from "./db/client.js";
import { seedMatches, seedUsers } from "./seed.js";

const { db, close } = await openDatabase(process.env.DATABASE_URL, isProduction);
await seedUsers(db, process.env);
await seedMatches(db);

const simulator = createSimulator({ db });

// A plain HTTP server, so the WebSocket hub can share the same port.
const server = createServer(createApp({ db, jwtSecret, simulator }));
server.listen(port, () => console.log(`Krikbuzz Live is listening on port ${port}`));
await simulator.resume();

function shutdown() {
  server.close(() => {
    simulator
      .stop()
      .then(close)
      .finally(() => process.exit(0));
  });
  // Don't let a stuck connection block a redeploy.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
