CREATE TYPE "public"."extra_type" AS ENUM('wide', 'no_ball', 'bye', 'leg_bye');--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('upcoming', 'live', 'completed');--> statement-breakpoint
CREATE TYPE "public"."runs_bucket" AS ENUM('0-5', '6-10', '11+');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('fan', 'admin');--> statement-breakpoint
CREATE TABLE "balls" (
	"match_id" text NOT NULL,
	"seq" integer NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"ball_in_over" integer NOT NULL,
	"striker" text NOT NULL,
	"non_striker" text NOT NULL,
	"bowler" text NOT NULL,
	"runs_off_bat" integer DEFAULT 0 NOT NULL,
	"extras" integer DEFAULT 0 NOT NULL,
	"extra_type" "extra_type",
	"is_legal" boolean DEFAULT true NOT NULL,
	"wicket_kind" text,
	"player_out" text,
	"commentary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "balls_match_id_seq_pk" PRIMARY KEY("match_id","seq"),
	CONSTRAINT "balls_seq_positive" CHECK ("balls"."seq" > 0),
	CONSTRAINT "balls_ball_in_over_range" CHECK ("balls"."ball_in_over" between 1 and 6),
	CONSTRAINT "balls_runs_not_negative" CHECK ("balls"."runs_off_bat" >= 0 and "balls"."extras" >= 0)
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "chat_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"match_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"team_a" text NOT NULL,
	"team_b" text NOT NULL,
	"status" "match_status" DEFAULT 'upcoming' NOT NULL,
	"current_round" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"user_id" uuid NOT NULL,
	"match_id" text NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"bucket" "runs_bucket" NOT NULL,
	"points" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "predictions_match_id_round_innings_over_user_id_pk" PRIMARY KEY("match_id","round","innings","over","user_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'fan' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "balls_over_idx" ON "balls" USING btree ("match_id","round","innings","over");--> statement-breakpoint
CREATE INDEX "chat_messages_match_idx" ON "chat_messages" USING btree ("match_id","id");--> statement-breakpoint
CREATE INDEX "predictions_leaderboard_idx" ON "predictions" USING btree ("match_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree (lower("email"));