import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../src/db/schema';
import { expireHoldBatch } from '../src/server/workers/holdExpiry';

function integer(name: string, fallback: number, min: number, max: number): number {
  const text = process.env[name];
  if (text === undefined || text === '') return fallback;
  if (!/^\d+$/.test(text)) throw new Error(`Invalid ${name}`);
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}
function log(event: string, fields: Record<string, number | string> = {}) {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), component: 'expiry-worker', event, ...fields }));
}
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required for the expiry worker');
  let protocol: string;
  try { protocol = new URL(url).protocol; } catch { throw new Error('DATABASE_URL must be a PostgreSQL URL'); }
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') throw new Error('DATABASE_URL must be a PostgreSQL URL');
  const batchSize = integer('CINEVIEW_EXPIRY_BATCH_SIZE', 50, 1, 200);
  const pollMs = integer('CINEVIEW_EXPIRY_POLL_MS', 1000, 100, 60000);
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 15000 });
  pool.on('error', () => log('database_connection_lost'));
  const db = drizzle(pool, { schema });
  const stop = new AbortController();
  const shutdown = () => { if (!stop.signal.aborted) { log('shutdown_requested'); stop.abort(); } };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  let failures = 0;
  log('started', { batchSize, pollMs });
  try {
    while (!stop.signal.aborted) {
      let waitMs = pollMs;
      try {
        const started = Date.now();
        const result = await expireHoldBatch(db, batchSize);
        failures = 0;
        log('batch_succeeded', { expiredHolds: result.seats, showtimes: result.showtimes, durationMs: Date.now() - started });
        // Continue promptly while bounded batches are full, but never overlap them.
        if (result.seats === batchSize) waitMs = 0;
      } catch {
        failures = Math.min(failures + 1, 10);
        waitMs = Math.min(30000, pollMs * 2 ** Math.min(failures, 8));
        log('batch_failed', { consecutiveFailures: failures, retryMs: waitMs });
      }
      if (!stop.signal.aborted && waitMs > 0) {
        try { await delay(waitMs, undefined, { signal: stop.signal }); } catch { /* shutdown interrupts the delay */ }
      }
    }
  } finally {
    await pool.end();
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
    log('stopped');
  }
}
main().catch(() => { console.error(JSON.stringify({ timestamp: new Date().toISOString(), component: 'expiry-worker', event: 'fatal_configuration_or_shutdown_error' })); process.exitCode = 1; });
