// Next's standard CLI does not expose its http.Server to route handlers.
// Own the server here so SIGTERM has a bounded socket-drain policy.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import next from 'next';

const args=process.argv.slice(2);
const value=(name)=>{const i=args.indexOf(name);return i>=0?args[i+1]:undefined;};
const port=Number(value('--port') ?? value('-p') ?? process.env.PORT ?? 3000);
const hostname=value('--hostname') ?? value('-H') ?? '0.0.0.0';
const configured=Number(process.env.CINEVIEW_SHUTDOWN_GRACE_MS ?? 2000);
if (!Number.isInteger(port) || port<1 || port>65535 || !Number.isInteger(configured) || configured<0 || configured>8000) throw new Error('Invalid server port or shutdown grace');
const streamSockets=new Map();
const state=globalThis.cineviewShutdownState={stopping:false,streams:new Set(),disconnect:(id)=>{const socket=streamSockets.get(id);if(!socket)return false;socket.destroy();return true;}};
const app=next({dev:false,hostname,port});
await app.prepare();
const handler=app.getRequestHandler();
const server=createServer((req,res)=>{
  if(state.stopping){res.writeHead(503,{'Connection':'close','Retry-After':'2'});res.end('Server shutting down');return;}
  // Never trust a client-supplied internal key. It exists only while this
  // response is alive and lets an overflowing SSE route close its own socket.
  delete req.headers['x-cineview-internal-stream'];
  if (req.url?.split('?')[0]==='/api/seats/stream') {
    const id=randomUUID();req.headers['x-cineview-internal-stream']=id;
    streamSockets.set(id,req.socket);res.once('close',()=>streamSockets.delete(id));
  }
  Promise.resolve(handler(req,res)).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});
});
const sockets=new Set();
server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
try {
 await new Promise((resolve,reject)=>{
  const onError=error=>reject(error);server.once('error',onError);
  server.listen(port,hostname,()=>{server.off('error',onError);resolve();});
 });
} catch {
 console.error(JSON.stringify({event:'server.listen_failed'}));
 try { await app.close(); } catch { /* startup already failed */ }
 process.exit(1);
}
console.log(`Ready on ${hostname}:${port}`);
let closing=false,serverFailed=false;
async function shutdown(){
 if(closing)return;closing=true;state.stopping=true;
 console.log(JSON.stringify({event:'server.shutdown_started',graceMs:configured}));
 // Begin by refusing new connections and stopping producers. A queued Web
 // Stream may still be blocked in the Node adapter until its socket is closed.
 const closed=new Promise(resolve=>server.close(resolve));
 for(const stop of [...state.streams]){try{stop();}catch{}}
 const force=setTimeout(()=>{for(const socket of sockets)socket.destroy();server.closeAllConnections?.();},configured);
 const deadline=setTimeout(()=>{console.error(JSON.stringify({event:'server.shutdown_deadline'}));for(const socket of sockets)socket.destroy();process.exit(1);},12000);
 try {
   const runtime=globalThis.cineviewConsumerRuntime;
   const results=await Promise.allSettled([closed, (async()=>{if(runtime?.stop)await runtime.stop();})(), (async()=>{const db=globalThis.cineviewDb;if(db)await (await db).close();})()]);
   if(results.some(result=>result.status==='rejected'))throw new Error('Shutdown resource close failed');
   await app.close();
   clearTimeout(force);clearTimeout(deadline);
   console.log(JSON.stringify({event:'server.shutdown_complete'}));
   process.exit(serverFailed ? 1 : 0);
 } catch {console.error(JSON.stringify({event:'server.shutdown_failed'}));clearTimeout(force);clearTimeout(deadline);for(const socket of sockets)socket.destroy();process.exit(1);}
}
server.on('error',()=>{serverFailed=true;console.error(JSON.stringify({event:'server.http_error'}));void shutdown();});
process.on('SIGTERM',()=>void shutdown());
process.on('SIGINT',()=>void shutdown());
