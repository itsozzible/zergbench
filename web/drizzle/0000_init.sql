CREATE TYPE "public"."vote_pick" AS ENUM('A', 'B', 'both_mid');--> statement-breakpoint
CREATE TABLE "ballot_matches" (
	"ballot_id" uuid NOT NULL,
	"match" smallint NOT NULL,
	"swapped" boolean NOT NULL,
	CONSTRAINT "ballot_matches_ballot_id_match_pk" PRIMARY KEY("ballot_id","match"),
	CONSTRAINT "ballot_matches_order_key" UNIQUE("ballot_id","match","swapped"),
	CONSTRAINT "ballot_matches_match_range" CHECK ("ballot_matches"."match" between 1 and 12)
);
--> statement-breakpoint
CREATE TABLE "ballots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"run_id" text NOT NULL,
	"run_version" text NOT NULL,
	"ip_hash" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"flagged" boolean GENERATED ALWAYS AS (cardinality(flags) > 0) STORED NOT NULL,
	CONSTRAINT "ballots_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "ballots_token_hash_length" CHECK (octet_length("ballots"."token_hash") = 32),
	CONSTRAINT "ballots_ip_hash_length" CHECK ("ballots"."ip_hash" is null or octet_length("ballots"."ip_hash") = 32),
	CONSTRAINT "ballots_completed_after_created" CHECK ("ballots"."completed_at" is null or "ballots"."completed_at" >= "ballots"."created_at")
);
--> statement-breakpoint
CREATE TABLE "votes" (
	"ballot_id" uuid NOT NULL,
	"match" smallint NOT NULL,
	"swapped" boolean NOT NULL,
	"pick" "vote_pick" NOT NULL,
	"winner" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"elapsed_ms" integer NOT NULL,
	"watched_a_ms" integer,
	"watched_b_ms" integer,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"flagged" boolean GENERATED ALWAYS AS (cardinality(flags) > 0) STORED NOT NULL,
	CONSTRAINT "votes_ballot_id_match_pk" PRIMARY KEY("ballot_id","match"),
	CONSTRAINT "votes_winner_matches_pick" CHECK ("votes"."winner" is not distinct from (case "votes"."pick"
        when 'A' then (case when "votes"."swapped" then 1 else 0 end)
        when 'B' then (case when "votes"."swapped" then 0 else 1 end)
      end)),
	CONSTRAINT "votes_elapsed_nonnegative" CHECK ("votes"."elapsed_ms" >= 0),
	CONSTRAINT "votes_watched_a_range" CHECK ("votes"."watched_a_ms" is null or "votes"."watched_a_ms" between 0 and 3600000),
	CONSTRAINT "votes_watched_b_range" CHECK ("votes"."watched_b_ms" is null or "votes"."watched_b_ms" between 0 and 3600000)
);
--> statement-breakpoint
ALTER TABLE "ballot_matches" ADD CONSTRAINT "ballot_matches_ballot_id_ballots_id_fk" FOREIGN KEY ("ballot_id") REFERENCES "public"."ballots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_ballot_match_order_fkey" FOREIGN KEY ("ballot_id","match","swapped") REFERENCES "public"."ballot_matches"("ballot_id","match","swapped") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ballots_ip_hash_created_at_idx" ON "ballots" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "ballots_run_clean_idx" ON "ballots" USING btree ("run_id","run_version") WHERE not "ballots"."flagged";