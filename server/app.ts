import { existsSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import express, { type Express } from "express";
import { requireAuth } from "./auth/middleware.js";
import { authRoutes } from "./auth/routes.js";
import { createTokens } from "./auth/token.js";
import { createModerator, type Moderator } from "./chat/moderation.js";
import { chatRoutes } from "./chat/routes.js";
import type { Simulator } from "./cricket/simulator.js";
import type { Db } from "./db/client.js";
import { handleErrors, HttpError } from "./errors.js";
import { matchRoutes } from "./matches/routes.js";
import { predictionRoutes } from "./predictions/routes.js";
import type { Hub } from "./realtime/hub.js";

type AppOptions = {
  db: Db;
  jwtSecret: string;
  simulator: Pick<Simulator, "start">;
  /** Checks chat messages. Word list only unless an AI moderator is given. */
  moderate?: Moderator;
  /** Sends a message to everyone watching a match. */
  publish?: Hub["publish"];
  webDir?: string;
};

export function createApp({
  db,
  jwtSecret,
  simulator,
  moderate = createModerator(),
  publish = () => {},
  webDir = path.resolve("dist/web"),
}: AppOptions): Express {
  const tokens = createTokens(jwtSecret);
  const signedIn = requireAuth(db, tokens);
  const app = express();
  app.disable("x-powered-by");
  // The host puts one proxy in front of us. This makes req.ip the visitor's address.
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ status: "ok" });
    } catch (err) {
      console.error("Health check failed:", err);
      res.status(503).json({ status: "error" });
    }
  });

  app.use("/api/auth", authRoutes(db, tokens));
  app.use("/api/matches", matchRoutes({ db, signedIn, simulator }));
  app.use("/api/matches", predictionRoutes({ db, signedIn }));
  app.use("/api/matches", chatRoutes({ db, signedIn, moderate, publish }));

  app.use("/api", () => {
    throw new HttpError(404, "Not found");
  });

  // In production this server also serves the built web app.
  if (existsSync(webDir)) {
    app.use(express.static(webDir));
    app.get("/{*path}", (_req, res) => res.sendFile(path.join(webDir, "index.html")));
  }

  app.use(handleErrors);
  return app;
}
