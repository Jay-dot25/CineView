import { Client } from 'pg';

/** A public inventory invalidation, never ownership, payment or outbox payload. */
export interface InventoryInvalidation {
  id: string;
  showtimeId: string;
  /** PostgreSQL bigint is represented as a decimal string, not a JS number. */
  revision: string;
  eventType: string;
}

/**
 * Low-level PostgreSQL consumer. This is NOT yet wired to HTTP/SSE.
 * Each instance requires a unique, stable consumer ID. A session advisory lock
 * excludes simultaneous use of that ID; no transaction is held across delivery.
 * Progress is advanced only after the callback resolves, so a crash can replay.
 * The callback must be safe to repeat and must not be treated as client receipt.
 */
export class DurableInventoryConsumer {
  private readonly client: Client;
  private started = false;
  private polling = false;
  private closed = false;
  constructor(url: string, private readonly consumerId: string) {
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(consumerId)) throw new Error('Invalid inventory consumer ID');
    this.client = new Client({ connectionString: url, connectionTimeoutMillis: 3000, statement_timeout: 15000 });
    // A lost session also loses its advisory lock. Every further query fails;
    // the caller must close this consumer and create a fresh one.
    this.client.on('error', () => { this.closed = true; });
    this.client.on('end', () => { this.closed = true; });
  }
  async start(): Promise<void> {
    if (this.started || this.closed) throw new Error('Consumer cannot be started');
    await this.client.connect();
    try {
      const lock = await this.client.query<{ acquired: boolean }>("select pg_try_advisory_lock(hashtextextended('cineview-inventory:' || $1, 0)) as acquired", [this.consumerId]);
      if (!lock.rows[0].acquired) throw new Error('Inventory consumer ID already in use');
      this.started = true;
    } catch (error) { this.closed = true; await this.client.end(); throw error; }
  }
  async poll(deliver: (event: InventoryInvalidation) => void | Promise<void>, batchSize = 50): Promise<{ delivered: number; failed: number }> {
    if (!this.started || this.closed) throw new Error('Consumer is not connected');
    if (this.polling) throw new Error('Consumer poll already in progress');
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 200) throw new Error('Consumer batch size must be 1–200');
    this.polling = true;
    try {
      // At most one next revision per showtime per batch, so one failed
      // showtime does not block others or permit out-of-order advancement.
      // Never use created_at as a global cursor: transaction commit order differs.
      const next = await this.client.query<{ id: string; showtime_id: string; revision: string; event_type: string }>(`
        select o.id, o.showtime_id, o.revision::text, o.event_type
        from inventory_outbox o
        left join inventory_consumer_progress c on c.showtime_id = o.showtime_id and c.consumer_id = $1
        where o.revision = coalesce(c.revision, 0) + 1
        order by o.created_at, o.showtime_id, o.revision
        limit $2`, [this.consumerId, batchSize]);
      let delivered = 0, failed = 0;
      for (const row of next.rows) {
        try { await deliver({ id: row.id, showtimeId: row.showtime_id, revision: row.revision, eventType: row.event_type }); }
        catch { failed++; continue; }
        // Checkpoint on the same session holding the advisory lock. No database
        // transaction remains open while the callback runs. A missing or stale
        // checkpoint is an error, never an implicit jump over a revision.
        const saved = row.revision === '1'
          ? await this.client.query(`insert into inventory_consumer_progress(consumer_id,showtime_id,revision,updated_at)
              values($1,$2,1,clock_timestamp()) on conflict do nothing returning revision`, [this.consumerId,row.showtime_id])
          : await this.client.query(`update inventory_consumer_progress set revision=$3::bigint,updated_at=clock_timestamp()
              where consumer_id=$1 and showtime_id=$2 and revision=$3::bigint-1 returning revision`, [this.consumerId,row.showtime_id,row.revision]);
        if (saved.rowCount !== 1) throw new Error('Inventory checkpoint could not advance');
        delivered++;
      }
      return { delivered, failed };
    } finally { this.polling = false; }
  }
  async close(): Promise<void> {
    if (this.polling) throw new Error('Cannot close a polling consumer');
    this.closed = true;
    await this.client.end();
  }
}
