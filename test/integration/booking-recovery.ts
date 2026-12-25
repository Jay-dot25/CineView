import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer, connect, type Socket, type AddressInfo} from 'node:net';
import {Client,Pool} from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import * as schema from '../../src/db/schema';
import {createDatabase} from '../../src/server/db';
import {createBookingService} from '../../src/server/booking/service';
import {SandboxPaymentProvider} from '../../src/server/booking/payment';

async function main(){
 const url=process.env.CINEVIEW_TEST_DATABASE_URL;if(!url||!['127.0.0.1','localhost'].includes(new URL(url).hostname)||new URL(url).pathname!=='/cineview_booking_test')throw Error('Use dedicated local cineview_booking_test');
 const tag=randomUUID().replaceAll('-',''),show=`recovery-${tag}`,u=`recovery-u-${tag}`,v=`recovery-v-${tag}`;
 const first=await createDatabase(url),second=await createDatabase(url),admin=new Client({connectionString:url});await admin.connect();const hub={publish:()=>{},subscribe:()=>()=>{}};
 const realPayment=new SandboxPaymentProvider();let charges=0;const payment={capabilities:realPayment.capabilities,charge:async(input:{amount:number;idempotencyKey:string})=>{charges++;return realPayment.charge(input);}};
 const a=createBookingService(first.db,hub,payment),b=createBookingService(second.db,hub,payment);
 async function rows(){return (await admin.query('select revision::text,event_type from inventory_outbox where showtime_id=$1 order by inventory_outbox.revision',[show])).rows;}
 async function fault(mode:'before'|'after',action:(service:ReturnType<typeof createBookingService>)=>Promise<unknown>){
  let dropped=false;const sockets=new Set<Socket>(),target=new URL(url!);
  const server=createServer(client=>{const upstream=connect(Number(target.port),target.hostname);sockets.add(client);sockets.add(upstream);client.on('close',()=>sockets.delete(client));upstream.on('close',()=>sockets.delete(upstream));client.on('error',()=>{});upstream.on('error',()=>client.destroy());client.on('data',chunk=>{if(mode==='before' && chunk.toString('latin1').toLowerCase().includes('commit\0')){dropped=true;client.destroy();upstream.destroy();}else upstream.write(chunk);});client.on('end',()=>upstream.end());upstream.on('data',chunk=>{if(mode==='after'&&chunk.includes(Buffer.from('COMMIT\0'))){dropped=true;client.destroy();upstream.destroy();}else client.write(chunk);});upstream.on('end',()=>client.end());});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const proxy=new URL(url!);proxy.port=String((server.address() as AddressInfo).port);const pool=new Pool({connectionString:proxy.toString()});pool.on('error',()=>{});pool.on('connect',client=>client.on('error',()=>{}));
  try{const svc=createBookingService(drizzle(pool,{schema}),hub,payment);await assert.rejects(Promise.race([action(svc),new Promise((_,reject)=>setTimeout(()=>reject(Error('fault timeout')),10000).unref())]));assert.ok(dropped,`did not intercept ${mode} commit`);}finally{for(const socket of sockets)socket.destroy();await pool.end();await new Promise<void>(resolve=>server.close(()=>resolve()));}
 }
 try{
  await admin.query('insert into users(id,email,password_hash) values($1,$2,$3),($4,$5,$3)',[u,`${u}@test.invalid`,'test',v,`${v}@test.invalid`]);await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);await admin.query("insert into seats(showtime_id,id,initial_status) values($1,'A','available'),($1,'B','available'),($1,'C','available')",[show]);
  await a.lockSeats(u,show,['A']);const key=`lost-ack-${tag}`;await fault('after',svc=>svc.confirmBooking(u,show,['A'],key));let events=await rows();assert.deepEqual(events.map(x=>x.event_type),['hold-created','booking-confirmed']);assert.equal(charges,1);
  const booked=await b.confirmBooking(u,show,['A'],key);assert.equal(charges,1);assert.equal((await rows()).length,events.length);assert.equal((await admin.query('select count(*)::int n from booking_seats where showtime_id=$1 and seat_id=$2',[show,'A'])).rows[0].n,1);assert.deepEqual((await a.getSeatSnapshot(show,u)).ownLocks,[]);
  await assert.rejects(a.cancelBooking(v,booked.bookingId),(e:{status:number})=>e.status===403);await fault('after',svc=>svc.cancelBooking(u,booked.bookingId));events=await rows();assert.equal(events.at(-1).event_type,'booking-cancelled');const n=events.length;await Promise.all([a.cancelBooking(u,booked.bookingId),b.cancelBooking(u,booked.bookingId)]);assert.equal((await rows()).length,n);await assert.rejects(a.cancelBooking(v,booked.bookingId),(e:{status:number})=>e.status===403);assert.equal((await a.getSeatSnapshot(show,u)).seats.A,'available');
  await a.lockSeats(u,show,['B']);const beforeCount=charges,before=await rows(),key2=`no-commit-${tag}`;await fault('before',svc=>svc.confirmBooking(u,show,['B'],key2));assert.equal((await rows()).length,before.length);assert.equal((await a.getSeatSnapshot(show,u)).seats.B,'locked');const retried=await b.confirmBooking(u,show,['B'],key2);assert.ok(retried.bookingId);assert.equal((await rows()).length,before.length+1);assert.equal((await admin.query('select count(*)::int n from booking_seats where showtime_id=$1 and seat_id=$2',[show,'B'])).rows[0].n,1);
  await a.lockSeats(u,show,['C']);const releaseId=(await a.getSeatSnapshot(show,u)).ownLocks.find(x=>x.seatId==='C')!.holdId;const releaseBefore=await rows();await fault('after',svc=>svc.unlockSeats(u,show,['C'],[releaseId]));const releaseCommitted=await rows();assert.equal(releaseCommitted.length,releaseBefore.length+1);assert.equal(releaseCommitted.at(-1).event_type,'hold-released');await b.unlockSeats(u,show,['C'],[releaseId]);assert.equal((await rows()).length,releaseCommitted.length);assert.equal((await a.getSeatSnapshot(show,u)).seats.C,'available');
  // The sandbox is a function invocation, not a real payment ledger. The
  // rolled-back transaction calls it again on retry; do not claim otherwise.
  assert.equal(charges-beforeCount,2);console.log('Before-COMMIT abort: sandbox charge invoked twice on retry with the same key; no real payment was made.');
  console.log('PostgreSQL: production confirmation lost COMMIT ack retry, one booking/event and cancellation lost ack/authorized repeats passed.');
 }finally{await admin.query('delete from idempotency_keys where user_id=any($1::text[])',[[u,v]]);await admin.query('delete from booking_seats where showtime_id=$1',[show]);await admin.query('delete from bookings where showtime_id=$1',[show]);await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=any($1::text[])',[[u,v]]);await admin.end();await second.close();await first.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
