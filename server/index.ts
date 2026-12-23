import { createServer } from "node:http";
import { createApp } from "./app.js";
import { openDatabase } from "./db/client.js";

const port = Number(process.env.PORT) || 3000;
const { db, close } = await openDatabase(process.env.DATABASE_URL);

// A plain HTTP server, so the WebSocket hub can share the same port.
const server = createServer(createApp(db));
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
