/**
 * Phase 1 persistence only. No provider invocation, booking confirmation,
 * hold validation or allocation protection is performed by this module.
 * Callers must authorize the customer and supply a durable booking intent.
 */
import {createHash, randomUUID} from 'node:crypto';
import {and, asc, eq, or, sql} from 'drizzle-orm';
import {z} from 'zod';
import type {Database} from '@/server/db';
import {paymentAttempts, paymentOperations, paymentOperationSeats, paymentOperationTransitions} from '@/db/schema';

const states=['created','processing','outcome_unknown','succeeded','failed','manual_review'] as const;
export type PaymentOperationState=typeof states[number];
const transitions:Record<PaymentOperationState,readonly PaymentOperationState[]>={
  created:['processing'], processing:['outcome_unknown','succeeded','failed','manual_review'],
  outcome_unknown:['succeeded','failed','manual_review'], manual_review:['succeeded','failed'], succeeded:[], failed:[],
};
const uuid=z.string().uuid();
const createInput=z.object({
  intendedBookingId:uuid, userId:z.string().min(1).max(200), showtimeId:z.string().min(1).max(200),
  bookingKey:z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/),
  seats:z.array(z.object({seatId:z.string().min(1).max(100),holdId:uuid}).strict()).min(1).max(8),
  amountMinor:z.number().int().min(0).max(2147483647),currency:z.string().regex(/^[A-Z]{3}$/),
  reconciliationDeadline:z.string().datetime({offset:true}),
}).strict();
export type CreatePaymentOperation=z.infer<typeof createInput>;
const safeReference=z.string().min(1).max(200).regex(/^[a-zA-Z0-9_.:-]+$/);
const safeCode=z.string().min(1).max(80).regex(/^[a-z0-9_]+$/);
const transitionInput=z.object({id:uuid,operationId:uuid,from:z.enum(states),to:z.enum(states),providerReference:safeReference.optional(),manualReviewCode:safeCode.optional()}).strict();
const attemptInput=z.object({id:uuid,operationId:uuid,type:z.enum(['charge','lookup','refund','manual_review'])}).strict();
const completionInput=z.object({id:uuid,operationId:uuid,result:z.enum(['succeeded','failed','unknown']),providerReference:safeReference.optional(),error:z.enum(['definitive_no_effect','outcome_unknown']).optional()}).strict().superRefine((value,ctx)=>{
  if((value.result==='unknown' && value.error!=='outcome_unknown') || (value.result==='failed' && value.error!=='definitive_no_effect') || (value.result==='succeeded' && value.error!==undefined)) ctx.addIssue({code:'custom',message:'Result requires a matching safe classification'});
});
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class PaymentOperationConflict extends Error {}

