import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { createBookingService } from '../../src/server/booking/service';
import { eventCursor, parseEventCursor, readReplayBatch } from '../../src/server/realtime/replay';
const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname!=='/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
async function main(){
 const tag=randomUUID(),show=`replay-${tag}`,other=`replay-other-${tag}`,user=`replay-user-${tag}`;
 const first=await createDatabase(url),second=await createDatabase(url),admin=new Client({connectionString:url});await admin.connect();
 const service=createBookingService(second.db,{publish:()=>{},subscribe:()=>()=>{}});
 try {
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);
  await admin.query('insert into showtimes(id,screen_id) values($1,$3),($2,$3)',[show,other,'test']);
  for(const id of [show,other])await admin.query("insert into seats(showtime_id,id,initial_status) values($1,'A','available')",[id]);
  const snapshot=await service.getSeatSnapshot(show,user);assert.equal(snapshot.revision,'0');
  // Commit strictly after the snapshot and before the first replay query.
  await service.lockSeats(user,show,['A']);await service.unlockSeats(user,show,['A'],[(await service.getSeatSnapshot(show,user)).ownLocks[0].holdId]);
  const firstPage=await readReplayBatch(first.db,show,snapshot.revision,1);assert.deepEqual(firstPage.revisions,['1']);assert.equal(firstPage.gap,false);
  assert.deepEqual((await readReplayBatch(first.db,show,snapshot.revision,1)).revisions,['1']); // Retry is repeatable, same stable cursor.
  // A later commit between pages must remain discoverable.
  await service.lockSeats(user,show,['A']);
  const secondPage=await readReplayBatch(first.db,show,'1',100);assert.deepEqual(secondPage.revisions,['2','3']);assert.equal(secondPage.gap,false);
  assert.deepEqual((await readReplayBatch(first.db,other,'0')).revisions,[]);
  const id=eventCursor(show,'2');assert.equal(parseEventCursor(id,show),'2');assert.equal(parseEventCursor(id,other),null);assert.equal(parseEventCursor(eventCursor(show,'9223372036854775808'),show),null);
  // Deletion is confined to this disposable fixture; no production retention is introduced.
  await admin.query('delete from inventory_outbox where showtime_id=$1 and revision=2',[show]);
  assert.equal((await readReplayBatch(first.db,show,'1')).gap,true);
  assert.equal((await readReplayBatch(first.db,show,'2')).gap,true);
  const reset=await readReplayBatch(first.db,show,'2',100,false);assert.equal(reset.gap,false);assert.deepEqual(reset.revisions,['3']);
  // More than nine revisions exposes accidental lexical ordering of the text alias.
  for(let i=0;i<6;i++){await service.unlockSeats(user,show,['A'],[(await service.getSeatSnapshot(show,user)).ownLocks[0].holdId]);await service.lockSeats(user,show,['A']);}
  const numeric=await readReplayBatch(first.db,show,'3');
  assert.deepEqual(numeric.revisions,Array.from({length:12},(_,i)=>String(i+4)));assert.equal(numeric.gap,false);
  console.log('PostgreSQL replay: scoped cursors, snapshot-to-replay commit, commit between pages, independent showtimes and missing-history detection passed.');
 } finally {
  await admin.query('delete from seat_locks where showtime_id=any($1::text[])',[[show,other]]);await admin.query('delete from seats where showtime_id=any($1::text[])',[[show,other]]);await admin.query('delete from showtimes where id=any($1::text[])',[[show,other]]);await admin.query('delete from users where id=$1',[user]);await admin.end();await second.close();await first.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
