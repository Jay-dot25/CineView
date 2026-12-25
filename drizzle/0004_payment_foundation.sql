CREATE TABLE "payment_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"operation_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"type" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"result_classification" text,
	"provider_reference" text,
	"error_classification" text,
	"uncertain" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "payment_attempt_number_unique" UNIQUE("operation_id","attempt_number"),
	CONSTRAINT "payment_attempt_number_positive" CHECK ("payment_attempts"."attempt_number" > 0),
	CONSTRAINT "payment_attempt_type_valid" CHECK ("payment_attempts"."type" in ('charge','lookup','refund','manual_review')),
	CONSTRAINT "payment_attempt_uncertain_valid" CHECK ("payment_attempts"."uncertain" in (0,1)),
	CONSTRAINT "payment_attempt_result_valid" CHECK ("payment_attempts"."result_classification" is null or "payment_attempts"."result_classification" in ('succeeded','failed','unknown')),
	CONSTRAINT "payment_attempt_error_valid" CHECK ("payment_attempts"."error_classification" is null or "payment_attempts"."error_classification" in ('definitive_no_effect','outcome_unknown'))
);
--> statement-breakpoint
CREATE TABLE "payment_operation_seats" (
	"operation_id" uuid NOT NULL,
	"showtime_id" text NOT NULL,
	"seat_id" text NOT NULL,
	"original_hold_id" uuid NOT NULL,
	CONSTRAINT "payment_operation_seats_operation_id_seat_id_pk" PRIMARY KEY("operation_id","seat_id"),
	CONSTRAINT "payment_operation_hold_unique" UNIQUE("operation_id","original_hold_id")
);
--> statement-breakpoint
CREATE TABLE "payment_operation_transitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"operation_id" uuid NOT NULL,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"intended_booking_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"showtime_id" text NOT NULL,
	"booking_key" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"provider_key" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"state" text DEFAULT 'created' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reconciliation_deadline" timestamp with time zone NOT NULL,
	"provider_reference" text,
	"manual_review_code" text,
	CONSTRAINT "payment_operations_intended_booking_id_unique" UNIQUE("intended_booking_id"),
	CONSTRAINT "payment_operations_provider_key_unique" UNIQUE("provider_key"),
	CONSTRAINT "payment_operation_user_booking_key" UNIQUE("user_id","booking_key"),
	CONSTRAINT "payment_operation_id_showtime" UNIQUE("id","showtime_id"),
	CONSTRAINT "payment_operation_state_valid" CHECK ("payment_operations"."state" in ('created','processing','outcome_unknown','succeeded','failed','manual_review')),
	CONSTRAINT "payment_operation_amount_nonnegative" CHECK ("payment_operations"."amount_minor" >= 0),
	CONSTRAINT "payment_operation_currency_valid" CHECK ("payment_operations"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_operation_id_payment_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."payment_operations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_operation_seats" ADD CONSTRAINT "payment_operation_seats_operation_id_showtime_id_payment_operations_id_showtime_id_fk" FOREIGN KEY ("operation_id","showtime_id") REFERENCES "public"."payment_operations"("id","showtime_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_operation_seats" ADD CONSTRAINT "payment_operation_seats_showtime_id_seat_id_seats_showtime_id_id_fk" FOREIGN KEY ("showtime_id","seat_id") REFERENCES "public"."seats"("showtime_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_operation_transitions" ADD CONSTRAINT "payment_operation_transitions_operation_id_payment_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."payment_operations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_operations" ADD CONSTRAINT "payment_operations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_operations" ADD CONSTRAINT "payment_operations_showtime_id_showtimes_id_fk" FOREIGN KEY ("showtime_id") REFERENCES "public"."showtimes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_transition_operation_idx" ON "payment_operation_transitions" USING btree ("operation_id","created_at");--> statement-breakpoint
CREATE INDEX "payment_operation_recovery_idx" ON "payment_operations" USING btree ("state","reconciliation_deadline");