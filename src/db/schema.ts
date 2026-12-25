/** Phase 2 database schema. A seat is identified within one showtime. */
import { pgTable, text, timestamp, primaryKey, integer, bigint, jsonb, index, uniqueIndex, foreignKey, check, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable('users', {
  id: text('id').primaryKey(), email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});
export const showtimes = pgTable('showtimes', { id: text('id').primaryKey(), screenId: text('screen_id').notNull() });
export const seats = pgTable('seats', {
  showtimeId: text('showtime_id').notNull().references(() => showtimes.id), id: text('id').notNull(),
  initialStatus: text('initial_status').notNull(),
}, t => [primaryKey({ columns: [t.showtimeId, t.id] }), check('seat_initial_status', sql`${t.initialStatus} in ('available', 'booked')`)]);
export const seatLocks = pgTable('seat_locks', {
  holdId: uuid('hold_id').notNull().defaultRandom().unique(),
  showtimeId: text('showtime_id').notNull(), seatId: text('seat_id').notNull(),
  userId: text('user_id').notNull().references(() => users.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, t => [primaryKey({ columns: [t.showtimeId, t.seatId] }), foreignKey({ columns: [t.showtimeId, t.seatId], foreignColumns: [seats.showtimeId, seats.id] })]);
export const bookings = pgTable('bookings', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(() => users.id),
  showtimeId: text('showtime_id').notNull().references(() => showtimes.id), status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique('booking_id_showtime').on(t.id, t.showtimeId)]);
export const bookingSeats = pgTable('booking_seats', {
  bookingId: text('booking_id').notNull().references(() => bookings.id),
  showtimeId: text('showtime_id').notNull(), seatId: text('seat_id').notNull(),
}, t => [primaryKey({ columns: [t.bookingId, t.seatId] }), uniqueIndex('booking_seat_unique').on(t.showtimeId, t.seatId), foreignKey({ columns: [t.showtimeId, t.seatId], foreignColumns: [seats.showtimeId, seats.id] }), foreignKey({ columns: [t.bookingId, t.showtimeId], foreignColumns: [bookings.id, bookings.showtimeId] })]);
export const idempotencyKeys = pgTable('idempotency_keys', {
  userId: text('user_id').notNull().references(() => users.id), key: text('key').notNull(),
  requestHash: text('request_hash').notNull(), response: text('response').notNull(),
  status: integer('status').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.key] })]);

/** Revision and durable intent are scoped to a single showtime's inventory. */
export const inventoryRevisions = pgTable('inventory_revisions', {
  showtimeId: text('showtime_id').primaryKey().references(() => showtimes.id, { onDelete: 'cascade' }),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(0n),
}, t => [check('inventory_revision_nonnegative', sql`${t.revision} >= 0`)]);
export const inventoryOutbox = pgTable('inventory_outbox', {
  id: text('id').primaryKey(),
  aggregateType: text('aggregate_type').notNull().default('showtime'),
  showtimeId: text('showtime_id').notNull().references(() => showtimes.id, { onDelete: 'cascade' }),
  revision: bigint('revision', { mode: 'bigint' }).notNull(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  lastError: text('last_error'),
  leaseOwner: text('lease_owner'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
}, t => [unique('inventory_outbox_scope_revision').on(t.showtimeId,t.revision),
  check('inventory_outbox_revision_positive',sql`${t.revision} > 0`),
  check('inventory_outbox_status_valid',sql`${t.status} in ('pending','leased','published')`),
  check('inventory_outbox_attempts_nonnegative',sql`${t.attempts} >= 0`),
  index('inventory_outbox_pending_idx').on(t.status,t.nextAttemptAt,t.createdAt)]);

/** Per-instance progress; it does not acknowledge delivery to any SSE client. */
export const inventoryConsumerProgress = pgTable('inventory_consumer_progress', {
  consumerId: text('consumer_id').notNull(),
  showtimeId: text('showtime_id').notNull().references(() => showtimes.id, { onDelete: 'cascade' }),
  revision: bigint('revision', { mode: 'bigint' }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.consumerId, t.showtimeId] }), check('inventory_consumer_revision_nonnegative', sql`${t.revision} >= 0`)]);

