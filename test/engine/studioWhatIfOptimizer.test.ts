import { describe,it,expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { VIEWER_PROFILES } from '@/engine/viewing/optics';
import { updateScreen } from '@/engine/studio/editor';
import { compareConfigurations } from '@/engine/studio/whatIf';
import { optimizeLayout } from '@/engine/studio/optimizer';
import type { StudioAssumptions } from '@/engine/studio/analyzer';
const assumptions:StudioAssumptions={viewer:VIEWER_PROFILES.averageAdult,occupancy:{mode:'empty',seed:1,ratio:.5,heightPreset:'mixed-adult'},standard:'ADA 2010'};
describe('studio what-if and optimizer',()=>{
 it('computes exact deltas and directional verdicts',()=>{
  const base=AUDITORIUM_PRESETS['curved-dolby'],variant=updateScreen(base,{bottomElevation:2}).spec,c=compareConfigurations(base,variant,assumptions);expect(c.metrics.meanScore.delta).toBe(c.variant.scores.mean-c.baseline.scores.mean);expect(c.metrics.highTiltSeats.delta).toBe(c.variant.flags.highTilt.length-c.baseline.flags.highTilt.length);expect(c.metrics.seatCount.verdict).toBe('unchanged');expect(c.metrics.meanHorizontalFovDeg.verdict).toBe('unchanged');
 });
 it('rejects colliding grid candidates and improves high screen tilt',()=>{
  const base=updateScreen(AUDITORIUM_PRESETS['curved-dolby'],{bottomElevation:4}).spec;
  const result=optimizeLayout(base,assumptions,{objective:'maximize-comfort',grid:{riserDelta:[0],rowSpacingDelta:[0,-.7],seatPitchDelta:[0],screenBottomDelta:[0,-2],screenWidthDelta:[0]}});
  expect(result.evaluated).toBe(4);expect(result.rejected.length).toBeGreaterThan(0);expect(result.candidates.length).toBeGreaterThan(0);expect(result.candidates[0].improvement).toBeGreaterThan(0);expect(result.candidates[0].analysis.validation.valid).toBe(true);expect(result.candidates[0].analysis.accessibility.blockedEdges).toHaveLength(0);
 });
});
