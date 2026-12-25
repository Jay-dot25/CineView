import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';

// Exercise the same production Next start path and isolated PGlite settings as
// Playwright. This needs an existing `npm run build`, but not a browser.
const port = await new Promise((resolve,reject)=>{const server=createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});
const root=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['scripts/http-server.mjs','--hostname','127.0.0.1','--port',String(port)],{
 env:{...process.env,NODE_ENV:'production',DATABASE_URL:'',PGLITE_DIR:'memory://',SESSION_SECRET:'playwright-local-test-secret-with-unique-characters-123456'},stdio:['ignore','pipe','pipe'],
});
let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output=(output+chunk).slice(-12000);});
const request=async(path,options={})=>fetch(root+path,{...options,signal:AbortSignal.timeout(15000)});
const jsonPost=(path,body,cookie,additional={})=>request(path,{method:'POST',headers:{'content-type':'application/json',origin:root,...(cookie?{cookie}:{}),...additional},body:JSON.stringify(body)});
async function expectStatus(response,status,step){const body=await response.text();assert.equal(response.status,status,`${step}: HTTP ${response.status}: ${body}`);return JSON.parse(body);}
try {
 let ready=false;
 for(let i=0;i<120;i++){
  if(child.exitCode!==null)throw new Error('Production server exited before becoming healthy');
  try {const response=await request('/api/health');if(response.ok){ready=true;break;}}catch{/* still starting */}
  await new Promise(resolve=>setTimeout(resolve,500));
 }
 assert.ok(ready,'Production server did not become healthy');
 const email=`production-${randomUUID()}@example.test`,password='Browser-test-password-2026!';
 await expectStatus(await jsonPost('/api/auth/register',{email,password},undefined,{origin:'http://attacker.example'}),403,'cross-origin registration');
 await expectStatus(await jsonPost('/api/auth/register',{email,password},undefined,{origin:`http://localhost:${port}`}),403,'different loopback origin');
 await expectStatus(await jsonPost('/api/auth/register',{email,password}),201,'register');
 const login=await jsonPost('/api/auth/login',{email,password});
 const setCookie=login.headers.get('set-cookie');assert.ok(setCookie,'login must set a session cookie');
 assert.match(setCookie,/;\s*Secure/i);assert.match(setCookie,/;\s*HttpOnly/i);
 await expectStatus(login,200,'login');
 // HTTP fetch does not implement a browser cookie jar; explicitly carry the
 // cookie to verify server-side session identity, not browser Secure behavior.
 const cookie=setCookie.split(';')[0];
 const me=await expectStatus(await request('/api/auth/me',{headers:{cookie}}),200,'session');assert.equal(me.user.email,email);
 const snapshot=await expectStatus(await request('/api/seats?showtimeId=curved-dolby',{headers:{cookie}}),200,'seat snapshot');
 const id=Object.keys(snapshot.seats).find(key=>snapshot.seats[key]==='available');assert.ok(id,'seed must contain an available seat');
 const body={showtimeId:'curved-dolby',ids:[id]};
 await expectStatus(await jsonPost('/api/seats',{action:'lock',...body},cookie,{origin:'http://attacker.example'}),403,'cross-origin seat hold');
 const held=await expectStatus(await jsonPost('/api/seats',{action:'lock',...body},cookie),200,'seat hold');assert.equal(held.seats[id],'locked');assert.ok(held.ownLocks.some(lock=>lock.seatId===id));
 await expectStatus(await jsonPost('/api/seats',{action:'unlock',...body},cookie),400,'unlock without hold identity');
 const key=randomUUID();
 await expectStatus(await jsonPost('/api/seats',{action:'book',...body,payment:'declined'},cookie,{'Idempotency-Key':key}),402,'declined sandbox payment');
 const booked=await expectStatus(await jsonPost('/api/seats',{action:'book',...body,payment:'approved'},cookie,{'Idempotency-Key':key}),200,'approved sandbox payment');assert.equal(booked.seats[id],'booked');assert.ok(booked.bookingId);
 const reservations=await expectStatus(await request('/api/seats?reservations=1',{headers:{cookie}}),200,'reservations');assert.ok(reservations.bookings.some(booking=>booking.id===booked.bookingId));
 await expectStatus(await jsonPost('/api/seats',{action:'cancel',bookingId:booked.bookingId},cookie),200,'cancel');
 await expectStatus(await jsonPost('/api/seats',{action:'cancel',bookingId:booked.bookingId},cookie),200,'repeat cancel');
 console.log('Production API: registration, login, session, hold, sandbox payment and cancellation passed.');
} catch(error) {console.error(error);console.error('Production server output:',output);process.exitCode=1;}
finally {child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null)return resolve();child.once('exit',resolve);setTimeout(()=>{child.kill('SIGKILL');resolve();},5000).unref();});}
