import { mkdirSync } from "node:fs";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.js";

const MIGRATIONS = { migrationsFolder: "drizzle" };

export type Db = NodePgDatabase<typeof schema>;
export type DbHandle = { db: Db; close: () => Promise<void> };

/** Connects to Postgres and applies any migrations that have not run yet. */
export async function openPostgres(url: string): Promise<DbHandle> {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // An idle connection can drop. The pool replaces it; without this listener Node would exit.
  pool.on("error", (err) => console.error("Idle database connection failed:", err.message));
  const db = drizzle(pool, { schema });
  await migrate(db, MIGRATIONS);
  return { db, close: () => pool.end() };
}

/**
 * Postgres running inside Node, for development and tests, so neither needs a
 * database installed. Leave out dataDir to keep the data in memory.
 */
export async function openPglite(dataDir?: string): Promise<DbHandle> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
  const { migrate: migratePglite } = await import("drizzle-orm/pglite/migrator");

  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, MIGRATIONS);
  // Both drivers share the same query API, which is the only part the app uses.
  return { db: db as unknown as Db, close: () => client.close() };
}

export async function openDatabase(url: string | undefined): Promise<DbHandle> {
  if (url) return openPostgres(url);
  if (process.env.NODE_ENV === "production" || process.env.RAILWAY_ENVIRONMENT) {
    throw new Error("DATABASE_URL is required in production");
  }
  return openPglite(".data/pglite");
}
