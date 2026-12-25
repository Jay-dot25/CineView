import { sql } from 'drizzle-orm';
import type { Database } from '@/server/db';

const MAX_REVISION = 9223372036854775807n;
/** Opaque and scoped to a showtime, without putting ownership in an event ID. */
export function eventCursor(showtimeId: string, revision: string): string {
  return `v1.${Buffer.from(showtimeId, 'utf8').toString('base64url')}.${revision}`;
}
export function parseEventCursor(value: string, showtimeId: string): string | null {
  const prefix = `v1.${Buffer.from(showtimeId, 'utf8').toString('base64url')}.`;
  if (!value.startsWith(prefix) || value.length > 1100) return null;
  const revision = value.slice(prefix.length);
  if (!/^(0|[1-9][0-9]{0,18})$/.test(revision) || BigInt(revision) > MAX_REVISION) return null;
  return revision;
}
/** Read revision head, anchor and batch from one database snapshot, without locks during delivery. */
export async function readReplayBatch(db: Database, showtimeId: string, cursor: string, limit = 100, requireAnchor = true) {
  if (!/^(0|[1-9][0-9]{0,18})$/.test(cursor) || BigInt(cursor) > MAX_REVISION) throw new Error('Invalid replay revision');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid replay batch size');
  return db.transaction(async tx => {
    const metadata = await tx.execute(sql`select coalesce((select revision from inventory_revisions where showtime_id=${showtimeId}),0)::text as head,
      (${cursor}::bigint = 0 or exists(select 1 from inventory_outbox where showtime_id=${showtimeId} and revision=${cursor}::bigint)) as has_anchor`);
    const head = String(metadata.rows[0].head), hasAnchor = metadata.rows[0].has_anchor === true;
    const result = await tx.execute(sql`select revision::text as revision from inventory_outbox where showtime_id=${showtimeId} and revision > ${cursor}::bigint order by inventory_outbox.revision asc limit ${limit}`);
    const revisions = result.rows.map(row => String(row.revision));
    let expected = BigInt(cursor) + 1n;
    let gap = (requireAnchor && !hasAnchor) || BigInt(cursor) > BigInt(head);
    for (const revision of revisions) { if (BigInt(revision) !== expected) gap = true; expected = BigInt(revision) + 1n; }
    if (revisions.length === 0 && BigInt(head) > BigInt(cursor)) gap = true;
    return { head, revisions, gap };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
