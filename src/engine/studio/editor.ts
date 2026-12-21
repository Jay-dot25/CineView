import { auditoriumSpecSchema, type AuditoriumSpec } from '../auditorium/schema';
import { validateAuditoriumSpec, type ValidationResult } from '../auditorium/validator';
import { buildPresetWalkwayGraph } from '../auditorium/modeledWalkways';
import { inspectWalkwayGraph } from '../accessibility/routes';

export type StudioEdit = {spec:AuditoriumSpec;validation:ValidationResult};
export function cloneSpec(spec:AuditoriumSpec):AuditoriumSpec {return auditoriumSpecSchema.parse(spec);}
/** Keep absent/incomplete custom topology unverified; only regenerate explicitly complete modeled graphs. */
export function editSpec(source:AuditoriumSpec,mutate:(draft:AuditoriumSpec)=>void):StudioEdit {
 const draft=cloneSpec(source);mutate(draft);const spec=auditoriumSpecSchema.parse(draft);
 const validation=validateAuditoriumSpec(spec);
 if(source.walkwayGraph?.complete){
  try {spec.walkwayGraph=buildPresetWalkwayGraph(spec);}
  catch {delete spec.walkwayGraph;validation.errors.push({code:'walkway_generation',path:'walkwayGraph',message:'Unable to regenerate modeled graph for this geometry.'});}
 }
 if(spec.walkwayGraph){
  try {const audit=inspectWalkwayGraph(spec);for(const edge of audit.checks.filter(e=>!e.clear))validation.errors.push({code:'blocked_walkway',path:'walkwayGraph',message:`${edge.from} → ${edge.to}: ${edge.reasons.join(', ')}`});if(audit.status==='unverified')validation.warnings.push({code:'walkway_unverified',path:'walkwayGraph',message:audit.missing.join('; ')});}
  catch {validation.errors.push({code:'walkway_invalid',path:'walkwayGraph',message:'Modeled walkway graph could not be inspected.'});}
 } else validation.warnings.push({code:'walkway_unverified',path:'walkwayGraph',message:'No modeled graph; walkway geometry is unverified.'});
 validation.valid=validation.errors.length===0;return {spec,validation};
}
export function updateRoom(spec:AuditoriumSpec,patch:Partial<Pick<AuditoriumSpec['room'],'width'|'depth'|'ceilingHeight'>>):StudioEdit {return editSpec(spec,s=>{Object.assign(s.room,patch);});}
export function updateScreen(spec:AuditoriumSpec,patch:Partial<AuditoriumSpec['screen']>):StudioEdit {return editSpec(spec,s=>{Object.assign(s.screen,patch);if(s.screen.kind==='curved'&&s.screen.curvatureRadius&&s.screen.width<=2*s.screen.curvatureRadius)s.screen.arcAngleDeg=2*Math.asin(s.screen.width/(2*s.screen.curvatureRadius))*180/Math.PI;else if(s.screen.kind==='flat'){delete s.screen.curvatureRadius;delete s.screen.arcAngleDeg;}});}
export interface RowParameters {rowSpacing?:number;riserHeight?:number;seatPitch?:number;rowCount?:number;arcRadius?:number}
export function updateRows(spec:AuditoriumSpec,zoneId:string,params:RowParameters):StudioEdit {return editSpec(spec,s=>{
 const rows=s.rows.filter(r=>r.zoneId===zoneId).sort((a,b)=>a.z-b.z);if(!rows.length)throw new Error(`No rows in zone ${zoneId}`);
 if(params.rowCount!==undefined&&(!Number.isInteger(params.rowCount)||params.rowCount<1||params.rowCount>100))throw new Error('Row count must be an integer from 1 to 100');
 if(params.rowCount!==undefined){while(rows.length>params.rowCount){const row=rows.pop()!;s.rows.splice(s.rows.indexOf(row),1);}while(rows.length<params.rowCount){const template=rows[rows.length-1],row=JSON.parse(JSON.stringify(template)) as typeof template;let n=rows.length+1,label=`${zoneId}-row-${n}`;while(s.rows.some(r=>r.label===label))label=`${zoneId}-row-${++n}`;row.label=label;row.seats=row.seats.map((seat,i)=>({...seat,id:`${label}-${i+1}`,gridRow:Math.max(...s.rows.flatMap(r=>r.seats.map(x=>x.gridRow)))+1,accessibility:'standard'}));row.z=template.z+template.rowSpacing;row.elevation=template.elevation+template.riserHeight;s.rows.push(row);rows.push(row);}}
 const z0=rows[0].z,y0=rows[0].elevation;
 rows.forEach((row,i)=>{if(params.rowSpacing!==undefined){row.rowSpacing=params.rowSpacing;row.z=z0+i*params.rowSpacing;}if(params.riserHeight!==undefined){row.riserHeight=params.riserHeight;row.elevation=y0+i*params.riserHeight;}if(params.seatPitch!==undefined){const pitch=params.seatPitch,old=row.seatPitch,center=(Math.min(...row.seats.map(x=>x.x))+Math.max(...row.seats.map(x=>x.x)))/2;row.seats.forEach(seat=>{seat.x=center+(seat.x-center)*pitch/old;});row.seatPitch=params.seatPitch;}if(params.arcRadius!==undefined)row.arcRadius=params.arcRadius;});
 });}
export function upsertObstacle(spec:AuditoriumSpec,obstacle:AuditoriumSpec['obstacles'][number]):StudioEdit {return editSpec(spec,s=>{const i=s.obstacles.findIndex(x=>x.id===obstacle.id);if(i<0)s.obstacles.push(obstacle);else s.obstacles[i]=obstacle;});}
export function removeObstacle(spec:AuditoriumSpec,id:string):StudioEdit{return editSpec(spec,s=>{s.obstacles=s.obstacles.filter(x=>x.id!==id);});}
export function upsertWheelchairBay(spec:AuditoriumSpec,bay:AuditoriumSpec['wheelchairBays'][number]):StudioEdit{return editSpec(spec,s=>{const seats=s.rows.flatMap(r=>r.seats),seat=seats.find(x=>x.id===bay.seatId);if(!seat)throw new Error('Unknown bay seat');const prior=s.wheelchairBays.find(x=>x.seatId===bay.seatId);if(prior?.companionSeatId){const old=seats.find(x=>x.id===prior.companionSeatId);if(old)old.accessibility='standard';}seat.accessibility='wheelchair';if(bay.companionSeatId){const companion=seats.find(x=>x.id===bay.companionSeatId);if(!companion||companion===seat)throw new Error('Unknown or identical companion seat');companion.accessibility='companion';}s.wheelchairBays=s.wheelchairBays.filter(x=>x.seatId!==bay.seatId);s.wheelchairBays.push(bay);});}
export function removeWheelchairBay(spec:AuditoriumSpec,id:string):StudioEdit{return editSpec(spec,s=>{const bay=s.wheelchairBays.find(x=>x.seatId===id);for(const seat of s.rows.flatMap(x=>x.seats))if(seat.id===id||seat.id===bay?.companionSeatId)seat.accessibility='standard';s.wheelchairBays=s.wheelchairBays.filter(x=>x.seatId!==id);});}
