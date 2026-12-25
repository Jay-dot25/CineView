import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { seatLocks } from '@/db/schema';
import type { Database } from '@/server/db';
import { recordInventoryEvent, type BookingTransaction } from './inventoryEvents';

/** Caller must hold the showtime gate and physical seat locks for all IDs. */
export async function expireLockedHolds(tx: BookingTransaction, showtimeId: string, holdIds: string[], cutoff: string): Promise<number> {
  if (!holdIds.length) return 0;
  const deleted = await tx.delete(seatLocks).where(and(eq(seatLocks.showtimeId, showtimeId), inArray(seatLocks.holdId, holdIds), lte(seatLocks.expiresAt, sql`${cutoff}::timestamptz`))).returning({ holdId: seatLocks.holdId });
  if (deleted.length) await recordInventoryEvent(tx, showtimeId, 'hold-expired');
  return deleted.length;
}

/**
 * Isolated building block; not yet used by snapshot, worker or confirmation.
 * 'expired' means the exact hold was deleted and its outbox event committed.
 * It does not mean the seat is still available when this function returns.
 */
export async function materializeHoldExpiry(db: Database, showtimeId: string, seatId: string, holdId: string): Promise<'expired' | 'unchanged'> {
  return db.transaction(async tx => {
    // The existing paths do not take this gate. The physical seat lock below
    // also coordinates with them; full showtime serialization is not implied.
    const gate = await tx.execute(sql`select id from showtimes where id=${showtimeId} for no key update`);
    if (!gate.rows.length) return 'unchanged';
    const seat = await tx.execute(sql`select id from seats where showtime_id=${showtimeId} and id=${seatId} for update`);
    if (!seat.rows.length) return 'unchanged';
    const current = await tx.execute(sql`select hold_id from seat_locks where showtime_id=${showtimeId} and seat_id=${seatId} and hold_id=${holdId}::uuid`);
    if (!current.rows.length) return 'unchanged';
    const cutoff = await tx.execute(sql`select clock_timestamp()::text as value`);
    const deleted = await expireLockedHolds(tx, showtimeId, [holdId], String(cutoff.rows[0].value));
    return deleted ? 'expired' : 'unchanged';
  }, { isolationLevel: 'read committed' });
}
