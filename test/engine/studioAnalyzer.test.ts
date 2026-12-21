import { describe,it,expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { calculateOptics,VIEWER_PROFILES } from '@/engine/viewing/optics';
import { analyzeAuditorium, type StudioAssumptions } from '@/engine/studio/analyzer';
import { updateRows,upsertObstacle,updateScreen,upsertWheelchairBay,removeWheelchairBay } from '@/engine/studio/editor';
const assumptions:StudioAssumptions={viewer:VIEWER_PROFILES.child,occupancy:{mode:'partial',seed:4,ratio:.55,heightPreset:'mixed-adult'},standard:'ADA 2010'};
describe('studio editor and analyzer',()=>{
 it('clones presets, regenerates modeled walkways and reports collisions and blocked aisles',()=>{
  const source=AUDITORIUM_PRESETS['curved-dolby'],before=JSON.stringify(source),row=updateRows(source,'main',{rowSpacing:.7});expect(JSON.stringify(source)).toBe(before);expect(row.validation.valid).toBe(false);expect(row.validation.errors.some(x=>x.code.includes('clearance')||x.code.includes('walkway'))).toBe(true);expect(row.spec.walkwayGraph).toBeDefined();
  const aisle=source.walkwayGraph!.nodes.find(x=>x.kind==='aisle-junction')!;const edit=upsertObstacle(source,{id:'new pillar',kind:'pillar',position:{...aisle.position},height:3,radius:.3});expect(edit.validation.errors.some(x=>x.code==='blocked_walkway')).toBe(true);expect(JSON.stringify(source)).toBe(before);
  const changed=updateScreen(source,{width:11});expect(changed.spec.walkwayGraph).not.toBe(source.walkwayGraph);expect(JSON.stringify(source)).toBe(before);
  const bay=upsertWheelchairBay(source,{seatId:'B-1',companionSeatId:'B-2',clearanceWidth:1.2,clearanceDepth:1.6});expect(bay.spec.rows.find(x=>x.label==='B')!.seats[0].accessibility).toBe('wheelchair');expect(removeWheelchairBay(bay.spec,'B-1').spec.rows.find(x=>x.label==='B')!.seats[1].accessibility).toBe('standard');
 });
 it.each(Object.keys(AUDITORIUM_PRESETS))('aggregates exact kernel optics for %s',id=>{
  const spec=AUDITORIUM_PRESETS[id],analysis=analyzeAuditorium(spec,assumptions),seats=generateSeatsFromSpec(spec);expect(analysis.seatCount).toBe(seats.length);expect(analysis.scores.histogram.reduce((n,b)=>n+b.count,0)).toBe(seats.length);
  const results=seats.map(seat=>calculateOptics({spec,seats,viewer:assumptions.viewer,occupancy:analysis.simulation.occupancy,occupantHeadTopM:analysis.simulation.headTopM},seat));
  expect(analysis.flags.obstructed.length).toBe(results.filter(x=>x.obstructions.length>0).length);expect(analysis.angles.horizontalFovDeg.mean).toBeCloseTo(results.reduce((a,x)=>a+x.metrics.horizontalFovDeg.value,0)/seats.length,10);expect(analysis.perSeat.map(x=>x.obstructions)).toEqual(results.map(x=>x.obstructions));expect(analysis.stress.map(x=>x.mode)).toEqual(['empty','partial','worst-case']);
 });
});
