import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { matches } from "../db/schema.js";
import { HttpError } from "../errors.js";

export async function findMatch(db: Db, id: string) {
  const [match] = await db.select().from(matches).where(eq(matches.id, id));
  if (!match) throw new HttpError(404, "Match not found");
  return match;
}
