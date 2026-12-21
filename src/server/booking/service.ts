import { randomUUID, createHash } from 'node:crypto';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@/server/db';
import { bookings, bookingSeats, idempotencyKeys, seatLocks, seats, showtimes, users } from '@/db/schema';
import { seatHub, type SeatEventHub } from '@/server/realtime/hub';
import { SandboxPaymentProvider, type PaymentProvider } from './payment';

export class BookingError extends Error { constructor(public status: number, message: string) { super(message); } }
const request = z.object({ showtimeId: z.string().min(1).max(200), seatIds: z.array(z.string().min(1).max(100)).min(1).max(8).refine(v => new Set(v).size === v.length) }).strict();
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
function requireUser(userId: string | null | undefined): string { if (!userId) throw new BookingError(401, 'Authentication required'); return userId; }
function validate(showtimeId: string, seatIds: string[]) {
  const r = request.safeParse({ showtimeId, seatIds });
  if (!r.success) throw new BookingError(400, 'Invalid seats');
  return [...seatIds].sort();
}
async function protectSeats(tx: Tx, showtimeId: string, ids: string[]) {
  // All writers take the same physical seat row locks in deterministic order.
  const rows = await tx.select().from(seats).where(and(eq(seats.showtimeId, showtimeId), inArray(seats.id, ids))).orderBy(seats.id).for('update');
  if (rows.length !== ids.length) throw new BookingError(400, 'Unknown seat or showtime');
  await tx.delete(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids), lte(seatLocks.expiresAt, sql`now()`)));
  return rows;
}
export function createBookingService(db: Database, hub: SeatEventHub = seatHub, payment: PaymentProvider = new SandboxPaymentProvider()) {
  return {
    async getSeatSnapshot(showtimeId: string, userId?: string | null) {
      const [show] = await db.select().from(showtimes).where(eq(showtimes.id, showtimeId));
      if (!show) throw new BookingError(404, 'Unknown showtime');
      const all = await db.select().from(seats).where(eq(seats.showtimeId, showtimeId));
      const held = await db.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), sql`${seatLocks.expiresAt} > now()`));
      const sold = await db.select().from(bookingSeats).where(eq(bookingSeats.showtimeId, showtimeId));
      const locked = new Set(held.map(x => x.seatId)), booked = new Set(sold.map(x => x.seatId));
      return { showtimeId, serverTime: Date.now(), ownLocks: userId ? held.filter(x => x.userId === userId).map(x => ({ seatId: x.seatId, expiresAt: x.expiresAt.getTime() })) : [], seats: Object.fromEntries(all.map(s => [s.id, s.initialStatus === 'booked' || booked.has(s.id) ? 'booked' : locked.has(s.id) ? 'locked' : 'available'])) };
    },
    async lockSeats(userId: string | null, showtimeId: string, seatIds: string[]) {
      const uid = requireUser(userId), ids = validate(showtimeId, seatIds);
      const result = await db.transaction(async tx => {
        const rows = await protectSeats(tx, showtimeId, ids);
        const held = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids)));
        const sold = await tx.select().from(bookingSeats).where(and(eq(bookingSeats.showtimeId, showtimeId), inArray(bookingSeats.seatId, ids)));
        if (held.length || sold.length || rows.some(s => s.initialStatus !== 'available')) throw new BookingError(409, 'Seat unavailable');
        const expiresAt = new Date(Date.now() + 180_000);
        await tx.insert(seatLocks).values(ids.map(seatId => ({ showtimeId, seatId, userId: uid, expiresAt })));
        return { showtimeId, seatIds: ids, expiresAt };
      });
      hub.publish(showtimeId); return result;
    },
    async unlockSeats(userId: string | null, showtimeId: string, seatIds: string[]) {
      const uid = requireUser(userId), ids = validate(showtimeId, seatIds);
      await db.transaction(async tx => {
        await protectSeats(tx, showtimeId, ids);
        const held = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids)));
        if (held.some(x => x.userId !== uid)) throw new BookingError(403, 'Not your hold');
        if (held.length !== ids.length) throw new BookingError(409, 'Hold expired or missing');
        await tx.delete(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids), eq(seatLocks.userId, uid)));
      });
      hub.publish(showtimeId);
    },
    async confirmBooking(userId: string | null, showtimeId: string, seatIds: string[], key: string) {
      const uid = requireUser(userId), ids = validate(showtimeId, seatIds);
      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) throw new BookingError(400, 'Invalid idempotency key');
      const hash = createHash('sha256').update(JSON.stringify({ showtimeId, ids })).digest('hex');
      let created = false;
      const result = await db.transaction(async tx => {
        // Serializes duplicate idempotency keys for this user, including distinct seat sets.
        const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, uid)).for('update');
        if (!user) throw new BookingError(401, 'Authentication required');
        const [previous] = await tx.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, uid), eq(idempotencyKeys.key, key)));
        if (previous) { if (previous.requestHash !== hash) throw new BookingError(409, 'Idempotency key reused'); return JSON.parse(previous.response) as { bookingId: string; payment: string }; }
        const rows = await protectSeats(tx, showtimeId, ids);
        const held = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids)));
        if (held.some(x => x.userId !== uid)) throw new BookingError(403, 'Not your hold');
        if (held.length !== ids.length || rows.some(x => x.initialStatus !== 'available')) throw new BookingError(409, 'Hold expired or missing');
        const sold = await tx.select().from(bookingSeats).where(and(eq(bookingSeats.showtimeId, showtimeId), inArray(bookingSeats.seatId, ids)));
        if (sold.length) throw new BookingError(409, 'Seat unavailable');
        // Sandbox only; a real external charge must not be performed inside this DB transaction.
        const charged = await payment.charge({ amount: 0, idempotencyKey: key });
        const bookingId = randomUUID();
        await tx.insert(bookings).values({ id: bookingId, userId: uid, showtimeId, status: 'confirmed' });
        await tx.insert(bookingSeats).values(ids.map(seatId => ({ bookingId, showtimeId, seatId })));
        await tx.delete(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids), eq(seatLocks.userId, uid)));
        const response = { bookingId, payment: charged.reference };
        await tx.insert(idempotencyKeys).values({ userId: uid, key, requestHash: hash, response: JSON.stringify(response), status: 200 });
        created = true; return response;
      });
      if (created) hub.publish(showtimeId); return result;
    },
    async cancelBooking(userId: string | null, bookingId: string, expectedShowtimeId?: string) {
      const uid = requireUser(userId);
      const showtimeId = await db.transaction(async tx => {
        const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
        if (!booking) throw new BookingError(404, 'Booking not found');
        if (expectedShowtimeId && booking.showtimeId !== expectedShowtimeId) throw new BookingError(404, 'Booking not found');
        if (booking.userId !== uid) throw new BookingError(403, 'Not your booking');
        if (booking.status !== 'confirmed') throw new BookingError(409, 'Booking already cancelled');
        const bookedSeats = await tx.select().from(bookingSeats).where(eq(bookingSeats.bookingId, bookingId));
        await protectSeats(tx, booking.showtimeId, bookedSeats.map(x => x.seatId).sort());
        await tx.delete(bookingSeats).where(eq(bookingSeats.bookingId, bookingId));
        await tx.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, bookingId));
        return booking.showtimeId;
      });
      hub.publish(showtimeId);
    },
    async getUserActiveReservations(userId: string | null) {
      const uid = requireUser(userId);
      const locks = await db.select().from(seatLocks).where(and(eq(seatLocks.userId, uid), sql`${seatLocks.expiresAt} > now()`));
      const activeBookings = await db.select().from(bookings).where(and(eq(bookings.userId, uid), eq(bookings.status, 'confirmed')));
      const ownedSeats = activeBookings.length ? await db.select().from(bookingSeats).where(inArray(bookingSeats.bookingId, activeBookings.map(b => b.id))) : [];
      return { locks, bookings: activeBookings.map(b => ({ ...b, seatIds: ownedSeats.filter(s => s.bookingId === b.id).map(s => s.seatId) })) };
    },
  };
}
