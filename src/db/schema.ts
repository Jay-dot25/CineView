/** Phase 2 database schema. A seat is identified within one showtime. */
import { pgTable, text, timestamp, primaryKey, integer, uniqueIndex, foreignKey, check, unique } from 'drizzle-orm/pg-core';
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
