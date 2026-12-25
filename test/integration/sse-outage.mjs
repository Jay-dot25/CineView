import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import pg from 'pg';
const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname!=='/cineview_booking_test')throw new Error('Use a dedicated cineview_booking_test PostgreSQL database');
const target=new URL(url);if(!['127.0.0.1','localhost'].includes(target.hostname))throw new Error('Outage proxy requires local dedicated PostgreSQL');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const port=()=>new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const ports=[await port(),await port()];while(ports[0]===ports[1])ports[1]=await port();const bases=ports.map(p=>`http://127.0.0.1:${p}`),show='curved-dolby',email=`outage-${randomUUID()}@example.test`,password='Outage-test-password-2026!';
let enabled=true, armed='';const sockets=new Set();let faultResolve;let faultPromise;
function armFault(kind){armed=kind;faultPromise=new Promise(resolve=>{faultResolve=resolve;});return faultPromise;}
const proxy=createServer(client=>{sockets.add(client);client.on('close',()=>sockets.delete(client));client.on('error',()=>{});if(!enabled){client.destroy();return;}
 // Inspect only SQL protocol bytes for fixed query markers; no credentials or
 // query parameters are logged. Destroy the proxy mid-query deterministically.
 client.on('data',chunk=>{const text=chunk.toString('utf8');const hit=(armed==='replay'&&text.includes('from inventory_outbox'))||(armed==='snapshot'&&text.includes('from showtimes s left join inventory_revisions'));if(hit){const kind=armed;armed='';enabled=false;for(const socket of sockets)socket.destroy();faultResolve(kind);}});
 const upstream=connect(Number(target.port||5432),target.hostname);sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));upstream.on('error',()=>client.destroy());client.pipe(upstream);upstream.pipe(client);});
