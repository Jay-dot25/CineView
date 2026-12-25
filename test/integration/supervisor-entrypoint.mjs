import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { readFile } from 'node:fs/promises';
const port=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const wait=(ms,label)=>new Promise((_,reject)=>setTimeout(()=>reject(Error(`Timed out: ${label}`)),ms).unref());
const env={...process.env,NODE_ENV:'production',DATABASE_URL:'',PGLITE_DIR:'memory://',SESSION_SECRET:'supervisor-test-secret-with-distinct-characters-123456',PORT:String(port)};
const supervisor=spawn(process.execPath,['scripts/start-app.mjs'],{env,detached:true,stdio:['ignore','pipe','pipe']});let logs='',socket;
for(const stream of [supervisor.stdout,supervisor.stderr])stream.on('data',b=>{logs+=b;});
try{
 await Promise.race([new Promise((resolve,reject)=>{supervisor.stdout.on('data',b=>{if(b.toString().includes('Database migrations, seed and health check complete.'))resolve();});supervisor.once('exit',()=>reject(Error(`supervisor exited: ${logs}`)));}),wait(60000,'supervisor health')]);
 assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status,200);
 // Linux process tree: prove which direct child the supervisor must forward to.
 const children=(await readFile(`/proc/${supervisor.pid}/task/${supervisor.pid}/children`,'utf8')).trim().split(/\s+/).filter(Boolean).map(Number);
 assert.equal(children.length,1,`expected one server child, got ${children}`);
 const serverPid=children[0],cmd=(await readFile(`/proc/${serverPid}/cmdline`,'utf8')).replaceAll('\0',' ');assert.match(cmd,/scripts\/http-server\.mjs/);
 socket=connect(port,'127.0.0.1');await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject);});
 socket.write(`GET /api/seats/stream?showtimeId=curved-dolby HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: keep-alive\r\n\r\n`);
 const first=await Promise.race([new Promise(resolve=>socket.once('data',resolve)),wait(30000,'SSE response')]);assert.match(first.toString(),/HTTP\/1\.1 200/);
 const socketClosed=new Promise(resolve=>socket.once('close',resolve));socket.resume();
 const exited=new Promise(resolve=>supervisor.once('exit',(code,signal)=>resolve({code,signal})));
 const start=performance.now();supervisor.kill('SIGTERM');
 await Promise.race([new Promise(resolve=>{const check=()=>{if(logs.includes('server.shutdown_started'))resolve();else setTimeout(check,10).unref();};check();}),wait(5000,'child shutdown start')]);
 supervisor.kill('SIGTERM');
 const result=await Promise.race([exited,wait(15000,'supervisor shutdown')]);assert.equal(result.code,0,logs);assert.equal(result.signal,null);assert.match(logs,/server.shutdown_complete/);assert.ok(!logs.includes('server.shutdown_deadline'),logs);
 await Promise.race([socketClosed,wait(3000,'SSE socket close')]);
 let serving=false;try{await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(1000)});serving=true;}catch{}assert.equal(serving,false,'server still accepts requests');
 let alive=true;try{process.kill(serverPid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}assert.equal(alive,false,`server child ${serverPid} remains after supervisor exited`);
 console.log(`Image supervisor ${supervisor.pid} forwarded repeated SIGTERM to server ${serverPid}; live SSE closed, no serving/orphan child, exit 0 in ${Math.round(performance.now()-start)} ms.`);
}finally{socket?.destroy();try{process.kill(-supervisor.pid,'SIGKILL');}catch{}}
