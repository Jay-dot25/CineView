import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/db/schema';
import { createServer, connect } from 'node:net';
import { createDatabase } from '../../src/server/db';
import { createBookingService } from '../../src/server/booking/service';
import { materializeHoldExpiry } from '../../src/server/booking/materializeHoldExpiry';
import { expireHoldBatch } from '../../src/server/workers/holdExpiry';

async function main(){
const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || !['127.0.0.1','localhost'].includes(new URL(url).hostname) || new URL(url).pathname!=='/cineview_booking_test')throw Error('Use dedicated local cineview_booking_test');
const tag=randomUUID().replaceAll('-',''), show=`atomic-${tag}`, user=`atomic-user-${tag}`, application=`atomic_${tag}`;
const dburl=new URL(url);dburl.searchParams.set('application_name',application);
const a=await createDatabase(dburl.toString()), b=await createDatabase(dburl.toString()), admin=new Client({connectionString:url});await admin.connect();
const hub={publish:()=>{},subscribe:()=>()=>{}};
const service=createBookingService(a.db,hub);
const snapshot=()=>service.getSeatSnapshot(show,user);
const holdId=async(seat:string)=>String((await admin.query('select hold_id from seat_locks where showtime_id=$1 and seat_id=$2',[show,seat])).rows[0].hold_id);
const create=async(seat:string,expired=true)=>{await service.lockSeats(user,show,[seat]);const id=await holdId(seat);if(expired)await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 minute' where showtime_id=$1 and seat_id=$2",[show,seat]);return id;};
const state=async(seat:string)=>{const s=await snapshot();const events=(await admin.query('select revision::text,event_type,payload from inventory_outbox where showtime_id=$1 order by inventory_outbox.revision',[show])).rows;const locks=await admin.query('select hold_id from seat_locks where showtime_id=$1 and seat_id=$2',[show,seat]);return {s,events,locks:locks.rowCount};};
// Inspect committed revision without triggering the production snapshot's expiry materialization.
const version=async()=>Number((await admin.query('select coalesce((select revision from inventory_revisions where showtime_id=$1),0) as revision',[show])).rows[0].revision);
const check=async(seat:string,rev:number,status:string,exists:boolean,lastEvent?:string)=>{const v=await state(seat);assert.equal(v.s.revision,String(rev));assert.equal(v.s.seats[seat],status);assert.equal(!!v.locks,exists);assert.equal(v.events.length,rev);if(lastEvent)assert.equal(v.events.at(-1).event_type,lastEvent);assert.deepEqual(v.events.map((e:{revision:string})=>Number(e.revision)),Array.from({length:rev},(_,i)=>i+1));assert.ok(v.events.every((e:{payload:unknown})=>JSON.stringify(e.payload)==='{}'));};
const exp=(seat:string,id:string,db=a.db)=>materializeHoldExpiry(db,show,seat,id);
try {
 await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)',[user,`${user}@test.invalid`,'test']);
 await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);
 await admin.query("insert into seats(showtime_id,id,initial_status) select $1,id,'available' from unnest($2::text[]) id",[show,['A','B','C','D','E','F','G','H','I','J']]);
 let id=await create('A'),r=await version();assert.equal(await exp('A',id),'expired');assert.equal(await exp('A',id,b.db),'unchanged');await check('A',r+1,'available',false,'hold-expired');
 id=await create('B',false);r=await version();assert.equal(await exp('B',id),'unchanged');await check('B',r,'locked',true);
 id=await create('C');r=await version();assert.deepEqual((await Promise.all([exp('C',id),exp('C',id,b.db)])).sort(),['expired','unchanged']);await check('C',r+1,'available',false,'hold-expired');
 // Two distinct implementations contend on the same actual seat row.
 id=await create('D');r=await version();const [atomic,worker]=await Promise.all([exp('D',id),expireHoldBatch(b.db,1)]);assert.ok(atomic==='expired'||worker.seats>0);assert.equal(await exp('D',id),'unchanged');await check('D',r+1,'available',false,'hold-expired');
 id=await create('E');r=await version();const rejected=service.confirmBooking(user,show,['E'],`expired-${tag}`).then(()=>null,e=>e);const [err]=await Promise.all([rejected,exp('E',id,b.db)]);assert.equal(err?.status,409);assert.equal(await exp('E',id),'unchanged');await check('E',r+1,'available',false,'hold-expired');
 id=await create('F',false);r=await version();const [booked,maybe]=await Promise.all([service.confirmBooking(user,show,['F'],`active-${tag}`),exp('F',id,b.db)]);assert.ok(booked.bookingId);assert.equal(maybe,'unchanged');await check('F',r+1,'booked',false);
 id=await create('G');r=await version();
 const fn=`atomic_fail_${tag}`,trigger=`atomic_trigger_${tag}`;
 await admin.query(`create function "${fn}"() returns trigger language plpgsql as $$ begin if NEW.showtime_id = '${show}' and NEW.event_type = 'hold-expired' then raise exception 'atomic failure'; end if; return NEW; end $$`);
 await admin.query(`create trigger "${trigger}" before insert on inventory_outbox for each row execute function "${fn}"()`);
 try{await assert.rejects(exp('G',id));await assert.rejects(snapshot());assert.equal(await version(),r);assert.equal(Number((await admin.query('select count(*) from seat_locks where hold_id=$1',[id])).rows[0].count),1);}finally{await admin.query(`drop trigger if exists "${trigger}" on inventory_outbox`);await admin.query(`drop function if exists "${fn}"()`);}
 assert.equal(await exp('G',id),'expired');await check('G',r+1,'available',false,'hold-expired');
 // The caller loses its result after an actual committed transaction; this is
 // not a network-level injection at PostgreSQL's COMMIT acknowledgement.
 id=await create('H');r=await version();await assert.rejects((async()=>{assert.equal(await exp('H',id),'expired');throw Error('caller lost response after commit');})());assert.equal(await exp('H',id,b.db),'unchanged');await check('H',r+1,'available',false,'hold-expired');
 // Old identity cannot delete a later hold on the same seat.
 await service.lockSeats(user,show,['H']);const replacement=await holdId('H');assert.notEqual(id,replacement);r=await version();assert.equal(await exp('H',id),'unchanged');await check('H',r,'locked',true);
 // Isolated demonstration only: commit expiry first, then map to a 409.
 // This is not wired into createBookingService.confirmBooking.
 id=await create('I');r=await version();
 const rejectAfterExpiry=async()=>{await exp('I',id);return service.confirmBooking(user,show,['I'],`rejection-${tag}`);};
 await assert.rejects(rejectAfterExpiry(),(e:{status:number})=>e.status===409);await check('I',r+1,'available',false,'hold-expired');
 await assert.rejects(rejectAfterExpiry(),(e:{status:number})=>e.status===409);await check('I',r+1,'available',false,'hold-expired');
 // A TCP proxy drops the connection when PostgreSQL's COMMIT command-complete
 // reaches the proxy, before the driver receives that acknowledgement.
 id=await create('J');r=await version();let armed=false,dropped=false;const proxySockets=new Set<import('node:net').Socket>();
 const proxy=createServer(client=>{const upstream=connect(Number(new URL(url).port),new URL(url).hostname);proxySockets.add(client);proxySockets.add(upstream);client.on('close',()=>proxySockets.delete(client));upstream.on('close',()=>proxySockets.delete(upstream));client.on('error',()=>{});upstream.on('error',()=>client.destroy());client.pipe(upstream);upstream.on('data',chunk=>{if(armed&&chunk.includes(Buffer.from('COMMIT\0'))){armed=false;dropped=true;client.destroy();upstream.destroy();}else client.write(chunk);});upstream.on('end',()=>client.end());});
 await new Promise<void>(resolve=>proxy.listen(0,'127.0.0.1',resolve));const proxyUrl=new URL(url);proxyUrl.port=String((proxy.address() as import('node:net').AddressInfo).port);
 const proxiedPool=new Pool({connectionString:proxyUrl.toString()});proxiedPool.on('error',()=>{});proxiedPool.on('connect',client=>client.on('error',()=>{}));const proxied=drizzle(proxiedPool,{schema});
 try{armed=true;await assert.rejects(Promise.race([exp('J',id,proxied),new Promise((_,reject)=>setTimeout(()=>reject(Error('proxy test timed out')),10000).unref())]));assert.ok(dropped,'proxy did not drop the actual PostgreSQL COMMIT response');await check('J',r+1,'available',false,'hold-expired');assert.equal(await exp('J',id,b.db),'unchanged');await check('J',r+1,'available',false,'hold-expired');}
 finally{armed=false;for(const socket of proxySockets)socket.destroy();await proxiedPool.end();await new Promise<void>(resolve=>proxy.close(()=>resolve()));}
 console.log('PostgreSQL COMMIT acknowledgement lost through TCP proxy; committed state and idempotent retry verified.');
 // Observe actual lock wait, not an assumed fixed sleep.
 const blocker=new Client({connectionString:url});await blocker.connect();await blocker.query('begin');await blocker.query('select id from showtimes where id=$1 for no key update',[show]);
 try{const start=performance.now(),pending=exp('H',replacement);const deadline=performance.now()+5000;let waiting=false;while(performance.now()<deadline){const result=await admin.query("select count(*)::int n from pg_stat_activity where application_name=$1 and wait_event_type='Lock'",[application]);if(result.rows[0].n){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(waiting,'expected a database gate lock wait');const waitMs=performance.now()-start;await blocker.query('commit');assert.equal(await pending,'unchanged');console.log(`Observed gate wait >= ${waitMs.toFixed(2)} ms; total ${(performance.now()-start).toFixed(2)} ms.`);}finally{await blocker.query('rollback').catch(()=>{});await blocker.end();}
 const timings:number[]=[];const start=performance.now();await Promise.all(Array.from({length:20},async(_,i)=>{const t=performance.now();assert.equal(await exp('H',replacement,i%2?a.db:b.db),'unchanged');timings.push(performance.now()-t);}));timings.sort((x,y)=>x-y);console.log(`Synthetic same-showtime 20 concurrent no-op transactions: total ${(performance.now()-start).toFixed(2)} ms, p50 ${timings[10].toFixed(2)} ms, p95 ${timings[18].toFixed(2)} ms; not capacity.`);
 console.log('Atomic expiry: independent pools, identity, duplicate/races, rollback and caller-lost-result retry passed.');
}finally{
 await admin.query('delete from idempotency_keys where user_id=$1',[user]);await admin.query('delete from booking_seats where showtime_id=$1',[show]);await admin.query('delete from bookings where showtime_id=$1',[show]);await admin.query('delete from seat_locks where showtime_id=$1',[show]);await admin.query('delete from seats where showtime_id=$1',[show]);await admin.query('delete from showtimes where id=$1',[show]);await admin.query('delete from users where id=$1',[user]);await admin.end();await b.close();await a.close();
}

}
main().catch(error=>{console.error(error);process.exitCode=1;});