await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const address=proxy.address();const throughProxy=new URL(url);throughProxy.hostname='127.0.0.1';throughProxy.port=String(address.port);
const children=[],aborters=[];let admin;
const request=(i,path,options={})=>fetch(bases[i]+path,{...options,signal:options.signal??AbortSignal.timeout(12000)});
const post=(i,path,body,cookie)=>request(i,path,{method:'POST',headers:{'content-type':'application/json',origin:bases[i],...(cookie?{cookie}:{})},body:JSON.stringify(body)});
async function start(i){const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(ports[i])],{env:{...process.env,NODE_ENV:'production',DATABASE_URL:i?throughProxy.toString():url,SESSION_SECRET:'outage-test-secret-with-distinct-characters-123456789',CINEVIEW_INSTANCE_ID:''},stdio:['ignore','pipe','pipe']});let logs='';for(const output of [child.stdout,child.stderr])output.on('data',chunk=>{logs=(logs+chunk).slice(-12000);if(process.env.CINEVIEW_TEST_DEBUG)process.stdout.write(`[server ${i}] ${chunk}`);});children.push(child);for(let n=0;n<120;n++){if(child.exitCode!==null)throw new Error(`server exited ${logs}`);try{if((await request(i,'/api/health')).ok)return child;}catch{}await sleep(250);}throw new Error(`server did not start ${logs}`);}
async function stop(child){if(!child||child.exitCode!==null||child.signalCode!==null)return;child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),sleep(5000)]);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
const buffers=new WeakMap();
async function frame(reader){let text=buffers.get(reader)||'';for(;;){const end=text.indexOf('\n\n');if(end>=0){const raw=text.slice(0,end);text=text.slice(end+2);buffers.set(reader,text);if(raw.startsWith(':'))continue;const event=raw.match(/^event: (.+)$/m)?.[1],id=raw.match(/^id: (.+)$/m)?.[1],data=raw.match(/^data: (.+)$/m)?.[1];if(event&&data)return {event,id,data:JSON.parse(data)};continue;}const next=await reader.read();if(next.done)return null;text+=new TextDecoder().decode(next.value);}}
const waitFrame=reader=>Promise.race([frame(reader),sleep(12000).then(()=>{throw new Error('Timed out waiting for stream');})]);
async function stream(cursor){const aborter=new AbortController();aborters.push(aborter);const response=await request(1,`/api/seats/stream?showtimeId=${show}`,{signal:aborter.signal,headers:cursor?{'last-event-id':cursor}:{}});return {response,aborter,reader:response.body?.getReader()};}
async function main(){
 await start(0);const serverB=await start(1),pid=serverB.pid;
 assert.equal((await post(0,'/api/auth/register',{email,password})).status,201);const login=await post(0,'/api/auth/login',{email,password});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
 const initial=await (await request(0,`/api/seats?showtimeId=${show}`)).json();const seat=Object.keys(initial.seats).find(id=>initial.seats[id]==='available');assert.ok(seat);
 let heldId;const action=async name=>{const response=await post(0,'/api/seats',{action:name,showtimeId:show,ids:[seat],...(name==='unlock'?{holdIds:[heldId]}:{})},cookie);assert.equal(response.status,200);const data=await response.json();if(name==='lock')heldId=data.ownLocks.find(x=>x.seatId===seat)?.holdId;return data;};
 const active=await stream();assert.equal(active.response.status,200);const initialFrame=await waitFrame(active.reader);assert.equal(initialFrame.event,'snapshot');assert.ok(initialFrame.id);assert.deepEqual(initialFrame.data.ownLocks,[]);
 const replayFault=armFault('replay');const beforeOutage=await action('lock');
 assert.equal(await Promise.race([replayFault,sleep(12000).then(()=>{throw new Error('Replay query fault was not reached');})]),'replay');
 // The active SSE stream must end, not acknowledge unseen revisions.
 let ended=false;for(let n=0;n<10;n++){const f=await waitFrame(active.reader);if(f===null){ended=true;break;}}assert.ok(ended,'Active stream did not close on DB outage');
 assert.equal(serverB.exitCode,null,'HTTP process crashed on idle pool error');
 const failed=await stream(initialFrame.id);assert.equal(failed.response.status,503,'DB outage must not be reported as an unknown showtime');failed.aborter.abort();
 const a=await action('unlock'),b=await action('lock'),d=await action('unlock'),c=await action('lock');
 admin=new pg.Client({connectionString:url});await admin.connect();await admin.query("update seat_locks set expires_at=clock_timestamp()-interval '1 second' where showtime_id=$1 and seat_id=$2",[show,seat]);
 const worker=spawn(process.execPath,['--import','tsx','scripts/expiry-worker.ts'],{env:{...process.env,DATABASE_URL:url,CINEVIEW_EXPIRY_POLL_MS:'100'},stdio:'ignore'});children.push(worker);
 let expired;for(let n=0;n<100;n++){const r=await admin.query("select revision::text from inventory_outbox where showtime_id=$1 and event_type='hold-expired' and revision>$2::bigint order by revision limit 1",[show,c.revision]);if(r.rows.length){expired=r.rows[0].revision;break;}await sleep(100);}assert.ok(expired,'Expiry worker did not commit during outage');await stop(worker);
 enabled=true;
 const resumed=await stream(initialFrame.id);assert.equal(resumed.response.status,200);const fresh=await waitFrame(resumed.reader);assert.equal(fresh.event,'snapshot');assert.deepEqual(fresh.data.ownLocks,[]);assert.equal(fresh.data.seats[seat],'available');
 const observed=[];while(observed.length<6){const f=await waitFrame(resumed.reader);assert.ok(f,'Stream ended during recovery');if(f.event==='inventory')observed.push(f.data.revision);}
 assert.deepEqual(observed,[beforeOutage.revision,a.revision,b.revision,d.revision,c.revision,expired]);assert.equal(serverB.pid,pid);assert.equal(serverB.exitCode,null);resumed.aborter.abort();
 // Interrupt the initial snapshot query of a fresh reconnect, then recover the
 // same process. The failed request must not claim a successful connection.
 const snapshotFault=armFault('snapshot');const interrupted=stream(initialFrame.id);
 assert.equal(await Promise.race([snapshotFault,sleep(12000).then(()=>{throw new Error('Snapshot query fault was not reached');})]),'snapshot');
 const failedSnapshot=await interrupted;assert.equal(failedSnapshot.response.status,503);failedSnapshot.aborter.abort();assert.equal(serverB.exitCode,null);
 enabled=true;const final=await stream(initialFrame.id);assert.equal(final.response.status,200);assert.equal((await waitFrame(final.reader)).event,'snapshot');final.aborter.abort();
 console.log('SSE PostgreSQL outage: mid-replay and mid-snapshot interruption, reconnect 503, committed mutations and expiry replay, privacy and recovery without app restart passed.');
}
try{await main();}finally{
 enabled=false;for(const aborter of aborters)aborter.abort();for(const socket of sockets)socket.destroy();await Promise.all(children.map(stop));await new Promise(resolve=>proxy.close(resolve));
 if(!admin){admin=new pg.Client({connectionString:url});await admin.connect();}try{await admin.query('delete from seat_locks where user_id in (select id from users where email=$1)',[email]);await admin.query('delete from sessions where user_id in (select id from users where email=$1)',[email]);await admin.query('delete from users where email=$1',[email]);}finally{await admin.end();}
}
