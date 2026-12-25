import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { inventoryOutbox, inventoryRevisions } from '@/db/schema';
import type { Database } from '@/server/db';

export type BookingTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type InventoryEventType = 'hold-created'|'hold-released'|'hold-expired'|'booking-confirmed'|'booking-cancelled'|'payment-allocation-created'|'payment-allocation-released';
/** Write an owner-free invalidation in the caller's transaction. */
export async function recordInventoryEvent(tx:BookingTransaction, showtimeId:string, eventType:InventoryEventType) {
  const [row]=await tx.insert(inventoryRevisions).values({showtimeId,revision:1n})
    .onConflictDoUpdate({target:inventoryRevisions.showtimeId,set:{revision:sql`${inventoryRevisions.revision} + 1`}})
    .returning({revision:inventoryRevisions.revision});
  await tx.insert(inventoryOutbox).values({id:randomUUID(),showtimeId,revision:row.revision,eventType,payload:{}});
}
