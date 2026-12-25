import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {createDatabase, type DatabaseRuntime} from '../../src/server/db';
import {createBookingService} from '../../src/server/booking/service';
import {materializeHoldExpiry} from '../../src/server/booking/materializeHoldExpiry';

async function main(){
 const root=process.env.CINEVIEW_TEST_DATABASE_URL;if(!root||!['127.0.0.1','localhost'].includes(new URL(root).hostname)||new URL(root).pathname!=='/cineview_booking_test')throw Error('Use local dedicated cineview_booking_test server');
 const name=`cineview_clock_${randomUUID().replaceAll('-','')}`,admin=new Client({connectionString:root});await admin.connect();let bootstrap:DatabaseRuntime|undefined,first:DatabaseRuntime|undefined,second:DatabaseRuntime|undefined,control:Client|undefined;
 try{
  // Separate disposable database: never alter the host clock or shared test DB.
  await admin.query(`create database "${name}"`);const isolated=new URL(root);isolated.pathname=`/${name}`;
  bootstrap=await createDatabase(isolated.toString());await bootstrap.close();bootstrap=undefined;
  control=new Client({connectionString:isolated.toString()});await control.connect();
  // Override the unqualified production SQL clock call only in test connections
  // through search_path. No production configuration or host time is changed.
  await control.query('create schema clock_control');await control.query('create table clock_control.controlled_time(value timestamptz not null)');await control.query('insert into clock_control.controlled_time values(pg_catalog.clock_timestamp())');await control.query('create function clock_control.clock_timestamp() returns timestamptz language sql volatile as $$ select value from clock_control.controlled_time $$');
  const testUrl=new URL(isolated);testUrl.searchParams.set('options','-c search_path=clock_control,pg_catalog,public');first=await createDatabase(testUrl.toString());second=await createDatabase(testUrl.toString());
  const show=`clock-${name}`,user=`user-${name}`,hub={publish:()=>{},subscribe:()=>()=>{}};const a=createBookingService(first.db,hub),b=createBookingService(second.db,hub);
  await control.query('insert into public.users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);await control.query('insert into public.showtimes(id,screen_id) values($1,$2)',[show,'test']);await control.query("insert into public.seats(showtime_id,id,initial_status) values($1,'A','available'),($1,'B','available')",[show]);
  await a.lockSeats(user,show,['A','B']);const held=(await control.query('select seat_id,hold_id,expires_at from public.seat_locks where showtime_id=$1 order by seat_id',[show])).rows;assert.equal(held.length,2);
  await control.query("update clock_control.controlled_time set value=(select min(expires_at)-interval '1 minute' from public.seat_locks where showtime_id=$1)",[show]);const active=await a.getSeatSnapshot(show,user);assert.equal(active.seats.A,'locked');assert.equal(active.seats.B,'locked');assert.equal(active.ownLocks.length,2);assert.equal(active.revision,'1');
  // Forward and rollback without an observation cannot be detected.
  await control.query("update clock_control.controlled_time set value=(select max(expires_at)+interval '1 minute' from public.seat_locks where showtime_id=$1)",[show]);await control.query("update clock_control.controlled_time set value=(select min(expires_at)-interval '1 minute' from public.seat_locks where showtime_id=$1)",[show]);assert.equal((await b.getSeatSnapshot(show,user)).seats.A,'locked');
  await control.query("update clock_control.controlled_time set value=(select max(expires_at)+interval '1 minute' from public.seat_locks where showtime_id=$1)",[show]);const [expired,other]=await Promise.all([a.getSeatSnapshot(show,user),b.getSeatSnapshot(show,user)]);assert.equal(expired.seats.A,'available');assert.equal(expired.seats.B,'available');assert.deepEqual(expired.ownLocks,[]);assert.equal(expired.revision,'2');assert.equal(other.revision,'2');assert.equal((await control.query('select count(*)::int n from public.seat_locks where showtime_id=$1',[show])).rows[0].n,0);
  const events=(await control.query('select revision::text,event_type from public.inventory_outbox where showtime_id=$1 order by revision',[show])).rows;assert.deepEqual(events.map(x=>x.event_type),['hold-created','hold-expired']);
  await control.query("update clock_control.controlled_time set value=$1::timestamptz-interval '1 hour'",[held[0].expires_at]);const rolled=await b.getSeatSnapshot(show,user);assert.equal(rolled.revision,'2');assert.equal(rolled.seats.A,'available');assert.equal(rolled.seats.B,'available');assert.deepEqual(rolled.ownLocks,[]);assert.equal(await materializeHoldExpiry(first.db,show,'A',held[0].hold_id),'unchanged');
  await first.close();first=undefined;first=await createDatabase(testUrl.toString());const restarted=await createBookingService(first.db,hub).getSeatSnapshot(show,user);assert.equal(restarted.seats.A,'available');assert.equal(restarted.revision,'2');assert.deepEqual(restarted.ownLocks,[]);
  console.log('Disposable PostgreSQL controlled SQL clock: normal, unobserved forward/rollback, committed expiry then rollback, two independent pools and application DB-runtime restart passed.');
 }finally{
  await first?.close();await second?.close();await bootstrap?.close();await control?.end();await admin.query(`drop database if exists "${name}" with (force)`);await admin.end();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
