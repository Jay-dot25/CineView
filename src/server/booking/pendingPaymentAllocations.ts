/** Internal database operations only; callers must authenticate the principal.
 * This module does not call a provider or finalize a booking. */
import {and, asc, eq, inArray, sql} from 'drizzle-orm';
import {z} from 'zod';
import type {Database} from '@/server/db';
import {bookingSeats, paymentOperations, paymentOperationSeats, pendingPaymentAllocations, seatLocks, seats} from '@/db/schema';
import {recordInventoryEvent} from './inventoryEvents';
import {seatHub, type SeatEventHub} from '@/server/realtime/hub';

export class PendingAllocationConflict extends Error {}
const id=z.string().uuid();
export function createPendingAllocationService(db:Database,hub:SeatEventHub=seatHub) {
  async function mutate(operationId:string,userId:string, action:'convert'|'failed'|'unknown'|'success') {
    id.parse(operationId);z.string().min(1).max(200).parse(userId);
    const [hint]=await db.select({showtimeId:paymentOperations.showtimeId}).from(paymentOperations).where(eq(paymentOperations.id,operationId));
    if(!hint)throw new PendingAllocationConflict('Operation unavailable');
    const result=await db.transaction(async tx=>{
      // All inventory paths use gate → sorted physical seats; take operation
      // row after those locks. The initial showtime lookup is only a hint.
      const gate=await tx.execute(sql`select id from showtimes where id=${hint.showtimeId} for no key update`);
      if(!gate.rows.length)throw new PendingAllocationConflict('Operation unavailable');
      const targets=await tx.select().from(paymentOperationSeats).where(eq(paymentOperationSeats.operationId,operationId)).orderBy(asc(paymentOperationSeats.seatId));
      if(!targets.length || targets.some(x=>x.showtimeId!==hint.showtimeId))throw new PendingAllocationConflict('Operation seats unavailable');
      const ids=targets.map(x=>x.seatId);
      const locked=await tx.select().from(seats).where(and(eq(seats.showtimeId,hint.showtimeId),inArray(seats.id,ids))).orderBy(asc(seats.id)).for('update');
      if(locked.length!==ids.length)throw new PendingAllocationConflict('Operation seats unavailable');
      const [op]=await tx.select().from(paymentOperations).where(eq(paymentOperations.id,operationId)).for('update');
      if(!op||op.userId!==userId||op.showtimeId!==hint.showtimeId)throw new PendingAllocationConflict('Operation unavailable');
      const allocations=await tx.select().from(pendingPaymentAllocations).where(eq(pendingPaymentAllocations.operationId,operationId)).orderBy(asc(pendingPaymentAllocations.seatId));
      const matches=allocations.length===targets.length&&allocations.every((a,i)=>a.showtimeId===op.showtimeId&&a.userId===op.userId&&a.seatId===targets[i].seatId&&a.originalHoldId===targets[i].originalHoldId);
      if(action==='convert') {
        if(allocations.length) {
          if(!matches||allocations.some(x=>x.status!=='pending'))throw new PendingAllocationConflict('Allocation no longer pending');
          return false; // Original conversion already committed, even if operation subsequently changed state.
        }
        if(op.state!=='created')throw new PendingAllocationConflict('Operation cannot acquire allocations');
        const valid=await tx.select().from(seatLocks).where(and(eq(seatLocks.showtimeId,op.showtimeId),inArray(seatLocks.seatId,ids),sql`${seatLocks.expiresAt} > clock_timestamp()`));
        if(valid.length!==targets.length||valid.some((h)=>h.userId!==userId||targets.find(t=>t.seatId===h.seatId)?.originalHoldId!==h.holdId)||locked.some(s=>s.initialStatus!=='available'))throw new PendingAllocationConflict('Original hold unavailable');
        const sold=await tx.select().from(bookingSeats).where(and(eq(bookingSeats.showtimeId,op.showtimeId),inArray(bookingSeats.seatId,ids)));
        const others=await tx.select().from(pendingPaymentAllocations).where(and(eq(pendingPaymentAllocations.showtimeId,op.showtimeId),inArray(pendingPaymentAllocations.seatId,ids),eq(pendingPaymentAllocations.status,'pending')));
        if(sold.length||others.length)throw new PendingAllocationConflict('Seat unavailable');
        await tx.insert(pendingPaymentAllocations).values(targets.map(t=>({operationId,showtimeId:op.showtimeId,seatId:t.seatId,userId,originalHoldId:t.originalHoldId})));
        const deleted=await tx.delete(seatLocks).where(and(eq(seatLocks.showtimeId,op.showtimeId),eq(seatLocks.userId,userId),inArray(seatLocks.holdId,targets.map(t=>t.originalHoldId)))).returning({id:seatLocks.holdId});
        if(deleted.length!==targets.length)throw new PendingAllocationConflict('Original hold changed');
        await recordInventoryEvent(tx,op.showtimeId,'payment-allocation-created');return true;
      }
      if(!matches)throw new PendingAllocationConflict('Allocation identity mismatch');
      if(action==='unknown'||action==='success') {
        if((action==='unknown'&&!['outcome_unknown','manual_review'].includes(op.state))||(action==='success'&&op.state!=='succeeded')||allocations.some(x=>x.status!=='pending'))throw new PendingAllocationConflict('Operation not ready');
        return false;
      }
      if(op.state!=='failed')throw new PendingAllocationConflict('Failure not confirmed');
      if(allocations.every(x=>x.status==='released'))return false;
      if(allocations.some(x=>x.status!=='pending'))throw new PendingAllocationConflict('Allocation identity mismatch');
      const released=await tx.update(pendingPaymentAllocations).set({status:'released',releasedAt:sql`clock_timestamp()`}).where(and(eq(pendingPaymentAllocations.operationId,operationId),eq(pendingPaymentAllocations.status,'pending'))).returning({seatId:pendingPaymentAllocations.seatId});
      if(released.length!==targets.length)throw new PendingAllocationConflict('Allocation identity mismatch');
      await recordInventoryEvent(tx,op.showtimeId,'payment-allocation-released');return true;
    });
    if(result)hub.publish(hint.showtimeId);
    return {changed:result};
  }
  return {
    convert:(operationId:string,userId:string)=>mutate(operationId,userId,'convert'),
    verifyUnknown:(operationId:string,userId:string)=>mutate(operationId,userId,'unknown'),
    verifySuccess:(operationId:string,userId:string)=>mutate(operationId,userId,'success'),
    releaseFailed:(operationId:string,userId:string)=>mutate(operationId,userId,'failed'),
  };
}
