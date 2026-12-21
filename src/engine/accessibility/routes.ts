import type { AuditoriumSpec } from '../auditorium/schema';
import { generateSeatsFromSpec } from '../auditorium/generator';
import { RULES, rect, segmentRect, overlaps, circleRect } from '../auditorium/geometry';

type Point={x:number;y:number;z:number};
type WalkwayNode=NonNullable<AuditoriumSpec['walkwayGraph']>['nodes'][number];
export interface RouteEdgeCheck {from:string;to:string;lengthM:number;clear:boolean;stepFree:boolean;reasons:string[]}
export interface RouteEvidence {seatId:string;status:'unknown';distanceM:number|null;exitId:string|null}
/**
 * Checks only declared route segments. Missing row/aisle walkable surfaces are
 * unknown, not proof of inaccessibility. This is NOT a complete egress graph.
 */
export function inspectDeclaredRoutes(spec:AuditoriumSpec){
 const seats=generateSeatsFromSpec(spec),nodes=new Map<string,Point>();
 for(const node of [...spec.entrances,...spec.exits,...spec.routeAnchors]){if(nodes.has(node.id))throw new Error(`Duplicate route node ${node.id}`);nodes.set(node.id,node.position);}
 for(const bay of spec.wheelchairBays){const s=seats.find(x=>x.id===bay.seatId);if(!s)continue;if(nodes.has(s.id))throw new Error(`Duplicate route node ${s.id}`);const edge=(spec.routes??[]).find(x=>x.from===s.id||x.to===s.id);nodes.set(s.id,{x:s.x-bay.clearanceWidth/2-(edge?.width??RULES.routeWidth)/2,y:s.y,z:s.z});}
 const checks:RouteEdgeCheck[]=(spec.routes??[]).map(edge=>{
  const a=nodes.get(edge.from),b=nodes.get(edge.to),reasons:string[]=[];
  if(!a||!b||edge.from===edge.to||!Number.isFinite(edge.width)||edge.width<=0) return {from:edge.from,to:edge.to,lengthM:0,clear:false,stepFree:false,reasons:['invalid endpoint or width']};
  const half=edge.width/2,bounds=spec.room.acousticWallBounds;
  if(Math.min(a.x,b.x)-half<bounds.minX||Math.max(a.x,b.x)+half>bounds.maxX||Math.min(a.z,b.z)-half<bounds.minZ||Math.max(a.z,b.z)+half>bounds.maxZ)reasons.push('outside modeled wall bounds');
  const minY=Math.min(a.y,b.y),maxY=Math.max(a.y,b.y)+RULES.headroom;
  for(const ob of spec.obstacles){if(ob.position.y>=maxY||ob.position.y+ob.height<=minY)continue;const w=ob.kind==='pillar'&&ob.radius!==undefined?ob.radius*2:ob.width??0,d=ob.kind==='pillar'&&ob.radius!==undefined?ob.radius*2:ob.depth??0;if(segmentRect(a,b,rect(ob.position.x,ob.position.z,w,d),half+RULES.obstacleMargin))reasons.push(`obstacle ${ob.id}`);}
  for(const s of seats){if(s.id===edge.from||s.id===edge.to||s.y>=maxY||s.y+RULES.seatHeight<=minY)continue;const c=Math.abs(Math.cos(s.yaw)),q=Math.abs(Math.sin(s.yaw));if(segmentRect(a,b,rect(s.x,s.z,RULES.seatWidth*c+RULES.seatDepth*q,RULES.seatDepth*c+RULES.seatWidth*q),half))reasons.push(`seat ${s.id}`);}
  const lengthM=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z),horizontal=Math.hypot(a.x-b.x,a.z-b.z);
  const crossesStep=(spec.steps??[]).some(step=>step.position.y<maxY&&step.position.y+step.rise>minY&&segmentRect(a,b,rect(step.position.x,step.position.z,step.width,step.depth),half));
  const stepFree=edge.stepFree && edge.width>=RULES.routeWidth && !crossesStep && Math.abs(a.y-b.y)/Math.max(horizontal,1e-9)<=RULES.maxRouteSlope;
  return {from:edge.from,to:edge.to,lengthM,clear:reasons.length===0,stepFree,reasons};
 });
 function shortest(starts:string[],accessible:boolean){
  const distance=new Map<string,number>(),origin=new Map<string,string>(),remaining=new Set(nodes.keys());for(const s of starts){distance.set(s,0);origin.set(s,s);}
  while(remaining.size){let best:string|undefined,bestDistance=Infinity;for(const id of remaining){const d=distance.get(id)??Infinity;if(d<bestDistance){best=id;bestDistance=d;}}if(best===undefined)break;remaining.delete(best);for(const edge of checks){if(!edge.clear||(accessible&&!edge.stepFree))continue;const next=edge.from===best?edge.to:edge.to===best?edge.from:undefined;if(!next||!remaining.has(next))continue;const nextDistance=bestDistance+edge.lengthM;if(nextDistance<(distance.get(next)??Infinity)){distance.set(next,nextDistance);origin.set(next,origin.get(best)!);}}}
  return {distance,origin};
 }
 const entry=shortest(spec.entrances.filter(e=>e.stepFree).map(e=>e.id),true),exit=shortest(spec.exits.map(e=>e.id),false),bays=spec.wheelchairBays.map(b=>({seatId:b.seatId,companionSeatId:b.companionSeatId,routeToApproach:entry.distance.has(b.seatId)?'declared-approach-clear' as const:'no-declared-approach' as const,approachEgressDistanceM:exit.distance.get(b.seatId)??null,approachExitId:exit.origin.get(b.seatId)??null}));
 const seatEgress:RouteEvidence[]=seats.map(s=>({seatId:s.id,status:'unknown',distanceM:null,exitId:null}));
 return {kind:'geometric-model-check-not-certification' as const,reference:'ADA 2010 Standards §§403.3, 403.5.1 and 405.2 (selected width and slope assumptions only)',checks,bays,seatEgress,limitations:['Only explicitly declared segments are checked; rows, cross-aisles and ramps are not fully described in the current spec.','No route result is a legal certification or evacuation simulation; missing paths are not proof that a physical route does not exist.','The bay node is a side-approach point, not the bay or companion seat; actual access and egress from either remain unknown. Rectangular obstacle envelopes are conservative assumptions.']};
}

