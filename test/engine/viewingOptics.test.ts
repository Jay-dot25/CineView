import { describe,it,expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { calculateOptics, viewerEyePosition, SEATED_EYE_FORWARD_M, VIEWER_PROFILES, type OpticalContext } from '@/engine/viewing/optics';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { scoreSeat } from '@/utils/seatScoring';
const W=12, distance=W/(2*Math.tan(20*Math.PI/180));
function fixture() {
 const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);
 spec.screen={kind:'flat',width:W,height:5,bottomElevation:1.15-2.5,z:0};spec.obstacles=[];spec.zones=[{id:'main',kind:'main',deckElevation:0,deckDepth:30}];
 const seat={id:'target',x:0,y:0,z:distance+SEATED_EYE_FORWARD_M,yaw:0};
 const context:OpticalContext={spec,seats:[seat],occupancy:{}};
 return {spec,seat,context};
}
describe('analytical optics',()=>{
 it('meets the centered 40 degree and zero vertical-tilt reference',()=>{
  const {context,seat}=fixture(),r=calculateOptics(context,seat);expect(r.metrics.horizontalFovDeg.value).toBeCloseTo(40,2);expect(r.metrics.verticalTiltDeg.value).toBeCloseTo(0,8);expect(r.metrics.viewingDistanceM.value).toBeCloseTo(distance,8);expect(r.metrics.screenVisibilityPct.value).toBe(100);expect(r.metrics.verticalFovDeg.value).toBeCloseTo(2*Math.atan(2.5/distance)*180/Math.PI,8);expect(r.metrics.distanceToScreenWidthRatio.value).toBeCloseTo(distance/12,8);expect(r.metrics.horizontalFovDeg.valueKind).toBe('calculated');
 });
 it('samples the curved screen within the geometric chord bound',()=>{
  const {context,seat}=fixture(),flat=calculateOptics(context,seat);context.spec.screen={...context.spec.screen,kind:'curved',curvatureRadius:20,arcAngleDeg:2*Math.asin(12/40)*180/Math.PI};const curved=calculateOptics(context,seat);const sag=20-Math.sqrt(400-36),analytical=2*Math.atan2(6,distance-sag)*180/Math.PI;
  expect(curved.metrics.horizontalFovDeg.value).toBeGreaterThan(flat.metrics.horizontalFovDeg.value);expect(curved.metrics.horizontalFovDeg.value).toBeCloseTo(analytical,3);expect(curved.metrics.horizontalFovDeg.valueKind).toBe('approximation');
 });
 it('detects direct pillar and box intersections and excludes offscreen geometry',()=>{
  const {context,seat}=fixture();context.spec.obstacles=[{id:'pillar',kind:'pillar',position:{x:0,y:-1,z:distance/2},radius:0.6,height:6},{id:'box',kind:'wall',position:{x:0,y:-1,z:distance/2},width:1,depth:1,height:6},{id:'off',kind:'pillar',position:{x:50,y:0,z:1},radius:0.3,height:5}];const r=calculateOptics(context,seat);expect(r.metrics.screenVisibilityPct.value).toBeLessThan(100);expect(r.metrics.sightlineClearanceM!.value).toBeLessThan(0);expect(r.obstructions.map(x=>x.id)).toEqual(expect.arrayContaining(['pillar','box']));expect(r.obstructions.map(x=>x.id)).not.toContain('off');
  context.spec.obstacles=[{id:'high',kind:'pillar',position:{x:0,y:20,z:distance/2},radius:1,height:2}];expect(calculateOptics(context,seat).metrics.screenVisibilityPct.value).toBe(100);
 });
 it('reports an overhanging deck and front railing on intersecting rays',()=>{
  const {context,seat}=fixture();context.spec.zones.push({id:'balcony',kind:'balcony',deckElevation:2.5,deckDepth:6,overhangZ:8,railingHeight:1.1});context.spec.obstacles.push({id:'rail',kind:'railing',position:{x:0,y:1,z:8},width:12,depth:0.2,height:2});const r=calculateOptics(context,seat);expect(r.obstructions.map(x=>x.kind)).toEqual(expect.arrayContaining(['balcony','railing']));expect(r.metrics.screenVisibilityPct.value).toBeLessThan(100);
 });
 it('changes tilt and head clearance predictably with eye height',()=>{
  const {context,seat}=fixture();context.seats.push({id:'front',x:0,y:0,z:distance/2});context.occupancy.front='booked';
  const low=calculateOptics({...context,viewer:VIEWER_PROFILES.shortAdult},seat),high=calculateOptics({...context,viewer:VIEWER_PROFILES.tallAdult},seat);
  expect(low.metrics.verticalTiltDeg.value).toBeGreaterThan(high.metrics.verticalTiltDeg.value);expect(high.metrics.sightlineClearanceM!.value).toBeGreaterThan(low.metrics.sightlineClearanceM!.value);expect(low.obstructions.some(x=>x.kind==='head')).toBe(true);
 });
 it('adapts rich optical context without mislabeling sampled clearance as C-value',()=>{
  const spec=AUDITORIUM_PRESETS['curved-dolby'],screening=screeningFromSpec(spec),seat=screening.seats[0],context={spec,seats:screening.seats,occupancy:Object.fromEntries(screening.seats.map(s=>[s.id,s.status]))};
  const adapted=scoreSeat(seat,screening.seats,screening.preset,context),direct=calculateOptics(context,seat);expect(adapted.metrics.hfov).toBeCloseTo(direct.metrics.horizontalFovDeg.value,10);expect(adapted.metrics.cValueMm).toBeNull();
 });
 it('models empty chair clearance, low eyes and tall simulated heads using the camera eye',()=>{
  const {context,seat}=fixture();
  context.spec.screen={kind:'flat',width:12,height:5,bottomElevation:1,z:0};
  seat.z=10;seat.y=1.82;
  const front={id:'front-chair',x:0,y:1.56,z:8.9,category:'Executive'};
  context.seats=[seat,front];context.occupancy={};context.viewer=VIEWER_PROFILES.child;
  const child=calculateOptics(context,seat);
  expect(child.eye).toEqual(viewerEyePosition(seat,VIEWER_PROFILES.child));
  expect(child.metrics.sightlineClearanceM!.value).toBeGreaterThan(0);
  expect(child.metrics.screenVisibilityPct.value).toBe(100);
  const low=calculateOptics({...context,viewer:{id:'low',name:'low',seatedEyeHeightM:0.6}},seat);
  expect(low.metrics.sightlineClearanceM!.value).toBeLessThan(0);
  expect(low.obstructions.some(o=>o.kind==='chair'&&o.id===front.id)).toBe(true);
  const tall=calculateOptics({...context,occupancy:{[front.id]:'booked'},occupantHeadTopM:{[front.id]:1.4}},seat);
  expect(tall.metrics.sightlineClearanceM!.value).toBeLessThan(child.metrics.sightlineClearanceM!.value);
  expect(tall.obstructions.some(o=>o.kind==='head'&&o.id===front.id)).toBe(true);
 });
 it('uses curved row yaw in signed neck yaw and rejects invalid viewer height',()=>{
  const {context,seat}=fixture();const angled={...seat,yaw:0.2},eye=viewerEyePosition(angled,VIEWER_PROFILES.averageAdult);
  const expected=(Math.atan2(eye.x,eye.z)-0.2)*180/Math.PI;
  expect(calculateOptics(context,angled).metrics.estimatedNeckYawDeg.value).toBeCloseTo(expected,7);
  expect(()=>calculateOptics({...context,viewer:{id:'bad',name:'bad',seatedEyeHeightM:NaN}},seat)).toThrow();
 });
});
