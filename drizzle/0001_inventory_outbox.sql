CREATE TABLE "inventory_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"aggregate_type" text DEFAULT 'showtime' NOT NULL,
	"showtime_id" text NOT NULL,
	"revision" bigint NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"last_error" text,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	CONSTRAINT "inventory_outbox_scope_revision" UNIQUE("showtime_id","revision"),
	CONSTRAINT "inventory_outbox_revision_positive" CHECK ("inventory_outbox"."revision" > 0),
	CONSTRAINT "inventory_outbox_status_valid" CHECK ("inventory_outbox"."status" in ('pending','leased','published')),
	CONSTRAINT "inventory_outbox_attempts_nonnegative" CHECK ("inventory_outbox"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_revisions" (
	"showtime_id" text PRIMARY KEY NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "inventory_revision_nonnegative" CHECK ("inventory_revisions"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inventory_outbox" ADD CONSTRAINT "inventory_outbox_showtime_id_showtimes_id_fk" FOREIGN KEY ("showtime_id") REFERENCES "public"."showtimes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_revisions" ADD CONSTRAINT "inventory_revisions_showtime_id_showtimes_id_fk" FOREIGN KEY ("showtime_id") REFERENCES "public"."showtimes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_outbox_pending_idx" ON "inventory_outbox" USING btree ("status","next_attempt_at","created_at");