import { randomUUID, createHash } from 'node:crypto';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@/server/db';
import { bookings, bookingSeats, idempotencyKeys, seatLocks, seats, showtimes, users, pendingPaymentAllocations } from '@/db/schema';
import { recordInventoryEvent } from './inventoryEvents';
import { expireLockedHolds } from './materializeHoldExpiry';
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
  const cutoff = await tx.execute(sql`select clock_timestamp()::text as value`);
  const expired = await tx.select({holdId:seatLocks.holdId}).from(seatLocks).where(and(eq(seatLocks.showtimeId,showtimeId),inArray(seatLocks.seatId,ids),lte(seatLocks.expiresAt,sql`${String(cutoff.rows[0].value)}::timestamptz`)));
  await expireLockedHolds(tx, showtimeId, expired.map(x=>x.holdId), String(cutoff.rows[0].value));
  return rows;
}
async function gateShowtime(tx: Tx, showtimeId: string) {
  const gate = await tx.execute(sql`select id from showtimes where id=${showtimeId} for no key update`);
  if (!gate.rows.length) throw new BookingError(400, 'Unknown seat or showtime');
}
/** Read all inventory and its revision from one PostgreSQL MVCC snapshot. */
export async function readSeatSnapshot(tx: Tx, showtimeId: string, userId?: string | null) {
  // This first statement pins the repeatable-read database snapshot and a
  // single wall-clock cutoff. Time-based expiry can change without a revision.
  const meta = await tx.execute(sql`select coalesce(r.revision, 0)::text as revision,
    floor(extract(epoch from captured.clock_time) * 1000)::bigint as server_time,
    floor(extract(epoch from captured.clock_time) * 1000000)::bigint::text as snapshot_time,
    captured.clock_time::text as clock_time
    from showtimes s left join inventory_revisions r on r.showtime_id=s.id
    cross join (select clock_timestamp() as clock_time) captured where s.id=${showtimeId}`);
  if (!meta.rows.length) throw new BookingError(404, 'Unknown showtime');
  const revision = String(meta.rows[0].revision), serverTime = Number(meta.rows[0].server_time), snapshotTime = String(meta.rows[0].snapshot_time), clockTime = String(meta.rows[0].clock_time);
  const all = await tx.select().from(seats).where(eq(seats.showtimeId, showtimeId));
  const held = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), sql`${seatLocks.expiresAt} > ${clockTime}::timestamptz`));
  const pending = await tx.select().from(pendingPaymentAllocations).where(and(eq(pendingPaymentAllocations.showtimeId,showtimeId),eq(pendingPaymentAllocations.status,'pending')));
  const sold = await tx.select().from(bookingSeats).where(eq(bookingSeats.showtimeId, showtimeId));
  const locked = new Set([...held.map(x => x.seatId),...pending.map(x=>x.seatId)]), booked = new Set(sold.map(x => x.seatId));
  return { showtimeId, revision, serverTime, snapshotTime, ownLocks: userId ? held.filter(x => x.userId === userId).map(x => ({ seatId: x.seatId, expiresAt: x.expiresAt.getTime() })) : [], seats: Object.fromEntries(all.map(s => [s.id, s.initialStatus === 'booked' || booked.has(s.id) ? 'booked' : locked.has(s.id) ? 'locked' : 'available'])) };
}
export function createBookingService(db: Database, hub: SeatEventHub = seatHub, payment: PaymentProvider = new SandboxPaymentProvider()) {
  async function databaseTime() {
    const clock = await db.execute(sql`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint as server_time`);
    return Number(clock.rows[0].server_time);
  }
  async function durableSnapshot(showtimeId: string, userId?: string | null) {
      const result = await db.transaction(async tx => {
        // The gate serializes snapshot/materializer operations. Existing booking
        // writers also take physical seat locks; lock the full showtime before
        // deciding which holds are expired, then capture one database cutoff.
        const gate = await tx.execute(sql`select id from showtimes where id=${showtimeId} for no key update`);
        if (!gate.rows.length) throw new BookingError(404, 'Unknown showtime');
        const all = await tx.select().from(seats).where(eq(seats.showtimeId, showtimeId)).orderBy(seats.id).for('update');
        const cutoffResult = await tx.execute(sql`select clock_timestamp()::text as value`);
        const cutoff = String(cutoffResult.rows[0].value);
        const expired = await tx.select({ holdId: seatLocks.holdId }).from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), lte(seatLocks.expiresAt, sql`${cutoff}::timestamptz`)));
        const removed = await expireLockedHolds(tx, showtimeId, expired.map(x => x.holdId), cutoff);
        // All remaining holds were active at the cutoff. Never apply a second
        // time filter: that could publish expiry without a revision/event.
        const held = await tx.select().from(seatLocks).where(eq(seatLocks.showtimeId, showtimeId));
        const pending = await tx.select().from(pendingPaymentAllocations).where(and(eq(pendingPaymentAllocations.showtimeId,showtimeId),eq(pendingPaymentAllocations.status,'pending')));
        const sold = await tx.select().from(bookingSeats).where(eq(bookingSeats.showtimeId, showtimeId));
        const meta = await tx.execute(sql`select coalesce(r.revision,0)::text as revision,
          floor(extract(epoch from ${cutoff}::timestamptz)*1000)::bigint as server_time,
          floor(extract(epoch from ${cutoff}::timestamptz)*1000000)::bigint::text as snapshot_time
          from showtimes s left join inventory_revisions r on r.showtime_id=s.id where s.id=${showtimeId}`);
        const serverTime = Number(meta.rows[0].server_time), locked = new Set([...held.map(x=>x.seatId),...pending.map(x=>x.seatId)]), booked = new Set(sold.map(x=>x.seatId));
        return { removed, ownRows: userId ? held.filter(x=>x.userId===userId) : [], snapshot: { showtimeId, revision: String(meta.rows[0].revision), serverTime, snapshotTime: String(meta.rows[0].snapshot_time), ownLocks: userId ? held.filter(x=>x.userId===userId).map(x=>({seatId:x.seatId,holdId:x.holdId,expiresAt:x.expiresAt.getTime()})) : [], seats: Object.fromEntries(all.map(s=>[s.id,s.initialStatus==='booked'||booked.has(s.id)?'booked':locked.has(s.id)?'locked':'available'])) } };
      }, { isolationLevel: 'read committed' });
      if (result.removed) hub.publish(showtimeId);
      return result;
  }
  return {
    async getSeatSnapshot(showtimeId: string, userId?: string | null) {
      return (await durableSnapshot(showtimeId, userId)).snapshot;
    },
    async lockSeats(userId: string | null, showtimeId: string, seatIds: string[]) {
      const uid = requireUser(userId), ids = validate(showtimeId, seatIds);
      const result = await db.transaction(async tx => {
        await gateShowtime(tx, showtimeId);
        const rows = await protectSeats(tx, showtimeId, ids);
        const held = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids)));
        const sold = await tx.select().from(bookingSeats).where(and(eq(bookingSeats.showtimeId, showtimeId), inArray(bookingSeats.seatId, ids)));
        const pending = await tx.select().from(pendingPaymentAllocations).where(and(eq(pendingPaymentAllocations.showtimeId,showtimeId),inArray(pendingPaymentAllocations.seatId,ids),eq(pendingPaymentAllocations.status,'pending')));
        if (held.length || sold.length || pending.length || rows.some(s => s.initialStatus !== 'available')) throw new BookingError(409, 'Seat unavailable');
        // Use database wall time after acquiring row locks, not the possibly
        // skewed application clock or PostgreSQL's transaction-start now().
        // statement_timestamp also gives every seat in the group one expiry.
        const [{ expiresAt }] = await tx.insert(seatLocks).values(ids.map(seatId => ({ showtimeId, seatId, userId: uid, expiresAt: sql`statement_timestamp() + interval '3 minutes'` }))).returning({ expiresAt: seatLocks.expiresAt });
        await recordInventoryEvent(tx, showtimeId, 'hold-created');
        return { showtimeId, seatIds: ids, expiresAt };
      });
      hub.publish(showtimeId); return result;
    },
    async unlockSeats(userId: string | null, showtimeId: string, seatIds: string[], holdIds: string[]) {
      const uid = requireUser(userId), ids = validate(showtimeId, seatIds);
      if (!Array.isArray(holdIds) || holdIds.length !== seatIds.length || new Set(holdIds).size !== holdIds.length || holdIds.some(id=>!z.string().uuid().safeParse(id).success)) throw new BookingError(400, 'Hold identities required');
      const requested = new Map(seatIds.map((id,index)=>[id,holdIds[index]]));
      const changed = await db.transaction(async tx => {
        await gateShowtime(tx, showtimeId);
        const rows = await tx.select().from(seats).where(and(eq(seats.showtimeId,showtimeId),inArray(seats.id,ids))).orderBy(seats.id).for('update');
        if (rows.length !== ids.length) throw new BookingError(400,'Unknown seat or showtime');
        const current = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId,showtimeId),inArray(seatLocks.seatId,ids)));
        const matching = current.filter(x=>requested.get(x.seatId)===x.holdId);
        if (matching.some(x=>x.userId!==uid)) throw new BookingError(403,'Not your hold');
        // Mismatched or absent instances are a safe idempotent no-op. Never
        // expire or delete the current replacement while handling an old ID.
        if (!matching.length) return false;
        const cutoff = String((await tx.execute(sql`select clock_timestamp()::text as value`)).rows[0].value);
        // Compare expiry in SQL, preserving PostgreSQL microsecond precision.
        const removedExpired = await expireLockedHolds(tx,showtimeId,matching.map(x=>x.holdId),cutoff);
        const released = await tx.delete(seatLocks).where(and(eq(seatLocks.showtimeId,showtimeId),eq(seatLocks.userId,uid),inArray(seatLocks.holdId,matching.map(x=>x.holdId)))).returning({holdId:seatLocks.holdId});
        if (released.length) await recordInventoryEvent(tx,showtimeId,'hold-released');
        return removedExpired > 0 || released.length > 0;
      });
      if (changed) hub.publish(showtimeId);
    },
    async confirmBooking(userId: string | null, showtimeId: string, seatIds: string[], key: string) {
      const uid = requireUser(userId), ids = validate(showtimeId, seatIds);
      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) throw new BookingError(400, 'Invalid idempotency key');
      const hash = createHash('sha256').update(JSON.stringify({ showtimeId, ids })).digest('hex');
      let created = false;
      const result = await db.transaction(async tx => {
        await gateShowtime(tx, showtimeId);
        // Serializes duplicate idempotency keys for this user, including distinct seat sets.
        const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, uid)).for('update');
        if (!user) throw new BookingError(401, 'Authentication required');
        const [previous] = await tx.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, uid), eq(idempotencyKeys.key, key)));
        if (previous) {
          if (previous.requestHash !== hash) throw new BookingError(409, 'Idempotency key reused');
          if (previous.status === 409) return {rejected: true as const};
          return {rejected: false as const, response: JSON.parse(previous.response) as { bookingId: string; payment: string }};
        }
        const pending = await tx.select().from(pendingPaymentAllocations).where(and(eq(pendingPaymentAllocations.showtimeId,showtimeId),inArray(pendingPaymentAllocations.seatId,ids),eq(pendingPaymentAllocations.status,'pending')));
        if(pending.length) throw new BookingError(409,'Seat unavailable');
        const rows = await protectSeats(tx, showtimeId, ids);
        const held = await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.seatId, ids)));
        if (held.some(x => x.userId !== uid)) throw new BookingError(403, 'Not your hold');
        if (held.length !== ids.length || rows.some(x => x.initialStatus !== 'available')) {
          // Keep expiry and this terminal keyed rejection in the same commit.
          await tx.insert(idempotencyKeys).values({userId:uid,key,requestHash:hash,response:JSON.stringify({error:'Hold expired or missing'}),status:409});
          return {rejected: true as const};
        }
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
        await recordInventoryEvent(tx, showtimeId, 'booking-confirmed');
        created = true; return {rejected: false as const, response};
      });
      // The rejection is deliberately raised after the transaction commits.
      if (result.rejected) { hub.publish(showtimeId); throw new BookingError(409, 'Hold expired or missing'); }
      if (created) hub.publish(showtimeId); return result.response;
    },
    async cancelBooking(userId: string | null, bookingId: string, expectedShowtimeId?: string) {
      const uid = requireUser(userId);
      // Lookup only identifies which gate to take; authorization is rechecked
      // after locking the actual booking row within the transaction.
      const [hint] = await db.select({showtimeId:bookings.showtimeId}).from(bookings).where(eq(bookings.id,bookingId));
      if (!hint) throw new BookingError(404, 'Booking not found');
      const outcome = await db.transaction(async tx => {
        await gateShowtime(tx, hint.showtimeId);
        const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
        if (!booking || booking.showtimeId !== hint.showtimeId) throw new BookingError(404, 'Booking not found');
        if (expectedShowtimeId && booking.showtimeId !== expectedShowtimeId) throw new BookingError(404, 'Booking not found');
        if (booking.userId !== uid) throw new BookingError(403, 'Not your booking');
        // A lost cancellation response can be retried by its owner without
        // deleting new inventory or writing a second cancellation event.
        if (booking.status === 'cancelled') return {showtimeId: booking.showtimeId, changed: false};
        if (booking.status !== 'confirmed') throw new BookingError(409, 'Booking cannot be cancelled');
        const bookedSeats = await tx.select().from(bookingSeats).where(eq(bookingSeats.bookingId, bookingId));
        await protectSeats(tx, booking.showtimeId, bookedSeats.map(x => x.seatId).sort());
        await tx.delete(bookingSeats).where(eq(bookingSeats.bookingId, bookingId));
        await tx.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, bookingId));
        await recordInventoryEvent(tx, booking.showtimeId, 'booking-cancelled');
        return {showtimeId: booking.showtimeId, changed: true};
      });
      if (outcome.changed) hub.publish(outcome.showtimeId);
    },
    async getUserActiveReservations(userId: string | null) {
      const uid = requireUser(userId);
      // Evaluate each showtime under the same materialization protocol. The
      // multi-showtime list is not a single global point-in-time snapshot.
      const scopes = await db.selectDistinct({showtimeId:seatLocks.showtimeId}).from(seatLocks).where(eq(seatLocks.userId,uid)).orderBy(seatLocks.showtimeId);
      const locks: (typeof seatLocks.$inferSelect)[] = [];
      for (const scope of scopes) locks.push(...(await durableSnapshot(scope.showtimeId,uid)).ownRows);
      const activeBookings = await db.select().from(bookings).where(and(eq(bookings.userId, uid), eq(bookings.status, 'confirmed')));
      const ownedSeats = activeBookings.length ? await db.select().from(bookingSeats).where(inArray(bookingSeats.bookingId, activeBookings.map(b => b.id))) : [];
      return { serverTime: await databaseTime(), locks, bookings: activeBookings.map(b => ({ ...b, seatIds: ownedSeats.filter(s => s.bookingId === b.id).map(s => s.seatId) })) };
    },
  };
}
