import { describe,expect,it } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { inspectDeclaredRoutes, inspectWalkwayGraph } from '@/engine/accessibility/routes';

describe('declared route evidence',()=>{
 it.each(Object.keys(AUDITORIUM_PRESETS))('fails closed for unmodeled seats in %s',id=>{const spec=AUDITORIUM_PRESETS[id],result=inspectDeclaredRoutes(spec);expect(result.seatEgress).toHaveLength(generateSeatsFromSpec(spec).length);expect(result.seatEgress.some(s=>s.status==='unknown')).toBe(true);expect(result.kind).toBe('geometric-model-check-not-certification');});
 it('flags blocked segments and a step-free transition',()=>{const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),edge=spec.routes![0],a=spec.entrances.find(x=>x.id===edge.from)!,b=spec.routeAnchors.find(x=>x.id===edge.to)!;const middle={x:(a.position.x+b.position.x)/2,y:a.position.y,z:(a.position.z+b.position.z)/2};spec.steps=[{id:'step',position:middle,width:1,depth:1,rise:0.2}];expect(inspectDeclaredRoutes(spec).checks[0].stepFree).toBe(false);spec.obstacles.push({id:'block',kind:'pillar',position:middle,radius:0.3,height:2});expect(inspectDeclaredRoutes(spec).checks[0].clear).toBe(false);});
});

it('best-accessibility reduces approach evidence when a step-free segment is severed',async()=>{
 const {recommend}=await import('@/engine/viewing/recommender');const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);delete spec.walkwayGraph;const occupancy=Object.fromEntries(generateSeatsFromSpec(spec).map(s=>[s.id,'available' as const]));
 const before=recommend({spec,occupancy},'best-accessibility').find(x=>x.seatId==='A-1')!;expect(before.explanation.objectives.accessibility).toBe(0.5);
 spec.routes![0].stepFree=false;const after=recommend({spec,occupancy},'best-accessibility').find(x=>x.seatId==='A-1')!;expect(after.explanation.objectives.accessibility).toBe(0);expect(after.score).toBeLessThan(before.score);expect(after.explanation.tradeoffs.join(' ')).toMatch(/unverified/);
});

describe('explicit walkway graph',()=>{
 it.each(Object.keys(AUDITORIUM_PRESETS))('checks every modeled seat and bay in %s',id=>{
  const spec=AUDITORIUM_PRESETS[id],result=inspectWalkwayGraph(spec);expect(result.status).not.toBe('unverified');expect(result.seatEgress).toHaveLength(generateSeatsFromSpec(spec).length);expect(result.bays.every(b=>b.status==='verified-in-model'&&b.companionConnected&&b.stepFreeEntrance&&b.egress)).toBe(true);if(id==='imax-flagship')expect(result.seatEgress).toHaveLength(210);expect(result.status).toBe('verified-in-model');expect(result.seatEgress.every(s=>s.status==='verified-in-model'&&s.distanceM!==null&&s.exitId)).toBe(true);expect(result.checks.filter(c=>!c.clear)).toEqual([]);
 });
 it('reports a disconnected row without claiming other rows are disconnected',()=>{
  const spec=structuredClone(AUDITORIUM_PRESETS['balcony-multiplex']);spec.walkwayGraph!.edges=spec.walkwayGraph!.edges.filter(e=>!['row:B:left','row:B:right'].includes(e.id));const out=inspectWalkwayGraph(spec);expect(out.rowEgress.find(r=>r.row==='B')?.status).toBe('unreachable-in-model');expect(out.rowEgress.find(r=>r.row==='C')?.status).toBe('verified-in-model');expect(out.rowEgress.find(r=>r.row==='B')?.unreachableSeatIds).toHaveLength(14);
 });
 it('rejects stairs at the bay and an obstructing pillar on its only entry',()=>{
  const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),edge=spec.walkwayGraph!.edges.find(e=>e.id==='bay-entry:A-1')!;edge.transition='stairs';let result=inspectWalkwayGraph(spec);expect(result.bays[0].status).toBe('unreachable-in-model');expect(result.bays[0].stepFreeEntrance).toBe(false);
  edge.transition='level';const nodes=spec.walkwayGraph!.nodes,a=nodes.find(n=>n.id===edge.from)!.position,b=nodes.find(n=>n.id===edge.to)!.position;spec.obstacles.push({id:'placed-block',kind:'pillar',position:{x:(a.x+b.x)/2,y:a.y,z:(a.z+b.z)/2},radius:0.15,height:2});result=inspectWalkwayGraph(spec);expect(result.checks.find(c=>c.id===edge.id)?.reasons).toContain('obstacle:placed-block');expect(result.bays[0].status).toBe('unreachable-in-model');
 });
 it('reports unreachable seats when all modeled exit links are severed',()=>{
  const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),graph=spec.walkwayGraph!,exits=new Set(graph.nodes.filter(n=>n.kind==='exit').map(n=>n.id));graph.edges=graph.edges.filter(e=>!exits.has(e.from)&&!exits.has(e.to));const out=inspectWalkwayGraph(spec);expect(out.seatEgress.every(x=>x.status==='unreachable-in-model')).toBe(true);expect(out.bays.every(x=>x.status==='unreachable-in-model')).toBe(true);
 });
 it('never calls absent or incomplete walkway data verified',()=>{
  const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);delete spec.walkwayGraph;let out=inspectWalkwayGraph(spec);expect(out.status).toBe('unverified');expect(out.missing).toContain('walkwayGraph is absent');expect(out.seatEgress.every(x=>x.status==='unverified')).toBe(true);
  const partial=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);partial.walkwayGraph!.nodes=partial.walkwayGraph!.nodes.filter(n=>n.id!=='seat:B-1');out=inspectWalkwayGraph(partial);expect(out.status).toBe('unverified');expect(out.missing).toContain('seat node B-1');
 });
 it('uses verified bay and companion signals in the recommender',async()=>{
  const {recommend}=await import('@/engine/viewing/recommender'),spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),occupancy=Object.fromEntries(generateSeatsFromSpec(spec).map(s=>[s.id,'available' as const]));let ranks=recommend({spec,occupancy},'best-accessibility');const bay=ranks.find(r=>r.seatId==='A-1')!,ordinary=ranks.find(r=>r.seatId==='B-7')!;expect(bay.explanation.objectives.accessibility).toBe(1);expect(bay.score).toBeGreaterThan(ordinary.score);
  spec.walkwayGraph!.edges.find(e=>e.id==='companion:A-1')!.transition='stairs';ranks=recommend({spec,occupancy},'best-accessibility');expect(ranks.find(r=>r.seatId==='A-1')!.explanation.objectives.accessibility).toBe(0);
  delete spec.walkwayGraph;ranks=recommend({spec,occupancy},'best-accessibility');expect(ranks.find(r=>r.seatId==='A-1')!.explanation.objectives.accessibility).toBe(0.5);expect(ranks.find(r=>r.seatId==='A-1')!.explanation.tradeoffs.join(' ')).toMatch(/unverified/);
 });
});

