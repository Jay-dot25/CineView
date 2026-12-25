/** Invoked only by the HTTP SSE integration fixture. */
import {randomUUID} from 'node:crypto';
import {createDatabase} from '../../src/server/db';
import {createPaymentOperationStore} from '../../src/server/booking/paymentOperations';
import {createPendingAllocationService} from '../../src/server/booking/pendingPaymentAllocations';
async function main(){
 const [userId,showtimeId,seatId,holdId,mode,operationId]=process.argv.slice(2);const runtime=await createDatabase(process.env.CINEVIEW_TEST_DATABASE_URL);
 try{const store=createPaymentOperationStore(runtime.db),allocations=createPendingAllocationService(runtime.db);
  if(mode==='release'){
   await store.transition({id:randomUUID(),operationId,from:'created',to:'processing'});const attempt=randomUUID();await store.startAttempt({id:attempt,operationId,type:'charge'});await store.completeAttempt({id:attempt,operationId,result:'failed',error:'definitive_no_effect'});await store.transition({id:randomUUID(),operationId,from:'processing',to:'failed'});await allocations.releaseFailed(operationId,userId);
  }else{const op=await store.create({intendedBookingId:randomUUID(),userId,showtimeId,bookingKey:randomUUID(),seats:[{seatId,holdId}],amountMinor:0,currency:'INR',reconciliationDeadline:'2030-01-01T00:00:00Z'});await allocations.convert(op.id,userId);}
 }finally{await runtime.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
