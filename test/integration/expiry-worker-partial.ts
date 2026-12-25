import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {createDatabase} from '../../src/server/db';
import {expireHoldBatch} from '../../src/server/workers/holdExpiry';

async function main(){
 const url=process.env.CINEVIEW_TEST_DATABASE_URL;if(!url||!['127.0.0.1','localhost'].includes(new URL(url).hostname)||new URL(url).pathname!=='/cineview_booking_test')throw Error('Use dedicated local cineview_booking_test');
 const tag=randomUUID().replaceAll('-',''),show=`partial-${tag}`,user=`partial-user-${tag}`,fn=`partial_fail_${tag}`,trigger=`partial_trigger_${tag}`;
 const dburl=new URL(url);dburl.searchParams.set('application_name',`worker_partial_${tag}`);const first=await createDatabase(dburl.toString()),second=await createDatabase(dburl.toString()),admin=new Client({connectionString:url}),blocker=new Client({connectionString:url});await admin.connect();await blocker.connect();
 const events=async()=>(await admin.query('select revision::text,event_type from inventory_outbox where showtime_id=$1 order by inventory_outbox.revision',[show])).rows;
 try{
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);await admin.query("insert into seats(showtime_id,id,initial_status) select $1,id,'available' from unnest($2::text[]) id",[show,['A','B','C','D']]);await admin.query("insert into seat_locks(showtime_id,seat_id,user_id,expires_at) select $1,id,$2,clock_timestamp()-interval '1 minute' from seats where showtime_id=$1 and id in ('A','B','C')",[show,user]);
  await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if NEW.showtime_id='${show}' and NEW.event_type='hold-expired' and NEW.revision=2 then raise exception 'partial batch failure'; end if; return NEW; end $$`);await admin.query(`create trigger "${trigger}" before insert on inventory_outbox for each row execute function "${fn}"()`);
  await assert.rejects(expireHoldBatch(first.db,3));assert.deepEqual((await events()).map(x=>x.event_type),['hold-expired']);assert.deepEqual((await admin.query('select seat_id from seat_locks where showtime_id=$1 order by seat_id',[show])).rows.map(x=>x.seat_id),['B','C']);
  await admin.query(`drop trigger "${trigger}" on inventory_outbox`);await admin.query(`drop function "${fn}"()`);await Promise.all([expireHoldBatch(first.db,3),expireHoldBatch(second.db,3)]);await expireHoldBatch(first.db,3);assert.deepEqual((await events()).map(x=>x.revision),['1','2','3']);assert.equal((await admin.query('select count(*)::int n from seat_locks where showtime_id=$1',[show])).rows[0].n,0);
  await admin.query("insert into seat_locks(showtime_id,seat_id,user_id,expires_at) values($1,'D',$2,clock_timestamp()-interval '1 minute')",[show,user]);const old=(await admin.query("select hold_id from seat_locks where showtime_id=$1 and seat_id='D'",[show])).rows[0].hold_id;
  await blocker.query('begin');await blocker.query('select id from showtimes where id=$1 for no key update',[show]);const waiting=expireHoldBatch(first.db,1);
  const end=Date.now()+5000;let locked=false;while(Date.now()<end){const r=await admin.query("select count(*)::int n from pg_stat_activity where application_name=$1 and wait_event_type='Lock'",[`worker_partial_${tag}`]);if(r.rows[0].n){locked=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(locked,'worker did not wait on showtime gate');
  await blocker.query("delete from seat_locks where showtime_id=$1 and seat_id='D'",[show]);await blocker.query("insert into seat_locks(showtime_id,seat_id,user_id,expires_at) values($1,'D',$2,clock_timestamp()+interval '3 minutes')",[show,user]);await blocker.query('commit');assert.equal((await waiting).seats,0);const replacement=(await admin.query("select hold_id from seat_locks where showtime_id=$1 and seat_id='D'",[show])).rows[0].hold_id;assert.notEqual(old,replacement);assert.equal((await events()).length,3);
  console.log('Worker partial commits, failure/retry, overlapping workers and replaced candidate preservation passed.');
 }finally{await blocker.query('rollback').catch(()=>{});await admin.query(`drop trigger if exists "${trigger}" on inventory_outbox`);await admin.query(`drop function if exists "${fn}"()`);await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=$1',[user]);await blocker.end();await admin.end();await second.close();await first.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
