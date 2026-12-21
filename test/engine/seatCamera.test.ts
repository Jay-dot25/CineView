import { describe, it, expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { activeScreenCenter } from '@/config/theatreGeometry';
import { CHAIR_SPECS, chairParts, headrestTop } from '@/components/Seats3D';
import { viewerEyePosition, SEATED_EYE_FORWARD_M, VIEWER_PROFILES } from '@/engine/viewing/optics';

describe('seated camera geometry',()=>{
 it('uses row floor plus the profile eye height once, for every modeled preset',()=>{
  for(const spec of Object.values(AUDITORIUM_PRESETS)){
   const hall=screeningFromSpec(spec),seat=hall.seats.at(-1)!;
   const eye=viewerEyePosition(seat,VIEWER_PROFILES.averageAdult),yaw=seat.yaw??0;
   expect(eye.x).toBeCloseTo(seat.x-SEATED_EYE_FORWARD_M*Math.sin(yaw));
   expect(eye.y).toBeCloseTo(seat.y+1.15);
   expect(eye.z).toBeCloseTo(seat.z-SEATED_EYE_FORWARD_M*Math.cos(yaw));
   const center=activeScreenCenter(hall.layout,1,spec.screen);
   expect(center).toEqual({x:0,y:spec.screen.bottomElevation+spec.screen.height/2,z:spec.screen.z});
   const scaled=activeScreenCenter(hall.layout,0.8,spec.screen);
   expect(scaled.y).toBeCloseTo(spec.screen.bottomElevation+spec.screen.height*0.4);
  }
 });
});

import { hideFocusedChair } from '@/engine/viewing/chairGeometry';
import { screeningFromPayload } from '@/embed/embedScreening';
import { viewingContext } from '@/engine/viewing/context';
import { calculateOptics } from '@/engine/viewing/optics';

export function syntheticHall() {
 const rows=Array.from({length:12},(_,i)=>({rowLabel:String.fromCharCode(65+i),rowIndex:i,hasCrossAisleBefore:false,tierName:'Standard',price:200,seats:Array.from({length:12},(_,j)=>({id:`${i}-${j}`,label:String(j+1),colIndex:j,status:'available' as const,domKey:`${i}-${j}`}))}));
 return screeningFromPayload({movieTitle:'Synthetic',theatreInfo:'Unsurveyed',screenPosition:'top',tiers:[{name:'Standard',price:200,rowLabels:rows.map(r=>r.rowLabel)}],rows});
}

describe('chair geometry and synthetic stadium rake',()=>{
 it('matches the actual backrest mesh top and never draws the focused chair at low eye heights',()=>{
  for(const spec of Object.values(CHAIR_SPECS)) {
   const parts=chairParts(spec),back=parts.find(part=>part.name==='backrest')!;
   back.geom.computeBoundingBox();
   expect(back.geom.boundingBox!.max.y).toBeCloseTo(headrestTop(spec),6);
   expect(headrestTop(spec)).toBeGreaterThanOrEqual(0.86);expect(headrestTop(spec)).toBeLessThanOrEqual(0.90);
   parts.forEach(part=>part.geom.dispose());
  }
  for(const height of [0.60,0.72,0.82,1.15,1.45]) {
   expect(viewerEyePosition({x:0,y:2,z:10},{id:'test',name:'test',seatedEyeHeightM:height}).y).toBeCloseTo(2+height);
   expect(hideFocusedChair('H-3','H-3')).toBe(true);expect(hideFocusedChair('G-3','H-3')).toBe(false);
  }
 });
 it.each(['curved-dolby','balcony-multiplex'])('keeps the modeled child sightline clear in a mid-hall row of %s',id=>{
  const spec=AUDITORIUM_PRESETS[id],hall=screeningFromSpec(spec),row=spec.rows[Math.floor(spec.rows.length/2)].label;
  const seat=hall.seats.filter(s=>s.row===row).sort((a,b)=>Math.abs(a.x)-Math.abs(b.x))[0];
  const context=viewingContext(hall,VIEWER_PROFILES.child).context;
  const result=calculateOptics({...context,seats:hall.seats,occupancy:{}},seat);
  expect(result.metrics.sightlineClearanceM!.value).toBeGreaterThan(0);
  expect(result.metrics.screenVisibilityPct.value).toBe(100);
 });
 it('keeps the estimated front-row screen above the chairs and set back from their anchors',()=>{
  const hall=syntheticHall(),front=hall.seats.reduce((a,b)=>a.z<b.z?a:b);
  expect(front.z-hall.layout.screenZ).toBeCloseTo(4.8);
  expect(front.z-hall.layout.screenZ).toBeGreaterThanOrEqual(3.8);
  expect(hall.layout.screenBottom-front.y).toBeCloseTo(1.65);
  expect(hall.layout.screenBottom).toBeGreaterThan(front.y+headrestTop(CHAIR_SPECS[front.category]));
 });
 it('clears the front backrest at the child preset in synthetic mid-hall rows',()=>{
  const hall=syntheticHall(),context=viewingContext(hall,VIEWER_PROFILES.child).context;
  for(const [row,label] of [['G','6'],['H','3'],['H','6']]) {
   const seat=hall.seats.find(s=>s.row===row&&s.label===label)!,front=hall.seats.find(s=>s.row===String.fromCharCode(row.charCodeAt(0)-1)&&s.label===label)!;
   expect(seat.y-front.y).toBeCloseTo(0.26,8);
   const result=calculateOptics({...context,seats:hall.seats},seat),eye=viewerEyePosition(seat,VIEWER_PROFILES.child);
   const t=(front.z-eye.z)/(context.spec.screen.z-eye.z);
   const rayY=eye.y+t*(context.spec.screen.bottomElevation-eye.y);
   expect(rayY).toBeGreaterThan(front.y+headrestTop(CHAIR_SPECS[front.category]));
   expect(result.eye).toEqual(eye);expect(result.metrics.sightlineClearanceM!.value).toBeGreaterThan(0);
   expect(result.metrics.screenVisibilityPct.value).toBe(100);
  }
 });
});
