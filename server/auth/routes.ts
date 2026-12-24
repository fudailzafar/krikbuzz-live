import { eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { hasBlockedWord } from "../chat/blockedWords.js";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { HttpError } from "../errors.js";
import { createLoginLimiter } from "./loginLimiter.js";
import { requireAuth, type PublicUser } from "./middleware.js";
import { hashPassword, verifyPassword } from "./password.js";
import type { Tokens } from "./token.js";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email").max(254));

const signupBody = z.object({
  email,
  password: z
    .string()
    .min(8, "Use at least 8 characters for the password")
    .max(128, "Use at most 128 characters for the password"),
  name: z
    .string()
    .trim()
    .min(1, "Enter your name")
    .max(60, "Use at most 60 characters for the name")
    .regex(/^\P{Cc}*$/u, "The name has characters that aren't allowed")
    // Names appear in the chat and on the leaderboard.
    .refine((name) => !hasBlockedWord(name), "Choose a different name"),
});

const loginBody = z.object({ email, password: z.string().min(1).max(128) });

// Picks the safe fields, so the password hash can never be sent by mistake.
const toPublic = ({ id, email, name, role }: PublicUser): PublicUser => ({ id, email, name, role });

export function authRoutes(db: Db, tokens: Tokens): Router {
  const router = Router();
  const limiter = createLoginLimiter();
  // Checked when the email is unknown, so both failures take the same time.
  const dummyHash = hashPassword("no account has this password");

  router.post("/signup", async (req, res) => {
    // Any "role" in the body is ignored: signup always creates a fan.
    const { email, password, name } = signupBody.parse(req.body);
    const [user] = await db
      .insert(users)
      .values({ email, name, passwordHash: await hashPassword(password) })
      .onConflictDoNothing()
      .returning();
    if (!user) throw new HttpError(409, "An account with this email already exists");
    res.status(201).json({ token: await tokens.sign(user.id), user: toPublic(user) });
  });

  router.post("/login", async (req, res) => {
    const { email, password } = loginBody.parse(req.body);
    const attemptKey = `${req.ip} ${email}`;
    if (limiter.isBlocked(attemptKey)) {
      throw new HttpError(429, "Too many attempts. Try again in 15 minutes");
    }

    const [user] = await db.select().from(users).where(eq(users.email, email));
    const matches = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
    if (!user || !matches) {
      limiter.recordFailure(attemptKey);
      throw new HttpError(401, "Wrong email or password");
    }

    limiter.clear(attemptKey);
    res.json({ token: await tokens.sign(user.id), user: toPublic(user) });
  });

  router.get("/me", requireAuth(db, tokens), (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