/** Phase 1 only: these records do not yet reserve seats or execute payments. */
export const paymentOperations = pgTable('payment_operations', {
  id: uuid('id').primaryKey(),
  intendedBookingId: uuid('intended_booking_id').notNull().unique(),
  userId: text('user_id').notNull().references(() => users.id),
  showtimeId: text('showtime_id').notNull().references(() => showtimes.id),
  bookingKey: text('booking_key').notNull(),
  requestFingerprint: text('request_fingerprint').notNull(),
  providerKey: uuid('provider_key').notNull().unique(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').notNull(),
  state: text('state').notNull().default('created'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  reconciliationDeadline: timestamp('reconciliation_deadline', { withTimezone: true }).notNull(),
  providerReference: text('provider_reference'),
  manualReviewCode: text('manual_review_code'),
}, t => [
  unique('payment_operation_user_booking_key').on(t.userId,t.bookingKey),
  unique('payment_operation_id_showtime').on(t.id,t.showtimeId),
  check('payment_operation_state_valid',sql`${t.state} in ('created','processing','outcome_unknown','succeeded','failed','manual_review')`),
  check('payment_operation_amount_nonnegative',sql`${t.amountMinor} >= 0`),
  check('payment_operation_currency_valid',sql`${t.currency} ~ '^[A-Z]{3}$'`),
  index('payment_operation_recovery_idx').on(t.state,t.reconciliationDeadline),
]);
export const paymentOperationSeats = pgTable('payment_operation_seats', {
  operationId: uuid('operation_id').notNull(),
  showtimeId: text('showtime_id').notNull(),
  seatId: text('seat_id').notNull(),
  originalHoldId: uuid('original_hold_id').notNull(),
}, t => [
  primaryKey({columns:[t.operationId,t.seatId]}),
  unique('payment_operation_hold_unique').on(t.operationId,t.originalHoldId),
  foreignKey({columns:[t.operationId,t.showtimeId],foreignColumns:[paymentOperations.id,paymentOperations.showtimeId]}),
  foreignKey({columns:[t.showtimeId,t.seatId],foreignColumns:[seats.showtimeId,seats.id]}),
]);
export const paymentAttempts = pgTable('payment_attempts', {
  id: uuid('id').primaryKey(),
  operationId: uuid('operation_id').notNull().references(() => paymentOperations.id),
  attemptNumber: integer('attempt_number').notNull(),
  type: text('type').notNull(),
  startedAt: timestamp('started_at',{withTimezone:true}).notNull().defaultNow(),
  completedAt: timestamp('completed_at',{withTimezone:true}),
  resultClassification: text('result_classification'),
  providerReference: text('provider_reference'),
  errorClassification: text('error_classification'),
  uncertain: integer('uncertain').notNull().default(0),
}, t => [
  unique('payment_attempt_number_unique').on(t.operationId,t.attemptNumber),
  check('payment_attempt_number_positive',sql`${t.attemptNumber} > 0`),
  check('payment_attempt_type_valid',sql`${t.type} in ('charge','lookup','refund','manual_review')`),
  check('payment_attempt_uncertain_valid',sql`${t.uncertain} in (0,1)`),
  check('payment_attempt_result_valid',sql`${t.resultClassification} is null or ${t.resultClassification} in ('succeeded','failed','unknown')`),
  check('payment_attempt_error_valid',sql`${t.errorClassification} is null or ${t.errorClassification} in ('definitive_no_effect','outcome_unknown')`),
]);
export const paymentOperationTransitions = pgTable('payment_operation_transitions', {
  id: uuid('id').primaryKey(),
  operationId: uuid('operation_id').notNull().references(() => paymentOperations.id),
  fromState: text('from_state').notNull(), toState: text('to_state').notNull(),
  requestFingerprint: text('request_fingerprint').notNull(),
  createdAt: timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
}, t => [index('payment_transition_operation_idx').on(t.operationId,t.createdAt)]);

/** Durable identity history; only `pending` rows reserve inventory. */
export const pendingPaymentAllocations = pgTable('pending_payment_allocations', {
  operationId: uuid('operation_id').notNull(),
  showtimeId: text('showtime_id').notNull(),
  seatId: text('seat_id').notNull(),
  userId: text('user_id').notNull().references(() => users.id),
  originalHoldId: uuid('original_hold_id').notNull(),
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
  releasedAt: timestamp('released_at',{withTimezone:true}),
}, t => [
  primaryKey({columns:[t.operationId,t.seatId]}),
  foreignKey({columns:[t.operationId,t.seatId],foreignColumns:[paymentOperationSeats.operationId,paymentOperationSeats.seatId]}),
  foreignKey({columns:[t.operationId,t.showtimeId],foreignColumns:[paymentOperations.id,paymentOperations.showtimeId]}),
  foreignKey({columns:[t.showtimeId,t.seatId],foreignColumns:[seats.showtimeId,seats.id]}),
  uniqueIndex('pending_payment_seat_unique').on(t.showtimeId,t.seatId).where(sql`${t.status} = 'pending'`),
  check('pending_payment_status_valid',sql`(${t.status} = 'pending' and ${t.releasedAt} is null) or (${t.status} = 'released' and ${t.releasedAt} is not null)`),
]);
