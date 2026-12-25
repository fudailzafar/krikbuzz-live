import { mkdirSync } from "node:fs";
import { Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.js";

const MIGRATIONS = { migrationsFolder: "drizzle" };
// Longer than the 10 seconds after which the pool closes an unused connection,
// so only a connection stuck in the middle of a query gets this old.
const SILENT_MS = 15_000;

/** A connection that closes itself when Postgres goes silent. Otherwise the match would wait for ever. */
function openSocket(): Socket {
  const socket = new Socket();
  return socket.setTimeout(SILENT_MS, () => socket.destroy(new Error("The database stopped answering")));
}

export type Db = NodePgDatabase<typeof schema>;
export type DbHandle = { db: Db; close: () => Promise<void> };

/**
 * Connects to Postgres and applies any migrations that have not run yet. Keeps
 * trying for about a minute, because the database may be restarting too.
 */
export async function openPostgres(url: string, attempts = 30): Promise<DbHandle> {
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 10_000, stream: openSocket });
  // An idle connection can drop. The pool replaces it; without this listener Node would exit.
  pool.on("error", (err) => console.error("Idle database connection failed:", err.message));
  // The same can happen in the middle of a transaction, when the pool isn't listening.
  // The query fails with this error too, so it is reported there.
  pool.on("connect", (client) => client.on("error", () => {}));
  const db = drizzle(pool, { schema });
  for (let left = attempts - 1; ; left -= 1) {
    try {
      await migrate(db, MIGRATIONS);
      return { db, close: () => pool.end() };
    } catch (err) {
      if (left <= 0) {
        await pool.end();
        throw err;
      }
      console.error(`The database is not ready. ${left} more tries:`, (err as Error).cause ?? err);
      await sleep(2000);
    }
  }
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

export async function openDatabase(url: string | undefined, isProduction: boolean): Promise<DbHandle> {
  if (url) return openPostgres(url);
  if (isProduction) throw new Error("DATABASE_URL is required in production");
  return openPglite(".data/pglite");
}
