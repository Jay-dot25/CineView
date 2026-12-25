import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if(!url || new URL(url).pathname!=='/cineview_booking_test' || !['127.0.0.1','localhost'].includes(new URL(url).hostname))throw Error('Use local dedicated cineview_booking_test');
const wait=(ms,label)=>new Promise((_,reject)=>setTimeout(()=>reject(Error(`Timed out: ${label}`)),ms).unref());
const port=()=>new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const admin=new pg.Client({connectionString:url});await admin.connect();
async function scenario(mode){
 const outage=mode==='outage';
 const appName=`sse_shutdown_${randomUUID().replaceAll('-','')}`,dburl=new URL(url);dburl.searchParams.set('application_name',appName);
 const target=new URL(url),sockets=new Set();let enabled=true,armed=false,resolveFault;
 const fault=new Promise(resolve=>{resolveFault=resolve;});
 const proxy=createServer(client=>{sockets.add(client);client.on('close',()=>sockets.delete(client));client.on('error',()=>{});if(!enabled){client.destroy();return;}const upstream=connect(Number(target.port),target.hostname);sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));upstream.on('error',()=>client.destroy());client.on('data',chunk=>{if(armed&&chunk.includes(Buffer.from('from inventory_outbox'))){armed=false;enabled=false;for(const s of sockets)s.destroy();resolveFault();}});client.pipe(upstream);upstream.pipe(client);});
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));if(outage)dburl.port=String(proxy.address().port);
 const p=await port(),base=`http://127.0.0.1:${p}`, child=spawn(process.execPath,['scripts/http-server.mjs','--hostname','127.0.0.1','--port',String(p)],{env:{...process.env,NODE_ENV:'production',DATABASE_URL:dburl.toString(),SESSION_SECRET:'shutdown-test-secret-with-distinct-characters-123456',CINEVIEW_INSTANCE_ID:mode==='consumer'?`consumer-${randomUUID()}`:''},stdio:['ignore','pipe','pipe']});
 let logs='',events=[],listeners=[];let client,secondClient,aborter,lockHeld=false,httpRequest;
 for(const out of [child.stdout,child.stderr]){let line='';out.on('data',b=>{logs+=b;line+=b;const lines=line.split('\n');line=lines.pop();for(const text of lines){try{const e=JSON.parse(text);events.push(e);for(const cb of [...listeners])cb(e);}catch{}}});}
 const barrier=pred=>Promise.race([new Promise(resolve=>{const existing=events.find(pred);if(existing){resolve(existing);return;}const cb=e=>{if(pred(e)){listeners=listeners.filter(x=>x!==cb);resolve(e);}};listeners.push(cb);}),wait(30000,'server event')]);
 try {
  await Promise.race([new Promise((resolve,reject)=>{child.stdout.on('data',b=>{if(b.toString().includes('Ready'))resolve();});child.once('exit',()=>reject(Error(logs)));}),wait(30000,'startup')]);
  // Open a real unread TCP SSE connection and another ordinary SSE client.
  client=connect(p,'127.0.0.1');await new Promise((resolve,reject)=>{client.once('connect',resolve);client.once('error',reject);});
  const cursor=`v1.${Buffer.from('curved-dolby').toString('base64url')}.0`;
  client.write(`GET /api/seats/stream?showtimeId=curved-dolby HTTP/1.1\r\nHost: 127.0.0.1:${p}\r\n${mode==='replay'?`Last-Event-ID: ${cursor}\r\n`:''}Connection: keep-alive\r\n\r\n`);
  const first=await Promise.race([new Promise(resolve=>client.once('data',resolve)),wait(30000,'unread response')]);assert.match(first.toString(),/HTTP\/1\.1 200/);client.pause();
  if(mode==='replay')await barrier(e=>e.event==='sse.replay_batch');
  secondClient=connect(p,'127.0.0.1');await new Promise((resolve,reject)=>{secondClient.once('connect',resolve);secondClient.once('error',reject);});secondClient.write(`GET /api/seats/stream?showtimeId=imax-flagship HTTP/1.1\r\nHost: 127.0.0.1:${p}\r\nConnection: keep-alive\r\n\r\n`);await Promise.race([new Promise(resolve=>secondClient.once('data',resolve)),wait(30000,'second unread response')]);secondClient.pause();
  aborter=new AbortController();const response=await fetch(`${base}/api/seats/stream?showtimeId=imax-flagship`,{signal:aborter.signal});assert.equal(response.status,200);const reader=response.body.getReader();assert.equal((await reader.read()).done,false);
  if(outage){armed=true;await Promise.race([fault,wait(10000,'database fault')]);}
  if(mode==='consumer') await barrier(e=>e.component==='inventory-consumer' && e.event==='started');
  if(mode==='stuck'||mode==='http'){
   await admin.query('begin');lockHeld=true;await admin.query(mode==='stuck'?'lock table inventory_outbox in access exclusive mode':'lock table seats in access exclusive mode');
   if(mode==='http')httpRequest=fetch(`${base}/api/seats?showtimeId=curved-dolby`,{signal:AbortSignal.timeout(12000)});
   const blocked=async()=>{const deadline=performance.now()+8000;while(performance.now()<deadline){await admin.query('select pg_stat_clear_snapshot()');const r=await admin.query("select count(*)::int as n from pg_stat_activity where application_name=$1 and wait_event_type='Lock'",[appName]);if(r.rows[0].n>0)return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('application replay did not block on controlled table lock');};
   await blocked();
  }
  const start=performance.now();child.kill('SIGTERM');await barrier(e=>e.event==='server.shutdown_started');child.kill('SIGTERM');
  if(mode==='http'){await admin.query('rollback');lockHeld=false;const result=await Promise.race([httpRequest,wait(5000,'ordinary request drain')]);assert.equal(result.status,200,'active ordinary request should finish during grace');}
  const [code]=await Promise.race([new Promise(resolve=>child.once('exit',(code,signal)=>resolve([code,signal]))),wait(mode==='stuck'?16000:10000,'shutdown')]);
  if(mode==='stuck'){assert.equal(code,1,logs);assert.ok(events.some(e=>e.event==='server.shutdown_deadline'),'watchdog must report incomplete shutdown');assert.ok(!events.some(e=>e.event==='server.shutdown_complete'),'stuck query must not claim graceful cleanup');}
  else {assert.equal(code,0,logs);assert.ok(events.some(e=>e.event==='server.shutdown_complete'));assert.ok(!events.some(e=>e.event==='server.shutdown_deadline'));}
  const elapsed=Math.round(performance.now()-start);if(lockHeld){await admin.query('rollback');lockHeld=false;}
  const dbSessions=Number((await admin.query('select count(*) as n from pg_stat_activity where application_name=$1',[appName])).rows[0].n);assert.equal(dbSessions,0,'application database sessions remain after exit');
  console.log(`Shutdown ${mode}: ${elapsed} ms, code ${code}, no application PostgreSQL sessions${mode==='stuck'?' (watchdog, not graceful)':''}.`);
 } finally {if(lockHeld)await admin.query('rollback');aborter?.abort();client?.destroy();secondClient?.destroy();enabled=false;for(const s of sockets)s.destroy();if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve));}await new Promise(resolve=>proxy.close(resolve));}
}
try{await scenario('normal');await scenario('http');await scenario('replay');await scenario('outage');await scenario('consumer');await scenario('stuck');}finally{await admin.end();}
