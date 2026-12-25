import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {createDatabase} from '../../src/server/db';
import {createBookingService} from '../../src/server/booking/service';

// Acceptance regression: delayed release carries its original hold identity.
async function main(){
 const url=process.env.CINEVIEW_TEST_DATABASE_URL;if(!url||!['127.0.0.1','localhost'].includes(new URL(url).hostname)||new URL(url).pathname!=='/cineview_booking_test')throw Error('Use dedicated local cineview_booking_test');
 const tag=randomUUID(),show=`release-identity-${tag}`,user=`release-user-${tag}`;const first=await createDatabase(url),second=await createDatabase(url),admin=new Client({connectionString:url});await admin.connect();const hub={publish:()=>{},subscribe:()=>()=>{}};const a=createBookingService(first.db,hub),b=createBookingService(second.db,hub);
 try{
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);await admin.query("insert into seats(showtime_id,id,initial_status) values($1,'A','available')",[show]);
  await a.lockSeats(user,show,['A']);const old=(await admin.query('select hold_id from seat_locks where showtime_id=$1',[show])).rows[0].hold_id;
  await a.unlockSeats(user,show,['A'],[old]);await b.lockSeats(user,show,['A']);const replacement=(await admin.query('select hold_id from seat_locks where showtime_id=$1',[show])).rows[0].hold_id;assert.notEqual(old,replacement);
  // Repeat the original identity-bound call after replacement creation.
  await a.unlockSeats(user,show,['A'],[old]);const final=await admin.query('select hold_id from seat_locks where showtime_id=$1',[show]);assert.equal(final.rowCount,1,'delayed seat-only release deleted the replacement hold');assert.equal(final.rows[0].hold_id,replacement);
  console.log('Delayed release did not remove replacement.');
 }finally{await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=$1',[user]);await admin.end();await second.close();await first.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
