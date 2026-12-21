import { describe,expect,it } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { simulateAudience, AUDIENCE_HEIGHT_PRESETS } from '@/engine/occupancy/simulator';
import { calculateOptics } from '@/engine/viewing/optics';

describe('occupancy scenarios',()=>{
 it.each(Object.keys(AUDITORIUM_PRESETS))('is deterministic for all modes in %s',id=>{
  const spec=AUDITORIUM_PRESETS[id];
  for(const mode of ['empty','partial','full','randomized','worst-case'] as const){const a=simulateAudience(spec,{mode,seed:41}),b=simulateAudience(spec,{mode,seed:41});expect(a).toEqual(b);expect(a.seats).toHaveLength(generateSeatsFromSpec(spec).length);expect(a.uncertaintyNote).toMatch(/unknown/);}
  expect(simulateAudience(spec,{mode:'empty',seed:1}).summary.occupiedCount).toBe(0);
  expect(simulateAudience(spec,{mode:'full',seed:1}).summary.occupiedCount).toBe(generateSeatsFromSpec(spec).length);
 },30000);
 it('samples only available live seats and retains live bookings and locks',()=>{
  const spec=AUDITORIUM_PRESETS['curved-dolby'],seats=generateSeatsFromSpec(spec),live={[seats[0].id]:'booked',[seats[1].id]:'locked',[seats[2].id]:'available'} as const;
  const out=simulateAudience(spec,{mode:'randomized',seed:1,occupancyRatio:1,liveOccupancy:live});expect(out.summary.occupiedCount).toBe(2);expect(out.occupancy[seats[1].id]).toBe('locked');expect(out.occupancy[seats[3].id]).toBe('available');
 });
 it('uses head-top height in the existing optical calculation',()=>{
  const spec=AUDITORIUM_PRESETS['curved-dolby'],seats=generateSeatsFromSpec(spec),front=seats.find(x=>x.id==='A-7')!,behind=seats.find(x=>x.id==='B-7')!,ctx={spec,seats,occupancy:{[front.id]:'booked' as const}};
  const low=calculateOptics({...ctx,occupantHeadTopM:{[front.id]:0.7}},behind),tall=calculateOptics({...ctx,occupantHeadTopM:{[front.id]:2}},behind);expect(low.metrics.screenVisibilityPct.value).not.toBe(tall.metrics.screenVisibilityPct.value);
  expect(()=>simulateAudience(spec,{mode:'full',seed:0,heightDistribution:{meanM:NaN,stdDevM:1}})).toThrow();
 });
});

describe('reference population presets',()=>{
 it('converts sitting height from reference figures to modeled floor height',()=>{
  expect(AUDIENCE_HEIGHT_PRESETS['male-adult'].meanM).toBeCloseTo(0.928+0.43);expect(AUDIENCE_HEIGHT_PRESETS['female-adult'].meanM).toBeCloseTo(0.871+0.43);expect(AUDIENCE_HEIGHT_PRESETS['child-age-6'].meanM).toBeCloseTo(0.676+0.43);expect(AUDIENCE_HEIGHT_PRESETS['tall-crowd'].meanM).toBeCloseTo(0.985+0.43);expect(AUDIENCE_HEIGHT_PRESETS['mixed-adult'].stdDevM).toBeGreaterThan(0.03);
 });
});
