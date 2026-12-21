import type { SeatStatus } from '@/types';
export type SeatAction = 'lock' | 'unlock' | 'book';
export interface SeatSnapshot {
  showtimeId: string; seats: Record<string, SeatStatus>; serverTime: number;
  ownLocks: {seatId: string; expiresAt: number}[]; bookingId?: string;
}
export function isSnapshot(value: unknown, showtime: string): value is SeatSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as SeatSnapshot;
  return v.showtimeId === showtime && Number.isFinite(v.serverTime) && !!v.seats && typeof v.seats === 'object' &&
    !Array.isArray(v.seats) && Object.values(v.seats).every(s => ['available','locked','booked'].includes(s)) &&
    Array.isArray(v.ownLocks) && v.ownLocks.every(x => typeof x.seatId === 'string' && Number.isFinite(x.expiresAt));
}
export class SeatApiError extends Error {
  constructor(message: string, public uncertain: boolean, public status = 0) { super(message); }
}
export async function postSeats(action: SeatAction, showtimeId: string, ids: string[], key?: string, payment: 'approved' | 'declined' = 'approved'): Promise<SeatSnapshot> {
  let res: Response;
  try {
    res = await fetch('/api/seats', { method:'POST', headers:{'Content-Type':'application/json', ...(key ? {'Idempotency-Key':key} : {})},
      body: JSON.stringify({action, showtime:showtimeId, ids, ...(action === 'book' ? {payment} : {})}) });
  } catch { throw new SeatApiError('Network error. The outcome may be unknown; refresh before trying again.', true); }
  let json: unknown;
  try { json = await res.json(); } catch { throw new SeatApiError('Invalid response; the outcome may be unknown.', true); }
  if (!res.ok) throw new SeatApiError((json as {error?:string})?.error ?? 'Request failed', res.status >= 500, res.status);
  const expected = action === 'lock' ? 'locked' : action === 'book' ? 'booked' : 'available';
  if (!isSnapshot(json,showtimeId) || !ids.every(id => json.seats[id] === expected) || (action === 'book' && !json.bookingId))
    throw new SeatApiError('Incomplete response; the outcome may be unknown.', true);
  return json;
}
export async function fetchSnapshot(showtimeId: string): Promise<SeatSnapshot | null> {
  try { const r = await fetch(`/api/seats?showtime=${encodeURIComponent(showtimeId)}`, {cache:'no-store'}); if (!r.ok) return null; const json:unknown = await r.json(); return isSnapshot(json,showtimeId) ? json : null; } catch { return null; }
}
export async function fetchSeats(showtimeId: string): Promise<Record<string,SeatStatus> | null> { return (await fetchSnapshot(showtimeId))?.seats ?? null; }
