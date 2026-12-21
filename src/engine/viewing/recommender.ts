import { generateSeatsFromSpec } from '../auditorium/generator';
import { validateAuditoriumSpec } from '../auditorium/validator';
import { inspectDeclaredRoutes, inspectWalkwayGraph } from '../accessibility/routes';
import type { AuditoriumSeat, AuditoriumSpec } from '../auditorium/schema';
import type { SeatStatus } from '../../types';
import { calculateOptics, type OpticalMetrics, type OpticalResult, type ViewerProfile } from './optics';

export type Objective='immersion'|'comfort'|'centering'|'sightline'|'value'|'accessibility'|'rowPreference'|'groupContiguity';
export type Weights=Record<Objective,number>;
export type RecommendationProfile='best-overall'|'best-immersive'|'best-comfort'|'best-value'|'best-front-row'|'best-rear-row'|'best-accessibility'|'best-for-groups';
export const PROFILE_WEIGHTS:Record<RecommendationProfile,Weights>={
 'best-overall':{immersion:2,comfort:3,centering:2,sightline:4,value:1,accessibility:0,rowPreference:1,groupContiguity:0},
 'best-immersive':{immersion:8,comfort:1,centering:1,sightline:2,value:0,accessibility:0,rowPreference:0,groupContiguity:0},
 'best-comfort':{immersion:0.5,comfort:8,centering:2,sightline:3,value:0,accessibility:0,rowPreference:0,groupContiguity:0},
 'best-value':{immersion:1,comfort:1,centering:1,sightline:2,value:10,accessibility:0,rowPreference:0,groupContiguity:0},
 'best-front-row':{immersion:1,comfort:1,centering:1,sightline:2,value:0,accessibility:0,rowPreference:12,groupContiguity:0},
 'best-rear-row':{immersion:1,comfort:1,centering:1,sightline:2,value:0,accessibility:0,rowPreference:12,groupContiguity:0},
 'best-accessibility':{immersion:0,comfort:1,centering:0,sightline:1,value:0,accessibility:15,rowPreference:0,groupContiguity:0},
 'best-for-groups':{immersion:1,comfort:1,centering:1,sightline:2,value:0,accessibility:0,rowPreference:0,groupContiguity:10},
};
export interface RecommendationContext {spec:AuditoriumSpec;occupancy:Record<string,SeatStatus>;viewer?:ViewerProfile;groupSize?:number;opticalOccupancy?:Record<string,SeatStatus>;occupantHeadTopM?:Record<string,number>}
export interface Explanation {summary:string;strengths:string[];tradeoffs:string[];metrics:OpticalMetrics;weights:Weights;objectives:Record<Objective,number>;obstructions:OpticalResult['obstructions'];warnings:string[]}
export interface RankedSeat {seatId:string;score:number;explanation:Explanation}
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
function resolvedWeights(profile:RecommendationProfile,overrides:Partial<Weights>):Weights {
 const out={...PROFILE_WEIGHTS[profile],...overrides};
 for(const [key,v] of Object.entries(out)) if(!Object.prototype.hasOwnProperty.call(PROFILE_WEIGHTS[profile],key) || typeof v!=='number' || !Number.isFinite(v) || v<0) throw new Error(`Invalid objective weight ${key}`);
 if(!Object.values(out).some(v=>v>0)) throw new Error('At least one objective weight must be positive');return out;
}
function runs(spec:AuditoriumSpec,seats:AuditoriumSeat[],occupancy:Record<string,SeatStatus>) {
 const result=new Map<string,number>();
 for(const row of spec.rows) {
  const ordered=seats.filter(s=>s.row===row.label).sort((a,b)=>a.x-b.x);let group:AuditoriumSeat[]=[];
  const flush=()=>{for(const s of group)result.set(s.id,group.length);group=[];};
  for(const seat of ordered) {
   if(occupancy[seat.id]!=='available'){flush();continue;}
   const prev=group[group.length-1];if(prev && (seat.gridCol!==prev.gridCol+1 || seat.x-prev.x>row.seatPitch*1.35)) flush();group.push(seat);
  } flush();
 }
 return result;
}
/** Weighted, deterministic heuristics; not universal optimality or accessibility certification. */
export function recommend(context:RecommendationContext,profile:RecommendationProfile='best-overall',overrides:Partial<Weights>={}):RankedSeat[] {
 if(!Object.prototype.hasOwnProperty.call(PROFILE_WEIGHTS,profile)) throw new Error('Unknown recommendation profile');
 const weights=resolvedWeights(profile,overrides),seats=generateSeatsFromSpec(context.spec),available=seats.filter(s=>context.occupancy[s.id]==='available');
 if(context.groupSize!==undefined && (!Number.isInteger(context.groupSize)||context.groupSize<1||context.groupSize>100)) throw new Error('Invalid group size');
 if(!available.length)return [];
 const depths=seats.map(s=>s.z), minZ=Math.min(...depths), maxZ=Math.max(...depths), prices=available.map(s=>s.price),minPrice=Math.min(...prices),maxPrice=Math.max(...prices),counts=runs(context.spec,seats,context.occupancy);
 const validated=validateAuditoriumSpec(context.spec).valid,accessible=new Map<string,number>();
 const model=inspectWalkwayGraph(context.spec);
 if(model.status!=='unverified') {
  for(const bay of model.bays) if(bay.status==='verified-in-model') {accessible.set(bay.seatId,1);if(bay.companionSeatId)accessible.set(bay.companionSeatId,1);}
 } else {
  // Older specs can supply only partial approach evidence; never call it verified.
  const partial=validated && context.spec.wheelchairBays.length ? inspectDeclaredRoutes(context.spec) : null;
  if(partial) for(const bay of partial.bays) if(bay.routeToApproach==='declared-approach-clear' && bay.approachEgressDistanceM!==null) {accessible.set(bay.seatId,0.5);if(bay.companionSeatId)accessible.set(bay.companionSeatId,0.5);}
 }
 const weightScale=Math.max(...Object.values(weights)), total=Object.values(weights).reduce((a,b)=>a+b/weightScale,0);
 return available.map(seat=>{
  const optical=calculateOptics({spec:context.spec,seats,occupancy:context.opticalOccupancy??context.occupancy,viewer:context.viewer,occupantHeadTopM:context.occupantHeadTopM},seat),m=optical.metrics;
  const immersion=clamp(1-Math.abs(m.horizontalFovDeg.value-50)/50),comfort=clamp(1-(Math.abs(m.verticalTiltDeg.value)/35+Math.abs(m.estimatedNeckYawDeg.value)/90)/2),centering=clamp(1-m.horizontalOffAxisDeg.value/60),sightline=clamp(m.screenVisibilityPct.value/100);
  const quality=(immersion+comfort+centering+sightline)/4,cheap=maxPrice===minPrice?1:1-(seat.price-minPrice)/(maxPrice-minPrice);
  const depth=maxZ===minZ?0.5:(seat.z-minZ)/(maxZ-minZ);
  const objectives:Record<Objective,number>={immersion,comfort,centering,sightline,value:quality*(0.4+0.6*cheap),accessibility:accessible.get(seat.id)??0,rowPreference:profile==='best-front-row'?1-depth:profile==='best-rear-row'?depth:1-Math.abs(depth-0.65),groupContiguity:clamp((counts.get(seat.id)??0)/(context.groupSize??4))};
  const score=100*(Object.keys(weights) as Objective[]).reduce((sum,key)=>sum+(weights[key]/weightScale)*objectives[key],0)/total;
  const active=(Object.keys(weights) as Objective[]).filter(k=>weights[k]>0),strengths=active.filter(k=>objectives[k]>=0.75).map(k=>`${k}: ${Math.round(objectives[k]*100)}/100`),tradeoffs=active.filter(k=>objectives[k]<0.5).map(k=>`${k}: ${Math.round(objectives[k]*100)}/100`);
  if(profile==='best-accessibility') {
   if(model.status==='unverified') tradeoffs.push('Walkway graph is missing or incomplete; bay and companion routes are unverified.');
   else tradeoffs.push('Route and clearance checks are modeled geometry, not survey or accessibility certification.');
   if(!available.some(s=>accessible.has(s.id))) tradeoffs.push('No available bay or companion has qualifying modeled route evidence.');
  }
  return {seatId:seat.id,score,explanation:{summary:`${seat.id} scored ${score.toFixed(1)} under ${profile}; results depend on modeled geometry and weights.`,strengths,tradeoffs,metrics:m,weights:{...weights},objectives,obstructions:optical.obstructions,warnings:optical.warnings}};
 }).sort((a,b)=>b.score-a.score || a.seatId.localeCompare(b.seatId));
}
export type MetricDelta = {[K in keyof OpticalMetrics]:number|null};
/** Deltas are this seat minus the first seat, with unchanged units from each metric. */
export function compareSeats(seatIds:string[],context:RecommendationContext) {
 const all=generateSeatsFromSpec(context.spec),byId=new Map(all.map(s=>[s.id,s]));
 const results=seatIds.map(id=>{const seat=byId.get(id);if(!seat) throw new Error(`Unknown seat ${id}`);return calculateOptics({spec:context.spec,seats:all,occupancy:context.opticalOccupancy??context.occupancy,viewer:context.viewer,occupantHeadTopM:context.occupantHeadTopM},seat);});
 const reference=results[0];
 return results.map(result=>({ ...result,deltaFromFirst:Object.fromEntries((Object.keys(result.metrics) as (keyof OpticalMetrics)[]).map(key=>[key,result.metrics[key] && reference.metrics[key] ? result.metrics[key]!.value-reference.metrics[key]!.value : null])) as MetricDelta }));
}
