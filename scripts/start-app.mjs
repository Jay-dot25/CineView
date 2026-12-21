import { spawn } from 'node:child_process';
const port=process.env.PORT||'3000';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','0.0.0.0','--port',port],{stdio:'inherit',env:process.env});
let stopped=false;
server.on('exit',code=>{stopped=true;process.exit(code??1);});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{server.kill(signal);});
// The health endpoint invokes getDatabase(), which migrates and seeds once before SELECT 1.
let ready=false;
for(let i=0;i<120&&!stopped;i++){
 try {const response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(2000)});if(response.ok){ready=true;break;}} catch {/* server/database still starting */}
 await new Promise(resolve=>setTimeout(resolve,1000));
}
if(!ready&&!stopped){console.error('Database initialization did not become healthy.');server.kill('SIGTERM');process.exitCode=1;}
else if(ready)console.log('Database migrations, seed and health check complete.');
