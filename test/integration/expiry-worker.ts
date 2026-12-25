import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, connect, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';

const url = process.env.CINEVIEW_TEST_DATABASE_URL;
if (!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname !== '/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
const parsed = new URL(url);
if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('Worker outage test requires a local dedicated PostgreSQL database');
async function waitFor(check: () => boolean | Promise<boolean>, description: string, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await delay(50); }
  throw new Error(`Timed out waiting for ${description}`);
}
async function main() {
  const tag = randomUUID(), show = `worker-${tag}`, user = `worker-user-${tag}`;
  const admin = new Client({ connectionString: url }); await admin.connect();
  let enabled = true;
  const sockets = new Set<Socket>();
  const proxy = createServer(client => {
    sockets.add(client); client.on('close', () => sockets.delete(client)); client.on('error', () => {});
    if (!enabled) { client.destroy(); return; }
    const upstream = connect(Number(parsed.port || 5432), parsed.hostname);
    sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream)); upstream.on('error', () => client.destroy());
    client.pipe(upstream); upstream.pipe(client);
  });
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const address = proxy.address(); if (!address || typeof address === 'string') throw new Error('Proxy did not start');
  const proxyUrl = new URL(url!); proxyUrl.hostname = '127.0.0.1'; proxyUrl.port = String(address.port);
  const children: { child: ChildProcess; output: string }[] = [];
  function start() {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/expiry-worker.ts'], { env: { ...process.env, DATABASE_URL: proxyUrl.toString(), CINEVIEW_EXPIRY_POLL_MS: '100', CINEVIEW_EXPIRY_BATCH_SIZE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const item = { child, output: '' }; children.push(item);
    child.stdout!.on('data', chunk => { item.output += chunk.toString(); }); child.stderr!.on('data', chunk => { item.output += chunk.toString(); });
    return item;
  }
  async function stop(item: typeof children[number]) {
    if (item.child.exitCode !== null) return;
    item.child.kill('SIGTERM');
    await waitFor(() => item.child.exitCode !== null, 'worker exit');
    assert.equal(item.child.exitCode, 0, item.output); assert.match(item.output, /"event":"stopped"/);
  }
  async function makeExpired(seat: string) {
    await admin.query('insert into seat_locks(showtime_id,seat_id,user_id,expires_at) values($1,$2,$3,clock_timestamp()-interval \'1 second\')',[show, seat, user]);
  }
  async function events() { return Number((await admin.query("select count(*) from inventory_outbox where showtime_id=$1 and event_type='hold-expired'",[show])).rows[0].count); }
  try {
    await admin.query('insert into users(id,email,password_hash) values($1,$2,$3)', [user, `${user}@test.invalid`, 'test']);
    await admin.query('insert into showtimes(id,screen_id) values($1,$2)', [show, 'test']);
    for (const seat of ['A', 'B', 'C', 'D']) await admin.query('insert into seats(showtime_id,id,initial_status) values($1,$2,$3)', [show, seat, 'available']);
    const first = start(), second = start();
    await waitFor(() => first.output.includes('\"event\":\"started\"') && second.output.includes('\"event\":\"started\"'), 'both workers to start');
    await makeExpired('A'); await makeExpired('B');
    await waitFor(async () => (await events()) === 2, 'two workers to expire two holds');
    await delay(400); assert.equal(await events(), 2);
    await stop(first); await stop(second);
    await makeExpired('C');
    const restarted = start(); await waitFor(async () => (await events()) === 3, 'restart to expire pending hold');
    restarted.child.kill('SIGKILL');
    await waitFor(() => restarted.child.signalCode !== null, 'worker crash');
    await makeExpired('D');
    const recovered = start();
    await waitFor(async () => (await events()) === 4, 'crashed worker restart to expire pending hold');
    enabled = false; for (const socket of sockets) socket.destroy();
    await waitFor(() => recovered.output.includes('"event":"batch_failed"'), 'database outage to be logged');
    enabled = true;
    const before = (recovered.output.match(/"event":"batch_succeeded"/g) ?? []).length;
    await waitFor(() => (recovered.output.match(/"event":"batch_succeeded"/g) ?? []).length > before, 'database recovery');
    await delay(400); assert.equal(await events(), 4);
    await stop(recovered);
    console.log('Expiry worker: startup, concurrent independent processes, restart, graceful shutdown, database interruption/recovery and no repeated events passed.');
  } finally {
    for (const item of children) if (item.child.exitCode === null && item.child.signalCode === null) item.child.kill('SIGKILL');
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
    await admin.query('delete from seat_locks where showtime_id=$1', [show]);
    await admin.query('delete from seats where showtime_id=$1', [show]);
    await admin.query('delete from showtimes where id=$1', [show]);
    await admin.query('delete from users where id=$1', [user]); await admin.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
