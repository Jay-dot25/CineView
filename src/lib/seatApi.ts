import type { SeatStatus } from '@/types';
import { currentAuthEpoch } from '@/lib/authEpoch';
import { reconciliationTrace as trace } from '@/lib/reconciliationTrace';
export type SeatAction = 'lock' | 'unlock' | 'book';
export interface SeatSnapshot {
  showtimeId: string; seats: Record<string, SeatStatus>; serverTime: number; revision?: string; snapshotTime?: string;
  ownLocks: {seatId: string; holdId?: string; expiresAt: number}[]; bookingId?: string;
}
// Client-local provenance is not sent to or trusted from the network.
// Only serialized authoritative GETs receive an order before application.
const snapshotOrder = new WeakMap<SeatSnapshot, bigint>();
const snapshotEpoch = new WeakMap<SeatSnapshot, number>();
export function getSnapshotEpoch(snapshot:SeatSnapshot): number | undefined { return snapshotEpoch.get(snapshot); }
let nextOrder = 0n;
export function orderSnapshot(snapshot: SeatSnapshot): SeatSnapshot {
  if (!snapshotOrder.has(snapshot)) snapshotOrder.set(snapshot, ++nextOrder);
  return snapshot;
}
export function getSnapshotOrder(snapshot: SeatSnapshot): bigint | undefined { return snapshotOrder.get(snapshot); }
export function isSnapshot(value: unknown, showtime: string): value is SeatSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as SeatSnapshot;
  return v.showtimeId === showtime && (v.snapshotTime === undefined || (typeof v.snapshotTime === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(v.snapshotTime))) && (v.revision === undefined || (typeof v.revision === 'string' && /^(0|[1-9][0-9]*)$/.test(v.revision) && v.revision.length <= 19)) && Number.isFinite(v.serverTime) && !!v.seats && typeof v.seats === 'object' &&
    !Array.isArray(v.seats) && Object.values(v.seats).every(s => ['available','locked','booked'].includes(s)) &&
    Array.isArray(v.ownLocks) && v.ownLocks.every(x => typeof x.seatId === 'string' && Number.isFinite(x.expiresAt));
}
export class SeatApiError extends Error {
  constructor(message: string, public uncertain: boolean, public status = 0) { super(message); }
}
export async function postSeats(action: SeatAction, showtimeId: string, ids: string[], key?: string, payment: 'approved' | 'declined' = 'approved', holdIds?: string[]): Promise<SeatSnapshot> {
  const authEpoch=currentAuthEpoch();
  if (action === 'unlock' && (!holdIds || holdIds.length !== ids.length || holdIds.some(id=>!id))) throw new SeatApiError('Hold identities are required; refresh before releasing.', false);
  let res: Response;
  try {
    res = await fetch('/api/seats', { method:'POST', headers:{'Content-Type':'application/json', ...(key ? {'Idempotency-Key':key} : {})},
      body: JSON.stringify({action, showtime:showtimeId, ids, ...(action === 'book' ? {payment} : {}), ...(action === 'unlock' ? {holdIds} : {})}) });
  } catch { throw new SeatApiError('Network error. The outcome may be unknown; refresh before trying again.', true); }
  let json: unknown;
  try { json = await res.json(); } catch { throw new SeatApiError('Invalid response; the outcome may be unknown.', true); }
  if (authEpoch !== currentAuthEpoch()) throw new SeatApiError('Session changed; refresh before continuing.', true);
  if (!res.ok) throw new SeatApiError((json as {error?:string})?.error ?? 'Request failed', res.status >= 500, res.status);
  const expected = action === 'lock' ? 'locked' : action === 'book' ? 'booked' : 'available';
  if (!isSnapshot(json,showtimeId) || (action !== 'unlock' && !ids.every(id => json.seats[id] === expected)) || (action === 'book' && !json.bookingId))
    throw new SeatApiError('Incomplete response; the outcome may be unknown.', true);
  // Mutation snapshots race other response paths. Re-read after the mutation
  // completed, through the same serialized authoritative read lane as SSE.
  const fresh = await readSnapshot(showtimeId, true);
  if (!fresh || (action !== 'unlock' && !ids.every(id => fresh.seats[id] === expected)))
    throw new SeatApiError('The action response was received, but current inventory could not be confirmed; refresh and check before retrying.', true);
  if (action === 'lock' && ids.some(id => {const original=json.ownLocks.find(x=>x.seatId===id)?.holdId;return !original || fresh.ownLocks.find(x=>x.seatId===id)?.holdId !== original;})) throw new SeatApiError('Hold identity changed; refresh before continuing.', true);
  if (authEpoch !== currentAuthEpoch()) throw new SeatApiError('Session changed; refresh before continuing.', true);
  fresh.bookingId = json.bookingId;
  return fresh;
}
// A request generation alone is not DB snapshot order: overlapping requests
// can execute in the opposite order. Only one GET per showtime is in flight;
// the next request starts after the preceding response has fully arrived.
type Lane = { tail: Promise<void>; issued: number };
const lanes = new Map<string, Lane>();
let nextReadId = 0;
function readSnapshot(showtimeId: string, mustComplete: boolean): Promise<SeatSnapshot | null> {
  const authEpoch=currentAuthEpoch();
  let lane = lanes.get(showtimeId);
  if (!lane) { lane = {tail: Promise.resolve(), issued: 0}; lanes.set(showtimeId, lane); }
  const current = lane, ticket = ++current.issued, readId = ++nextReadId;
  trace('read.queued',{showtimeId,ticket,readId,authEpoch,mustComplete});
  const result = current.tail.then(async () => {
    try {
      if(authEpoch!==currentAuthEpoch()) {trace('read.reject_epoch_before',{showtimeId,ticket,readId,authEpoch,currentEpoch:currentAuthEpoch()});return null;}
      trace('read.dispatch',{showtimeId,ticket,readId,authEpoch});
      const r = await fetch(`/api/seats?showtime=${encodeURIComponent(showtimeId)}`, {cache:'no-store', signal:AbortSignal.timeout(15000)});
      trace('read.http',{showtimeId,ticket,readId,status:r.status});
      if (!r.ok) {trace('read.reject_http',{showtimeId,ticket,readId,status:r.status});return null;}
      const json:unknown = await r.json();
      const valid=isSnapshot(json,showtimeId);
      trace('read.body',{showtimeId,ticket,readId,revision:valid?json.revision:undefined,valid});
      if (authEpoch!==currentAuthEpoch()) {trace('read.reject_epoch_after',{showtimeId,ticket,readId,authEpoch,currentEpoch:currentAuthEpoch()});return null;}
      if (!mustComplete && current.issued !== ticket) {trace('read.reject_superseded',{showtimeId,ticket,readId,issued:current.issued});return null;}
      if (!valid) {trace('read.reject_invalid',{showtimeId,ticket,readId});return null;}
      snapshotEpoch.set(json,authEpoch);trace('read.complete',{showtimeId,ticket,readId,revision:json.revision});return orderSnapshot(json);
    } catch (error) {trace('read.exception',{showtimeId,ticket,readId,kind:error instanceof Error && ['AbortError','TimeoutError'].includes(error.name)?error.name:'other'});return null; }
  });
  current.tail = result.then(() => undefined, () => undefined);
  void current.tail.then(() => { if (lanes.get(showtimeId) === current && current.issued === ticket) lanes.delete(showtimeId); });
  return result;
}
export function fetchSnapshot(showtimeId: string): Promise<SeatSnapshot | null> { return readSnapshot(showtimeId, false); }
export async function fetchSeats(showtimeId: string): Promise<Record<string,SeatStatus> | null> { return (await fetchSnapshot(showtimeId))?.seats ?? null; }
