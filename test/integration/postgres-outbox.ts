import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { createBookingService } from '../../src/server/booking/service';
import { SandboxPaymentProvider } from '../../src/server/booking/payment';

const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname!=='/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
async function main(){
 const tag=randomUUID(),suffix=tag.replaceAll('-',''),show=`outbox-${tag}`,user=`user-${tag}`, trigger=`outbox_fail_${suffix}`, fn=`outbox_fail_fn_${suffix}`;
 const first=await createDatabase(url),second=await createDatabase(url),db=first.db, admin=new Client({connectionString:url});await admin.connect();
 const hub={publish:()=>{},subscribe:()=>()=>{}};
 const a=createBookingService(db,hub),b=createBookingService(second.db,hub);
 const events=async()=>{const rows=await admin.query('select id, revision::int, event_type, aggregate_type, payload, status from inventory_outbox where showtime_id=$1 order by revision',[show]);return rows.rows;};
 try {
  await admin.query('insert into users(id,email,password_hash) values ($1,$2,$3)',[user,`${user}@test.invalid`,'test']);
  await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);
  for(let i=0;i<16;i++)await admin.query('insert into seats(showtime_id,id,initial_status) values($1,$2,$3)',[show,`S${i}`,'available']);
  // Independent pools commit distinct rows concurrently; revisions must serialize.
  await Promise.all(Array.from({length:12},(_,i)=>(i%2?a:b).lockSeats(user,show,[`S${i}`])));
  let rows=await events();assert.equal(rows.length,12);assert.deepEqual(rows.map(x=>x.revision),Array.from({length:12},(_,i)=>i+1));
  assert.equal(new Set(rows.map(x=>x.id)).size,12);assert.ok(rows.every(x=>x.event_type==='hold-created'&&x.aggregate_type==='showtime'&&x.status==='pending'&&JSON.stringify(x.payload)==='{}'));
  // Payment failure rolls back both the booking and any revision/event.
  const failing=createBookingService(db,hub,new SandboxPaymentProvider(true));
  await assert.rejects(failing.confirmBooking(user,show,['S0'],'outbox-fail-key'));
  assert.equal((await events()).length,12);assert.equal((await a.getSeatSnapshot(show,user)).seats.S0,'locked');
  const [confirmed,replay]=await Promise.all([a.confirmBooking(user,show,['S0'],'outbox-ok-key'),b.confirmBooking(user,show,['S0'],'outbox-ok-key')]);assert.deepEqual(confirmed,replay);
  rows=await events();assert.equal(rows.length,13);assert.equal(rows[12].event_type,'booking-confirmed');
  await a.cancelBooking(user,confirmed.bookingId);await a.unlockSeats(user,show,['S1'],[(await a.getSeatSnapshot(show,user)).ownLocks.find(x=>x.seatId==='S1')!.holdId]);
  rows=await events();assert.deepEqual(rows.slice(-2).map(x=>x.event_type),['booking-cancelled','hold-released']);
  // Force the outbox insertion itself to fail after the hold and revision write.
  // This test touches only a dedicated test database and scopes the trigger to
  // this UUID showtime; always remove it in finally.
  await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if NEW.showtime_id = '${show}' then raise exception 'injected outbox failure'; end if; return NEW; end $$`);
  await admin.query(`create trigger "${trigger}" before insert on inventory_outbox for each row execute function "${fn}"()`);
  const count=rows.length;await assert.rejects(a.lockSeats(user,show,['S15']));
  assert.equal((await a.getSeatSnapshot(show,user)).seats.S15,'available');assert.equal((await events()).length,count);
  const rev=await admin.query('select revision::int from inventory_revisions where showtime_id=$1',[show]);assert.equal(rev.rows[0].revision,count);
  console.log('PostgreSQL outbox: concurrent revisions, atomic rollback, privacy payload and idempotent replay passed.');
 } finally {
  await admin.query(`drop trigger if exists "${trigger}" on inventory_outbox`);await admin.query(`drop function if exists "${fn}"()`);
  await admin.query('delete from idempotency_keys where user_id=$1',[user]);await admin.query('delete from booking_seats where showtime_id=$1',[show]);await admin.query('delete from bookings where showtime_id=$1',[show]);await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=$1',[user]);await admin.end();await second.close();await first.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
