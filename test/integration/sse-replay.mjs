import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import pg from 'pg';
const dbUrl=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!dbUrl || !/^postgres(?:ql)?:$/.test(new URL(dbUrl).protocol) || new URL(dbUrl).pathname!=='/cineview_booking_test')throw new Error('Use a dedicated cineview_booking_test PostgreSQL database');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const port=()=>new Promise((resolve,reject)=>{const server=createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const p=server.address().port;server.close(()=>resolve(p));});});
const ports=[await port(),await port()];while(ports[0]===ports[1])ports[1]=await port();const urls=ports.map(p=>`http://127.0.0.1:${p}`);
const show='curved-dolby', tag=randomUUID(), email=`replay-${tag}@example.test`, password='Replay-test-password-2026!';
const children=[],aborters=[];let admin, removed;
const request=(i,path,opts={})=>fetch(urls[i]+path,{...opts,signal:opts.signal??AbortSignal.timeout(12000)});
const post=(i,path,body,cookie)=>request(i,path,{method:'POST',headers:{'content-type':'application/json',origin:urls[i],...(cookie?{cookie}:{})},body:JSON.stringify(body)});
async function start(i){
 const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(ports[i])],{env:{...process.env,NODE_ENV:'production',DATABASE_URL:dbUrl,SESSION_SECRET:'replay-test-secret-with-distinct-characters-123456789',CINEVIEW_INSTANCE_ID:''},stdio:['ignore','pipe','pipe']});
 let logs='';for(const output of [child.stdout,child.stderr])output.on('data',chunk=>{logs=(logs+chunk).slice(-12000);if(process.env.CINEVIEW_TEST_DEBUG)process.stdout.write(`[${i}] ${chunk}`);});children.push(child);
 for(let n=0;n<120;n++){if(child.exitCode!==null)throw new Error(`server exited: ${logs}`);try{if((await request(i,'/api/health')).ok)return child;}catch{}await sleep(250);}throw new Error(`server failed: ${logs}`);
}
async function stop(child){if(!child||child.exitCode!==null||child.signalCode!==null)return;child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),sleep(5000)]);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
const buffers=new WeakMap();
async function nextFrame(reader){let text=buffers.get(reader)||'';for(;;){const end=text.indexOf('\n\n');if(end>=0){const raw=text.slice(0,end);text=text.slice(end+2);buffers.set(reader,text);if(raw.startsWith(':'))continue;const event=raw.match(/^event: (.+)$/m)?.[1],id=raw.match(/^id: (.+)$/m)?.[1],data=raw.match(/^data: (.+)$/m)?.[1];if(event&&data)return {event,id,data:JSON.parse(data)};continue;}const {done,value}=await reader.read();if(done)throw new Error('SSE closed');text+=new TextDecoder().decode(value);}}
async function timedFrame(reader){return Promise.race([nextFrame(reader),sleep(9000).then(()=>{throw new Error('SSE frame timeout');})]);}
async function connect(i,cursor,header=true){const aborter=new AbortController();aborters.push(aborter);const suffix=cursor&&!header?`&cursor=${encodeURIComponent(cursor)}`:'';const response=await request(i,`/api/seats/stream?showtimeId=${show}${suffix}`,{signal:aborter.signal,headers:cursor&&header?{'Last-Event-ID':cursor}:{}});assert.equal(response.status,200);return {aborter,reader:response.body.getReader()};}
async function main(){
 await start(0);let serverB=await start(1);
 assert.equal((await request(1,'/api/seats/stream?showtimeId=unknown-replay-test')).status,404);
 assert.equal((await post(0,'/api/auth/register',{email,password})).status,201);const login=await post(0,'/api/auth/login',{email,password});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
 const initial=await (await request(0,`/api/seats?showtimeId=${show}`)).json();const seat=Object.keys(initial.seats).find(id=>initial.seats[id]==='available');assert.ok(seat);
 let heldId;const action=async name=>{const response=await post(0,'/api/seats',{action:name,showtimeId:show,ids:[seat],...(name==='unlock'?{holdIds:[heldId]}:{})},cookie);assert.equal(response.status,200);const data=await response.json();if(name==='lock')heldId=data.ownLocks.find(x=>x.seatId===seat)?.holdId;return data;};
 const stream=await connect(1);const baseline=await timedFrame(stream.reader);assert.equal(baseline.event,'snapshot');assert.ok(baseline.id);assert.deepEqual(baseline.data.ownLocks,[]);stream.aborter.abort();
 const a=await action('lock'),b=await action('unlock'),c=await action('lock');
 // Browser reconnects with Last-Event-ID after three committed mutations.
 const replayStarted=Date.now();const restarted=await connect(1,baseline.id);const snap=await timedFrame(restarted.reader);assert.equal(snap.event,'snapshot');assert.equal(snap.data.seats[seat],'locked');assert.deepEqual(snap.data.ownLocks,[]);
 const wanted=[a.revision,b.revision,c.revision],received=[];let savedFirst,savedSecond,during;
 while(received.length<3){const frame=await timedFrame(restarted.reader);if(frame.event!=='inventory')continue;assert.deepEqual(Object.keys(frame.data).sort(),['revision','showtimeId']);assert.equal(frame.data.showtimeId,show);received.push(frame.data.revision);if(received.length===1){savedFirst=frame.id;during=await action('unlock');}if(received.length===2)savedSecond=frame.id;}
 assert.deepEqual(received,wanted);console.log(`Synthetic HTTP reconnect-to-three-revisions: ${Date.now()-replayStarted} ms`);
 let live;do{live=await timedFrame(restarted.reader);}while(live.event!=='inventory');assert.equal(live.data.revision,during.revision);restarted.aborter.abort();
 const duplicate=await connect(1,baseline.id);assert.equal((await timedFrame(duplicate.reader)).event,'snapshot');let duplicateFirst;do{duplicateFirst=await timedFrame(duplicate.reader);}while(duplicateFirst.event!=='inventory');assert.equal(duplicateFirst.id,savedFirst);assert.equal(duplicateFirst.data.revision,a.revision);duplicate.aborter.abort();
 // Restart the target process, commit during reconnect, then resume from the second replay event.
 await stop(serverB);serverB=await start(1);const duringReconnect=await action('lock');
 const afterRestart=await connect(1,savedSecond);assert.equal((await timedFrame(afterRestart.reader)).event,'snapshot');
 const restartedRevisions=[];while(restartedRevisions.length<3){const item=await timedFrame(afterRestart.reader);if(item.event==='inventory')restartedRevisions.push(item.data.revision);}
 assert.deepEqual(restartedRevisions,[c.revision,during.revision,duringReconnect.revision]);afterRestart.aborter.abort();
 // Force unavailable history only in this disposable fixture and restore it in finally.
 admin=new pg.Client({connectionString:dbUrl});await admin.connect();removed=(await admin.query('delete from inventory_outbox where showtime_id=$1 and revision=$2::bigint returning *',[show,c.revision])).rows[0];assert.ok(removed);
 const gap=await connect(1,savedSecond);assert.equal((await timedFrame(gap.reader)).event,'snapshot');
 const fallback=await timedFrame(gap.reader);assert.equal(fallback.event,'snapshot');assert.ok(fallback.id);assert.equal(fallback.data.revision,duringReconnect.revision);
 const released=await action('unlock');let recovered;do{recovered=await timedFrame(gap.reader);}while(recovered.event!=='inventory');assert.equal(recovered.data.revision,released.revision);gap.aborter.abort();
 // Invalid/cross-showtime cursor results in an authoritative snapshot reset.
 const bad=await connect(1,'v1.invalid.1');const reset=await timedFrame(bad.reader);assert.equal(reset.event,'snapshot');assert.ok(reset.id);bad.aborter.abort();
 // An unread connection does not block a separate live connection or booking.
 const slow=await connect(1);assert.equal((await timedFrame(slow.reader)).event,'snapshot');
 const healthy=await connect(1);assert.equal((await timedFrame(healthy.reader)).event,'snapshot');
 const whileSlow=await action('lock');let observed;do{observed=await timedFrame(healthy.reader);}while(observed.event!=='inventory');assert.equal(observed.data.revision,whileSlow.revision);
 await action('unlock');slow.aborter.abort();healthy.aborter.abort();
 // Expiry cleanup is emitted while this client is disconnected, then replayed.
 const expiryBase=await connect(1);const expirySnapshot=await timedFrame(expiryBase.reader);expiryBase.aborter.abort();
 const held=await action('lock');await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 second' where showtime_id=$1 and seat_id=$2",[show,seat]);
 const worker=spawn(process.execPath,['--import','tsx','scripts/expiry-worker.ts'],{env:{...process.env,DATABASE_URL:dbUrl,CINEVIEW_EXPIRY_POLL_MS:'100'},stdio:'ignore'});children.push(worker);
 let expired;for(let n=0;n<100;n++){const rows=await admin.query("select revision::text from inventory_outbox where showtime_id=$1 and event_type='hold-expired' and revision > $2::bigint order by revision limit 1",[show,held.revision]);if(rows.rows.length){expired=rows.rows[0].revision;break;}await sleep(100);}assert.ok(expired,'Expiry worker did not write an event');await stop(worker);
 const expiryReplay=await connect(1,expirySnapshot.id);assert.equal((await timedFrame(expiryReplay.reader)).event,'snapshot');const expiryRevisions=[];while(expiryRevisions.length<2){const frame=await timedFrame(expiryReplay.reader);if(frame.event==='inventory')expiryRevisions.push(frame.data.revision);}assert.deepEqual(expiryRevisions,[held.revision,expired]);expiryReplay.aborter.abort();
 // Exercise the actual pending-allocation service against a disconnected HTTP stream.
 const pendingBase=await connect(1);const pendingSnapshot=await timedFrame(pendingBase.reader);pendingBase.aborter.abort();
 const pendingHold=await action('lock');const owner=(await admin.query('select id from users where email=$1',[email])).rows[0].id;
 const pendingChild=spawn(process.execPath,['--import','tsx','test/integration/pending-sse-mutation.ts',owner,show,seat,heldId],{env:process.env,stdio:['ignore','pipe','pipe']});let pendingError='';pendingChild.stderr.on('data',chunk=>{pendingError+=chunk;});const exitCode=await new Promise((resolve,reject)=>{pendingChild.on('error',reject);pendingChild.on('exit',resolve);});assert.equal(exitCode,0,pendingError);
 const pendingRevision=(await admin.query("select revision::text from inventory_outbox where showtime_id=$1 and event_type='payment-allocation-created' and revision>$2::bigint order by revision limit 1",[show,pendingHold.revision])).rows[0].revision;
 const pendingReplay=await connect(1,pendingSnapshot.id);const pendingSnap=await timedFrame(pendingReplay.reader);assert.equal(pendingSnap.event,'snapshot');assert.equal(pendingSnap.data.seats[seat],'locked');assert.deepEqual(pendingSnap.data.ownLocks,[]);const pendingRevisions=[];while(pendingRevisions.length<2){const frame=await timedFrame(pendingReplay.reader);if(frame.event==='inventory')pendingRevisions.push(frame.data.revision);}assert.deepEqual(pendingRevisions,[pendingHold.revision,pendingRevision]);pendingReplay.aborter.abort();
 const releaseBase=await connect(1);const releaseSnapshot=await timedFrame(releaseBase.reader);releaseBase.aborter.abort();const operationId=(await admin.query('select operation_id from pending_payment_allocations where user_id=$1 and showtime_id=$2 and seat_id=$3 and status=$4',[owner,show,seat,'pending'])).rows[0].operation_id;
 const releaseChild=spawn(process.execPath,['--import','tsx','test/integration/pending-sse-mutation.ts',owner,show,seat,heldId,'release',operationId],{env:process.env,stdio:['ignore','pipe','pipe']});let releaseError='';releaseChild.stderr.on('data',chunk=>{releaseError+=chunk;});const releaseExit=await new Promise((resolve,reject)=>{releaseChild.on('error',reject);releaseChild.on('exit',resolve);});assert.equal(releaseExit,0,releaseError);
 const releasedRevision=(await admin.query("select revision::text from inventory_outbox where showtime_id=$1 and event_type='payment-allocation-released' and revision>$2::bigint order by revision limit 1",[show,pendingRevision])).rows[0].revision;const releaseReplay=await connect(1,releaseSnapshot.id);const releaseSnap=await timedFrame(releaseReplay.reader);assert.equal(releaseSnap.event,'snapshot');assert.equal(releaseSnap.data.seats[seat],'available');let releaseEvent;do{releaseEvent=await timedFrame(releaseReplay.reader);}while(releaseEvent.event!=='inventory');assert.equal(releaseEvent.data.revision,releasedRevision);releaseReplay.aborter.abort();

 console.log('HTTP SSE replay: offline revisions and expiry, Last-Event-ID, independent server restart, missing-history fallback, continued delivery and privacy passed.');
}
try{await main();}finally{
 for(const aborter of aborters)aborter.abort();await Promise.all(children.map(stop));
 if(!admin){admin=new pg.Client({connectionString:dbUrl});await admin.connect();}
 try{if(removed)await admin.query('insert into inventory_outbox select * from json_populate_record(null::inventory_outbox,$1::json)',[JSON.stringify(removed)]);await admin.query('delete from pending_payment_allocations where user_id in (select id from users where email=$1)',[email]);await admin.query('delete from payment_operation_transitions where operation_id in (select id from payment_operations where user_id in (select id from users where email=$1))',[email]);await admin.query('delete from payment_attempts where operation_id in (select id from payment_operations where user_id in (select id from users where email=$1))',[email]);await admin.query('delete from payment_operation_seats where operation_id in (select id from payment_operations where user_id in (select id from users where email=$1))',[email]);await admin.query('delete from payment_operations where user_id in (select id from users where email=$1)',[email]);await admin.query('delete from seat_locks where user_id in (select id from users where email=$1)',[email]);await admin.query('delete from sessions where user_id in (select id from users where email=$1)',[email]);await admin.query('delete from users where email=$1',[email]);}finally{await admin.end();}
}
