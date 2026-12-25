CREATE TABLE "pending_payment_allocations" (
	"operation_id" uuid NOT NULL,
	"showtime_id" text NOT NULL,
	"seat_id" text NOT NULL,
	"user_id" text NOT NULL,
	"original_hold_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "pending_payment_allocations_operation_id_seat_id_pk" PRIMARY KEY("operation_id","seat_id"),
	CONSTRAINT "pending_payment_status_valid" CHECK (("pending_payment_allocations"."status" = 'pending' and "pending_payment_allocations"."released_at" is null) or ("pending_payment_allocations"."status" = 'released' and "pending_payment_allocations"."released_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "pending_payment_allocations" ADD CONSTRAINT "pending_payment_allocations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_payment_allocations" ADD CONSTRAINT "pending_payment_allocations_operation_id_seat_id_payment_operation_seats_operation_id_seat_id_fk" FOREIGN KEY ("operation_id","seat_id") REFERENCES "public"."payment_operation_seats"("operation_id","seat_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_payment_allocations" ADD CONSTRAINT "pending_payment_allocations_operation_id_showtime_id_payment_operations_id_showtime_id_fk" FOREIGN KEY ("operation_id","showtime_id") REFERENCES "public"."payment_operations"("id","showtime_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_payment_allocations" ADD CONSTRAINT "pending_payment_allocations_showtime_id_seat_id_seats_showtime_id_id_fk" FOREIGN KEY ("showtime_id","seat_id") REFERENCES "public"."seats"("showtime_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pending_payment_seat_unique" ON "pending_payment_allocations" USING btree ("showtime_id","seat_id") WHERE "pending_payment_allocations"."status" = 'pending';