import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBookingStore, buildScreening } from '@/store/useBookingStore';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { viewingContext } from '@/engine/viewing/context';
import { compareSeats, recommend } from '@/engine/viewing/recommender';
import { calculateOptics, eyeHeightAboveFloor, VIEWER_PROFILES, viewerEyePosition } from '@/engine/viewing/optics';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { SHOWTIMES } from '@/data/vijayawadaData';

afterEach(()=>{useBookingStore.getState().setViewingEnabled(false);vi.useRealTimers();});
describe('viewing integration',()=>{
 it('shares exact floor to eye convention for balcony and profiles',()=>{
  const spec=AUDITORIUM_PRESETS['balcony-multiplex'], seats=generateSeatsFromSpec(spec),seat=seats.find(s=>s.y>0)!;
  for(const viewer of Object.values(VIEWER_PROFILES)) {const eye=viewerEyePosition(seat,viewer);expect(eye.y).toBe(seat.y+eyeHeightAboveFloor(viewer));expect(calculateOptics({spec,seats,occupancy:{},viewer},seat).eye).toEqual(eye);}
 });
 it('keeps interactive viewer height within the slider limits',()=>{
  const state=useBookingStore.getState();state.setViewerProfile(VIEWER_PROFILES.child);
  state.setViewerProfile({id:'low',name:'low',seatedEyeHeightM:0.74});expect(useBookingStore.getState().viewerProfile.id).toBe('child');
  state.setViewerProfile({id:'high',name:'high',seatedEyeHeightM:1.46});expect(useBookingStore.getState().viewerProfile.id).toBe('child');
  state.setViewerProfile({id:'low',name:'low',seatedEyeHeightM:0.75});expect(useBookingStore.getState().viewerProfile.seatedEyeHeightM).toBe(0.75);
  state.setViewerProfile({id:'high',name:'high',seatedEyeHeightM:1.45});expect(useBookingStore.getState().viewerProfile.seatedEyeHeightM).toBe(1.45);
  state.setViewerProfile(VIEWER_PROFILES.averageAdult);
 });
 it('dated grid context retains seat geometry and identifiers',()=>{
  const screening=buildScreening(SHOWTIMES[0].id)!;const {context,estimated}=viewingContext(screening,VIEWER_PROFILES.averageAdult);expect(estimated).toBe(true);
  const generated=generateSeatsFromSpec(context.spec);expect(generated.map(s=>[s.id,s.x,s.y,s.z])).toEqual(screening.seats.map(s=>[s.id,s.x,s.y,s.z]));expect(recommend(context).length).toBeGreaterThan(0);
 });
 it('recomputes rankings and caps comparison across hall switches',()=>{
  vi.useFakeTimers();const store=useBookingStore.getState();const first=screeningFromSpec(AUDITORIUM_PRESETS['curved-dolby']);store.loadScreeningObject(first);store.setViewingEnabled(true);vi.advanceTimersByTime(120);
  let state=useBookingStore.getState();expect(state.viewingStatus).toBe('ready');const best=state.screening!.bestSeatId!;expect(best).toBe(state.viewingRanked[0].seatId);
  state.setSeatsStatus({[best]:'booked'});vi.advanceTimersByTime(120);state=useBookingStore.getState();expect(state.screening!.bestSeatId).not.toBe(best);expect(state.viewingRanked.some(r=>r.seatId===best)).toBe(false);
  state.setViewerProfile(VIEWER_PROFILES.child);state.setRecommendationProfileId('best-value');state.setCustomWeight('value',15);expect(useBookingStore.getState().viewingStatus).toBe('loading');expect(useBookingStore.getState().screening!.bestSeatId).toBeNull();vi.advanceTimersByTime(120);state=useBookingStore.getState();expect(state.viewingRanked[0].explanation.weights.value).toBe(15);expect(state.viewingRanked[0].explanation.metrics).toBeTruthy();
  first.seats.slice(0,5).forEach(seat=>state.toggleComparedSeat(seat.id));state=useBookingStore.getState();expect(state.comparedSeatIds).toHaveLength(4);const before=state.selectedSeatIds;state.previewComparedSeat(first.seats[0].id);expect(useBookingStore.getState().selectedSeatIds).toEqual(before);
  const ctx=viewingContext(state.screening!,state.viewerProfile,state.screenScale).context;const compared=compareSeats(state.comparedSeatIds,ctx);expect(compared[0].deltaFromFirst.horizontalFovDeg).toBe(0);expect(compared.every(x=>x.viewer.id==='child')).toBe(true);
  state.resetCustomWeights();expect(useBookingStore.getState().customWeights).toEqual({});state.setScreenScale(1.2);const scaled=viewingContext(useBookingStore.getState().screening!,state.viewerProfile,1.2).context.spec.screen;expect(scaled.height/scaled.width).toBeCloseTo(first.spec!.screen.height/first.spec!.screen.width);expect(scaled.width).toBeCloseTo(Math.min(first.spec!.screen.width*1.2,first.layout.width-0.6));
  state.loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS['balcony-multiplex']));vi.advanceTimersByTime(120);state=useBookingStore.getState();expect(state.comparedSeatIds).toEqual([]);expect(state.viewingStatus).toBe('ready');expect(state.screening!.bestSeatId).toBe(state.viewingRanked[0].seatId);
 });
});
