import { generateSeatsFromSpec } from '../auditorium/generator';
import type { AuditoriumSpec } from '../auditorium/schema';
import { calculateOptics, type ViewerProfile } from '../viewing/optics';
import type { SeatStatus } from '../../types';

export type AudienceMode='empty'|'partial'|'full'|'randomized'|'worst-case';
/** Normal approximations to published sitting height measurements plus a modeled 0.43 m cushion. */
export interface HeightDistribution {meanM:number;stdDevM:number}
const CUSHION_M=0.43;
// Adult data: ANSUR II active-duty analysis NATICK/TP-16/003; not a civilian reference.
const MALE={meanM:0.928,stdDevM:0.033},FEMALE={meanM:0.871,stdDevM:0.030};
// Equal-sex mixture of two age-six cohorts: Zhuzhou study, boys 0.678±0.030 m, girls 0.674±0.035 m.
const CHILD={meanM:0.676,stdDevM:Math.sqrt((0.030**2+0.035**2)/2+0.002**2)};
function mix(a:HeightDistribution,b:HeightDistribution):HeightDistribution {return {meanM:(a.meanM+b.meanM)/2,stdDevM:Math.sqrt((a.stdDevM**2+b.stdDevM**2)/2+((a.meanM-b.meanM)/2)**2)};}
function aboveFloor(d:HeightDistribution):HeightDistribution {return {meanM:d.meanM+CUSHION_M,stdDevM:d.stdDevM};}
const ADULT=mix(MALE,FEMALE);
export const AUDIENCE_HEIGHT_PRESETS:Record<'male-adult'|'female-adult'|'mixed-adult'|'child-age-6'|'family-mixed-age'|'tall-crowd',HeightDistribution>={
 'male-adult':aboveFloor(MALE),'female-adult':aboveFloor(FEMALE),'mixed-adult':aboveFloor(ADULT),
 'child-age-6':aboveFloor(CHILD),'family-mixed-age':aboveFloor(mix(ADULT,CHILD)),
 // ANSUR II male 95th percentile, a fixed high reference rather than an inferred crowd distribution.
 'tall-crowd':{meanM:0.985+CUSHION_M,stdDevM:0},
};
export interface AudienceOptions {mode:AudienceMode;seed:number;occupancyRatio?:number;liveOccupancy?:Record<string,SeatStatus>;heightDistribution?:HeightDistribution;viewer?:ViewerProfile}
/** Mulberry32; integer seed is explicitly normalized to unsigned 32 bit. */
function random(seed:number) {let n=seed>>>0;return ()=>{n=(n+0x6d2b79f5)>>>0;let t=n;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
function normal(r:()=>number){return Math.sqrt(-2*Math.log(Math.max(r(),Number.MIN_VALUE)))*Math.cos(2*Math.PI*r());}
export function simulateAudience(spec:AuditoriumSpec,options:AudienceOptions) {
 const {mode,seed}=options,ratio=options.occupancyRatio??0.55,dist=options.heightDistribution??AUDIENCE_HEIGHT_PRESETS['mixed-adult'];
 if(!['empty','partial','full','randomized','worst-case'].includes(mode)||!Number.isSafeInteger(seed)||!Number.isFinite(ratio)||ratio<0||ratio>1||!Number.isFinite(dist.meanM)||dist.meanM<0.4||dist.meanM>2.5||!Number.isFinite(dist.stdDevM)||dist.stdDevM<0||dist.stdDevM>0.6) throw new Error('Invalid audience simulation options');
 const seats=generateSeatsFromSpec(spec),r=random(seed),order=[...seats];
 if(mode==='worst-case') order.sort((a,b)=>a.z-b.z||a.id.localeCompare(b.id));
 else for(let i=order.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
 const occupied=new Set<string>();
 if(mode==='full') seats.forEach(s=>occupied.add(s.id));
 else if(mode==='partial'&&options.liveOccupancy) seats.filter(s=>options.liveOccupancy![s.id]==='booked').forEach(s=>occupied.add(s.id));
 else if(mode==='randomized' && options.liveOccupancy) {
  seats.filter(s=>options.liveOccupancy![s.id]==='booked').forEach(s=>occupied.add(s.id));
  const candidates=order.filter(s=>options.liveOccupancy![s.id]==='available');
  candidates.slice(0,Math.round(ratio*candidates.length)).forEach(s=>occupied.add(s.id));
 } else if(mode!=='empty') order.slice(0,Math.round(ratio*seats.length)).forEach(s=>occupied.add(s.id));
 const occupancy:Record<string,SeatStatus>={},headTopM:Record<string,number>={};
 for(const seat of seats){occupancy[seat.id]=occupied.has(seat.id)?'booked':mode==='randomized' && options.liveOccupancy?.[seat.id]==='locked'?'locked':'available';if(occupied.has(seat.id))headTopM[seat.id]=Math.max(0.4,Math.min(2.5,mode==='worst-case'?dist.meanM+1.6448536269514722*dist.stdDevM:dist.meanM+dist.stdDevM*normal(r)));}
 const results=seats.map(seat=>{const result=calculateOptics({spec,seats,occupancy,viewer:options.viewer,occupantHeadTopM:headTopM},seat);const headSamples=result.obstructions.filter(x=>x.kind==='head').reduce((sum,x)=>sum+x.blockedSamples,0);return {seatId:seat.id,visibilityPct:result.metrics.screenVisibilityPct.value,obstructionRisk:Math.min(1,headSamples/result.samples.total),obstructions:result.obstructions};});
 const heights=Object.values(headTopM),visibility=results.map(x=>x.visibilityPct);
 return {mode,seed,occupancy,headTopM,seats:results,summary:{seatCount:seats.length,occupiedCount:occupied.size,occupancyRatio:occupied.size/seats.length,meanHeadTopM:heights.length?heights.reduce((a,b)=>a+b,0)/heights.length:null,meanVisibilityPct:visibility.reduce((a,b)=>a+b,0)/visibility.length,minVisibilityPct:Math.min(...visibility)},assumptions:['Normal approximations to selected reference populations, truncated to 0.4–2.5 m above seat floor; assumed 0.43 m cushion included. Mixed distributions are moment-matched, not population-representative.','Head is a 0.12 m radius sphere; screen visibility samples 25 by 13 points.','Worst-case fills the front fraction, not a mathematical global worst case.','Obstruction risk is a capped head-hit sample fraction, not a probability.', 'Randomized live mode retains booked seats, leaves locks unoccupied, and samples explicitly available seats only.'],uncertaintyNote:'Real occupant heights are unknown in live bookings; this is a simulated scenario, not a measured view.'};
}