it('rejects narrow and steep step-free links without inventing a route',()=>{
 const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),edge=spec.walkwayGraph!.edges.find(e=>e.id==='bay-entry:A-1')!;
 edge.widthM=0.8;expect(inspectWalkwayGraph(spec).bays[0].stepFreeEntrance).toBe(false);
 edge.widthM=0.92;edge.transition='ramp';edge.slopePct=10;const check=inspectWalkwayGraph(spec).checks.find(c=>c.id===edge.id)!;expect(check.clear).toBe(false);expect(check.reasons).toContain('ramp slope missing or inconsistent');
});

it('rejects a straight chord cutting across the row ahead, and entry crossing a neighbor',()=>{
 const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),g=spec.walkwayGraph!;
 g.edges.push({id:'bad-chord',from:'access:B-1',to:'access:B-14',widthM:0.3,transition:'level',surfaceType:'regression'});
 g.edges.push({id:'bad-stub',from:'seat:B-6',to:'seat:B-7',widthM:0.3,transition:'level',surfaceType:'regression'});
 const result=inspectWalkwayGraph(spec);
 expect(result.checks.find(e=>e.id==='bad-chord')!.reasons).toContain('seat:A-7');
 expect(result.checks.find(e=>e.id==='bad-stub')!.reasons).toContain('seat:B-7');
 expect(result.checks.find(e=>e.id==='seat-access:B-6')!.clear).toBe(true);
});

it('rejects a pillar placed on a modeled longitudinal aisle',()=>{
 const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),g=spec.walkwayGraph!,edge=g.edges.find(e=>e.id==='aisle:main:right:2')!;
 const a=g.nodes.find(n=>n.id===edge.from)!.position,b=g.nodes.find(n=>n.id===edge.to)!.position;
 spec.obstacles.push({id:'aisle-block',kind:'pillar',position:{x:(a.x+b.x)/2,y:Math.min(a.y,b.y),z:(a.z+b.z)/2},height:3,radius:0.2});
 const check=inspectWalkwayGraph(spec).checks.find(c=>c.id===edge.id)!;expect(check.clear).toBe(false);expect(check.reasons).toContain('obstacle:aisle-block');
});

it('never exempts the neighboring chair from an own-seat entry stub',()=>{
 const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']),graph=spec.walkwayGraph!,neighbor=graph.nodes.find(n=>n.id==='seat:B-7')!,access=graph.nodes.find(n=>n.id==='access:B-6')!;
 access.position={...neighbor.position};const check=inspectWalkwayGraph(spec).checks.find(c=>c.id==='seat-access:B-6')!;
 expect(check.clear).toBe(false);expect(check.reasons).toContain('seat:B-7');expect(check.reasons).not.toContain('seat:B-6');
});

it('the former 1.1 m curved spacing has overlapping 0.3 m clearway exclusion envelopes',()=>{
 const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);spec.rows.forEach((row,i)=>{row.z=6+i*1.1;row.rowSpacing=1.1;});
 const all=generateSeatsFromSpec(spec),a=all.find(s=>s.id==='A-3')!,b=all.find(s=>s.id==='B-2')!;
 const axes=(yaw:number)=>[{x:Math.cos(yaw),z:-Math.sin(yaw)},{x:Math.sin(yaw),z:Math.cos(yaw)}];
 const aa=axes(a.yaw),bb=axes(b.yaw),dot=(u:{x:number;z:number},v:{x:number;z:number})=>u.x*v.x+u.z*v.z,delta={x:b.x-a.x,z:b.z-a.z};
 const overlap=[...aa,...bb].every(axis=>Math.abs(dot(delta,axis))<0.4*Math.abs(dot(aa[0],axis))+0.5*Math.abs(dot(aa[1],axis))+0.4*Math.abs(dot(bb[0],axis))+0.5*Math.abs(dot(bb[1],axis)));
 expect(overlap).toBe(true);
});
