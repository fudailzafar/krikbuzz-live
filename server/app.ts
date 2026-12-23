import { existsSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import express, { type ErrorRequestHandler, type Express } from "express";
import type { Db } from "./db/client.js";

export function createApp(db: Db, webDir = path.resolve("dist/web")): Express {
  const app = express();
  app.disable("x-powered-by");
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

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // In production this server also serves the built web app.
  if (existsSync(webDir)) {
    app.use(express.static(webDir));
    app.get("/{*path}", (_req, res) => res.sendFile(path.join(webDir, "index.html")));
  }

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    // Express marks bad input, such as broken JSON, with a 4xx status.
    const status = typeof err?.status === "number" && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "Something went wrong" : "Invalid request" });
  };
  app.use(onError);

  return app;
}
