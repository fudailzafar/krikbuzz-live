import { desc, eq } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { chatMessages, users } from "../db/schema.js";
import { HttpError } from "../errors.js";
import { findMatch } from "../matches/find.js";
import { createRateLimiter } from "../rateLimiter.js";
import type { Hub } from "../realtime/hub.js";
import { MAX_MESSAGE_LENGTH, type ChatMessage } from "./message.js";
import type { Moderator } from "./moderation.js";

const HISTORY_SIZE = 50;
const MAX_MESSAGES = 5;
const WINDOW_MS = 10_000;

const chatBody = z.object({
  text: z
    .string("Write a message")
    // Line breaks and other control characters become spaces.
    .transform((text) => text.replace(/\p{Cc}+/gu, " ").trim())
    .pipe(
      z
        .string()
        // Rejects invisible characters on their own, which would look like an empty message.
        .regex(/[^\s\p{Cf}]/u, "Write a message")
        .max(MAX_MESSAGE_LENGTH, `Use at most ${MAX_MESSAGE_LENGTH} characters`),
    ),
});

type Options = {
  db: Db;
  signedIn: RequestHandler;
  moderate: Moderator;
  publish: Hub["publish"];
};

export function chatRoutes({ db, signedIn, moderate, publish }: Options): Router {
  const router = Router();
  const limiter = createRateLimiter(MAX_MESSAGES, WINDOW_MS);

  router.post("/:id/chat", signedIn, async (req, res) => {
    const { text } = chatBody.parse(req.body);
    const match = await findMatch(db, String(req.params.id));
    const user = req.user!;

    // Before moderation, so blocked messages count too and nobody can flood the AI.
    const wait = limiter.take(user.id);
    if (wait > 0) {
      res.set("Retry-After", String(wait));
      throw new HttpError(429, `You're sending messages too fast. Try again in ${wait} second${wait === 1 ? "" : "s"}.`);
    }
    if (!(await moderate(text))) {
      throw new HttpError(422, "That message wasn't posted because it looks abusive. Please keep the chat friendly.");
    }

    const [saved] = await db
      .insert(chatMessages)
      .values({ matchId: match.id, userId: user.id, text })
      .returning();
    const message = toMessage(saved!, user.name);
    publish(match.id, { type: "chat", message });
    res.status(201).json({ message });
  });

  /** The latest messages, oldest first. */
  router.get("/:id/chat", async (req, res) => {
    const match = await findMatch(db, req.params.id);
    const rows = await db
      .select({ message: chatMessages, name: users.name })
      .from(chatMessages)
      .innerJoin(users, eq(users.id, chatMessages.userId))
      .where(eq(chatMessages.matchId, match.id))
      .orderBy(desc(chatMessages.id))
      .limit(HISTORY_SIZE);
    res.json({ messages: rows.reverse().map(({ message, name }) => toMessage(message, name)) });
  });

  return router;
}

const toMessage = (row: typeof chatMessages.$inferSelect, name: string): ChatMessage => ({
  id: row.id,
  matchId: row.matchId,
  userId: row.userId,
  name,
  text: row.text,
  createdAt: row.createdAt.toISOString(),
});
