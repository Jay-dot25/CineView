import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {createDatabase} from '../../src/server/db';
import {createBookingService} from '../../src/server/booking/service';
import {materializeHoldExpiry} from '../../src/server/booking/materializeHoldExpiry';
import {expireHoldBatch} from '../../src/server/workers/holdExpiry';

async function main(){
 const url=process.env.CINEVIEW_TEST_DATABASE_URL;
 if(!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname)||new URL(url).pathname!=='/cineview_booking_test')throw Error('Use dedicated local cineview_booking_test');
 const tag=randomUUID().replaceAll('-',''),show=`durable-snapshot-${tag}`,user=`user-${tag}`,trigger=`snap_expiry_${tag}`,fn=`snap_expiry_fn_${tag}`;
 const one=await createDatabase(url),two=await createDatabase(url),admin=new Client({connectionString:url});await admin.connect();const hub={publish:()=>{},subscribe:()=>()=>{}};
 const a=createBookingService(one.db,hub),b=createBookingService(two.db,hub);
 async function make(seat:string){await a.lockSeats(user,show,[seat]);const row=(await admin.query('select hold_id from seat_locks where showtime_id=$1 and seat_id=$2',[show,seat])).rows[0];await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 second' where hold_id=$1",[row.hold_id]);return String(row.hold_id);}
 async function raw(){return (await admin.query('select revision::text,event_type,payload from inventory_outbox where showtime_id=$1 order by inventory_outbox.revision',[show])).rows;}
 try{
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);await admin.query("insert into seats(showtime_id,id,initial_status) select $1,id,'available' from unnest($2::text[]) id",[show,['A','B','C','D','E','F','G']]);
  const id=await make('A'),before=await raw();assert.equal(before.at(-1).event_type,'hold-created');
  const [first,second]=await Promise.all([a.getSeatSnapshot(show,user),b.getSeatSnapshot(show,user)]);const after=await raw();assert.equal(after.length,before.length+1);assert.equal(after.at(-1).event_type,'hold-expired');assert.deepEqual(after.at(-1).payload,{});assert.equal(first.revision,after.at(-1).revision);assert.equal(second.revision,first.revision);assert.equal(first.seats.A,'available');assert.equal(second.seats.A,'available');assert.deepEqual(first.ownLocks,[]);assert.equal((await admin.query('select 1 from seat_locks where hold_id=$1',[id])).rowCount,0);
  // A stale ID cannot delete a later hold on the same seat, even if that hold later expires.
  await b.lockSeats(user,show,['A']);const replacement=(await admin.query('select hold_id from seat_locks where showtime_id=$1 and seat_id=$2',[show,'A'])).rows[0].hold_id;assert.notEqual(replacement,id);assert.equal(await materializeHoldExpiry(one.db,show,'A',id),'unchanged');const owned=await a.getSeatSnapshot(show,user);assert.equal(owned.seats.A,'locked');assert.deepEqual(owned.ownLocks.map(x=>x.seatId),['A']);
  await make('B');const previous=await raw();await Promise.all([a.getSeatSnapshot(show,user),expireHoldBatch(two.db,1)]);const events=await raw();assert.equal(events.length,previous.length+1);assert.equal(events.at(-1).event_type,'hold-expired');const snap=await b.getSeatSnapshot(show,user);assert.equal(snap.seats.B,'available');assert.equal(snap.seats.A,'locked');assert.equal(snap.revision,events.at(-1).revision);
  const failedId=await make('C'),preFailure=await raw();await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if NEW.showtime_id='${show}' and NEW.event_type='hold-expired' then raise exception 'snapshot failure'; end if; return NEW; end $$`);await admin.query(`create trigger "${trigger}" before insert on inventory_outbox for each row execute function "${fn}"()`);
  await assert.rejects(a.getSeatSnapshot(show,user));assert.equal((await admin.query('select 1 from seat_locks where hold_id=$1',[failedId])).rowCount,1);assert.equal((await raw()).length,preFailure.length);
  await admin.query(`drop trigger "${trigger}" on inventory_outbox`);await admin.query(`drop function "${fn}"()`);const recovered=await b.getSeatSnapshot(show,user);assert.equal(recovered.seats.C,'available');assert.equal((await raw()).length,preFailure.length+1);
  await make('D');const old=await raw();const [snapshot,confirmation]=await Promise.all([a.getSeatSnapshot(show,user),b.confirmBooking(user,show,['D'],`snap-race-${tag}`).then(()=>null,e=>e)]);assert.equal(confirmation.status,409);assert.equal(snapshot.seats.D,'available');assert.equal((await raw()).length,old.length+1);assert.equal((await raw()).at(-1).event_type,'hold-expired');
  const expId=await make('E'),previousReject=await raw(),key=`expire-confirm-${tag}`;
  await assert.rejects(a.confirmBooking(user,show,['E'],key),(e:{status:number})=>e.status===409);
  assert.equal((await admin.query('select 1 from seat_locks where hold_id=$1',[expId])).rowCount,0);assert.equal((await raw()).length,previousReject.length+1);assert.equal((await raw()).at(-1).event_type,'hold-expired');
  await b.lockSeats(user,show,['E']);const replacementId=(await admin.query('select hold_id from seat_locks where showtime_id=$1 and seat_id=$2',[show,'E'])).rows[0].hold_id;assert.notEqual(expId,replacementId);const afterReplacement=await raw();
  await assert.rejects(b.confirmBooking(user,show,['E'],key),(e:{status:number})=>e.status===409);assert.equal((await raw()).length,afterReplacement.length);assert.equal((await admin.query('select 1 from seat_locks where hold_id=$1',[replacementId])).rowCount,1);
  const releaseId=await make('F'),beforeRelease=await raw();await a.unlockSeats(user,show,['F'],[releaseId]);assert.equal((await admin.query('select 1 from seat_locks where hold_id=$1',[releaseId])).rowCount,0);assert.equal((await raw()).length,beforeRelease.length+1);assert.equal((await raw()).at(-1).event_type,'hold-expired');
  await a.lockSeats(user,show,['G']);const booking=await a.confirmBooking(user,show,['G'],`cancel-${tag}`);const cancellationBefore=await raw();await Promise.all([b.cancelBooking(user,booking.bookingId),expireHoldBatch(one.db,1)]);const cancellationAfter=await raw();assert.equal(cancellationAfter.length,cancellationBefore.length+1);assert.equal(cancellationAfter.at(-1).event_type,'booking-cancelled');assert.equal((await a.getSeatSnapshot(show,user)).seats.G,'available');
  console.log('PostgreSQL durable snapshots: simultaneous readers, replacement ID, worker and confirmation races, failed expiry rollback, rejection retry, release and cancellation passed.');
 }finally{await admin.query(`drop trigger if exists "${trigger}" on inventory_outbox`);await admin.query(`drop function if exists "${fn}"()`);await admin.query('delete from idempotency_keys where user_id=$1',[user]);await admin.query('delete from booking_seats where showtime_id=$1',[show]);await admin.query('delete from bookings where showtime_id=$1',[show]);await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=$1',[user]);await admin.end();await two.close();await one.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
