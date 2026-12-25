ALTER TABLE "seat_locks" ADD COLUMN "hold_id" uuid DEFAULT gen_random_uuid() NOT NULL;
--> statement-breakpoint
ALTER TABLE "seat_locks" ADD CONSTRAINT "seat_locks_hold_id_unique" UNIQUE("hold_id");