export function createPaymentOperationStore(db:Database) {
  return {
    async create(input:CreatePaymentOperation) {
      const p=createInput.parse(input);
      const seats=[...p.seats].sort((a,b)=>a.seatId<b.seatId?-1:a.seatId>b.seatId?1:0);
      if(new Set(seats.map(x=>x.seatId)).size!==seats.length||new Set(seats.map(x=>x.holdId)).size!==seats.length) throw new PaymentOperationConflict('Duplicate seat or hold identity');
      const deadline=new Date(p.reconciliationDeadline);
      const fingerprint=digest({...p,seats,reconciliationDeadline:deadline.toISOString()});
      return db.transaction(async tx=>{
        const inserted=await tx.insert(paymentOperations).values({id:randomUUID(),intendedBookingId:p.intendedBookingId,userId:p.userId,showtimeId:p.showtimeId,bookingKey:p.bookingKey,requestFingerprint:fingerprint,providerKey:randomUUID(),amountMinor:p.amountMinor,currency:p.currency,reconciliationDeadline:deadline}).onConflictDoNothing().returning();
        if(inserted.length){
          await tx.insert(paymentOperationSeats).values(seats.map(s=>({operationId:inserted[0].id,showtimeId:p.showtimeId,seatId:s.seatId,originalHoldId:s.holdId})));
          return inserted[0];
        }
        const existing=await tx.select().from(paymentOperations).where(or(eq(paymentOperations.intendedBookingId,p.intendedBookingId),and(eq(paymentOperations.userId,p.userId),eq(paymentOperations.bookingKey,p.bookingKey))));
        if(existing.length!==1||existing[0].requestFingerprint!==fingerprint) throw new PaymentOperationConflict('Booking identity or request conflicts');
        return existing[0];
      });
    },
    async get(operationId:string) {
      uuid.parse(operationId);
      const [operation]=await db.select().from(paymentOperations).where(eq(paymentOperations.id,operationId));
      if(!operation)return null;
      const seats=await db.select().from(paymentOperationSeats).where(eq(paymentOperationSeats.operationId,operationId)).orderBy(asc(paymentOperationSeats.seatId));
      const attempts=await db.select().from(paymentAttempts).where(eq(paymentAttempts.operationId,operationId)).orderBy(asc(paymentAttempts.attemptNumber));
      return {operation,seats,attempts};
    },
    async findByBooking(userId:string,bookingKey:string) {
      const [row]=await db.select().from(paymentOperations).where(and(eq(paymentOperations.userId,userId),eq(paymentOperations.bookingKey,bookingKey)));
      return row??null;
    },
    async transition(input:z.infer<typeof transitionInput>) {
      const p=transitionInput.parse(input);
      if(!transitions[p.from].includes(p.to)) throw new PaymentOperationConflict('Invalid payment transition');
      if((p.to==='manual_review')!==Boolean(p.manualReviewCode))throw new PaymentOperationConflict('Manual review code required only on manual review');
      if(p.providerReference && p.to!=='succeeded')throw new PaymentOperationConflict('Provider reference requires success');
      const fingerprint=digest(p);
      return db.transaction(async tx=>{
        const [row]=await tx.select().from(paymentOperations).where(eq(paymentOperations.id,p.operationId)).for('update');
        if(!row)throw new PaymentOperationConflict('Payment operation not found');
        const [prior]=await tx.select().from(paymentOperationTransitions).where(eq(paymentOperationTransitions.id,p.id));
        if(prior){if(prior.operationId!==p.operationId||prior.requestFingerprint!==fingerprint)throw new PaymentOperationConflict('Transition identity reused');return row;}
        if(row.state!==p.from)throw new PaymentOperationConflict('Payment state changed');
        // A timeout or an incomplete request cannot establish a terminal result.
        // The adapter must first record authoritative, classified evidence.
        if(p.to==='succeeded' || p.to==='failed') {
          const evidence=await tx.select().from(paymentAttempts).where(and(eq(paymentAttempts.operationId,p.operationId),eq(paymentAttempts.resultClassification,p.to)));
          if(!evidence.some(a=>a.completedAt && a.uncertain===0 && (!p.providerReference || a.providerReference===p.providerReference)))throw new PaymentOperationConflict('Terminal state requires completed classified evidence');
        }
        await tx.insert(paymentOperationTransitions).values({id:p.id,operationId:p.operationId,fromState:p.from,toState:p.to,requestFingerprint:fingerprint});
        const [updated]=await tx.update(paymentOperations).set({state:p.to,updatedAt:sql`clock_timestamp()`,...(p.providerReference?{providerReference:p.providerReference}:{}),...(p.manualReviewCode?{manualReviewCode:p.manualReviewCode}:{})}).where(eq(paymentOperations.id,p.operationId)).returning();
        return updated;
      });
    },
    async startAttempt(input:z.infer<typeof attemptInput>) {
      const p=attemptInput.parse(input);
      return db.transaction(async tx=>{
        const [operation]=await tx.select().from(paymentOperations).where(eq(paymentOperations.id,p.operationId)).for('update');
        if(!operation)throw new PaymentOperationConflict('Payment operation not found');
        const [prior]=await tx.select().from(paymentAttempts).where(eq(paymentAttempts.id,p.id));
        if(prior){if(prior.operationId!==p.operationId||prior.type!==p.type)throw new PaymentOperationConflict('Attempt identity reused');return prior;}
        if(!['processing','outcome_unknown','manual_review'].includes(operation.state))throw new PaymentOperationConflict('Attempt not permitted in current state');
        if(p.type==='charge' && operation.state!=='processing')throw new PaymentOperationConflict('Charge requires processing state');
        const attempts=await tx.select().from(paymentAttempts).where(eq(paymentAttempts.operationId,p.operationId));
        // No generic retry of a charge: its previous result may be unknown.
        if(p.type==='charge' && attempts.some(a=>a.type==='charge'))throw new PaymentOperationConflict('Charge attempt already recorded');
        if(attempts.some(a=>a.type===p.type&&!a.completedAt))throw new PaymentOperationConflict('Attempt already in progress');
        const attemptNumber=attempts.reduce((n,a)=>Math.max(n,a.attemptNumber),0)+1;
        const [created]=await tx.insert(paymentAttempts).values({id:p.id,operationId:p.operationId,type:p.type,attemptNumber}).returning();return created;
      });
    },
    async completeAttempt(input:z.infer<typeof completionInput>) {
      const p=completionInput.parse(input);
      return db.transaction(async tx=>{
        const [operation]=await tx.select().from(paymentOperations).where(eq(paymentOperations.id,p.operationId)).for('update');
        if(!operation)throw new PaymentOperationConflict('Payment operation not found');
        const [attempt]=await tx.select().from(paymentAttempts).where(and(eq(paymentAttempts.id,p.id),eq(paymentAttempts.operationId,p.operationId)));
        if(!attempt)throw new PaymentOperationConflict('Attempt not found');
        const uncertain=p.result==='unknown'?1:0;
        if(attempt.completedAt){
          if(attempt.resultClassification!==p.result||attempt.errorClassification!==(p.error??null)||attempt.providerReference!==(p.providerReference??null)||attempt.uncertain!==uncertain)throw new PaymentOperationConflict('Attempt completion conflicts');
          return attempt;
        }
        const [updated]=await tx.update(paymentAttempts).set({completedAt:sql`clock_timestamp()`,resultClassification:p.result,errorClassification:p.error??null,providerReference:p.providerReference??null,uncertain}).where(eq(paymentAttempts.id,p.id)).returning();return updated;
      });
    },
    async listUnfinished(limit=50) {
      if(!Number.isInteger(limit)||limit<1||limit>200)throw new Error('Limit must be 1–200');
      return db.select().from(paymentOperations).where(sql`${paymentOperations.state} in ('created','processing','outcome_unknown','manual_review')`).orderBy(asc(paymentOperations.reconciliationDeadline),asc(paymentOperations.id)).limit(limit);
    },
  };
}
