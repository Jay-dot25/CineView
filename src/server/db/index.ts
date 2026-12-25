import { validateServerEnv } from '@/server/env';
import { logEvent } from '@/server/logger';
import { PGlite } from '@electric-sql/pglite';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { drizzle as drizzleLite } from 'drizzle-orm/pglite';
import { migrate as migrateLite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import * as schema from '@/db/schema';
import { eq } from 'drizzle-orm';
import { SHOWTIMES, getGrid, getShowtime } from '@/data/vijayawadaData';
import { buildGridLayout } from '@/config/theatreGeometry';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { validateAuditoriumSpec } from '@/engine/auditorium/validator';

// Both drivers expose the same Drizzle SQL/query/transaction interface.
export type Database = NodePgDatabase<typeof schema>;
export interface DatabaseRuntime { db: Database; close: () => Promise<void> }
export async function createDatabase(url?: string, dataDir = 'memory://'): Promise<DatabaseRuntime> {
  if (url) {
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
    // pg emits idle-client errors on the pool; without a listener the process
    // can crash when PostgreSQL or the network drops an unused connection.
    pool.on('error', () => logEvent('error', 'database.idle_connection_lost'));
    const db = drizzlePg(pool, { schema });
    try { await migratePg(db, { migrationsFolder: './drizzle' }); await seedDatabase(db); }
    catch (error) { await pool.end(); throw error; }
    return { db, close: () => pool.end() };
  }
  if (!dataDir.startsWith('memory://')) await mkdir(dirname(resolve(dataDir)), { recursive: true });
  const client = new PGlite(dataDir);
  const lite = drizzleLite(client, { schema });
  try { await migrateLite(lite, { migrationsFolder: './drizzle' }); }
  catch (error) { await client.close(); throw error; }
  const db = lite as unknown as Database;
  await seedDatabase(db);
  return { db, close: () => client.close() };
}

/** Existing viewer is grid-driven. There is no buildSeats() in theatreConfig. */
export async function seedDatabase(db: Database) {
  await ensureShowtime(db, SHOWTIMES[0].id);
  for (const id of Object.keys(AUDITORIUM_PRESETS)) await ensureShowtime(db, id);
}

/** Lazily seed each catalogue showtime without overwriting existing inventory. */
export async function ensureShowtime(db: Database, showtimeId: string) {
  const preset = Object.prototype.hasOwnProperty.call(AUDITORIUM_PRESETS, showtimeId) ? AUDITORIUM_PRESETS[showtimeId] : undefined;
  if (preset) {
    const [existing] = await db.select({id:schema.showtimes.id}).from(schema.showtimes).where(eq(schema.showtimes.id,showtimeId));
    if (existing) return true;
    const validation = validateAuditoriumSpec(preset);
    if (!validation.valid) throw new Error(`Invalid auditorium preset ${showtimeId}`);
    const generated = generateSeatsFromSpec(preset);
    await db.transaction(async tx => {
      await tx.insert(schema.showtimes).values({id:showtimeId,screenId:preset.id}).onConflictDoNothing();
      await tx.insert(schema.seats).values(generated.map(seat=>({showtimeId,id:seat.id,initialStatus:'available'}))).onConflictDoNothing();
    });
    return true;
  }
  const show = getShowtime(showtimeId);
  if (!show) return false;
  const [existing] = await db.select({id:schema.showtimes.id}).from(schema.showtimes).where(eq(schema.showtimes.id, show.id));
  if (existing) return true;
  const grid = getGrid(show.screenId);
  if (!grid) throw new Error('Missing default auditorium grid');
  const layout = buildGridLayout(grid, show.id, show.occupancy);
  await db.transaction(async tx => {
    await tx.insert(schema.showtimes).values({ id: show.id, screenId: show.screenId }).onConflictDoNothing();
    await tx.insert(schema.seats).values(layout.seats.map(seat => ({
      showtimeId: show.id, id: seat.id, initialStatus: seat.status === 'booked' ? 'booked' : 'available',
    }))).onConflictDoNothing();
  });
  return true;
}

const globalDb = globalThis as typeof globalThis & { cineviewDb?: Promise<DatabaseRuntime> };
export function getDatabase(): Promise<DatabaseRuntime> {
  if (!globalDb.cineviewDb) {
    const env = validateServerEnv(process.env);
    const dir = process.env.PGLITE_DIR || './.data/pglite';
    globalDb.cineviewDb = createDatabase(env.databaseUrl, dir).catch(error => {
      delete globalDb.cineviewDb;
      throw error;
    });
  }
  return globalDb.cineviewDb;
}
