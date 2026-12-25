import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

// Creates and drops a separate disposable database. Never points the fixture at
// the supplied database, which must still be explicitly marked as a test DB.
const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || new URL(url).pathname!=='/cineview_booking_test' || !['127.0.0.1','localhost'].includes(new URL(url).hostname)) throw new Error('Set CINEVIEW_TEST_DATABASE_URL to a local dedicated cineview_booking_test database');
const dbName=`cineview_backpressure_${randomUUID().replaceAll('-','')}`;
const root=new URL(url);root.pathname='/postgres';const database=new URL(url);database.pathname=`/${dbName}`;
const rootClient=new pg.Client({connectionString:root.toString()});await rootClient.connect();
let db,child,slow,rssTimer;const aborters=[];let logs='',events=[],waiters=[];const rssSamples=[];
const wait=(ms)=>new Promise((_,reject)=>setTimeout(()=>reject(new Error('Timed out waiting for test barrier')),ms).unref());
function logLine(line){try{const event=JSON.parse(line);events.push(event);for(const fn of [...waiters])fn(event);}catch{}}
function waitEvent(predicate,timeout=90000){const existing=events.find(predicate);if(existing)return Promise.resolve(existing);return Promise.race([new Promise(resolve=>{const fn=event=>{if(predicate(event)){waiters=waiters.filter(x=>x!==fn);resolve(event);}};waiters.push(fn);}),wait(timeout)]);}
const reservePort=()=>new Promise((resolve,reject)=>{const server=createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const p=server.address().port;server.close(()=>resolve(p));});});
const buffered=new WeakMap();
async function frame(reader){let text=buffered.get(reader)||'';for(;;){const end=text.indexOf('\n\n');if(end>=0){buffered.set(reader,text.slice(end+2));return text.slice(0,end);}const {value,done}=await reader.read();if(done)throw Error('stream ended');text+=new TextDecoder().decode(value);}}
async function main(){
 await rootClient.query(`create database "${dbName}"`);
 const port=await reservePort(),base=`http://127.0.0.1:${port}`;
 child=spawn(process.execPath,['scripts/http-server.mjs','--hostname','127.0.0.1','--port',String(port)],{env:{...process.env,NODE_ENV:'production',DATABASE_URL:database.toString(),SESSION_SECRET:'backpressure-integration-secret-distinct-characters-123456',CINEVIEW_INSTANCE_ID:''},stdio:['ignore','pipe','pipe']});
 for(const output of [child.stdout,child.stderr]){let partial='';output.on('data',chunk=>{logs=(logs+chunk).slice(-30000);partial+=chunk.toString();const lines=partial.split('\n');partial=lines.pop();for(const line of lines)logLine(line);});}
 await Promise.race([new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{if(chunk.toString().includes('Ready'))resolve();});child.once('exit',()=>reject(Error(`server exited ${logs}`)));}),wait(120000)]);
 // Sample repeatedly during replay/overflow/storm, not just at one instant.
 // RSS is process-wide and includes unrelated allocations and transport state.
 const sampleRss=async()=>{try{const status=await readFile(`/proc/${child.pid}/status`,'utf8');const value=status.match(/^VmRSS:\s+(\d+) kB/m)?.[1];if(value)rssSamples.push(Number(value));}catch{/* process exited */}};
 await sampleRss();rssTimer=setInterval(()=>void sampleRss(),250);rssTimer.unref();
 db=new pg.Client({connectionString:database.toString()});await db.connect();
 // The first request initializes migrations and seeds the dedicated database.
 let r=await fetch(`${base}/api/seats?showtimeId=curved-dolby`);assert.equal(r.status,200);const baseSnapshot=await r.json();const show=baseSnapshot.showtimeId,revision=BigInt(baseSnapshot.revision),n=60000;
 await db.query('begin');await db.query('insert into inventory_revisions(showtime_id,revision) values($1,$2::bigint) on conflict(showtime_id) do update set revision=excluded.revision',[show,String(revision+BigInt(n))]);
 await db.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) select $1||g::text,$2,($3::bigint+g),'hold-created','{}'::jsonb from generate_series(1,$4::int) g",[randomUUID(),show,String(revision),n]);await db.query('commit');
 const cursor=`v1.${Buffer.from(show).toString('base64url')}.${revision}`;
 slow=connect(port,'127.0.0.1');await new Promise((resolve,reject)=>{slow.once('connect',resolve);slow.once('error',reject);});
 slow.write(`GET /api/seats/stream?showtimeId=${show} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nLast-Event-ID: ${cursor}\r\nConnection: keep-alive\r\n\r\n`);
 const first=await Promise.race([new Promise((resolve,reject)=>{slow.once('data',resolve);slow.once('error',reject);}),wait(30000)]);assert.match(first.toString(),/HTTP\/1\.1 200/);slow.pause();
 const aborter=new AbortController();aborters.push(aborter);const live=await fetch(`${base}/api/seats/stream?showtimeId=${show}`,{signal:aborter.signal});assert.equal(live.status,200);const reader=live.body.getReader();assert.match(await Promise.race([frame(reader),wait(30000)]),/event: snapshot/);
 // Observe real queue overflow through structured server logs rather than
 // assuming that a paused client necessarily reaches kernel backpressure.
 const overflow=await waitEvent(e=>e.event==='sse.queue_overflow');
 await waitEvent(e=>e.event==='sse.transport_terminated');
 const status=await readFile(`/proc/${child.pid}/status`,'utf8');const rss=status.match(/^VmRSS:\s+(\d+) kB/m)?.[1];
 // An unrelated live stream continues after the blocked stream overflows.
 const head=revision+BigInt(n)+1n;await db.query('begin');await db.query('update inventory_revisions set revision=$2::bigint where showtime_id=$1',[show,String(head)]);await db.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) values($1,$2,$3,'hold-created','{}')",[randomUUID(),show,String(head)]);await db.query('commit');
 const liveFrame=await Promise.race([frame(reader),wait(30000)]);assert.match(liveFrame,/event: inventory/);assert.match(liveFrame,new RegExp(`"revision":"${head}"`));
 // A new reader resumes from the last cursor known to the stopped client,
 // not from anything the server attempted to write. Verify every revision.
 const reconnectStarted=performance.now();const replayAborter=new AbortController();aborters.push(replayAborter);
 const recovered=await fetch(`${base}/api/seats/stream?showtimeId=${show}`,{headers:{'last-event-id':cursor},signal:replayAborter.signal});assert.equal(recovered.status,200);const replayReader=recovered.body.getReader();
 assert.match(await Promise.race([frame(replayReader),wait(30000)]),/event: snapshot/);
 let next=revision+1n;const deadline=wait(120000);
 while(next<=head){const item=await Promise.race([frame(replayReader),deadline]);if(!item.includes('event: inventory'))continue;const value=item.match(/^data: (.+)$/m);assert.ok(value);assert.equal(JSON.parse(value[1]).revision,String(next));next++;}
 const replayMs=Math.round(performance.now()-reconnectStarted);replayAborter.abort();
 // Concurrent consumers use different independent cursors against one showtime.
 const stormStart=performance.now();const storm=await Promise.all(Array.from({length:8},async(_,i)=>{
   const start=head-BigInt(20+i),a=new AbortController();aborters.push(a);
   const id=`v1.${Buffer.from(show).toString('base64url')}.${start}`;
   const res=await fetch(`${base}/api/seats/stream?showtimeId=${show}`,{headers:{'last-event-id':id},signal:a.signal});assert.equal(res.status,200);
   return {start,a,reader:res.body.getReader()};
 }));
 const connectionCount=Number((await db.query('select count(*) as n from pg_stat_activity where datname=current_database()')).rows[0].n);
 await Promise.all(storm.map(async({start,a,reader})=>{assert.match(await Promise.race([frame(reader),wait(30000)]),/event: snapshot/);let expected=start+1n;while(expected<=head){const item=await Promise.race([frame(reader),wait(30000)]);if(!item.includes('event: inventory'))continue;assert.equal(JSON.parse(item.match(/^data: (.+)$/m)[1]).revision,String(expected));expected++;}a.abort();}));
 const stormMs=Math.round(performance.now()-stormStart);
 // Block actual outbox reads until all ten default pg pool connections wait on
 // the table lock. Streams for two showtimes share the pool independently.
 const pressure=await Promise.all(Array.from({length:12},async(_,i)=>{
   const id=i%2?show:'imax-flagship',a=new AbortController();aborters.push(a);
   const response=await fetch(`${base}/api/seats/stream?showtimeId=${id}`,{signal:a.signal});assert.equal(response.status,200);
   const reader=response.body.getReader();assert.match(await Promise.race([frame(reader),wait(30000)]),/event: snapshot/);return {id,a,reader};
 }));
 await db.query('begin');await db.query('lock table inventory_outbox in access exclusive mode');
 const saturationStarted=performance.now();let blocked=0;
 try {
   while(performance.now()-saturationStarted<4000){
     blocked=Number((await db.query("select count(*) as n from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and pid<>pg_backend_pid()")).rows[0].n);
     if(blocked>=10)break;
     await new Promise(resolve=>setTimeout(resolve,25));
   }
   assert.equal(blocked,10,'expected all ten application pool connections to wait on the controlled table lock');
 } finally { await db.query('commit'); }
 const unlocked=performance.now();
 const recoverHead=head+1n;await db.query('begin');await db.query('update inventory_revisions set revision=$2 where showtime_id=$1',[show,String(recoverHead)]);await db.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) values($1,$2,$3,'hold-created','{}')",[randomUUID(),show,String(recoverHead)]);await db.query('commit');
 await Promise.all(pressure.filter(x=>x.id===show).map(async({reader})=>{for(;;){const item=await Promise.race([frame(reader),wait(30000)]);if(item.includes('event: inventory') && JSON.parse(item.match(/^data: (.+)$/m)[1]).revision===String(recoverHead))break;}}));
 const recoveryMs=Math.round(performance.now()-unlocked);for(const p of pressure)p.a.abort();
 console.log(`Pool saturation: ${blocked} PostgreSQL sessions blocked by controlled lock; six streams recovered in ${recoveryMs} ms after release; twelve streams across two showtimes.`);
 console.log(`Eight simultaneous reconnects, independent overlapping cursors: ${stormMs} ms; sampled PostgreSQL sessions including test client: ${connectionCount}.`);
 console.log(`Real paused TCP socket overflow: queued=${overflow.queuedBytes ?? 'oversized frame'} bytes; server RSS=${rss ?? 'unavailable'} KiB; independent live client observed revision ${head}; ${n+1} missed revisions replayed in ${replayMs} ms.`);
 assert.ok(rssSamples.length>=2,'expected repeated process RSS observations');
 console.log(`RSS samples: n=${rssSamples.length}, min=${Math.min(...rssSamples)} KiB, max=${Math.max(...rssSamples)} KiB (process-wide; not a bound).`);
 // Leave the stopped TCP client open while requesting real server shutdown.
 aborter.abort();const shutdownStarted=performance.now();child.kill('SIGTERM');
 const [code,signal]=await Promise.race([new Promise(resolve=>child.once('exit',(code,signal)=>resolve([code,signal]))),wait(15000).catch(()=>{throw new Error('Server did not shut down within 15 seconds while an overflowed TCP client remained unread');})]);
 console.log(`Server exited with unread socket open in ${Math.round(performance.now()-shutdownStarted)} ms (code=${code}, signal=${signal}).`);
 slow.destroy();
}
try{await main();}finally{
 if(rssTimer)clearInterval(rssTimer);slow?.destroy();for(const a of aborters)a.abort();if(db)await db.end();if(child && child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,5000))]);if(child.exitCode===null)child.kill('SIGKILL');}
 await rootClient.query(`drop database if exists "${dbName}" with (force)`);await rootClient.end();
}
