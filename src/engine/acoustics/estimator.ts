import type { AuditoriumSpec } from '../auditorium/schema';
import { generateSeatsFromSpec } from '../auditorium/generator';
import { viewerEyePosition, VIEWER_PROFILES, type ViewerProfile } from '../viewing/optics';

type Point={x:number;y:number;z:number};
export interface AcousticMeasurementAdapter {getMeasuredSeatMetrics(specId:string,seatId:string):Promise<{calibratedSplDb?:number;impulseResponse?:Float32Array;sampleRateHz?:number}|null>}
export interface AcousticSeatEstimate {seatId:string;kind:'uncalibrated-geometric-approximation';relativeSplDb:number;channelBalanceScore:number;surroundCoverageScore:number;overallGeometricScore:number}
const dot=(a:Point,b:Point)=>a.x*b.x+a.y*b.y+a.z*b.z;
const delta=(a:Point,b:Point):Point=>({x:b.x-a.x,y:b.y-a.y,z:b.z-a.z});
const norm=(p:Point)=>Math.hypot(p.x,p.y,p.z);
function intersects(a:Point,b:Point,min:Point,max:Point){let lo=0,hi=1;for(const k of ['x','y','z'] as const){const d=b[k]-a[k];if(Math.abs(d)<1e-10){if(a[k]<min[k]||a[k]>max[k])return false;continue;}let x=(min[k]-a[k])/d,y=(max[k]-a[k])/d;if(x>y)[x,y]=[y,x];lo=Math.max(lo,x);hi=Math.min(hi,y);if(lo>hi)return false;}return hi>1e-7&&lo<1-1e-7;}
/** Unit power at one metre, forward cardioid power pattern, -12 dB per solid hit. */
export function geometricSpeakerPower(speaker:NonNullable<AuditoriumSpec['speakers']>[number],target:Point,obstacles:AuditoriumSpec['obstacles']):number {
 const v=delta(speaker.position,target),d=norm(v),aim=norm(speaker.orientation);if(d<0.01||aim<1e-9)throw new Error('Invalid speaker orientation or target distance');
 const cosine=Math.max(-1,Math.min(1,dot(v,speaker.orientation)/(d*aim))),directivity=(1+cosine)/2;
 let power=directivity/(d*d);
 for(const ob of obstacles){const w=ob.kind==='pillar'&&ob.radius!==undefined?2*ob.radius:ob.width??0,depth=ob.kind==='pillar'&&ob.radius!==undefined?2*ob.radius:ob.depth??0;
  if(intersects(speaker.position,target,{x:ob.position.x-w/2,y:ob.position.y,z:ob.position.z-depth/2},{x:ob.position.x+w/2,y:ob.position.y+ob.height,z:ob.position.z+depth/2}))power*=Math.pow(10,-12/10);
 }
 return power;
}
export function estimateAcoustics(spec:AuditoriumSpec,viewer:ViewerProfile=VIEWER_PROFILES.averageAdult){
 const speakers=spec.speakers??[];if(!speakers.length)throw new Error('No modeled speakers');
 const seats:AcousticSeatEstimate[]=generateSeatsFromSpec(spec).map(seat=>{
  const p=viewerEyePosition(seat,viewer),powers=speakers.map(s=>({role:s.channelRole.toUpperCase(),value:geometricSpeakerPower(s,p,spec.obstacles)}));
  const sum=(roles:string[])=>powers.filter(x=>roles.includes(x.role)).reduce((a,b)=>a+b.value,0);
  const l=sum(['L']),r=sum(['R']),surround=sum(['LS','RS','SL','SR','SURROUND','LRS','RRS','OVERHEAD','TOP']),total=powers.reduce((a,b)=>a+b.value,0);
  const channelBalanceScore=l+r>0?100*2*Math.min(l,r)/(l+r):0;
  const surroundCoverageScore=total>0?Math.min(100,200*surround/total):0;
  const relativeSplDb=10*Math.log10(Math.max(total,1e-12));
  return {seatId:seat.id,kind:'uncalibrated-geometric-approximation',relativeSplDb,channelBalanceScore,surroundCoverageScore,overallGeometricScore:(channelBalanceScore+surroundCoverageScore)/2};
 });
 const values=seats.map(x=>x.relativeSplDb),meanDb=values.reduce((a,b)=>a+b,0)/values.length;
 return {kind:'uncalibrated-geometric-approximation' as const,seats,stats:{meanDb,minDb:Math.min(...values),maxDb:Math.max(...values),varianceDb2:values.reduce((a,v)=>a+(v-meanDb)**2,0)/values.length},assumptions:['Equal uncalibrated source powers; 1/r² and a forward cardioid power pattern.','Each modeled solid attenuates direct power by an arbitrary 12 dB; pillar bounds are boxed.','LFE is included in total power but not left-right balance; surrounds and overheads form one coverage proxy.','Ignores reverberation, room modes, reflections, absorption, frequency response, delays and calibration; not measured SPL.']};
}
