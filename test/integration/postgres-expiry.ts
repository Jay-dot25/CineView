import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { createBookingService } from '../../src/server/booking/service';
import { expireHoldBatch } from '../../src/server/workers/holdExpiry';

const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname!=='/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
async function main(){
 const tag=randomUUID(),suffix=tag.replaceAll('-',''),show=`expiry-${tag}`,user=`user-${tag}`,trigger=`expiry_fail_${suffix}`,fn=`expiry_fail_fn_${suffix}`;
 const first=await createDatabase(url),second=await createDatabase(url),admin=new Client({connectionString:url});await admin.connect();
 const service=createBookingService(first.db,{publish:()=>{},subscribe:()=>()=>{}});
 const events=async()=>(await admin.query('select revision::int, event_type, payload from inventory_outbox where showtime_id=$1 order by revision',[show])).rows;
 try {
  await admin.query('insert into users(id,email,password_hash) values ($1,$2,$3)',[user,`${user}@test.invalid`,'test']);
  await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);
  for(const seat of ['A','B','C'])await admin.query('insert into seats(showtime_id,id,initial_status) values($1,$2,$3)',[show,seat,'available']);
  await service.lockSeats(user,show,['A','B']);
  await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 second' where showtime_id=$1",[show]);
  await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if NEW.showtime_id = '${show}' and NEW.event_type = 'hold-expired' then raise exception 'injected expiry failure'; end if; return NEW; end $$`);
  await admin.query(`create trigger "${trigger}" before insert on inventory_outbox for each row execute function "${fn}"()`);
  await assert.rejects(expireHoldBatch(first.db));
  assert.equal(Number((await admin.query('select count(*) from seat_locks where showtime_id=$1',[show])).rows[0].count),2);
  assert.equal((await events()).length,1);
  await admin.query(`drop trigger "${trigger}" on inventory_outbox`);
  await Promise.all([expireHoldBatch(first.db,1),expireHoldBatch(second.db,1)]);
  await expireHoldBatch(first.db);
  assert.equal(Number((await admin.query('select count(*) from seat_locks where showtime_id=$1',[show])).rows[0].count),0);
  const expired=(await events()).filter(x=>x.event_type==='hold-expired');assert.equal(expired.length,2);assert.ok(expired.every(x=>JSON.stringify(x.payload)==='{}'));
  const count=(await events()).length;await expireHoldBatch(second.db);assert.equal((await events()).length,count);
  await service.lockSeats(user,show,['C']);await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 second' where showtime_id=$1 and seat_id='C'",[show]);
  await service.lockSeats(user,show,['C']);assert.deepEqual((await events()).slice(-2).map(x=>x.event_type),['hold-expired','hold-created']);
  console.log('PostgreSQL expiry: rollback, competing batches, repeat processing and rebooking passed.');
 } finally {
  await admin.query(`drop trigger if exists "${trigger}" on inventory_outbox`);await admin.query(`drop function if exists "${fn}"()`);
  await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=$1',[user]);await admin.end();await second.close();await first.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
