import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {createDatabase} from '../../src/server/db';
import {createBookingService} from '../../src/server/booking/service';
import {createPaymentOperationStore} from '../../src/server/booking/paymentOperations';
import {createPendingAllocationService} from '../../src/server/booking/pendingPaymentAllocations';

async function main(){
 const url=process.env.CINEVIEW_TEST_DATABASE_URL;if(!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname)||new URL(url).pathname!=='/cineview_booking_test')throw Error('Use dedicated local cineview_booking_test');
 const tag=randomUUID().replaceAll('-',''),show=`race-${tag}`,user=`race-u-${tag}`,otherUser=`race-v-${tag}`,fn=`race_fn_${tag}`,tr=`race_tr_${tag}`;
 const named=(suffix:string)=>{const x=new URL(url);x.searchParams.set('application_name',`pending_${suffix}_${tag}`);return x.toString();};
 const aDb=await createDatabase(named('convert')),bDb=await createDatabase(named('release')),opDb=await createDatabase(named('operations'));const admin=new Client({connectionString:named('admin')}),blocker=new Client({connectionString:named('seat_blocker')});await admin.connect();await blocker.connect();
 const hub={publish:()=>{},subscribe:()=>()=>{}},booking=createBookingService(aDb.db,hub),ops=createPaymentOperationStore(opDb.db),a=createPendingAllocationService(aDb.db,hub),b=createPendingAllocationService(bDb.db,hub);
 const rows=async()=>(await admin.query('select revision::text,event_type from inventory_outbox where showtime_id=$1 order by inventory_outbox.revision',[show])).rows;
 async function waitFor(query:string,params:unknown[],label:string){const end=Date.now()+10000;while(Date.now()<end){const r=await admin.query(query,params);if(r.rows[0]?.ok)return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error(`Timeout observing ${label}`);}
 const waitAdvisory=(suffix:string)=>waitFor("select exists(select 1 from pg_stat_activity where application_name=$1 and wait_event_type='Lock' and lower(wait_event)='advisory') as ok",[`pending_${suffix}_${tag}`],`${suffix} advisory wait`);
 const waitLock=(suffix:string)=>waitFor("select exists(select 1 from pg_stat_activity where application_name=$1 and wait_event_type='Lock') as ok",[`pending_${suffix}_${tag}`],`${suffix} lock wait`);
 async function prepare(seat:string){await booking.lockSeats(user,show,[seat]);const hold=(await booking.getSeatSnapshot(show,user)).ownLocks.find(x=>x.seatId===seat)!.holdId;const op=await ops.create({intendedBookingId:randomUUID(),userId:user,showtimeId:show,bookingKey:randomUUID(),seats:[{seatId:seat,holdId:hold}],amountMinor:0,currency:'INR',reconciliationDeadline:'2030-01-01T00:00:00Z'});return {op,hold};}
 async function fail(id:string){await ops.transition({id:randomUUID(),operationId:id,from:'created',to:'processing'});const attempt=randomUUID();await ops.startAttempt({id:attempt,operationId:id,type:'charge'});await ops.completeAttempt({id:attempt,operationId:id,result:'failed',error:'definitive_no_effect'});await ops.transition({id:randomUUID(),operationId:id,from:'processing',to:'failed'});}
 let keyHeld=false,blockerOpen=false,triggerExists=false;
 try{
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3),($4,$5,$3)',[user,`${user}@test.invalid`,'test',otherUser,`${otherUser}@test.invalid`]);await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);await admin.query("insert into seats(showtime_id,id,initial_status) select $1,id,'available' from unnest($2::text[]) id",[show,['A','B','C']]);
  const unrelated=await prepare('C');await a.convert(unrelated.op.id,user);
  // A: conversion holds gate, seat and operation row and is paused inside its
  // INSERT trigger. Queue a separate seat-row locker before the failure release.
  const one=await prepare('A');const beforeA=await rows();const key=Number.parseInt(tag.slice(0,7),16);await admin.query('select pg_advisory_lock($1)',[key]);keyHeld=true;
  await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if TG_OP='INSERT' and NEW.operation_id='${one.op.id}' then perform pg_advisory_xact_lock(${key}); end if; return NEW; end $$`);await admin.query(`create trigger "${tr}" before insert on pending_payment_allocations for each row execute function "${fn}"()`);triggerExists=true;
  const conversion=a.convert(one.op.id,user);await waitAdvisory('convert');
  await blocker.query('begin');blockerOpen=true;const seatLock=blocker.query('select id from seats where showtime_id=$1 and id=$2 for update',[show,'A']);await waitLock('seat_blocker');
  const release=b.releaseFailed(one.op.id,user);await waitLock('release');
  await admin.query('select pg_advisory_unlock($1)',[key]);keyHeld=false;assert.equal((await conversion).changed,true);await seatLock;
  // Release now holds the showtime gate and waits on our seat row; the payment
  // state can be transitioned by the independent operation store first.
  await waitLock('release');await fail(one.op.id);await blocker.query('commit');blockerOpen=false;assert.equal((await release).changed,true);
  const aRows=await rows();assert.deepEqual(aRows.slice(beforeA.length).map(x=>x.event_type),['payment-allocation-created','payment-allocation-released']);assert.deepEqual(aRows.slice(beforeA.length).map(x=>x.revision),[String(BigInt(beforeA.at(-1).revision)+1n),String(BigInt(beforeA.at(-1).revision)+2n)]);
  let state=await booking.getSeatSnapshot(show,user);assert.equal(state.seats.A,'available');assert.equal(state.seats.C,'locked');assert.equal((await ops.get(one.op.id))?.operation.state,'failed');assert.equal((await admin.query('select status,original_hold_id from pending_payment_allocations where operation_id=$1',[one.op.id])).rows[0].status,'released');assert.equal((await admin.query('select original_hold_id from pending_payment_allocations where operation_id=$1',[one.op.id])).rows[0].original_hold_id,one.hold);
  await booking.lockSeats(otherUser,show,['A']);const newHold=(await booking.getSeatSnapshot(show,otherUser)).ownLocks.find(x=>x.seatId==='A')!.holdId;const retryBase=(await rows()).length;assert.equal((await b.releaseFailed(one.op.id,user)).changed,false);await assert.rejects(a.convert(one.op.id,user));assert.equal((await rows()).length,retryBase);assert.equal((await booking.getSeatSnapshot(show,otherUser)).ownLocks.find(x=>x.seatId==='A')!.holdId,newHold);console.log('A: conversion first → failed release; exact original recorded, replacement preserved, +2 revisions/events.');
  await admin.query(`drop trigger "${tr}" on pending_payment_allocations`);triggerExists=false;await admin.query(`drop function "${fn}"()`);
  // B: release pauses while holding the gate and its allocation row, and a
  // competing conversion is observed blocked on that gate.
  const two=await prepare('B');await a.convert(two.op.id,user);await fail(two.op.id);const beforeB=await rows();const key2=key+1;await admin.query('select pg_advisory_lock($1)',[key2]);keyHeld=true;
  await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if TG_OP='UPDATE' and NEW.operation_id='${two.op.id}' then perform pg_advisory_xact_lock(${key2}); end if; return NEW; end $$`);await admin.query(`create trigger "${tr}" before update on pending_payment_allocations for each row execute function "${fn}"()`);triggerExists=true;
  const releaseFirst=b.releaseFailed(two.op.id,user);await waitAdvisory('release');const convertLater=a.convert(two.op.id,user).then(()=>false,()=>true);await waitLock('convert');await admin.query('select pg_advisory_unlock($1)',[key2]);keyHeld=false;assert.equal((await releaseFirst).changed,true);assert.equal(await convertLater,true);
  const bRows=await rows();assert.deepEqual(bRows.slice(beforeB.length).map(x=>x.event_type),['payment-allocation-released']);assert.equal(bRows.at(-1).revision,String(BigInt(beforeB.at(-1).revision)+1n));state=await booking.getSeatSnapshot(show,user);assert.equal(state.seats.B,'available');assert.equal(state.seats.C,'locked');assert.equal((await ops.get(two.op.id))?.operation.state,'failed');assert.deepEqual((await admin.query('select status,original_hold_id from pending_payment_allocations where operation_id=$1',[two.op.id])).rows,[{status:'released',original_hold_id:two.hold}]);
  await booking.lockSeats(otherUser,show,['B']);const replacement=(await booking.getSeatSnapshot(show,otherUser)).ownLocks.find(x=>x.seatId==='B')!.holdId;const retryB=(await rows()).length;assert.equal((await b.releaseFailed(two.op.id,user)).changed,false);await assert.rejects(a.convert(two.op.id,user));assert.equal((await rows()).length,retryB);assert.equal((await booking.getSeatSnapshot(show,otherUser)).ownLocks.find(x=>x.seatId==='B')!.holdId,replacement);
  const independent=(await admin.query('select status,original_hold_id from pending_payment_allocations where operation_id=$1',[unrelated.op.id])).rows;assert.deepEqual(independent,[{status:'pending',original_hold_id:unrelated.hold}]);assert.equal((await admin.query("select count(*)::int n from pending_payment_allocations where showtime_id=$1 and status='pending' group by seat_id having count(*)>1",[show])).rowCount,0);
  console.log('B: failure release first → conversion rejected; exact original recorded, replacement preserved, +1 revision/event.');
 }finally{
  if(keyHeld)await admin.query('select pg_advisory_unlock_all()');if(blockerOpen)await blocker.query('rollback');if(triggerExists)await admin.query(`drop trigger if exists "${tr}" on pending_payment_allocations`);await admin.query(`drop function if exists "${fn}"()`);
  await admin.query('delete from pending_payment_allocations where showtime_id=$1',[show]);await admin.query('delete from payment_operation_transitions where operation_id in (select id from payment_operations where showtime_id=$1)',[show]);await admin.query('delete from payment_attempts where operation_id in (select id from payment_operations where showtime_id=$1)',[show]);await admin.query('delete from payment_operation_seats where showtime_id=$1',[show]);await admin.query('delete from payment_operations where showtime_id=$1',[show]);await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=any($1::text[])',[[user,otherUser]]);await blocker.end();await admin.end();await opDb.close();await bDb.close();await aDb.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
