import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer as netServer } from 'node:net';
import { createServer as httpServer, request as httpRequest } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import pg from 'pg';
const url=process.env.CINEVIEW_TEST_DATABASE_URL,executablePath=process.env.CINEVIEW_BROWSER_EXECUTABLE;
if(!url||new URL(url).pathname!=='/cineview_booking_test'||!['127.0.0.1','localhost'].includes(new URL(url).hostname)||!executablePath)throw Error('Set local test database and CINEVIEW_BROWSER_EXECUTABLE');
const rootUrl=new URL(url);rootUrl.pathname='/postgres';const root=new pg.Client({connectionString:rootUrl.toString()});await root.connect();const name=`cineview_browser_${randomUUID().replaceAll('-','')}`,dburl=new URL(url);dburl.pathname=`/${name}`;
const wait=(ms,label)=>new Promise((_,reject)=>setTimeout(()=>reject(Error(`Timed out: ${label}`)),ms).unref());
const port=()=>new Promise((resolve,reject)=>{const s=netServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
let db,child,browser,proxy,heldResponse,heldOutgoing,heldTransport,rssTimer,paused=false,releasePause,pauseBudget=2;const rssSamples=[];let pausedBarrier=new Promise(resolve=>{releasePause=resolve;});let log='',events=[],listeners=[];
const barrier=pred=>Promise.race([new Promise(resolve=>{const existing=events.find(pred);if(existing){resolve(existing);return;}const cb=e=>{if(pred(e)){listeners=listeners.filter(x=>x!==cb);resolve(e);}};listeners.push(cb);}),wait(90000,'server event')]);
// Correlate the actual proxy-to-server TCP connection, rather than treating
// any client's global overflow log as proof the paused browser was closed.
// This fixture already depends on Linux /proc for its RSS observations.
function setReceiveBuffer(response,size){
 const cap=spawnSync('python3',['-c',`import socket; s=socket.socket(fileno=3); s.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,${size}); s.detach()`],{stdio:['ignore','ignore','pipe',response.socket._handle.fd]});if(cap.status!==0)throw Error(`Could not configure test socket: ${cap.stderr}`);
}
async function transportTerminated(transport){
 const files=await Promise.all(['/proc/net/tcp','/proc/net/tcp6'].map(path=>readFile(path,'utf8')));
 for(const file of files)for(const line of file.split('\n').slice(1)){const fields=line.trim().split(/\s+/);if(fields.length<4)continue;const local=parseInt(fields[1].split(':').at(-1),16),remote=parseInt(fields[2].split(':').at(-1),16);if(local===transport.remotePort&&remote===transport.localPort)return fields[3]!=='01';}
 return true;
}

try{
 await root.query(`create database "${name}"`);const appPort=await port();const base=`http://127.0.0.1:${appPort}`;
 child=spawn(process.execPath,['scripts/http-server.mjs','--hostname','127.0.0.1','--port',String(appPort)],{env:{...process.env,NODE_ENV:'production',DATABASE_URL:dburl.toString(),SESSION_SECRET:'browser-overflow-secret-with-varied-characters-123456',CINEVIEW_INSTANCE_ID:''},stdio:['ignore','pipe','pipe']});
 for(const output of [child.stdout,child.stderr]){let partial='';output.on('data',b=>{log+=b;partial+=b;const lines=partial.split('\n');partial=lines.pop();for(const line of lines){try{const e=JSON.parse(line);events.push(e);for(const cb of [...listeners])cb(e);}catch{}}});}
 await Promise.race([new Promise((resolve,reject)=>{child.stdout.on('data',b=>{if(b.toString().includes('Ready'))resolve();});child.once('exit',()=>reject(Error(log)));}),wait(30000,'server startup')]);
 const sampleRss=async()=>{try{const text=await readFile(`/proc/${child.pid}/status`,'utf8');const n=text.match(/^VmRSS:\s+(\d+) kB/m)?.[1];if(n)rssSamples.push(Number(n));}catch{}};await sampleRss();rssTimer=setInterval(()=>void sampleRss(),500);rssTimer.unref();
 db=new pg.Client({connectionString:dburl.toString()});await db.connect();const init=await fetch(`${base}/api/seats?showtimeId=curved-dolby`);assert.equal(init.status,200);const initial=await init.json(),seat=Object.keys(initial.seats).find(id=>initial.seats[id]==='available');assert.ok(seat);
 // This proxy pauses only the first browser SSE response, after its initial
 // bytes. It never closes that response or initiates a browser reconnection.
 proxy=httpServer((req,res)=>{const upstream=httpRequest({hostname:'127.0.0.1',port:appPort,path:req.url,method:req.method,headers:{...req.headers,host:`127.0.0.1:${appPort}`}},incoming=>{
  if(res.destroyed){incoming.destroy();return;}
  res.writeHead(incoming.statusCode,incoming.headers);
  if(req.url?.startsWith('/api/seats/stream') && req.url.includes('showtimeId=curved-dolby') && !paused && pauseBudget>0){
   // Constrain the proxy-side kernel receive buffer, not the application SSE
   // queue. Loopback autotuning otherwise absorbs the entire finite backlog.
   setReceiveBuffer(incoming,65536);
   paused=true;pauseBudget--;heldResponse=incoming;heldOutgoing=res;heldTransport={localPort:incoming.socket.localPort,remotePort:incoming.socket.remotePort};incoming.once('data',chunk=>{res.write(chunk);incoming.pause();releasePause();});}
  else incoming.pipe(res);
  incoming.on('error',()=>res.destroy());incoming.on('aborted',()=>res.destroy());
  // A browser may replace/close its EventSource during initialization. Never
  // leave its paused upstream subscribed after the downstream has gone away.
  res.once('close',()=>{incoming.destroy();upstream.destroy();if(heldOutgoing===res){paused=false;heldResponse=undefined;heldOutgoing=undefined;heldTransport=undefined;}});
 });res.once('close',()=>upstream.destroy());upstream.on('error',()=>res.destroy());req.pipe(upstream);});
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const proxyBase=`http://127.0.0.1:${proxy.address().port}`;
 browser=await chromium.launch({executablePath,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const contexts=[await browser.newContext(),await browser.newContext()],pages=[];
 for(let i=0;i<2;i++){
  const page=await contexts[i].newPage();pages.push(page);
  await page.addInitScript(()=>{const Native=window.EventSource;window.__streamCount=0;window.__inventoryRevisions=[];window.__sources=[];window.EventSource=class extends Native{constructor(...args){super(...args);window.__streamCount++;window.__sources.push(this);this.addEventListener('inventory',event=>{try{window.__inventoryRevisions.push(JSON.parse(event.data).revision);}catch{}});}};});
  await page.goto((i===0?proxyBase:base)+'/auditoriums');await page.getByLabel('Auditorium',{exact:true}).selectOption('curved-dolby');
  await page.getByLabel('Viewer controls').getByRole('button',{name:'2D Only / Low-Graphics Mode',exact:true}).click();await page.getByLabel('Viewer controls').getByRole('button',{name:'2D Map',exact:true}).click();
  await expect(page.getByText('Illustrative only · connected')).toBeVisible({timeout:30000});
 }
 await Promise.race([pausedBarrier,wait(30000,'proxy SSE pause')]);
 await expect.poll(()=>Boolean(heldOutgoing&&!heldOutgoing.destroyed&&heldTransport),{timeout:30000}).toBe(true);
 const beforeReconnect=await pages[0].evaluate(()=>window.__streamCount);
 // Seed a retained event backlog and a visible inventory change in the same
 // disposable DB. The two browsers remain connected while it commits.
 const rev=BigInt(initial.revision),n=60000,head=rev+BigInt(n);await db.query('begin');
 await db.query('insert into inventory_revisions(showtime_id,revision) values($1,$2) on conflict(showtime_id) do update set revision=excluded.revision',['curved-dolby',String(head)]);
 await db.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) select $1||g::text,$2,($3::bigint+g),'hold-created','{}'::jsonb from generate_series(1,$4::int) g",[randomUUID(),'curved-dolby',String(rev),n]);
 await db.query("update seats set initial_status='booked' where showtime_id=$1 and id=$2",['curved-dolby',seat]);await db.query('commit');
 await barrier(e=>e.event==='sse.queue_overflow');await barrier(e=>e.event==='sse.transport_terminated');
 // Pause the next automatically reconnected stream as well, after its initial
 // snapshot. Do not close or recreate EventSource from the test.
 const firstResponse=heldResponse, firstTransport=heldTransport;await expect.poll(()=>transportTerminated(firstTransport),{timeout:60000,message:'first paused upstream transport must be terminated'}).toBe(true);paused=false;pausedBarrier=new Promise(resolve=>{releasePause=resolve;});
 setReceiveBuffer(firstResponse,4194304);firstResponse.resume();
 await expect.poll(()=>pages[0].evaluate(()=>window.__streamCount),{timeout:60000}).toBeGreaterThan(beforeReconnect);
 await Promise.race([pausedBarrier,wait(30000,'second SSE pause')]);
 await expect(pages[0].getByText('Illustrative only · connected')).toBeVisible({timeout:60000});
 const locator=i=>pages[i].getByRole('region',{name:'2D seat map'}).getByRole('button',{name:new RegExp(`^Seat ${seat},`)});
 await expect(locator(0)).toBeDisabled({timeout:60000});await expect(locator(1)).toBeDisabled({timeout:60000});
 const beforeSecond=await pages[0].evaluate(()=>window.__streamCount);const secondTransport=heldTransport,secondResponse=heldResponse;
 // A second independent overflow on the automatically reconnected stream.
 const nextHead=head+BigInt(n);await db.query('begin');
 await db.query('update inventory_revisions set revision=$2 where showtime_id=$1',['curved-dolby',String(nextHead)]);
 await db.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) select $1||g::text,$2,($3::bigint+g),'hold-released','{}'::jsonb from generate_series(1,$4::int) g",[randomUUID(),'curved-dolby',String(head),n]);
 await db.query("update seats set initial_status='available' where showtime_id=$1 and id=$2",['curved-dolby',seat]);await db.query('commit');
 await barrier(()=>events.filter(e=>e.event==='sse.queue_overflow').length>=2);
 await barrier(()=>events.filter(e=>e.event==='sse.transport_terminated').length>=2);
 await expect.poll(()=>transportTerminated(secondTransport),{timeout:60000,message:'second paused upstream transport must be terminated'}).toBe(true);
 setReceiveBuffer(secondResponse,4194304);secondResponse.resume();
 await expect.poll(()=>pages[0].evaluate(()=>window.__streamCount),{timeout:60000}).toBeGreaterThan(beforeSecond);
 await expect(pages[0].getByText('Illustrative only · connected')).toBeVisible({timeout:60000});
 await expect(locator(0)).toBeEnabled({timeout:60000});await expect(locator(1)).toBeEnabled({timeout:60000});
 await expect.poll(()=>pages[0].evaluate(revision=>window.__inventoryRevisions.includes(revision),String(nextHead)),{timeout:90000}).toBe(true);
 // Deliver a delayed stale invalidation and a duplicate through the actual
 // browser EventSource listeners, after observing the final revision.
 await pages[0].evaluate(({oldRevision,currentRevision})=>{const source=window.__sources.at(-1);const prefix=`v1.${btoa('curved-dolby').replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')}.`;for(const revision of [oldRevision,currentRevision])source.dispatchEvent(new MessageEvent('inventory',{data:JSON.stringify({showtimeId:'curved-dolby',revision}),lastEventId:prefix+revision}));},{oldRevision:String(head),currentRevision:String(nextHead)});await expect(locator(0)).toBeEnabled();
 for(const page of pages){const state=await page.evaluate(async()=>await (await fetch('/api/seats?showtimeId=curved-dolby')).json());assert.equal(state.seats[seat],'available');assert.deepEqual(state.ownLocks,[]);}
 const cleanupStart=events.length;for(const context of contexts)await context.close();await barrier(()=>events.slice(cleanupStart).some(e=>e.event==='sse.disconnected' && e.activeConnections===0));
 assert.ok(rssSamples.length>=2,'expected repeated RSS observations');
 console.log(`Two-cycle server RSS: ${rssSamples.length} samples, min ${Math.min(...rssSamples)} KiB, max ${Math.max(...rssSamples)} KiB; not a memory bound.`);
 console.log('Real Chromium: two paused-proxy overflows, server transport termination, automatic reconnects, final revision replay, guest ownership and both clients observe available seat.');
}catch(error){console.error('Browser overflow lifecycle:',JSON.stringify(events.filter(e=>['sse.connected','sse.disconnected','sse.queue_overflow','sse.transport_terminated','sse.reconnect'].includes(e.event))));console.error('Browser overflow server log tail:',log.slice(-4000));throw error;}finally{
 if(rssTimer)clearInterval(rssTimer);heldResponse?.destroy();heldOutgoing?.destroy();await browser?.close();if(proxy)await new Promise(resolve=>proxy.close(resolve));if(db)await db.end();if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,13000))]);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}await root.query(`drop database if exists "${name}" with (force)`);await root.end();
}
