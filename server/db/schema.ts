import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["fan", "admin"]);
export const matchStatus = pgEnum("match_status", ["upcoming", "live", "completed"]);
export const extraType = pgEnum("extra_type", ["wide", "no_ball", "bye", "leg_bye"]);
export const runsBucket = pgEnum("runs_bucket", ["0-5", "6-10", "11+"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default("fan"),
    createdAt: createdAt(),
  },
  // Asha@x.com and asha@x.com are the same account.
  (t) => [uniqueIndex("users_email_unique").on(sql`lower(${t.email})`)],
);

export const matches = pgTable("matches", {
  // Text, not uuid: the brief requires a match whose id is exactly "demo".
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  teamA: text("team_a").notNull(),
  teamB: text("team_b").notNull(),
  status: matchStatus("status").notNull().default("upcoming"),
  // The demo match loops forever. Each loop is a new round.
  currentRound: integer("current_round").notNull().default(1),
  createdAt: createdAt(),
});

export const balls = pgTable(
  "balls",
  {
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    // Increases by 1 per ball and never resets, even when a new round starts.
    seq: integer("seq").notNull(),
    round: integer("round").notNull().default(1),
    innings: integer("innings").notNull(),
    // Zero-based: the first over is 0, as in "0.1".
    over: integer("over").notNull(),
    // Legal ball this delivery counts as, or would have been: 1 to 6.
    ballInOver: integer("ball_in_over").notNull(),
    striker: text("striker").notNull(),
    nonStriker: text("non_striker").notNull(),
    bowler: text("bowler").notNull(),
    runsOffBat: integer("runs_off_bat").notNull().default(0),
    extras: integer("extras").notNull().default(0),
    extraType: extraType("extra_type"),
    // False for wides and no-balls, which do not count towards the over.
    isLegal: boolean("is_legal").notNull().default(true),
    wicketKind: text("wicket_kind"),
    playerOut: text("player_out"),
    // Written after the ball is sent, so AI never delays the feed. When the demo
    // repeats a match, its lines are copied in with the ball.
    commentary: text("commentary"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.seq] }),
    index("balls_over_idx").on(t.matchId, t.round, t.innings, t.over),
    check("balls_seq_positive", sql`${t.seq} > 0`),
    check("balls_ball_in_over_range", sql`${t.ballInOver} between 1 and 6`),
    check("balls_runs_not_negative", sql`${t.runsOffBat} >= 0 and ${t.extras} >= 0`),
  ],
);

export const inningsSummaries = pgTable(
  "innings_summaries",
  {
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    innings: integer("innings").notNull(),
    title: text("title").notNull(),
    text: text("text").notNull(),
    highlights: text("highlights").array().notNull(),
    // False when the AI was off or wrong, and the plain facts are shown instead.
    byAi: boolean("by_ai").notNull(),
    // What the summary was written from, as JSON. The same facts reuse the same summary.
    facts: text("facts").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.round, t.innings] })],
);

export const predictions = pgTable(
  "predictions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    round: integer("round").notNull().default(1),
    innings: integer("innings").notNull(),
    over: integer("over").notNull(),
    bucket: runsBucket("bucket").notNull(),
    // Null until the over ends, then 10, 3 or 0.
    points: integer("points"),
    createdAt: createdAt(),
  },
  // One prediction per fan per over, enforced by the database.
  (t) => [primaryKey({ columns: [t.matchId, t.round, t.innings, t.over, t.userId] })],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("chat_messages_match_idx").on(t.matchId, t.id),
  ],
);
