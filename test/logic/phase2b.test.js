const assert = require('node:assert/strict');
const fs = require('node:fs');
const { NextRequest } = require('next/server');
const { compileTs } = require('./ts-harness');
const h = compileTs([
  'src/server/db/index.ts','src/server/auth/index.ts','src/server/booking/service.ts',
  'src/app/api/auth/register/route.ts','src/app/api/auth/login/route.ts',
  'src/app/api/auth/me/route.ts','src/app/api/auth/logout/route.ts', 'src/app/api/showtimes/route.ts', 'src/app/api/seats/stream/route.ts', 'src/app/api/seats/route.ts',
]);
const { createDatabase, seedDatabase } = h.load('server/db/index.js');
const { SHOWTIMES } = h.load('data/vijayawadaData.js');
const { createBookingService } = h.load('server/booking/service.js');
const { SandboxPaymentProvider } = h.load('server/booking/payment.js');
const reg = h.load('app/api/auth/register/route.js');
const login = h.load('app/api/auth/login/route.js');
const me = h.load('app/api/auth/me/route.js');
const logout = h.load('app/api/auth/logout/route.js');
const stream = h.load('app/api/seats/stream/route.js');
const seatsApi = h.load('app/api/seats/route.js');
const show = SHOWTIMES[0].id;
const showtimesApi = h.load('app/api/showtimes/route.js');
const make = (url, body, cookie) => new NextRequest('http://localhost'+url, {method: body === undefined ? 'GET' : 'POST', headers: {...(body === undefined ? {} : {'content-type':'application/json'}), ...(cookie ? {cookie} : {})}, ...(body === undefined ? {} : {body:JSON.stringify(body)})});
const err = (status) => e => { assert.equal(e.status,status); return true; };
(async () => {
  const dir = './.data/phase2b-test-' + process.pid;
  try {
    const firstDb = await createDatabase(undefined, dir + '/db');
    const { sql } = require('drizzle-orm');
    await firstDb.db.execute(sql`insert into users (id,email,password_hash) values ('persist-test','persist@example.test','test')`);
    await firstDb.close();
    const secondDb = await createDatabase(undefined, dir + '/db');
    const persisted = await secondDb.db.execute(sql`select id from users where id='persist-test'`);
    assert.equal(persisted.rows.length,1);
    await secondDb.close();
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  const runtime = await createDatabase();
  globalThis.cineviewDb = Promise.resolve(runtime);
  try {
    const a = {email:'a@example.com',password:'password-A'}, b = {email:'b@example.com',password:'password-B'};
    assert.equal((await reg.POST(make('/api/auth/register', a))).status,201);
    assert.equal((await reg.POST(make('/api/auth/register', b))).status,201);
    assert.equal((await reg.POST(make('/api/auth/register', a))).status,409);
    assert.equal((await login.POST(make('/api/auth/login',{...a,password:'bad-password'}))).status,401);
    assert.equal((await me.GET(make('/api/auth/me'))).status,401);
    async function signIn(user) {
      const res = await login.POST(make('/api/auth/login',user)); assert.equal(res.status,200);
      const cookie = res.headers.get('set-cookie'); assert.match(cookie, /HttpOnly/i); assert.match(cookie,/SameSite=lax/i);
      return {cookie:cookie.split(';')[0], user:(await res.json()).user};
    }
    const A = await signIn(a), B = await signIn(b);
    assert.equal((await me.GET(make('/api/auth/me',undefined,A.cookie))).status,200);
    assert.equal((await me.GET(make('/api/auth/me',undefined,A.cookie.slice(0,-1)+'x'))).status,401);
    await seedDatabase(runtime.db);
    const service = createBookingService(runtime.db);
    const catalogue = await (await showtimesApi.GET(make('/api/showtimes'))).json();
    assert.equal(catalogue.showtimes.length,3);
    const one='curved-dolby', two='balcony-multiplex', shared='A-1';
    const r1=(await stream.GET(make('/api/seats/stream?showtimeId='+one))).body.getReader();
    const r2=(await stream.GET(make('/api/seats/stream?showtimeId='+two))).body.getReader();
    await r1.read(); await r2.read();
    const next1=r1.read(), next2=r2.read();
    await service.lockSeats(A.user.id,one,[shared]);
    assert.match(new TextDecoder().decode((await next1).value), /locked/);
    assert.equal(await Promise.race([next2.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),100))]),false);
    assert.equal((await service.getSeatSnapshot(two)).seats[shared], 'available');
    await service.lockSeats(B.user.id,two,[shared]);
    assert.match(new TextDecoder().decode((await next2).value), /locked/);
    const booked1=await service.confirmBooking(A.user.id,one,[shared],'preset-book-one');
    const booked2=await service.confirmBooking(B.user.id,two,[shared],'preset-book-two');
    await assert.rejects(service.cancelBooking(A.user.id,booked1.bookingId,two),err(404));
    await service.cancelBooking(A.user.id,booked1.bookingId,one);
    assert.equal((await service.getSeatSnapshot(one)).seats[shared],'available');
    assert.equal((await service.getSeatSnapshot(two)).seats[shared],'booked');
    await service.cancelBooking(B.user.id,booked2.bookingId,two);
    await r1.cancel(); await r2.cancel();
    assert.equal((await seatsApi.GET(make('/api/seats'))).status,200);
    assert.equal((await seatsApi.GET(make('/api/seats?showtimeId=toString'))).status,404);

    const snap = await service.getSeatSnapshot(show);
    const ids = Object.keys(snap.seats).filter(id=>snap.seats[id]==='available');
    const [s,t,u,v,w] = ids;
    const postApi = (body,cookie,key) => seatsApi.POST(new NextRequest('http://localhost/api/seats',{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...(key?{'idempotency-key':key}:{})},body:JSON.stringify(body)}));
    assert.equal((await postApi({action:'lock',showtime:show,ids:[w]})).status,401);
    assert.equal((await seatsApi.GET(make('/api/seats?showtime='+encodeURIComponent(show)))).status,200);
    const lock = await postApi({action:'lock',showtime:show,ids:[w]},A.cookie); assert.equal(lock.status,200);
    assert.deepEqual((await lock.json()).ownLocks.map(x=>x.seatId),[w]);
    const guestSnapshot = await (await seatsApi.GET(make('/api/seats?showtime='+encodeURIComponent(show)))).json();
    assert.equal(guestSnapshot.seats[w],'locked'); assert.deepEqual(guestSnapshot.ownLocks,[]);
    const ownerSnapshot = await (await seatsApi.GET(make('/api/seats?showtime='+encodeURIComponent(show),undefined,A.cookie))).json();
    assert.deepEqual(ownerSnapshot.ownLocks.map(x=>x.seatId),[w]);
    assert.equal((await postApi({action:'unlock',showtime:show,ids:[w],holdIds:[ownerSnapshot.ownLocks[0].holdId]},B.cookie)).status,403);
    const restored = await seatsApi.GET(make('/api/seats?reservations=1',undefined,A.cookie));
    assert.ok((await restored.json()).locks.some(x=>x.seatId===w));
    const declined = await postApi({action:'book',showtime:show,ids:[w],payment:'declined'},A.cookie,'api-decline-key'); assert.equal(declined.status,402);
    const confirmed = await postApi({action:'book',showtime:show,ids:[w],payment:'approved'},A.cookie,'api-approved-key'); assert.equal(confirmed.status,200);
    const result = await confirmed.json(); assert.ok(result.bookingId);
    const apiReplay = await postApi({action:'book',showtime:show,ids:[w],payment:'approved'},A.cookie,'api-approved-key'); assert.equal((await apiReplay.json()).bookingId,result.bookingId);
    assert.equal((await postApi({action:'cancel',bookingId:result.bookingId},B.cookie)).status,403);
    assert.equal((await postApi({action:'cancel',bookingId:result.bookingId},A.cookie)).status,200);

    const eventResponse = await stream.GET(make('/api/seats/stream?showtime='+encodeURIComponent(show)));
    assert.equal(eventResponse.status,200);
    assert.match(eventResponse.headers.get('content-type'),/text\/event-stream/);
    const reader = eventResponse.body.getReader();
    let buffered='';
    async function readSseFrame() {
      for (;;) {
        const boundary=buffered.indexOf('\n\n');
        if(boundary>=0){const frame=buffered.slice(0,boundary);buffered=buffered.slice(boundary+2);if(!frame.startsWith(':'))return frame;continue;}
        const result=await reader.read();assert.equal(result.done,false,'SSE closed before update');buffered+=new TextDecoder().decode(result.value);
      }
    }
    const initial = await readSseFrame();
    assert.match(initial,/event: snapshot/);
    await service.lockSeats(A.user.id,show,[w]);
    let invalidation, update;
    while(!update || !invalidation){const frame=await readSseFrame();if(frame.includes('event: inventory'))invalidation=frame;if(frame.includes('event: update'))update=frame;}
    assert.match(invalidation,/^id: v1\./m);
    assert.equal(JSON.parse(update.match(/^data: (.+)$/m)[1]).seats[w], 'locked');
    await reader.cancel();
    await service.unlockSeats(A.user.id,show,[w],[(await service.getSeatSnapshot(show,A.user.id)).ownLocks.find(x=>x.seatId===w).holdId]);
    await assert.rejects(service.lockSeats(null,show,[s]),err(401));
    const race = await Promise.allSettled([service.lockSeats(A.user.id,show,[s]),service.lockSeats(B.user.id,show,[s])]);
    assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(race.find(x=>x.status==='rejected').reason.status,409);
    const owner = race[0].status === 'fulfilled' ? A : B, other = owner === A ? B : A;
    await assert.rejects(service.unlockSeats(other.user.id,show,[s],[(await service.getSeatSnapshot(show,owner.user.id)).ownLocks.find(x=>x.seatId===s).holdId]),err(403));
    await assert.rejects(service.confirmBooking(other.user.id,show,[s],'other-key'),err(403));
    let charges = 0;
    const counted = createBookingService(runtime.db, undefined, { async charge({idempotencyKey}) { charges++; return {reference:'sandbox:'+idempotencyKey}; } });
    const [first, replay] = await Promise.all([
      counted.confirmBooking(owner.user.id,show,[s],'booking-key-1'),
      counted.confirmBooking(owner.user.id,show,[s],'booking-key-1'),
    ]);
    assert.deepEqual(replay,first);
    assert.equal(charges,1);
    assert.deepEqual(await service.confirmBooking(owner.user.id,show,[s],'booking-key-1'),first);
    await assert.rejects(service.lockSeats(other.user.id,show,[s]),err(409));
    await assert.rejects(service.confirmBooking(owner.user.id,show,[t],'booking-key-1'),err(409));
    await assert.rejects(service.cancelBooking(other.user.id,first.bookingId),err(403));
    assert.equal((await service.getSeatSnapshot(show)).seats[s],'booked');
    await service.cancelBooking(owner.user.id,first.bookingId);
    assert.equal((await service.getSeatSnapshot(show)).seats[s],'available');
    await service.lockSeats(A.user.id,show,[t]);
    const { sql } = require('drizzle-orm');
    await runtime.db.execute(sql`update seat_locks set expires_at = now() - interval '1 second' where seat_id = ${t}`);
    assert.equal((await service.getSeatSnapshot(show)).seats[t],'available');
    await service.lockSeats(B.user.id,show,[t]);
    const failing = createBookingService(runtime.db, undefined, new SandboxPaymentProvider(true));
    await assert.rejects(failing.confirmBooking(B.user.id,show,[t],'payment-fail-1'),/Sandbox payment declined/);
    assert.equal((await service.getSeatSnapshot(show)).seats[t],'locked');
    assert.equal((await service.getUserActiveReservations(B.user.id)).bookings.length,0);
    const completed = await service.confirmBooking(B.user.id,show,[t],'payment-fail-1');
    assert.ok(completed.bookingId);
    await service.lockSeats(A.user.id,show,[u,v]);
    assert.equal((await service.getUserActiveReservations(A.user.id)).locks.length,2);
    assert.equal((await logout.POST(make('/api/auth/logout',{},A.cookie))).status,200);
    assert.equal((await me.GET(make('/api/auth/me',undefined,A.cookie))).status,401);
    console.log('phase2b: auth cookie lifecycle, SQL race, ownership, expiry, idempotency, sandbox rollback, rehydration, SSE and persistent PGlite reopen passed');
  } finally { delete globalThis.cineviewDb; await runtime.close(); h.cleanup(); }
})().catch(e => { console.error(e); process.exitCode=1; });
