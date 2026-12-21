import { describe,it,expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { calculateOptics, VIEWER_PROFILES } from '@/engine/viewing/optics';
import { recommend,compareSeats,PROFILE_WEIGHTS,type RecommendationContext,type RecommendationProfile } from '@/engine/viewing/recommender';
import type { SeatStatus } from '@/types';
function context(id:string):RecommendationContext {const spec=AUDITORIUM_PRESETS[id], seats=generateSeatsFromSpec(spec),occupancy:Record<string,SeatStatus>=Object.fromEntries(seats.map(s=>[s.id,'available']));occupancy[seats[0].id]='booked';occupancy[seats[1].id]='locked';return {spec,occupancy};}
const profiles=Object.keys(PROFILE_WEIGHTS) as RecommendationProfile[];
describe('explainable recommendation',()=>{
 it.each(Object.keys(AUDITORIUM_PRESETS))('covers all eight profiles and excludes unavailable inventory in %s',id=>{
  const ctx=context(id),seats=generateSeatsFromSpec(ctx.spec);for(const profile of profiles) {const ranked=recommend(ctx,profile);expect(ranked.length).toBe(seats.length-2);expect(ranked.every(x=>ctx.occupancy[x.seatId]==='available')).toBe(true);expect(ranked[0].explanation.weights).toEqual(PROFILE_WEIGHTS[profile]);expect(ranked[0].explanation.metrics.screenVisibilityPct.value).toBeGreaterThanOrEqual(0);}
 },30000);
 it('front and rear profiles differ; weighted accessibility prefers validated bays',()=>{
  const ctx=context('balcony-multiplex');ctx.occupancy['A-1']='available';ctx.occupancy['A-2']='available';const front=recommend(ctx,'best-front-row')[0],rear=recommend(ctx,'best-rear-row')[0],accessible=recommend(ctx,'best-accessibility')[0];
  expect(front.seatId).not.toBe(rear.seatId);expect(ctx.spec.wheelchairBays.some(b=>b.seatId===accessible.seatId||b.companionSeatId===accessible.seatId)).toBe(true);
 });
 it('uses custom weights deterministically, honors price and explains actual metrics',()=>{
  const ctx=context('curved-dolby'),spec=structuredClone(ctx.spec);for(const row of spec.rows)for(const seat of row.seats) seat.price=500;spec.rows[2].seats[5].price=1;
  const modified={...ctx,spec},override={immersion:0,comfort:0,centering:0,sightline:0,value:1,accessibility:0,rowPreference:0,groupContiguity:0};
  const ranked=recommend(modified,'best-overall',override),again=recommend(modified,'best-overall',override);expect(ranked[0].seatId).toBe(spec.rows[2].seats[5].id);expect(ranked).toEqual(again);expect(ranked[0].explanation.weights).toEqual(override);
  const seats=generateSeatsFromSpec(spec),seat=seats.find(s=>s.id===ranked[0].seatId)!;const optical=calculateOptics({spec,seats,occupancy:ctx.occupancy},seat);expect(ranked[0].explanation.metrics).toEqual(optical.metrics);
 });
 it('recognizes a contiguous available run without proposing booked neighbors',()=>{
  const ctx=context('curved-dolby');for(const id of Object.keys(ctx.occupancy))ctx.occupancy[id]='booked';
  for(const id of ['B-1','B-2','B-3','B-4','C-1','C-2'])ctx.occupancy[id]='available';
  const onlyGroup={immersion:0,comfort:0,centering:0,sightline:0,value:0,accessibility:0,rowPreference:0,groupContiguity:1};
  const ranked=recommend({...ctx,groupSize:4},'best-for-groups',onlyGroup);expect(ranked[0].seatId.startsWith('B-')).toBe(true);expect(ranked[0].explanation.objectives.groupContiguity).toBe(1);expect(ranked.find(s=>s.seatId==='C-1')!.explanation.objectives.groupContiguity).toBe(0.5);
 });
 it('compares identical assumptions and exposes signed deltas',()=>{
  const ctx={...context('curved-dolby'),viewer:VIEWER_PROFILES.child};const ids=generateSeatsFromSpec(ctx.spec).slice(2,4).map(s=>s.id),result=compareSeats(ids,ctx);expect(result[0].viewer.id).toBe('child');expect(result[0].deltaFromFirst.viewingDistanceM).toBe(0);expect(result[1].deltaFromFirst.viewingDistanceM).toBeCloseTo(result[1].metrics.viewingDistanceM.value-result[0].metrics.viewingDistanceM.value,10);expect(()=>compareSeats(['missing'],ctx)).toThrow(/Unknown seat/);
 });
 it('fails closed for unknown availability and invalid weight input',()=>{
  const ctx=context('curved-dolby');ctx.occupancy={};expect(recommend(ctx)).toEqual([]);expect(()=>recommend(context('curved-dolby'),'best-overall',{comfort:-1})).toThrow(/weight/);expect(Number.isFinite(recommend(context('curved-dolby'),'best-overall',{comfort:1e308,sightline:1e308})[0].score)).toBe(true);
 });
});
