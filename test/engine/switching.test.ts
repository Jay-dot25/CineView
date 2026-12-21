import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { groupRowsByZone } from '@/engine/auditorium/map';
import { useBookingStore } from '@/store/useBookingStore';
import { seatStreamUrl } from '@/hooks/useSeatSync';
import { fetchAuditoriumSpecs } from '@/engine/auditorium/catalogue';

describe('spec screenings',()=>{
  beforeEach(()=>{vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));});
  it.each([['imax-flagship',210],['curved-dolby',84],['balcony-multiplex',112]] as const)('%s materializes %i seats', (id,count)=>{
    const spec=AUDITORIUM_PRESETS[id],screening=screeningFromSpec(spec);expect(screening.seats).toHaveLength(count);expect(screening.preset.screen.width).toBe(spec.screen.width);expect(screening.bestSeatId).toBeTruthy();expect(screening.seats.filter(s=>s.best)).toHaveLength(1);expect(screening.seats.every(s=>Number.isFinite(s.score))).toBe(true);
  });
  it('recalculates vertical metrics when spec screen height changes',()=>{
    const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);const before=screeningFromSpec(spec);spec.screen.height=3;const after=screeningFromSpec(spec);expect(after.seats[0].metrics?.vertCenter).not.toBe(before.seats[0].metrics?.vertCenter);
  });
  it('switches geometry and resets transient selections and old locks',()=>{
    const first=screeningFromSpec(AUDITORIUM_PRESETS['imax-flagship']);useBookingStore.getState().loadScreeningObject(first);useBookingStore.getState().toggleSeat(first.seats[0].id);useBookingStore.getState().setHovered(first.seats[0].id);
    useBookingStore.setState({ownLockedSeatIds:[first.seats[0].id],lockExpiresAt:Date.now()+5000});
    const second=screeningFromSpec(AUDITORIUM_PRESETS['curved-dolby']);useBookingStore.getState().loadScreeningObject(second);const state=useBookingStore.getState();
    expect(state.showtimeId).toBe('curved-dolby');expect(state.screening?.spec?.id).toBe('curved-dolby');expect(state.selectedSeatIds).toEqual([]);expect(state.hoveredSeatId).toBeNull();expect(state.ownLockedSeatIds).toEqual([]);expect(state.lockExpiresAt).toBeNull();expect(state.screening?.bestSeatId).toBe(second.bestSeatId);expect(state.screening?.seats).toHaveLength(84);
    state.applySnapshot({showtimeId:'imax-flagship',seats:{'A-1':'booked'},serverTime:Date.now(),ownLocks:[]});expect(useBookingStore.getState().screening?.seats.find(s=>s.id==='A-1')?.status).toBe('available');
    const now=Date.now();state.applySnapshot({showtimeId:'curved-dolby',seats:{'A-1':'locked','A-2':'booked'},serverTime:now,ownLocks:[{seatId:'A-1',expiresAt:now+60000}]});
    const restored=useBookingStore.getState();expect(restored.ownLockedSeatIds).toEqual(['A-1']);expect(restored.selectedSeatIds).toEqual(['A-1']);expect(restored.screening?.seats.find(s=>s.id==='A-2')?.status).toBe('booked');
  });
  it('fetches and validates showtime geometry identifiers',async()=>{
    const spec=AUDITORIUM_PRESETS['curved-dolby'];const mock=vi.fn().mockResolvedValue({ok:true,json:async()=>({showtimes:[{id:spec.id,spec}]})});vi.stubGlobal('fetch',mock);
    expect((await fetchAuditoriumSpecs())[0].id).toBe(spec.id);expect(mock).toHaveBeenCalledWith('/api/showtimes',expect.objectContaining({cache:'no-store'}));
    mock.mockResolvedValue({ok:true,json:async()=>({showtimes:[{id:'different',spec}]})});await expect(fetchAuditoriumSpecs()).rejects.toThrow(/does not match/);
  });
  it('uses showtime-scoped URLs and groups balcony separately',()=>{
    expect(seatStreamUrl('a/b ?')).toBe('/api/seats/stream?showtimeId=a%2Fb%20%3F');
    expect(groupRowsByZone(AUDITORIUM_PRESETS['balcony-multiplex']).map(x=>[x.zone.kind,x.rows.length])).toEqual([['main',5],['balcony',3]]);
  });
});
