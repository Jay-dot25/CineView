import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { useBookingStore } from '@/store/useBookingStore';
import { orderSnapshot } from '@/lib/seatApi';

describe('full inventory snapshot ordering',()=>{
 beforeEach(()=>{
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));
  useBookingStore.setState({snapshotVersions:{},showtimeId:null,screening:null});
  useBookingStore.getState().loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS['curved-dolby']));
 });
 it('ignores older revisions, earlier same-revision clocks and unversioned responses',()=>{
  const store=useBookingStore.getState(),showtimeId='curved-dolby';
  const old=orderSnapshot({showtimeId,revision:'9007199254740993',serverTime:1000,seats:{'A-1':'available' as const},ownLocks:[]});
  store.applySnapshot(orderSnapshot({showtimeId,revision:'9007199254740993',serverTime:2000,seats:{'A-1':'booked'},ownLocks:[]}));
  store.applySnapshot({showtimeId,revision:'9007199254740992',serverTime:3000,seats:{'A-1':'available'},ownLocks:[]});
  store.applySnapshot(old);
  store.applySnapshot({showtimeId,serverTime:4000,seats:{'A-1':'available'},ownLocks:[]});
  expect(useBookingStore.getState().screening?.seats.find(s=>s.id==='A-1')?.status).toBe('booked');
  expect(useBookingStore.getState().snapshotVersions[showtimeId].revision).toBe('9007199254740993');
 });
 it('does not let an earlier microsecond snapshot overwrite later expiry within one millisecond',()=>{
  const store=useBookingStore.getState(),showtimeId='curved-dolby';
  const old=orderSnapshot({showtimeId,revision:'8',serverTime:1000,snapshotTime:'1000001',seats:{'A-1':'locked' as const},ownLocks:[]});
  store.applySnapshot(orderSnapshot({showtimeId,revision:'8',serverTime:1000,snapshotTime:'1000999',seats:{'A-1':'available'},ownLocks:[]}));
  store.applySnapshot(old);
  expect(useBookingStore.getState().screening?.seats.find(s=>s.id==='A-1')?.status).toBe('available');
 });
 it('treats prototype-like showtime IDs as ordinary keys',()=>{
  useBookingStore.setState({showtimeId:'__proto__'});
  expect(()=>useBookingStore.getState().applySnapshot({showtimeId:'__proto__',revision:'1',serverTime:1000,seats:{},ownLocks:[]})).not.toThrow();
  expect(Object.prototype.hasOwnProperty.call(useBookingStore.getState().snapshotVersions,'__proto__')).toBe(true);
 });
 it('accepts later same-revision snapshots for time-based expiry and preserves own selection',()=>{
  const store=useBookingStore.getState(),showtimeId='curved-dolby';
  store.applySnapshot({showtimeId,revision:'4',serverTime:1000,seats:{'A-1':'locked'},ownLocks:[{seatId:'A-1',expiresAt:5000}]});
  expect(useBookingStore.getState().selectedSeatIds).toContain('A-1');
  store.applySnapshot({showtimeId,revision:'4',serverTime:2000,seats:{'A-1':'locked'},ownLocks:[{seatId:'A-1',expiresAt:5000}]});
  expect(useBookingStore.getState().selectedSeatIds).toContain('A-1');
  store.applySnapshot({showtimeId,revision:'4',serverTime:6000,seats:{'A-1':'available'},ownLocks:[]});
  expect(useBookingStore.getState().screening?.seats.find(s=>s.id==='A-1')?.status).toBe('available');
 });
});
