import { describe,it,expect } from 'vitest';
import { useStudioStore } from '@/store/useStudioStore';
import { useBookingStore } from '@/store/useBookingStore';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { buildJsonReport,buildHtmlReport } from '@/engine/studio/report';

describe('isolated studio store',()=>{
 it('edits a clone, does not touch booking state, and derives comparison and reports',async()=>{
  const original=JSON.stringify(AUDITORIUM_PRESETS['curved-dolby']),booking=useBookingStore.getState();let s=useStudioStore.getState();s.loadPreset('curved-dolby');await s.analyze();s=useStudioStore.getState();const before=s.draftAnalysis!.scores.mean;
  s.updateRows('main',{riserHeight:.4});s=useStudioStore.getState();const aisle=s.draftSpec.walkwayGraph!.nodes.find(x=>x.kind==='aisle-junction')!;s.upsertObstacle({id:'blocked',kind:'pillar',position:{...aisle.position},radius:.3,height:3});s=useStudioStore.getState();expect(s.validation.errors.some(x=>x.code==='blocked_walkway')).toBe(true);await s.analyze();s=useStudioStore.getState();expect(s.draftAnalysis!.scores.mean).not.toBe(before);expect(s.whatIfComparison!.metrics.meanScore.delta).toBe(s.draftAnalysis!.scores.mean-s.baselineAnalysis!.scores.mean);expect(s.draftAnalysis!.accessibility.blockedEdges.length).toBeGreaterThan(0);
  const json=buildJsonReport(s.draftAnalysis!,s.whatIfComparison!),html=buildHtmlReport(s.draftAnalysis!,s.whatIfComparison!);expect(json).toContain('blocked');expect(html).toContain('What-If Comparison');expect(buildJsonReport(s.draftAnalysis!,s.whatIfComparison!)).toBe(json);expect(JSON.stringify(AUDITORIUM_PRESETS['curved-dolby'])).toBe(original);expect(useBookingStore.getState()).toBe(booking);
 },20000);
 it('applies an improved optimizer candidate to draft',async()=>{
  let s=useStudioStore.getState();s.loadPreset('curved-dolby');s.updateScreen({bottomElevation:4});await s.runOptimizer('maximize-comfort');s=useStudioStore.getState();expect(s.optimizerResult!.candidates.length).toBeGreaterThan(0);const candidate=s.optimizerResult!.candidates[0],before=s.draftSpec.screen.bottomElevation;expect(candidate.improvement).toBeGreaterThan(0);s.applyCandidate(0);s=useStudioStore.getState();expect(s.draftSpec.screen.bottomElevation).not.toBe(before);expect(s.draftSpec).toEqual(candidate.spec);
 },20000);
 it('rejects invalid JSON and schema without damaging draft',()=>{
  const s=useStudioStore.getState(),before=JSON.stringify(s.draftSpec);expect(s.importSpec('{"id":5}')).toBe(false);const next=useStudioStore.getState();expect(next.error?.issues.length).toBeGreaterThan(0);expect(JSON.stringify(next.draftSpec)).toBe(before);expect(next.importSpec('not json')).toBe(false);expect(JSON.stringify(useStudioStore.getState().draftSpec)).toBe(before);
 });
});
