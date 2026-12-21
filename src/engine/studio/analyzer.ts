import type { AuditoriumSpec } from '../auditorium/schema';
import { validateAuditoriumSpec } from '../auditorium/validator';
import { generateSeatsFromSpec } from '../auditorium/generator';
import { calculateOptics, type ViewerProfile } from '../viewing/optics';
import { simulateAudience, AUDIENCE_HEIGHT_PRESETS, type AudienceMode } from '../occupancy/simulator';
import { inspectWalkwayGraph } from '../accessibility/routes';
import { estimateAcoustics } from '../acoustics/estimator';
import { cloneSpec } from './editor';

export type AccessibilityStandard='ADA 2010';
export interface OccupancyScenario {mode:AudienceMode;seed:number;ratio:number;heightPreset:keyof typeof AUDIENCE_HEIGHT_PRESETS}
export interface StudioAssumptions {viewer:ViewerProfile;occupancy:OccupancyScenario;standard:AccessibilityStandard}
export interface Distribution {min:number;p10:number;median:number;mean:number;p90:number;max:number;histogram:{min:number;max:number;count:number}[]}
export const LIMITATIONS=['Parametric geometry and modeled walkway topology are not a physical survey, legal accessibility certification, or evacuation simulation.','ADA 2010 is a selected width/slope reference only; it is not a full standards or jurisdictional review.','Screen visibility samples 25 × 13 points; obstruction counts are sampled, not a probability.','Audience head heights are synthetic; military and pediatric reference populations and a 0.43 m cushion are assumptions. Worst-case is a front-filled scenario, not a global worst case.','Acoustics are uncalibrated direct-field geometry; reflections, reverberation, room modes and hardware calibration are omitted.','Viewing quality and thresholds are heuristic, not clinical or universal standards.'];
export function distribution(values:number[],min?:number,max?:number,buckets=10):Distribution {
 if(!values.length||values.some(x=>!Number.isFinite(x)))throw new Error('Distribution requires finite observations');
 const sorted=[...values].sort((a,b)=>a-b),quantile=(p:number)=>{const i=(sorted.length-1)*p,lo=Math.floor(i);return sorted[lo]+(sorted[Math.ceil(i)]-sorted[lo])*(i-lo);};
 const lo=min??sorted[0],hi=max??sorted[sorted.length-1],width=hi===lo?1:(hi-lo)/buckets;
 const histogram=Array.from({length:buckets},(_,i)=>({min:lo+i*width,max:lo+(i+1)*width,count:0}));
 for(const value of values)histogram[Math.max(0,Math.min(buckets-1,Math.floor((value-lo)/width)))].count++;
 return {min:sorted[0],p10:quantile(.1),median:quantile(.5),mean:values.reduce((a,b)=>a+b,0)/values.length,p90:quantile(.9),max:sorted[sorted.length-1],histogram};
}
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
/** Same geometry and four-component quality heuristic as the viewing recommender's quality term. */
export function viewingQuality(m:ReturnType<typeof calculateOptics>['metrics']):number {return 25*(clamp(1-Math.abs(m.horizontalFovDeg.value-50)/50)+clamp(1-(Math.abs(m.verticalTiltDeg.value)/35+Math.abs(m.estimatedNeckYawDeg.value)/90)/2)+clamp(1-m.horizontalOffAxisDeg.value/60)+clamp(m.screenVisibilityPct.value/100));}
export function analyzeAuditorium(input:AuditoriumSpec, assumptions:StudioAssumptions, options:{includeStress?:boolean}={}) {
 if(assumptions.standard!=='ADA 2010')throw new Error('Unsupported accessibility standard');
 const spec=cloneSpec(input),validation=validateAuditoriumSpec(spec),seats=generateSeatsFromSpec(spec),o=assumptions.occupancy;
 const run=(mode:AudienceMode)=>simulateAudience(spec,{mode,seed:o.seed,occupancyRatio:o.ratio,heightDistribution:AUDIENCE_HEIGHT_PRESETS[o.heightPreset],viewer:assumptions.viewer});
 if(!Object.prototype.hasOwnProperty.call(AUDIENCE_HEIGHT_PRESETS,o.heightPreset))throw new Error('Unknown height preset');
 const simulation=run(o.mode),perSeat=seats.map(seat=>{const optics=calculateOptics({spec,seats,occupancy:simulation.occupancy,occupantHeadTopM:simulation.headTopM,viewer:assumptions.viewer},seat);return {row:seat.row,score:viewingQuality(optics.metrics),...optics};});
 const scores=distribution(perSeat.map(s=>s.score),0,100),angles={horizontalFovDeg:distribution(perSeat.map(s=>s.metrics.horizontalFovDeg.value)),verticalFovDeg:distribution(perSeat.map(s=>s.metrics.verticalFovDeg.value)),verticalTiltDeg:distribution(perSeat.map(s=>s.metrics.verticalTiltDeg.value)),offAxisDeg:distribution(perSeat.map(s=>s.metrics.horizontalOffAxisDeg.value)),distanceToScreenWidthRatio:distribution(perSeat.map(s=>s.metrics.distanceToScreenWidthRatio.value))};
 const poorSightlines=perSeat.filter(s=>s.metrics.screenVisibilityPct.value<90),highTilt=perSeat.filter(s=>Math.abs(s.metrics.verticalTiltDeg.value)>35),obstructed=perSeat.filter(s=>s.obstructions.length>0);
 const accessibility=inspectWalkwayGraph(spec),blockedEdges=accessibility.checks.filter(x=>!x.clear),reachableSeats=accessibility.seatEgress.filter(x=>x.status==='verified-in-model').length,verifiedBays=accessibility.bays.filter(x=>x.status==='verified-in-model').length;
 const stress=options.includeStress===false?[]:(['empty','partial','worst-case'] as AudienceMode[]).map(mode=>{const result=mode===o.mode?simulation:run(mode);return {mode,occupied:result.summary.occupiedCount,obstructedSeats:result.seats.filter(s=>s.obstructions.length>0).length,obstructedRate:result.seats.filter(s=>s.obstructions.length>0).length/result.seats.length,meanVisibilityPct:result.summary.meanVisibilityPct};});
 const acoustics=spec.speakers?.length?estimateAcoustics(spec,assumptions.viewer):null;
 const recommendations:string[]=[];
 if(obstructed.some(s=>s.obstructions.some(x=>x.kind==='head')))recommendations.push('Evaluate increasing riser height where modeled front-row heads obstruct sightlines; recheck headroom and routes.');
 if(highTilt.length)recommendations.push('Evaluate lowering screen elevation or moving front rows back where modeled neck tilt exceeds 35°.');
 if(obstructed.some(s=>s.obstructions.some(x=>x.kind==='pillar')))recommendations.push('Evaluate relocating modeled pillars that intersect sightlines; verify structural feasibility.');
 if(obstructed.some(s=>s.obstructions.some(x=>x.kind==='railing'||x.kind==='balcony')))recommendations.push('Review balcony railing and overhang geometry at the flagged seats; preserve required safety barriers.');
 if(validation.errors.some(x=>['row_clearance','seat_clearance','seat_overlap'].includes(x.code)))recommendations.push('Evaluate row spacing and seat pitch at the reported geometric conflicts.');
 if(blockedEdges.length)recommendations.push('Inspect blocked modeled walkway segments and relocate conflicting obstacles or revise the route layout.');
 if(accessibility.status==='unverified')recommendations.push('Provide complete surveyed walkway and door topology before evaluating egress or accessibility.');
 if(!recommendations.length)recommendations.push('No threshold-triggered design recommendation; obtain a physical survey and professional review.');
 return {schemaVersion:'1.0' as const,spec,assumptions:JSON.parse(JSON.stringify(assumptions)) as StudioAssumptions,limitations:LIMITATIONS,validation,seatCount:seats.length,scores,angles,perSeat,flags:{poorSightlines,highTilt,obstructed},simulation,stress,accessibility:{standard:assumptions.standard,reference:'ADA 2010 §§403.3, 403.5.1 and 405.2 (selected modeled assumptions)',reachableSeats,verifiedBays,blockedEdges,audit:accessibility},acoustics,recommendations};
}
export type StudioAnalysis=ReturnType<typeof analyzeAuditorium>;
