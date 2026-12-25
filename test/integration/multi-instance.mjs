import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import pg from 'pg';

// Two real application processes share PostgreSQL; test both consumer configurations.
const dbUrl=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!dbUrl || !/^postgres(?:ql)?:$/.test(new URL(dbUrl).protocol) || new URL(dbUrl).pathname!=='/cineview_booking_test') throw new Error('Use a dedicated cineview_booking_test PostgreSQL database');
// Read port before closing the socket.
const availablePort=()=>new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const aPort=await availablePort();let bPort=await availablePort();while(bPort===aPort)bPort=await availablePort();const show='curved-dolby';
const urls=[`http://127.0.0.1:${aPort}`,`http://127.0.0.1:${bPort}`];
const durable=process.env.CINEVIEW_TEST_DURABLE==='1';
const tag=randomUUID(), users=[`multi-a-${tag}@example.test`,`multi-b-${tag}@example.test`];
const secret='multi-instance-test-secret-unique-characters-123456789';
const children=[];let streamAbort, streamAbortA;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const request=(base,path,opts={})=>fetch(base+path,{...opts,signal:opts.signal??AbortSignal.timeout(12000)});
const post=(base,path,body,cookie)=>request(base,path,{method:'POST',headers:{'content-type':'application/json',origin:base,...(cookie?{cookie}:{})},body:JSON.stringify(body)});
async function start(i){
 const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(i ? bPort : aPort)],{env:{...process.env,NODE_ENV:'production',DATABASE_URL:dbUrl,SESSION_SECRET:secret,...(durable?{CINEVIEW_INSTANCE_ID:`test-${tag}-${i}`}:{})},stdio:['ignore','pipe','pipe']});
 let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{logs=(logs+chunk).slice(-12000);if(process.env.CINEVIEW_TEST_DEBUG)process.stdout.write(`[server ${i}] ${chunk}`);});children.push(child);
 for(let n=0;n<120;n++){if(child.exitCode!==null)throw new Error(`server ${i} exited: ${logs}`);try{if((await request(urls[i],'/api/health')).ok)return child;}catch{}await sleep(250);}throw new Error(`server ${i} failed to start: ${logs}`);
}
async function stop(child){if(!child||child.exitCode!==null)return;child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),sleep(5000)]);if(child.exitCode===null)child.kill('SIGKILL');}
async function login(base,email){const password='Multi-instance-test-pass-2026!';assert.equal((await post(base,'/api/auth/register',{email,password})).status,201);const res=await post(base,'/api/auth/login',{email,password});assert.equal(res.status,200);return res.headers.get('set-cookie').split(';')[0];}
const streamBuffers=new WeakMap();
async function readEvent(reader){let text=streamBuffers.get(reader)||'';while(true){let end;while((end=text.indexOf('\n\n'))>=0){const frame=text.slice(0,end);text=text.slice(end+2);const match=frame.match(/(?:^|\n)data: ([^\n]+)(?:\n|$)/);if(match){const value=JSON.parse(match[1]);if(value.seats){streamBuffers.set(reader,text);return value;}}}const {done,value}=await reader.read();if(done)throw new Error('SSE closed');text+=new TextDecoder().decode(value);}}
let db;
try{
 await start(0);let serverB=await start(1);const [cookieA,cookieB]=await Promise.all([login(urls[0],users[0]),login(urls[1],users[1])]);
 const initial=await (await request(urls[0],`/api/seats?showtimeId=${show}`)).json();const ids=Object.keys(initial.seats).filter(id=>initial.seats[id]==='available').slice(0,3);assert.equal(ids.length,3);
 const tokens=new Map();const act=async(i,cookie,action,seats)=>{const owned=tokens.get(cookie)??new Map();tokens.set(cookie,owned);const response=await post(urls[i],'/api/seats',{action,showtimeId:show,ids:seats,...(action==='unlock'?{holdIds:seats.map(id=>owned.get(id))}:{})},cookie);if(action==='lock'&&response.ok){const body=await response.clone().json();for(const item of body.ownLocks)owned.set(item.seatId,item.holdId);}return response;};
 const race=await Promise.all([act(0,cookieA,'lock',[ids[0]]),act(1,cookieB,'lock',[ids[0]])]);assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
 const winner=race[0].status===200?0:1;assert.equal((await act(winner,winner?cookieB:cookieA,'unlock',[ids[0]])).status,200);
 const groups=await Promise.all([act(0,cookieA,'lock',[ids[0],ids[1]]),act(1,cookieB,'lock',[ids[1],ids[2]])]);assert.deepEqual(groups.map(x=>x.status).sort(),[200,409]);
 const groupWinner=groups[0].status===200?0:1, groupIds=groupWinner===0?ids.slice(0,2):ids.slice(1,3),extra=groupWinner===0?ids[2]:ids[0];
 assert.equal((await (await request(urls[1],`/api/seats?showtimeId=${show}`)).json()).seats[extra],'available');
 assert.equal((await act(groupWinner,groupWinner?cookieB:cookieA,'unlock',groupIds)).status,200);
 // Compare local-only behavior with the opt-in PostgreSQL polling bridge.
 streamAbort=new AbortController();const response=await request(urls[1],`/api/seats/stream?showtimeId=${show}`,{signal:streamAbort.signal});assert.equal(response.status,200);const reader=response.body.getReader();const before=await readEvent(reader);assert.deepEqual(before.ownLocks,[]);
 if(durable){streamAbortA=new AbortController();const resA=await request(urls[0],`/api/seats/stream?showtimeId=${show}`,{signal:streamAbortA.signal,headers:{cookie:cookieA}});assert.equal(resA.status,200);var readerA=resA.body.getReader();await readEvent(readerA);}
 let progressBefore=null;if(durable){const pgClient=new pg.Client({connectionString:dbUrl});await pgClient.connect();try{const r=await pgClient.query('select revision::text from inventory_consumer_progress where consumer_id=$1 and showtime_id=$2',[`test-${tag}-1`,show]);progressBefore=r.rows[0]?.revision??null;}finally{await pgClient.end();}}
 const startedA=Date.now();const holdResponse=await act(0,cookieA,'lock',[ids[0]]);assert.equal(holdResponse.status,200);const committedRevision=(await holdResponse.clone().json()).revision;
 const otherView=await (await request(urls[1],`/api/seats?showtimeId=${show}`,{headers:{cookie:cookieB}})).json();
 assert.equal(otherView.seats[ids[0]],'locked');assert.deepEqual(otherView.ownLocks,[]);
 if(durable){
  const findSeat=async(r,id,status)=>{for(;;){const event=await readEvent(r);if(event.seats[id]===status)return event;}};
  const update=await Promise.race([findSeat(reader,ids[0],'locked'),sleep(9000).then(()=>{throw new Error('No immediate A to B delivery');})]);assert.deepEqual(update.ownLocks,[]);const latencyAB=Date.now()-startedA;
  const traceClient=new pg.Client({connectionString:dbUrl});await traceClient.connect();try{let progressAfter=null;for(let n=0;n<100;n++){const q=await traceClient.query('select revision::text from inventory_consumer_progress where consumer_id=$1 and showtime_id=$2',[`test-${tag}-1`,show]);progressAfter=q.rows[0]?.revision??null;if(progressAfter&&BigInt(progressAfter)>=BigInt(committedRevision))break;await sleep(100);}assert.ok(progressAfter&&BigInt(progressAfter)>=BigInt(committedRevision),'Observer consumer checkpoint did not reach committed revision');const outbox=(await traceClient.query('select id,revision::text from inventory_outbox where showtime_id=$1 and revision=$2::bigint',[show,committedRevision])).rows[0];assert.ok(outbox);console.log(JSON.stringify({test:'durable_consumer_trace',instance:`test-${tag}-1`,showtime:show,outboxId:outbox.id,revision:committedRevision,checkpointBefore:progressBefore,checkpointAfter:progressAfter,sseSnapshotRevision:update.revision,latencyMs:latencyAB}));}finally{await traceClient.end();}

  const startedB=Date.now();assert.equal((await act(1,cookieB,'lock',[ids[1]])).status,200);
  const reverse=await Promise.race([findSeat(readerA,ids[1],'locked'),sleep(9000).then(()=>{throw new Error('No immediate B to A delivery');})]);assert.deepEqual(reverse.ownLocks.map(x=>x.seatId),[ids[0]]);const latencyBA=Date.now()-startedB;console.log(`Synthetic SSE mutation-to-observation latency: A→B ${latencyAB} ms, B→A ${latencyBA} ms`);
  assert.equal((await act(1,cookieB,'unlock',[ids[1]])).status,200);
  assert.equal((await act(1,cookieB,'lock',[ids[2]])).status,200);
  await Promise.race([findSeat(readerA,ids[2],'locked'),sleep(9000).then(()=>{throw new Error('No pre-expiry lock update');})]);
  const admin=new pg.Client({connectionString:dbUrl});await admin.connect();
  try{await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 second' where showtime_id=$1 and seat_id=$2",[show,ids[2]]);}finally{await admin.end();}
  const worker=spawn(process.execPath,['--import','tsx','scripts/expiry-worker.ts'],{env:{...process.env,DATABASE_URL:dbUrl,CINEVIEW_EXPIRY_POLL_MS:'100'},stdio:'ignore'});children.push(worker);
  await Promise.race([findSeat(readerA,ids[2],'available'),sleep(9000).then(()=>{throw new Error('No cross-instance expiry delivery');})]);
  await stop(worker);
  streamAbortA.abort();
 }else{
  const update=await Promise.race([readEvent(reader),sleep(9000).then(()=>{throw new Error('No cross-instance polling update');})]);assert.equal(update.seats[ids[0]],'locked');assert.deepEqual(update.ownLocks,[]);
 }
 streamAbort.abort();await stop(serverB);
 let offlineRevision;
 if(durable){
  assert.equal((await act(0,cookieA,'lock',[ids[1]])).status,200);
  const admin=new pg.Client({connectionString:dbUrl});await admin.connect();try{offlineRevision=(await admin.query('select revision::text from inventory_revisions where showtime_id=$1',[show])).rows[0].revision;}finally{await admin.end();}
 }
 serverB=await start(1);
 streamAbort=new AbortController();const restarted=await request(urls[1],`/api/seats/stream?showtimeId=${show}`,{signal:streamAbort.signal});const fresh=await readEvent(restarted.body.getReader());assert.equal(fresh.seats[ids[0]],'locked');assert.deepEqual(fresh.ownLocks,[]);
 if(durable){
  assert.equal(fresh.seats[ids[1]],'locked');
  const admin=new pg.Client({connectionString:dbUrl});await admin.connect();try{
   let caughtUp=false;for(let n=0;n<100;n++){const result=await admin.query('select revision::text from inventory_consumer_progress where consumer_id=$1 and showtime_id=$2',[`test-${tag}-1`,show]);if(result.rows[0]&&BigInt(result.rows[0].revision)>=BigInt(offlineRevision)){caughtUp=true;break;}await sleep(100);}assert.ok(caughtUp,'Restarted consumer did not recover offline progress');
  }finally{await admin.end();}
  assert.equal((await act(0,cookieA,'unlock',[ids[1]])).status,200);
 }
 streamAbort.abort();assert.equal((await act(0,cookieA,'unlock',[ids[0]])).status,200);
 console.log(durable?'Two app instances: PostgreSQL polling delivered A to B and B to A before heartbeat; contention, privacy and restart snapshot passed.':'Two app instances: contention, overlapping groups, guest privacy, polling delivery and restart snapshot passed.');
}finally{
 streamAbort?.abort();streamAbortA?.abort();await Promise.all(children.map(stop));
 db=new pg.Client({connectionString:dbUrl});await db.connect();try{if(durable)await db.query('delete from inventory_consumer_progress where consumer_id = any($1::text[])',[[`test-${tag}-0`,`test-${tag}-1`]]);await db.query('delete from seat_locks where user_id in (select id from users where email = any($1::text[]))',[users]);await db.query('delete from sessions where user_id in (select id from users where email = any($1::text[]))',[users]);await db.query('delete from users where email = any($1::text[])',[users]);}finally{await db.end();}
}
