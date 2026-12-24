import type { AddressInfo } from "node:net";
import type { Express } from "express";

export const TEST_SECRET = "only-used-by-tests".repeat(2);

/** For tests that need the app but no cricket. */
export const idleSimulator = { start: async () => {} };

/** Starts the app on a free port and returns its address. */
export async function listen(app: Express) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
