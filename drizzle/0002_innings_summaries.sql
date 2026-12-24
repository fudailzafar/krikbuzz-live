CREATE TABLE "innings_summaries" (
	"match_id" text NOT NULL,
	"round" integer NOT NULL,
	"innings" integer NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"highlights" text[] NOT NULL,
	"by_ai" boolean NOT NULL,
	"facts" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "innings_summaries_match_id_round_innings_pk" PRIMARY KEY("match_id","round","innings")
);
--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;