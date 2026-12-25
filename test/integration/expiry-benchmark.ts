import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { expireHoldBatch } from '../../src/server/workers/holdExpiry';
const url = process.env.CINEVIEW_TEST_DATABASE_URL;
if (!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname !== '/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
async function main() {
 const tag=randomUUID(), show=`expiry-bench-${tag}`, user=`expiry-bench-user-${tag}`;
 const runtime=await createDatabase(url), admin=new Client({connectionString:url}); await admin.connect();
 try {
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);
  await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);
  await admin.query("insert into seats(showtime_id,id,initial_status) select $1, lpad(n::text,5,'0'), 'available' from generate_series(1,1000) n",[show]);
  await admin.query("insert into seat_locks(showtime_id,seat_id,user_id,expires_at) select $1,id,$2,clock_timestamp()-interval '1 second' from seats where showtime_id=$1",[show,user]);
  const plan=await admin.query("explain (analyze, buffers) select s.showtime_id,s.id from seats s join seat_locks l on l.showtime_id=s.showtime_id and l.seat_id=s.id where l.expires_at <= clock_timestamp() order by s.showtime_id,s.id limit 50 for update of s skip locked");
  console.log('Expiry query plan (1,000 expired test holds):\n'+plan.rows.map(row=>row['QUERY PLAN']).join('\n'));
  const samples:number[]=[]; let processed=0; const start=performance.now();
  while(processed<1000){const t=performance.now(),result=await expireHoldBatch(runtime.db,50);samples.push(performance.now()-t);processed+=result.seats;if(!result.seats)throw new Error('Benchmark made no progress');}
  const elapsed=performance.now()-start; samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({benchmark:'expiry_batch',holds:processed,batchSize:50,batches:samples.length,totalMs:+elapsed.toFixed(2),medianMs:+samples[Math.floor(samples.length/2)].toFixed(2),p95Ms:+samples[Math.ceil(samples.length*0.95)-1].toFixed(2)}));
 } finally {
  await admin.query('delete from seat_locks where showtime_id=$1',[show]); await admin.query('delete from seats where showtime_id=$1',[show]); await admin.query('delete from showtimes where id=$1',[show]); await admin.query('delete from users where id=$1',[user]); await admin.end(); await runtime.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
