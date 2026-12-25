import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { createBookingService, readSeatSnapshot } from '../../src/server/booking/service';

const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname!=='/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
async function main(){
 const tag=randomUUID(),show=`snapshot-${tag}`,other=`snapshot-other-${tag}`,user=`snapshot-user-${tag}`;
 const first=await createDatabase(url),second=await createDatabase(url),admin=new Client({connectionString:url});await admin.connect();
 const service=createBookingService(second.db,{publish:()=>{},subscribe:()=>()=>{}});
 try {
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);
  await admin.query('insert into showtimes(id,screen_id) values($1,$3),($2,$3)',[show,other,'test']);
  for(const id of [show,other])await admin.query("insert into seats(showtime_id,id,initial_status) values($1,'A','available')",[id]);
  let pinned!:()=>void, resume!:()=>void;
  const pinnedBarrier=new Promise<void>(resolve=>{pinned=resolve;}), resumeBarrier=new Promise<void>(resolve=>{resume=resolve;});
  // A real PostgreSQL RR transaction pins its snapshot before the other pool
  // commits. No timer or mock is used to orchestrate the write.
  const oldSnapshot=first.db.transaction(async tx=>{
   await tx.execute(sql`select id from showtimes where id=${show}`);
   pinned();await resumeBarrier;
   return readSeatSnapshot(tx,show,user);
  },{isolationLevel:'repeatable read',accessMode:'read only'});
  await pinnedBarrier;
  try { await service.lockSeats(user,show,['A']); } finally { resume(); }
  const old=await oldSnapshot, fresh=await service.getSeatSnapshot(show,user);
  assert.equal(old.revision,'0');assert.equal(old.seats.A,'available');assert.deepEqual(old.ownLocks,[]);
  assert.equal(fresh.revision,'1');assert.match(fresh.snapshotTime,/^[0-9]+$/);assert.equal(fresh.seats.A,'locked');assert.equal(fresh.ownLocks[0].seatId,'A');
  const guest=await service.getSeatSnapshot(show);assert.deepEqual(guest.ownLocks,[]);assert.equal(guest.seats.A,'locked');
  const independent=await service.getSeatSnapshot(other);assert.equal(independent.revision,'0');assert.equal(independent.seats.A,'available');
  // Demonstrate bigint values beyond JS safe integers remain exact across a write.
  await admin.query("update inventory_revisions set revision=9007199254740992 where showtime_id=$1",[show]);
  await service.unlockSeats(user,show,['A'],[fresh.ownLocks[0].holdId]);
  const large=await service.getSeatSnapshot(show);assert.equal(large.revision,'9007199254740993');assert.equal(large.seats.A,'available');
  const outbox=await admin.query("select revision::text from inventory_outbox where showtime_id=$1 and event_type='hold-released'",[show]);assert.equal(outbox.rows[0].revision,'9007199254740993');
  const samples:number[]=[];for(let n=0;n<30;n++){const start=performance.now();await service.getSeatSnapshot(show,user);samples.push(performance.now()-start);}samples.sort((a,b)=>a-b);
  console.log(`Synthetic single-seat snapshot timing: median ${samples[15].toFixed(2)} ms, p95 ${samples[28].toFixed(2)} ms (30 sequential reads).`);
  console.log('PostgreSQL snapshot: repeatable-read barrier, revision/state consistency, showtime isolation, privacy and bigint precision passed.');
 } finally {
  await admin.query('delete from seat_locks where showtime_id=any($1::text[])',[[show,other]]);await admin.query('delete from seats where showtime_id=any($1::text[])',[[show,other]]);await admin.query('delete from showtimes where id=any($1::text[])',[[show,other]]);await admin.query('delete from users where id=$1',[user]);await admin.end();await second.close();await first.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
