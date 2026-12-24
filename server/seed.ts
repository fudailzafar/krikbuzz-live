import { eq } from "drizzle-orm";
import { hashPassword } from "./auth/password.js";
import { DEMO_MATCH_ID } from "./cricket/simulator.js";
import type { Db } from "./db/client.js";
import { matches, users } from "./db/schema.js";

type Env = Record<string, string | undefined>;

/**
 * Creates the test logins from environment variables. This is the only way to
 * become an admin. On every start the account is reset to match the variables.
 */
export async function seedUsers(db: Db, env: Env): Promise<void> {
  for (const role of ["admin", "fan"] as const) {
    const prefix = role === "admin" ? "ADMIN" : "FAN";
    const email = env[`${prefix}_EMAIL`]?.trim().toLowerCase();
    const password = env[`${prefix}_PASSWORD`];
    if (!email || !password) continue;

    const account = { passwordHash: await hashPassword(password), role };
    const updated = await db
      .update(users)
      .set(account)
      .where(eq(users.email, email))
      .returning({ id: users.id });
    if (updated.length === 0) {
      await db.insert(users).values({ email, name: role === "admin" ? "Admin" : "Test Fan", ...account });
    }
  }
}

/** Adds the starting matches. Matches that already exist are left as they are. */
export async function seedMatches(db: Db): Promise<void> {
  const fixture = (id: string, teamA: string, teamB: string, status: "live" | "upcoming") => ({
    id,
    title: `${teamA} v ${teamB}`,
    teamA,
    teamB,
    status,
  });
  await db
    .insert(matches)
    .values([
      fixture(DEMO_MATCH_ID, "Chennai Comets", "Mumbai Mariners", "live"),
      // Waits for an admin to start it with /simulate.
      fixture("exhibition", "Kolkata Kites", "Bengaluru Blazers", "upcoming"),
    ])
    .onConflictDoNothing();
}
