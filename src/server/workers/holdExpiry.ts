import { sql } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { materializeHoldExpiry } from '@/server/booking/materializeHoldExpiry';

/** Bounded candidate scan; each hold is rechecked and committed independently. */
export async function expireHoldBatch(db:Database, batchSize=50):Promise<{seats:number;showtimes:number}> {
  if (!Number.isInteger(batchSize) || batchSize<1 || batchSize>200) throw new Error('Expiry batch size must be 1–200');
  // Candidates are only hints: another worker or a booking can win before the
  // per-hold transaction obtains its gate and seat lock. Never use a cursor
  // that permanently skips an uncommitted candidate.
  const candidates=await db.execute(sql`select showtime_id, seat_id, hold_id from seat_locks where expires_at <= clock_timestamp() order by showtime_id, seat_id limit ${batchSize}`);
  let seats=0;const showtimes=new Set<string>();
  for(const row of candidates.rows) {
    const showtime=String(row.showtime_id);
    if(await materializeHoldExpiry(db,showtime,String(row.seat_id),String(row.hold_id))==='expired') {seats++;showtimes.add(showtime);}
  }
  return {seats,showtimes:showtimes.size};
}
