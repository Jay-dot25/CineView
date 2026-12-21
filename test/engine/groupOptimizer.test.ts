import {describe,expect,it} from 'vitest';
import {AUDITORIUM_PRESETS} from '@/engine/auditorium/presets';
import {generateSeatsFromSpec} from '@/engine/auditorium/generator';
import {optimizeAdjacentGroup} from '@/engine/grouping/optimizer';
import type {SeatStatus} from '@/types';
describe('partial adjacent group solver',()=>{
 it.each(Object.keys(AUDITORIUM_PRESETS))('finds available same-row windows in %s',id=>{const spec=AUDITORIUM_PRESETS[id],occupancy:Record<string,SeatStatus>=Object.fromEntries(generateSeatsFromSpec(spec).map(s=>[s.id,'available']));const result=optimizeAdjacentGroup({spec,occupancy},{groupSize:3,requireAdjacent:true});expect(result.best?.seats).toHaveLength(3);expect(new Set(result.best!.seats.map(s=>s.row)).size).toBe(1);});
 it('returns a valid declared wheelchair and companion pair',()=>{const spec=AUDITORIUM_PRESETS['curved-dolby'],occupancy:Record<string,SeatStatus>=Object.fromEntries(generateSeatsFromSpec(spec).map(s=>[s.id,'available']));const result=optimizeAdjacentGroup({spec,occupancy},{groupSize:2,requireAdjacent:true,requireWheelchairWithCompanion:true});expect(result.best?.seats.map(s=>s.id)).toEqual(['A-1','A-2']);});
 it('honors budgets and reports a relaxed alternative',()=>{const spec=AUDITORIUM_PRESETS['curved-dolby'],occupancy:Record<string,SeatStatus>=Object.fromEntries(generateSeatsFromSpec(spec).map(s=>[s.id,'available']));const result=optimizeAdjacentGroup({spec,occupancy},{groupSize:2,requireAdjacent:true,maxTotalPrice:1});expect(result.best).toBeNull();expect(result.nearMatches[0].relaxedConstraints).toContain('maxTotalPrice');expect(()=>optimizeAdjacentGroup({spec,occupancy},{groupSize:9,requireAdjacent:true})).toThrow();});
});

describe('multi-row block search',()=>{
 it('finds stacked groups and reports automatic fallback when same-row is unavailable',()=>{
  const spec=AUDITORIUM_PRESETS['curved-dolby'],seats=generateSeatsFromSpec(spec),occupancy:Record<string,SeatStatus>=Object.fromEntries(seats.map(s=>[s.id,'booked']));
  for(const id of ['B-6','B-7','C-6','C-7'])occupancy[id]='available';
  const fallback=optimizeAdjacentGroup({spec,occupancy},{groupSize:4,requireAdjacent:true});expect(fallback.best).toBeNull();expect(fallback.nearMatches[0].kind).toBe('multi-row-stacked');expect(fallback.nearMatches[0].relaxedConstraints).toContain('requireAdjacent: multi-row stacked');
  const result=optimizeAdjacentGroup({spec,occupancy},{groupSize:4,requireAdjacent:true,allowMultiRow:true});expect(result.best?.kind).toBe('multi-row-stacked');expect(result.best?.seats.map(s=>s.id).sort()).toEqual(['B-6','B-7','C-6','C-7']);
 });
 it('honors budget and wheelchair pair in a stacked block',()=>{
  const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),seats=generateSeatsFromSpec(spec),occupancy:Record<string,SeatStatus>=Object.fromEntries(seats.map(s=>[s.id,'booked']));
  for(const id of ['A-1','A-2','B-1','B-2'])occupancy[id]='available';
  const result=optimizeAdjacentGroup({spec,occupancy},{groupSize:4,requireAdjacent:true,allowMultiRow:true,requireWheelchairWithCompanion:true,maxTotalPrice:880});expect(result.best?.kind).toBe('multi-row-stacked');expect(result.best?.totalPrice).toBe(880);
  const over=optimizeAdjacentGroup({spec,occupancy},{groupSize:4,requireAdjacent:true,allowMultiRow:true,requireWheelchairWithCompanion:true,maxTotalPrice:879});expect(over.best).toBeNull();expect(over.nearMatches[0].relaxedConstraints).toContain('maxTotalPrice');
 });
});
