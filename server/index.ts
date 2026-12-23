import { createServer } from "node:http";
import { createApp } from "./app.js";
import { isProduction, jwtSecret, port } from "./config.js";
import { openDatabase } from "./db/client.js";
import { seedUsers } from "./seed.js";

const { db, close } = await openDatabase(process.env.DATABASE_URL, isProduction);
await seedUsers(db, process.env);

// A plain HTTP server, so the WebSocket hub can share the same port.
const server = createServer(createApp({ db, jwtSecret }));
server.listen(port, () => console.log(`Krikbuzz Live is listening on port ${port}`));

function shutdown() {
  server.close(() => {
    close().finally(() => process.exit(0));
  });
  // Don't let a stuck connection block a redeploy.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
