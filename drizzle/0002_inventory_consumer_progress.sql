CREATE TABLE "inventory_consumer_progress" (
	"consumer_id" text NOT NULL,
	"showtime_id" text NOT NULL,
	"revision" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_consumer_progress_consumer_id_showtime_id_pk" PRIMARY KEY("consumer_id","showtime_id"),
	CONSTRAINT "inventory_consumer_revision_nonnegative" CHECK ("inventory_consumer_progress"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inventory_consumer_progress" ADD CONSTRAINT "inventory_consumer_progress_showtime_id_showtimes_id_fk" FOREIGN KEY ("showtime_id") REFERENCES "public"."showtimes"("id") ON DELETE cascade ON UPDATE no action;