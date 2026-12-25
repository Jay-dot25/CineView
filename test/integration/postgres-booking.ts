import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { createBookingService } from '../../src/server/booking/service';
import { SandboxPaymentProvider } from '../../src/server/booking/payment';

// Never silently fall back to application DATABASE_URL or PGlite. This suite
// writes disposable fixtures and must only be pointed at a dedicated test DB.
const url = process.env.CINEVIEW_TEST_DATABASE_URL;
if (!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname !== '/cineview_booking_test') {
  throw new Error('Set CINEVIEW_TEST_DATABASE_URL to a dedicated PostgreSQL database named cineview_booking_test');
}
async function main() {
const tag = randomUUID(), show = `test-${tag}`, a = `a-${tag}`, b = `b-${tag}`;
const first = await createDatabase(url), second = await createDatabase(url);
const db = first.db;
const silentHub = {publish:()=>{}, subscribe:()=>()=>{}};
const A = createBookingService(first.db,silentHub), B = createBookingService(second.db,silentHub);
const status = (expected:number) => (error:unknown) => { assert.equal((error as {status?:number}).status,expected); return true; };
try {
  await db.execute(sql`insert into users (id,email,password_hash) values (${a}, ${`${a}@test.invalid`}, 'test'), (${b}, ${`${b}@test.invalid`}, 'test')`);
  await db.execute(sql`insert into showtimes (id,screen_id) values (${show}, 'isolated-test')`);
  for (const id of ['one','two','three','four','five','six','seven']) await db.execute(sql`insert into seats (showtime_id,id,initial_status) values (${show},${id},'available')`);
  // Multiple independent pools and connections contend for the same row.
  const races = await Promise.allSettled(Array.from({length:20},(_,i)=>(i%2?A:B).lockSeats(i%2?a:b,show,['one'])));
  assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(races.filter(r=>r.status==='rejected' && r.reason.status===409).length,19);
  const owner = (await A.getSeatSnapshot(show,a)).ownLocks.some(x=>x.seatId==='one') ? a : b;
  const other = owner===a?b:a;
  const oneHold=(await A.getSeatSnapshot(show,owner)).ownLocks.find(x=>x.seatId==='one')!.holdId;
  await assert.rejects(A.unlockSeats(other,show,['one'],[oneHold]),status(403));
  await assert.rejects(A.confirmBooking(other,show,['one'],'owner-check-key'),status(403));
  // An overlapping group must lose in full, including its otherwise free seat.
  await assert.rejects(B.lockSeats(other,show,['one','two']),status(409));
  assert.equal((await A.getSeatSnapshot(show)).seats.two,'available');
  await A.unlockSeats(owner,show,['one'],[oneHold]);
  const groups=await Promise.allSettled([A.lockSeats(a,show,['one','two']),B.lockSeats(b,show,['two','three'])]);
  assert.equal(groups.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(groups.filter(x=>x.status==='rejected' && x.reason.status===409).length,1);
  const winner=groups[0].status==='fulfilled'?a:b, group=winner===a?['one','two']:['two','three'];
  const loserExtra=winner===a?'three':'one';
  assert.equal((await A.getSeatSnapshot(show)).seats[loserExtra],'available');
  const [booked,replay] = await Promise.all([A.confirmBooking(winner,show,group,'concurrent-key-01'),B.confirmBooking(winner,show,group,'concurrent-key-01')]);
  assert.deepEqual(booked,replay);
  await assert.rejects(A.confirmBooking(winner,show,[loserExtra],'concurrent-key-01'),status(409));
  await assert.rejects(A.cancelBooking(winner===a?b:a,booked.bookingId),status(403));
  await A.cancelBooking(winner,booked.bookingId);
  // Explicit database expiry, without sleeps and independent of client clocks.
  await A.lockSeats(a,show,['four']);
  await db.execute(sql`update seat_locks set expires_at = clock_timestamp() - interval '1 second' where showtime_id=${show} and seat_id='four'`);
  await assert.rejects(A.confirmBooking(a,show,['four'],'expired-hold-key'),status(409));
  await B.lockSeats(b,show,['four']);
  await B.unlockSeats(b,show,['four'],[(await B.getSeatSnapshot(show,b)).ownLocks.find(x=>x.seatId==='four')!.holdId]);
  // A confirmation that starts before expiry but waits for the seat row must
  // recheck the database wall clock after the lock is acquired.
  await A.lockSeats(a,show,['four']);
  const blocker = new Client({connectionString:url}); await blocker.connect();
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM seats WHERE showtime_id=$1 AND id=$2 FOR UPDATE',[show,'four']);
    await blocker.query("UPDATE seat_locks SET expires_at=clock_timestamp()+interval '0.4 second' WHERE showtime_id=$1 AND seat_id=$2",[show,'four']);
    const pending=A.confirmBooking(a,show,['four'],'wait-expiry-key').then(()=>null,error=>error);
    await blocker.query('SELECT pg_sleep(0.7)');
    await blocker.query('COMMIT');
    const expired=await pending; assert.ok(expired); assert.equal(expired.status,409);
  } finally { await blocker.query('ROLLBACK').catch(()=>{}); await blocker.end(); }
  // Failed sandbox payment must roll back all changes and retain the entire hold.
  await A.lockSeats(a,show,['five','six']);
  const expiry = await db.execute(sql`select count(distinct expires_at)::int as n from seat_locks where showtime_id=${show} and seat_id in ('five','six')`);
  assert.equal(expiry.rows[0].n,1);
  const failing=createBookingService(first.db,silentHub,new SandboxPaymentProvider(true));
  await assert.rejects(failing.confirmBooking(a,show,['five','six'],'rollback-key-01'));
  const snap=await A.getSeatSnapshot(show,a);
  assert.equal(snap.seats.five,'locked'); assert.equal(snap.seats.six,'locked');
  assert.equal(snap.ownLocks.filter(x=>['five','six'].includes(x.seatId)).length,2);
  const confirmed=await A.confirmBooking(a,show,['five','six'],'rollback-key-01');
  assert.ok(confirmed.bookingId);
  // The server must assign TTL using PostgreSQL time, not a skewed app clock.
  const realNow=Date.now; Date.now=()=>realNow()-600_000;
  try {
    await B.lockSeats(b,show,['seven']);
    const skewedSnapshot=await B.getSeatSnapshot(show,b);
    assert.equal(skewedSnapshot.seats.seven,'locked');
    const remaining=skewedSnapshot.ownLocks.find(x=>x.seatId==='seven')!.expiresAt-skewedSnapshot.serverTime;
    assert.ok(remaining>175_000 && remaining<=180_000,`Expected database-clock countdown, got ${remaining}ms`);
    const reservations=await B.getUserActiveReservations(b);
    assert.ok(Math.abs(reservations.serverTime-realNow())<5000,'Reservation clock must use database time');
  } finally { Date.now=realNow; }
  console.log('PostgreSQL booking: concurrent holds, overlapping groups, ownership, expiry, idempotency, rollback and clock skew passed.');
} finally {
  await db.execute(sql`delete from idempotency_keys where user_id in (${a},${b})`);
  await db.execute(sql`delete from booking_seats where showtime_id=${show}`);
  await db.execute(sql`delete from bookings where showtime_id=${show}`);
  await db.execute(sql`delete from seat_locks where showtime_id=${show}`);
  await db.execute(sql`delete from seats where showtime_id=${show}`);
  await db.execute(sql`delete from showtimes where id=${show}`);
  await db.execute(sql`delete from users where id in (${a},${b})`);
  await second.close(); await first.close();
}

}
main().catch(error=>{console.error(error);process.exitCode=1;});
