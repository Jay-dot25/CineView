import { describe,it,expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { VIEWER_PROFILES } from '@/engine/viewing/optics';
import { analyzeAuditorium } from '@/engine/studio/analyzer';
import { buildHtmlReport,buildJsonReport } from '@/engine/studio/report';
import { editSpec } from '@/engine/studio/editor';
describe('studio reports',()=>{it('escapes user strings, includes all sections and retains structured data',()=>{
 const spec=editSpec(AUDITORIUM_PRESETS['curved-dolby'],s=>{s.name='<script>alert("x")</script> & hall';}).spec;
 const analysis=analyzeAuditorium(spec,{viewer:VIEWER_PROFILES.child,occupancy:{mode:'empty',seed:1,ratio:.5,heightPreset:'mixed-adult'},standard:'ADA 2010'},{includeStress:false});const html=buildHtmlReport(analysis),json=JSON.parse(buildJsonReport(analysis));
 expect(html).not.toContain('<script>');expect(html).toContain('&lt;script&gt;');expect(html).toContain('&amp; hall');for(const text of ['Specifications & Geometry','Score Distribution','Viewing Angles','Sightlines','Accessibility & Egress','Design Recommendations','Assumptions, Standards & Limitations','<svg'])expect(html).toContain(text);expect(json.reportSchemaVersion).toBe('1.0');expect(json.analysis.perSeat.length).toBe(analysis.seatCount);expect(json.analysis.spec.name).toBe(spec.name);
});});
