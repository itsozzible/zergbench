ALTER TABLE "ballots" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
-- Every ballot created before this column existed passed Turnstile before it was created.
UPDATE "ballots" SET "verified_at" = "created_at";
