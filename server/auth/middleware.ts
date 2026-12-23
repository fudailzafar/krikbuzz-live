import { eq } from "drizzle-orm";
import type { RequestHandler } from "express";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { HttpError } from "../errors.js";
import type { Tokens } from "./token.js";

export type PublicUser = { id: string; email: string; name: string; role: "fan" | "admin" };

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

/** Requires a valid Bearer token and puts the signed-in user on req.user. */
export function requireAuth(db: Db, tokens: Tokens): RequestHandler {
  return async (req, _res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const userId = token ? await tokens.verify(token) : null;
    if (!userId) throw new HttpError(401, "Log in to continue");

    // The role is read from the database on every request, so removing an
    // admin takes effect at once instead of when their token expires.
    const [user] = await db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw new HttpError(401, "Log in to continue");

    req.user = user;
    next();
  };
}

/** Use after requireAuth. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== "admin") throw new HttpError(403, "Admins only");
  next();
};
