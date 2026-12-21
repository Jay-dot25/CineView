import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBookingStore, buildScreening, MAX_SEATS } from '@/store/useBookingStore';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { SHOWTIMES } from '@/data/vijayawadaData';
import { acousticView, routeView } from '@/engine/intelligence/viewModels';
import { VIEWER_PROFILES } from '@/engine/viewing/optics';
import { viewingContext } from '@/engine/viewing/context';

afterEach(()=>{useBookingStore.getState().setOccupancyScenario({mode:'live'});vi.useRealTimers();});
describe('intelligence integration',()=>{
 it('simulates changed visibility without changing live inventory or available rankings',()=>{
  vi.useFakeTimers();const store=useBookingStore.getState();store.loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS['curved-dolby']));store.setViewerProfile(VIEWER_PROFILES.child);store.setOccupancyScenario({mode:'empty'});vi.advanceTimersByTime(120);
  const empty=useBookingStore.getState(),statuses=empty.screening!.seats.map(s=>s.status),scores=new Map(empty.viewingRanked.map(r=>[r.seatId,r.explanation.metrics.screenVisibilityPct.value]));
  empty.setOccupancyScenario({mode:'full',heightPreset:'tall-crowd',seed:9});vi.advanceTimersByTime(120);
  const full=useBookingStore.getState();expect(full.audienceSimulation?.summary.occupiedCount).toBe(full.screening!.seats.length);expect(full.screening!.seats.map(s=>s.status)).toEqual(statuses);expect(full.viewingRanked.every(r=>full.screening!.seats.find(s=>s.id===r.seatId)?.status==='available')).toBe(true);expect(full.viewingRanked.some(r=>r.explanation.metrics.screenVisibilityPct.value!==(scores.get(r.seatId)))).toBe(true);
 });
 it('applies only currently available capped group seats and resets previews on hall changes',()=>{
  vi.useFakeTimers();let state=useBookingStore.getState();state.loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS['curved-dolby']));state.setGroupQuery({groupSize:2,allowMultiRow:true,requireWheelchairWithCompanion:false});state.runGroupFinder();state=useBookingStore.getState();expect(state.groupPreviewIds).toHaveLength(2);const ids=state.groupPreviewIds;state.applyGroup();expect(useBookingStore.getState().selectedSeatIds).toEqual(ids);expect(ids.length).toBeLessThanOrEqual(MAX_SEATS);
  state.setSeatsStatus({[ids[0]]:'booked'});state=useBookingStore.getState();expect(state.groupPreviewIds).toEqual([]);state.applyGroup();expect(useBookingStore.getState().selectedSeatIds).not.toContain(ids[0]);
  state.setActiveOverlay('accessibility');state.runGroupFinder();state.loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS['balcony-multiplex']));state=useBookingStore.getState();expect(state.activeOverlay).toBe('none');expect(state.groupPreviewIds).toEqual([]);expect(state.groupResult).toBeNull();
 });
 it('exposes modeled overlays and leaves estimated missing graphs unverified',()=>{
  for(const spec of Object.values(AUDITORIUM_PRESETS)){const routes=routeView(spec,null);expect(routes?.inspection.status).toBe('verified-in-model');expect(routes?.inspection.checks.every(x=>Number.isFinite(x.lengthM))).toBe(true);if(spec.speakers?.length)expect(acousticView(spec,VIEWER_PROFILES.averageAdult)?.data.seats.length).toBeGreaterThan(0);}
  const dated=buildScreening(SHOWTIMES[0].id)!;expect(viewingContext(dated,VIEWER_PROFILES.averageAdult).estimated).toBe(true);expect(routeView(dated.spec,null)).toBeNull();expect(acousticView(dated.spec,VIEWER_PROFILES.averageAdult)).toBeNull();
 });
});
