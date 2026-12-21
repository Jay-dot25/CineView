import type { AuditoriumSpec } from '../auditorium/schema';
import { editSpec, updateRows, updateScreen } from './editor';
import { analyzeAuditorium, type StudioAnalysis, type StudioAssumptions } from './analyzer';
import { compareAnalyses } from './whatIf';
export type OperatorObjective='balanced'|'maximize-sightlines'|'maximize-capacity'|'maximize-comfort';
export interface SweepGrid {riserDelta:number[];rowSpacingDelta:number[];seatPitchDelta:number[];screenBottomDelta:number[];screenWidthDelta:number[]}
export const DEFAULT_GRID:SweepGrid={riserDelta:[0,.1],rowSpacingDelta:[0,.1],seatPitchDelta:[0],screenBottomDelta:[0,-.5],screenWidthDelta:[0]};
export const SWEEP_BOUNDS={riser:[0,.6],spacing:[.75,2.5],pitch:[.5,1.5],screenBottom:[0,8],screenWidth:[1,30]} as const;
const inside=(v:number,range:readonly [number,number])=>Number.isFinite(v)&&v>=range[0]&&v<=range[1];
function objective(a:StudioAnalysis,kind:OperatorObjective):number {switch(kind){case 'maximize-sightlines':return a.perSeat.reduce((n,s)=>n+s.metrics.screenVisibilityPct.value,0)/a.seatCount;case 'maximize-capacity':return a.seatCount;case 'maximize-comfort':return -a.perSeat.reduce((n,s)=>n+Math.abs(s.metrics.verticalTiltDeg.value),0)/a.seatCount;case 'balanced':return a.scores.mean;}}
export function optimizeLayout(baseline:AuditoriumSpec,assumptions:StudioAssumptions,options:{grid?:SweepGrid;objective?:OperatorObjective;limit?:number}={}){
 const grid=options.grid??DEFAULT_GRID,kind=options.objective??'balanced',limit=options.limit??5;
 if(!['balanced','maximize-sightlines','maximize-capacity','maximize-comfort'].includes(kind))throw new Error('Unknown objective');
 if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error('Limit must be 1–50');
 const lists=[grid.riserDelta,grid.rowSpacingDelta,grid.seatPitchDelta,grid.screenBottomDelta,grid.screenWidthDelta];
 if(lists.some(x=>!x.length||x.some(v=>!Number.isFinite(v)))||lists.reduce((n,x)=>n*x.length,1)>64)throw new Error('Sweep must contain 1–64 finite combinations');
 const base=analyzeAuditorium(baseline,assumptions,{includeStress:false}),baseObjective=objective(base,kind),candidates:{spec:AuditoriumSpec;analysis:StudioAnalysis;objectiveValue:number;improvement:number;diff:ReturnType<typeof compareAnalyses>['metrics'];parameters:Record<string,number>}[]=[],rejected:{parameters:Record<string,number>;reason:string}[]=[];
 for(const riserDelta of grid.riserDelta)for(const rowSpacingDelta of grid.rowSpacingDelta)for(const seatPitchDelta of grid.seatPitchDelta)for(const screenBottomDelta of grid.screenBottomDelta)for(const screenWidthDelta of grid.screenWidthDelta){
  const parameters={riserDelta,rowSpacingDelta,seatPitchDelta,screenBottomDelta,screenWidthDelta};
  try{
   let current=baseline;
   for(const zone of baseline.zones){const rows=baseline.rows.filter(r=>r.zoneId===zone.id).sort((a,b)=>a.z-b.z);if(!rows.length)continue;const riser=(rows[1]?.riserHeight??rows[0].riserHeight)+riserDelta,spacing=rows[0].rowSpacing+rowSpacingDelta,pitch=rows[0].seatPitch+seatPitchDelta;
    if(!inside(riser,SWEEP_BOUNDS.riser)||!inside(spacing,SWEEP_BOUNDS.spacing)||!inside(pitch,SWEEP_BOUNDS.pitch))throw new Error('Outside physical sweep bounds');
    const patch:Parameters<typeof updateRows>[2]={};if(riserDelta)patch.riserHeight=riser;if(rowSpacingDelta)patch.rowSpacing=spacing;if(seatPitchDelta)patch.seatPitch=pitch;if(Object.keys(patch).length)current=updateRows(current,zone.id,patch).spec;
   }
   const bottom=baseline.screen.bottomElevation+screenBottomDelta,width=baseline.screen.width+screenWidthDelta;
   if(!inside(bottom,SWEEP_BOUNDS.screenBottom)||!inside(width,SWEEP_BOUNDS.screenWidth))throw new Error('Outside physical sweep bounds');
   if(screenBottomDelta||screenWidthDelta)current=updateScreen(current,{bottomElevation:bottom,width}).spec;
   const checked=editSpec(current,()=>{});if(!checked.validation.valid)throw new Error(`Invalid geometry or blocked walkway: ${checked.validation.errors[0]?.message}`);
   if(!checked.spec.walkwayGraph?.complete)throw new Error('Complete modeled walkway graph required for optimizer');
   const analysis=analyzeAuditorium(checked.spec,assumptions,{includeStress:false});if(analysis.accessibility.audit.status==='unverified'||analysis.accessibility.blockedEdges.length)throw new Error('Walkway graph unverified or blocked');
   const objectiveValue=objective(analysis,kind),improvement=objectiveValue-baseObjective;if(improvement>1e-9)candidates.push({spec:checked.spec,analysis,objectiveValue,improvement,diff:compareAnalyses(base,analysis).metrics,parameters});
  }catch(error){rejected.push({parameters,reason:error instanceof Error?error.message:'Candidate failed'});}
 }
 candidates.sort((a,b)=>b.objectiveValue-a.objectiveValue||JSON.stringify(a.parameters).localeCompare(JSON.stringify(b.parameters)));
 return {objective:kind,baselineObjective:baseObjective,grid,bounds:SWEEP_BOUNDS,evaluated:lists.reduce((n,x)=>n*x.length,1),rejected,candidates:candidates.slice(0,limit),notice:'Deterministic bounded grid search only; not a global physical optimum. Capacity is unchanged by this grid unless layout topology changes outside the sweep.'};
}
