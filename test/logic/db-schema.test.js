const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { compileTs } = require('./ts-harness');

(async () => {
  const h = compileTs(['src/store/useBookingStore.ts']);
  const db = new PGlite();
  try {
    const migration = fs.readdirSync(path.join(__dirname, '../../drizzle')).find(x => x.endsWith('.sql'));
    await db.exec(fs.readFileSync(path.join(__dirname, '../../drizzle', migration), 'utf8'));
    const { SHOWTIMES } = h.load('data/vijayawadaData.js');
    const { buildScreening } = h.load('store/useBookingStore.js');
    const show = SHOWTIMES[0];
    const hall = buildScreening(show.id);
    assert.ok(hall.seats.length > 0);
    await db.query('INSERT INTO showtimes (id,screen_id) VALUES ($1,$2)', [show.id, show.screenId]);
    for (const s of hall.seats) await db.query('INSERT INTO seats (showtime_id,id,initial_status) VALUES ($1,$2,$3)', [show.id,s.id,s.status]);
    await db.query("INSERT INTO users (id,email,password_hash) VALUES ('a','a@example.com','test'),('b','b@example.com','test')");
    const seat = hall.seats.find(s => s.status === 'available').id;
    const query = user => db.query("INSERT INTO seat_locks (showtime_id,seat_id,user_id,expires_at) VALUES ($1,$2,$3,now()+interval '3 minutes')", [show.id, seat, user]);
    const results = await Promise.allSettled([query('a'),query('b')]);
    assert.equal(results.filter(x=>x.status === 'fulfilled').length,1);
    await assert.rejects(db.query("INSERT INTO seat_locks (showtime_id,seat_id,user_id,expires_at) VALUES ($1,'missing','a',now())",[show.id]));
    const count = await db.query('SELECT count(*)::int AS n FROM seats WHERE showtime_id=$1',[show.id]);
    assert.equal(count.rows[0].n, hall.seats.length);
    console.log(`PGlite schema: ${hall.seats.length} actual fixture seats; unique-lock race and foreign key checks passed`);
  } finally { await db.close(); h.cleanup(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
