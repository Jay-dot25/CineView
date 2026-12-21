import { describe, it, expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { activeScreenCenter } from '@/config/theatreGeometry';
import { CHAIR_SPECS, headrestTop } from '@/components/Seats3D';
import { viewerEyePosition, VIEWER_PROFILES } from '@/engine/viewing/optics';

describe('seated camera geometry',()=>{
 it('uses row floor plus the profile eye height once, for every modeled preset',()=>{
  for(const spec of Object.values(AUDITORIUM_PRESETS)){
   const hall=screeningFromSpec(spec),seat=hall.seats.at(-1)!;
   expect(viewerEyePosition(seat,VIEWER_PROFILES.averageAdult)).toEqual({x:seat.x,y:seat.y+1.15,z:seat.z});
   for (const chair of Object.values(CHAIR_SPECS)) expect(Math.abs(headrestTop(chair)-1.15)).toBeLessThan(0.4);
   const center=activeScreenCenter(hall.layout,1,spec.screen);
   expect(center).toEqual({x:0,y:spec.screen.bottomElevation+spec.screen.height/2,z:spec.screen.z});
   const scaled=activeScreenCenter(hall.layout,0.8,spec.screen);
   expect(scaled.y).toBeCloseTo(spec.screen.bottomElevation+spec.screen.height*0.4);
  }
 });
});