export type ModelRouteStatus='verified-in-model'|'unreachable-in-model'|'unverified';
export interface ModeledSeatEgress {seatId:string;row:string;status:ModelRouteStatus;distanceM:number|null;exitId:string|null;missing:string[]}
/** Explicit topology only. Clear paths are estimates in the supplied model, never survey or certification. */
export function inspectWalkwayGraph(spec:AuditoriumSpec){
 const seats=generateSeatsFromSpec(spec),graph=spec.walkwayGraph;
 const missing:string[]=[];
 if(!graph)missing.push('walkwayGraph is absent');else if(!graph.complete)missing.push('walkwayGraph is marked incomplete');
 const nodes=new Map<string,NonNullable<AuditoriumSpec['walkwayGraph']>['nodes'][number]>(),checks:{id:string;from:string;to:string;lengthM:number;clear:boolean;stepFree:boolean;reasons:string[]}[]=[];
 if(graph){for(const node of graph.nodes){if(nodes.has(node.id))missing.push(`duplicate node ${node.id}`);else nodes.set(node.id,node);}}
 const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
 const entranceNodes=spec.entrances.map(x=>{const n=graph?.nodes.find(n=>(n.kind==='entrance'||n.kind==='accessible-entrance')&&n.referenceId===x.id);if(!n||distance(n.position,x.position)>0.001){missing.push(`entrance node ${x.id}`);return null;}return {door:x,node:n};}).filter((v):v is NonNullable<typeof v>=>v!==null);
 const exitNodes=spec.exits.map(x=>{const n=graph?.nodes.find(n=>n.kind==='exit'&&n.referenceId===x.id);if(!n||distance(n.position,x.position)>0.001){missing.push(`exit node ${x.id}`);return null;}return {door:x,node:n};}).filter((v):v is NonNullable<typeof v>=>v!==null);
 if(!spec.exits.length)missing.push('no declared exit');
 const ids=new Set<string>();
 for(const edge of graph?.edges??[]){
  if(ids.has(edge.id))missing.push(`duplicate edge ${edge.id}`);ids.add(edge.id);
  const a=nodes.get(edge.from),b=nodes.get(edge.to),reasons:string[]=[];
  if(!a||!b||a.id===b.id){missing.push(`edge ${edge.id} has invalid endpoints`);checks.push({id:edge.id,from:edge.from,to:edge.to,lengthM:0,clear:false,stepFree:false,reasons:['invalid endpoints']});continue;}
  const half=edge.widthM/2,box=spec.room.acousticWallBounds,minY=Math.min(a.position.y,b.position.y),maxY=Math.max(a.position.y,b.position.y)+RULES.headroom;
  if(Math.min(a.position.x,b.position.x)-half<box.minX-1e-7||Math.max(a.position.x,b.position.x)+half>box.maxX+1e-7||Math.min(a.position.z,b.position.z)-half<box.minZ-1e-7||Math.max(a.position.z,b.position.z)+half>box.maxZ+1e-7)reasons.push('outside wall bounds');
  for(const ob of spec.obstacles){if(ob.position.y>=maxY||ob.position.y+ob.height<=minY)continue;const w=ob.kind==='pillar'&&ob.radius!==undefined?2*ob.radius:ob.width??0,d=ob.kind==='pillar'&&ob.radius!==undefined?2*ob.radius:ob.depth??0;if(segmentRect(a.position,b.position,rect(ob.position.x,ob.position.z,w,d),half+RULES.obstacleMargin))reasons.push(`obstacle:${ob.id}`);}
  // Conservative seat footprints are solids too. A route may terminate at its own
  // seat, but a row-access waypoint does not exempt the neighboring furniture.
  for(const s of seats){
   const ownStub=(seat:WalkwayNode,other:WalkwayNode):boolean=>seat.seatId===s.id&&['seat','wheelchair-bay','companion-seat'].includes(seat.kind)&&other.kind==='row-access'&&other.seatId===s.id;
   const bayApproach=(seat:WalkwayNode,other:WalkwayNode):boolean=>seat.seatId===s.id&&seat.kind==='wheelchair-bay'&&other.kind==='aisle-junction';
   const declaredPair=spec.wheelchairBays.some(bay=>(a.kind==='wheelchair-bay'&&a.seatId===bay.seatId&&b.kind==='companion-seat'&&b.seatId===bay.companionSeatId)||(b.kind==='wheelchair-bay'&&b.seatId===bay.seatId&&a.kind==='companion-seat'&&a.seatId===bay.companionSeatId));
   const pairEndpoint=declaredPair&&(a.seatId===s.id||b.seatId===s.id);
   if(ownStub(a,b)||ownStub(b,a)||bayApproach(a,b)||bayApproach(b,a)||pairEndpoint||s.y>=maxY||s.y+RULES.seatHeight<=minY)continue;
   const c=Math.cos(s.yaw),q=Math.sin(s.yaw);
   const local=(p:Point)=>({x:c*(p.x-s.x)-q*(p.z-s.z),z:q*(p.x-s.x)+c*(p.z-s.z)});
   if(segmentRect(local(a.position),local(b.position),rect(0,0,RULES.seatWidth,RULES.seatDepth),half))reasons.push(`seat:${s.id}`);
  }
  const crossesStep=(spec.steps??[]).some(s=>s.position.y<maxY&&s.position.y+s.rise>minY&&segmentRect(a.position,b.position,rect(s.position.x,s.position.z,s.width,s.depth),half));
  const horiz=Math.hypot(a.position.x-b.position.x,a.position.z-b.position.z),rise=Math.abs(a.position.y-b.position.y),slope=100*rise/Math.max(horiz,1e-9);
  if(crossesStep&&edge.transition!=='stairs')reasons.push('unmodeled step transition');
  if(edge.transition==='level'&&rise>RULES.levelTolerance)reasons.push('level edge has elevation change');
  if(edge.transition==='ramp'&&(edge.slopePct===undefined||Math.abs(edge.slopePct-slope)>0.1))reasons.push('ramp slope missing or inconsistent');
  const clear=reasons.length===0;
  const stepFree=clear&&edge.transition!=='stairs'&&!crossesStep&&edge.widthM>=RULES.routeWidth&&slope<=100*RULES.maxRouteSlope+1e-8;
  checks.push({id:edge.id,from:edge.from,to:edge.to,lengthM:distance(a.position,b.position),clear,stepFree,reasons});
 }
 function shortest(starts:{id:string;origin:string}[],stepFree:boolean){
  const d=new Map<string,number>(),origin=new Map<string,string>(),adj=new Map<string,typeof checks>();
  for(const edge of checks)if(edge.clear&&(!stepFree||edge.stepFree)){for(const id of [edge.from,edge.to]){const list=adj.get(id)??[];list.push(edge);adj.set(id,list);}}
  const todo=new Set(nodes.keys());for(const s of starts){d.set(s.id,0);origin.set(s.id,s.origin);}
  while(todo.size){let best:string|undefined,n=Infinity;for(const id of todo){const value=d.get(id)??Infinity;if(value<n){best=id;n=value;}}if(!best)break;todo.delete(best);for(const e of adj.get(best)??[]){const next=e.from===best?e.to:e.from,nd=n+e.lengthM;if(todo.has(next)&&nd<(d.get(next)??Infinity)){d.set(next,nd);origin.set(next,origin.get(best)!);}}}
  return {distance:d,origin};
 }
 const exits=shortest(exitNodes.map(x=>({id:x.node.id,origin:x.door.id})),false),entrances=shortest(entranceNodes.filter(x=>x.door.stepFree&&x.node.kind==='accessible-entrance').map(x=>({id:x.node.id,origin:x.door.id})),true);
 const seatNodes=new Map<string,typeof graph extends undefined?never:NonNullable<AuditoriumSpec['walkwayGraph']>['nodes'][number]>();
 for(const s of seats){const matches=graph?.nodes.filter(n=>n.seatId===s.id&&['seat','wheelchair-bay','companion-seat'].includes(n.kind))??[];if(matches.length===1&&distance(matches[0].position,{x:s.x,y:s.y,z:s.z})<0.001)seatNodes.set(s.id,matches[0]);else missing.push(`seat node ${s.id}`);}
  for(const s of seats){
  const seatNode=seatNodes.get(s.id),matches=graph?.nodes.filter(n=>n.kind==='row-access'&&n.seatId===s.id&&n.rowLabel===s.row)??[],access=matches[0];
  const correctKind=s.accessibility==='wheelchair'?'wheelchair-bay':s.accessibility==='companion'?'companion-seat':'seat';
  if(!seatNode || seatNode.kind!==correctKind)missing.push(`seat kind ${s.id}`);
  if(matches.length!==1 || !seatNode || Math.abs(access.position.y-s.y)>RULES.levelTolerance || distance(access.position,{x:s.x,y:s.y,z:s.z})>1.5 || !(graph?.edges.some(e=>(e.from===seatNode.id&&e.to===access.id)||(e.to===seatNode.id&&e.from===access.id))))missing.push(`row access ${s.id}`);
 }
 const incomplete=missing.length>0;
 const seatEgress:ModeledSeatEgress[]=seats.map(s=>{const node=seatNodes.get(s.id),d=node?exits.distance.get(node.id):undefined;return {seatId:s.id,row:s.row,status:incomplete?'unverified':d===undefined?'unreachable-in-model':'verified-in-model',distanceM:incomplete?null:d??null,exitId:incomplete||!node?null:exits.origin.get(node.id)??null,missing:incomplete?[...missing]:[]};});
 const bays=spec.wheelchairBays.map(b=>{
  const seat=seats.find(s=>s.id===b.seatId),companion=seats.find(s=>s.id===b.companionSeatId),n=seatNodes.get(b.seatId),c=b.companionSeatId?seatNodes.get(b.companionSeatId):undefined;
  const link=n&&c?checks.find(e=>((e.from===n.id&&e.to===c.id)||(e.to===n.id&&e.from===c.id))):undefined,raw=link?graph?.edges.find(e=>e.id===link.id):undefined;
  const gap=seat&&companion?Math.abs(seat.x-companion.x)-(b.clearanceWidth+RULES.seatWidth)/2:Infinity;
  const pair=!!seat&&seat.accessibility==='wheelchair'&&!!companion&&companion.accessibility==='companion'&&seat.tier===companion.tier&&seat.zoneId===companion.zoneId&&Math.abs(seat.y-companion.y)<=RULES.levelTolerance&&Math.abs(seat.z-companion.z)<=0.25&&gap>=-1e-8&&gap<=RULES.companionGap+1e-8;
  let clearance=!!seat&&b.clearanceWidth>=RULES.bayWidth&&b.clearanceDepth>=RULES.bayDepth;
  if(seat){const space=rect(seat.x,seat.z,b.clearanceWidth,b.clearanceDepth),bounds=spec.room.acousticWallBounds;
   if(space.minX<bounds.minX||space.maxX>bounds.maxX||space.minZ<bounds.minZ||space.maxZ>bounds.maxZ)clearance=false;
   for(const other of seats){if(other.id===seat.id||other.y>=seat.y+RULES.seatHeight||other.y+RULES.seatHeight<=seat.y)continue;const x=Math.abs(Math.cos(other.yaw)),z=Math.abs(Math.sin(other.yaw));if(overlaps(space,rect(other.x,other.z,RULES.seatWidth*x+RULES.seatDepth*z,RULES.seatDepth*x+RULES.seatWidth*z)))clearance=false;}
   for(const ob of spec.obstacles){if(ob.position.y>=seat.y+RULES.headroom||ob.position.y+ob.height<=seat.y)continue;const hit=ob.kind==='pillar'&&ob.radius!==undefined?circleRect(ob.position.x,ob.position.z,ob.radius+RULES.obstacleMargin,space):overlaps(space,rect(ob.position.x,ob.position.z,(ob.width??0)+2*RULES.obstacleMargin,(ob.depth??0)+2*RULES.obstacleMargin));if(hit)clearance=false;}
  }
  const connected=!!link&&link.stepFree&&raw?.transition==='level'&&pair;
  const entry=!!n&&entrances.distance.has(n.id),egress=!!n&&exits.distance.has(n.id);
  return {seatId:b.seatId,companionSeatId:b.companionSeatId,status:(incomplete?'unverified':entry&&egress&&clearance&&connected?'verified-in-model':'unreachable-in-model') as ModelRouteStatus,stepFreeEntrance:!incomplete&&entry,egress:!incomplete&&egress,companionConnected:!incomplete&&connected,clearanceValid:clearance,entranceDistanceM:incomplete||!n?null:entrances.distance.get(n.id)??null,exitId:incomplete||!n?null:exits.origin.get(n.id)??null};
 });
 const rowEgress=spec.rows.map(row=>{const results=seatEgress.filter(x=>x.row===row.label);return {row:row.label,status:(incomplete?'unverified':results.every(x=>x.status==='verified-in-model')?'verified-in-model':'unreachable-in-model') as ModelRouteStatus,unreachableSeatIds:results.filter(x=>x.status==='unreachable-in-model').map(x=>x.seatId)};});
 return {kind:'geometric-model-check-not-certification' as const,status:incomplete?'unverified' as const:seatEgress.every(x=>x.status==='verified-in-model')&&bays.every(b=>b.status==='verified-in-model')?'verified-in-model' as const:'unreachable-in-model' as const,missing,checks,seatEgress,rowEgress,bays,assumptions:['Graph topology and widths are modeled assumptions, not a survey.','Obstacle footprints use conservative boxes; this is not a building-code review or evacuation simulation.','Seat footprints are conservative oriented boxes; audience, furnishings other than seats and undeclared obstacles are not modeled.']};
}
