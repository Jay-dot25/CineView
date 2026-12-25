import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
const port=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const wait=(ms,label)=>new Promise((_,reject)=>setTimeout(()=>reject(Error(`Timed out: ${label}`)),ms).unref());
const env={...process.env,NODE_ENV:'production',DATABASE_URL:'',PGLITE_DIR:'memory://',SESSION_SECRET:'entrypoint-test-secret-with-distinct-characters-123456',HOSTNAME:'nonexistent-host.invalid',PORT:String(port)};
const child=spawn('npm',['start','--','--port',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});let logs='';
for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs+=b;});
try{
 await Promise.race([new Promise((resolve,reject)=>{child.stdout.on('data',b=>{if(b.toString().includes(`Ready on 0.0.0.0:${port}`))resolve();});child.once('exit',()=>reject(Error(`npm start exited: ${logs}`)));}),wait(30000,'default bind')]);
 const response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(30000)});assert.equal(response.status,200);
 const duplicate=spawn(process.execPath,['scripts/http-server.mjs','--hostname','127.0.0.1','--port',String(port)],{env,stdio:['ignore','pipe','pipe']});let duplicateLog='';for(const stream of [duplicate.stdout,duplicate.stderr])stream.on('data',b=>{duplicateLog+=b;});
 const duplicateCode=await Promise.race([new Promise(resolve=>duplicate.once('exit',resolve)),wait(30000,'bind conflict')]);assert.notEqual(duplicateCode,0,`duplicate listener must fail: ${duplicateLog}`);
 // npm is a supervisor process; test whether it actually forwards SIGTERM.
 child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),wait(15000,'npm exit')]);
 let stillServing=false;try{stillServing=(await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(2000)})).ok;}catch{}
 // npm is explicitly unsupported as the sole production signal target.
 // Observe rather than require version-dependent forwarding; the supported
 // supervisor has a separate strict process-tree/SSE shutdown test.
 console.log(stillServing ? 'npm-only SIGTERM: UNSAFE, HTTP child still serving (group cleanup follows).' : 'npm-only SIGTERM: child not serving on this npm version; not a supported production contract.');
 console.log('Default 0.0.0.0 bind and occupied-port nonzero exit passed.');
}finally{try{process.kill(-child.pid,'SIGKILL');}catch{}}
const deadline=Date.now()+5000;let released=false;while(Date.now()<deadline&&!released){const listener=createServer();released=await new Promise((resolve,reject)=>{listener.once('error',e=>e.code==='EADDRINUSE'?resolve(false):reject(e));listener.listen(port,'127.0.0.1',()=>listener.close(()=>resolve(true)));});if(!released)await new Promise(resolve=>setTimeout(resolve,25));}assert.ok(released,'test process-group cleanup did not release HTTP port');console.log('Test process-group cleanup released the HTTP port.');
