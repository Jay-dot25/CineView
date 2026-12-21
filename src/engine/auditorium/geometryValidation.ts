import type { AuditoriumSpec, AuditoriumSeat } from './schema';
import { RULES as R, rect, overlaps, circleRect, segmentRect, type Rect } from './geometry';

type Issue = (code:string,path:string,message:string)=>void;
type Point = {x:number;y:number;z:number};
const vertical=(a:number,b:number,c:number,d:number)=>a<d-1e-8 && b>c+1e-8;
function seatRect(seat:AuditoriumSeat):Rect {
  const c=Math.abs(Math.cos(seat.yaw)), s=Math.abs(Math.sin(seat.yaw));
  return rect(seat.x,seat.z,R.seatWidth*c+R.seatDepth*s,R.seatDepth*c+R.seatWidth*s);
}
function obstacleRect(ob:AuditoriumSpec['obstacles'][number]):Rect {
  return rect(ob.position.x,ob.position.z,ob.kind==='pillar' && ob.radius!==undefined ? ob.radius*2 : ob.width??0,ob.kind==='pillar' && ob.radius!==undefined ? ob.radius*2 : ob.depth??0);
}
function obstacleHits(ob:AuditoriumSpec['obstacles'][number], footprint:Rect, margin:number) {
  if(ob.kind==='pillar' && ob.radius!==undefined) return circleRect(ob.position.x,ob.position.z,ob.radius+margin,footprint);
  const b=obstacleRect(ob);return overlaps(footprint,{minX:b.minX-margin,maxX:b.maxX+margin,minZ:b.minZ-margin,maxZ:b.maxZ+margin});
}
/** Explicit model checks only. A physical survey, jurisdictional review and evacuation analysis remain necessary. */
export function validateGeometry(s:AuditoriumSpec,seats:AuditoriumSeat[],add:Issue) {
  const bounds=s.room.acousticWallBounds;
  const footprints=new Map(seats.map(seat=>[seat.id,seatRect(seat)]));
  const outside=(a:Rect)=>a.minX<bounds.minX-1e-8 || a.maxX>bounds.maxX+1e-8 || a.minZ<bounds.minZ-1e-8 || a.maxZ>bounds.maxZ+1e-8;
  for(const seat of seats) {
    const a=footprints.get(seat.id)!;
    if(outside(a)) add('seat_wall_clearance','rows',`Seat footprint ${seat.id} exceeds wall bounds`);
    const screenSag=s.screen.kind==='curved' && s.screen.curvatureRadius && s.screen.curvatureRadius>=s.screen.width/2 ? s.screen.curvatureRadius-Math.sqrt(s.screen.curvatureRadius**2-(s.screen.width/2)**2) : 0;
    if(a.minZ-(s.screen.z+screenSag)<R.screenClearance) add('screen_clearance','screen',`Seat ${seat.id} is too close to the screen`);
    for(const ob of s.obstacles) if(vertical(seat.y,seat.y+R.seatHeight,ob.position.y,ob.position.y+ob.height) && obstacleHits(ob,a,R.obstacleMargin)) add('obstacle_collision','obstacles',`Seat footprint ${seat.id} intersects ${ob.id} or its margin`);
    for(const deck of s.zones.filter(z=>z.kind==='balcony' && z.id!==seat.zoneId && z.overhangZ!==undefined))
      if(a.maxZ>deck.overhangZ! && a.minZ<deck.overhangZ!+deck.deckDepth && seat.y<deck.deckElevation && deck.deckElevation-seat.y<R.headroom) add('balcony_clearance','zones',`Insufficient headroom above ${seat.id}`);
  }
  for(let i=0;i<seats.length;i++) for(let j=i+1;j<seats.length;j++) {
    const a=seats[i],b=seats[j];
    if(vertical(a.y,a.y+R.seatHeight,b.y,b.y+R.seatHeight) && overlaps(footprints.get(a.id)!,footprints.get(b.id)!)) add('seat_overlap','rows',`Seat footprints ${a.id} and ${b.id} overlap`);
  }
  for(const row of s.rows) for(const aisle of row.aisles) {
    if(aisle.maxX-aisle.minX<R.aisleWidth) add('aisle_clearance','rows',`Aisle in ${row.label} is narrower than ${R.aisleWidth} m`);
    const a={minX:aisle.minX,maxX:aisle.maxX,minZ:row.z-R.seatDepth/2,maxZ:row.z+R.seatDepth/2};
    for(const seat of seats.filter(x=>x.row===row.label)) if(overlaps(a,footprints.get(seat.id)!)) add('aisle_obstruction','rows',`Seat footprint ${seat.id} obstructs aisle`);
    for(const ob of s.obstacles) if(vertical(row.elevation,row.elevation+R.headroom,ob.position.y,ob.position.y+ob.height) && obstacleHits(ob,a,R.obstacleMargin)) add('aisle_obstruction','obstacles',`${ob.id} obstructs aisle in ${row.label}`);
  }
  for(const zone of s.zones.filter(z=>z.kind==='balcony')) {
    const rowSeats=seats.filter(x=>x.zoneId===zone.id);
    const minX=Math.min(...rowSeats.map(x=>footprints.get(x.id)!.minX)),maxX=Math.max(...rowSeats.map(x=>footprints.get(x.id)!.maxX));
    const rail=s.obstacles.find(o=>o.kind==='railing' && Math.abs(o.position.z-(zone.overhangZ??Infinity))<=0.2 && Math.abs(o.position.y-zone.deckElevation)<=0.1 && o.height>=R.railingHeight && o.position.x-o.width/2<=minX && o.position.x+o.width/2>=maxX);
    if(!rail || (zone.railingHeight??0)<R.railingHeight) add('balcony_railing','zones',`Balcony ${zone.id} requires a continuous front railing at least ${R.railingHeight} m high`);
  }
  for(const bay of s.wheelchairBays) {
    const seat=seats.find(x=>x.id===bay.seatId), companion=seats.find(x=>x.id===bay.companionSeatId);
    if(!seat) continue;
    const space=rect(seat.x,seat.z,bay.clearanceWidth,bay.clearanceDepth);
    if(bay.clearanceWidth<R.bayWidth || bay.clearanceDepth<R.bayDepth || outside(space)) add('wheelchair_clearance','wheelchairBays',`Bay ${seat.id} lacks minimum clear floor space within walls`);
    for(const other of seats) if(other.id!==seat.id && vertical(seat.y,seat.y+R.seatHeight,other.y,other.y+R.seatHeight) && overlaps(space,footprints.get(other.id)!)) add('wheelchair_obstruction','wheelchairBays',`${other.id} obstructs bay ${seat.id}`);
    for(const ob of s.obstacles) if(vertical(seat.y,seat.y+R.headroom,ob.position.y,ob.position.y+ob.height) && obstacleHits(ob,space,R.obstacleMargin)) add('wheelchair_obstruction','wheelchairBays',`${ob.id} obstructs bay ${seat.id}`);
    const gap=companion ? Math.abs(companion.x-seat.x)-(bay.clearanceWidth+R.seatWidth)/2 : Infinity;
    if(!companion || companion.accessibility!=='companion' || companion.zoneId!==seat.zoneId || companion.tier!==seat.tier || Math.abs(companion.y-seat.y)>R.levelTolerance || Math.abs(companion.z-seat.z)>0.25 || gap < -1e-8 || gap>R.companionGap+1e-8) add('companion_adjacency','wheelchairBays',`Bay ${seat.id} needs an adjacent, level companion seat`);
  }
  // Route graph is explicit evidence, not inferred walkability. Every segment's swept
  // rectangle is checked conservatively; a segment may end at its own bay.
  const nodes=new Map<string,Point>();
  for(const p of [...s.entrances,...s.exits,...s.routeAnchors]) {if(nodes.has(p.id)) add('route_node','routes',`Duplicate route node ${p.id}`);nodes.set(p.id,p.position);}
  for(const bay of s.wheelchairBays) {const seat=seats.find(x=>x.id===bay.seatId);if(seat) {
    if(nodes.has(seat.id)) add('route_node','routes',`Duplicate route node ${seat.id}`);
    // Bay nodes represent a side approach outside the clear floor area, not its centre.
    const attached=(s.routes??[]).filter(route=>route.from===seat.id || route.to===seat.id);
    if(attached.some(route=>Math.abs(route.width-(attached[0]?.width??route.width))>1e-8)) add('route_invalid','routes',`Inconsistent route widths at bay ${seat.id}`);
    const width=attached[0]?.width??R.routeWidth;
    nodes.set(seat.id,{x:seat.x-bay.clearanceWidth/2-width/2,y:seat.y,z:seat.z});
  }}
  const edges:{from:string;to:string;stepFree:boolean}[]=[];
  for(const route of s.routes??[]) {
    const a=nodes.get(route.from),b=nodes.get(route.to);
    if(!a || !b || route.from===route.to || route.width<R.routeWidth) {add('route_invalid','routes',`Invalid route ${route.from} to ${route.to}`);continue;}
    const half=route.width/2, envelope={minX:Math.min(a.x,b.x)-half,maxX:Math.max(a.x,b.x)+half,minZ:Math.min(a.z,b.z)-half,maxZ:Math.max(a.z,b.z)+half};
    let blocked=outside(envelope);
    const minY=Math.min(a.y,b.y),maxY=Math.max(a.y,b.y)+R.headroom;
    for(const ob of s.obstacles) if(vertical(minY,maxY,ob.position.y,ob.position.y+ob.height) && segmentRect(a,b,obstacleRect(ob),half+R.obstacleMargin)) blocked=true;
    for(const bay of s.wheelchairBays) {const spot=seats.find(x=>x.id===bay.seatId);if(spot && vertical(minY,maxY,spot.y,spot.y+R.seatHeight) && segmentRect(a,b,rect(spot.x,spot.z,bay.clearanceWidth,bay.clearanceDepth),half-1e-7)) blocked=true;}
    for(const seat of seats) if(seat.id!==route.from && seat.id!==route.to && vertical(minY,maxY,seat.y,seat.y+R.seatHeight) && segmentRect(a,b,footprints.get(seat.id)!,half)) blocked=true;
    const intersectsStep=(s.steps??[]).some(step=>vertical(minY,maxY,step.position.y,step.position.y+step.rise) && segmentRect(a,b,rect(step.position.x,step.position.z,step.width,step.depth),half));
    if(route.stepFree && intersectsStep) {add('route_step','routes',`Route ${route.from} to ${route.to} intersects a step`);continue;}
    if(blocked) {add('route_blocked','routes',`Route ${route.from} to ${route.to} is obstructed or outside walls`);continue;}
    const length=Math.hypot(a.x-b.x,a.z-b.z), slope=Math.abs(a.y-b.y)/Math.max(length,1e-9);
    if(route.stepFree && slope>R.maxRouteSlope+1e-8) {add('route_step','routes',`Route ${route.from} to ${route.to} is too steep`);continue;}
    edges.push(route);
  }
  function reachable(starts:string[],accessible:boolean) {
    const seen=new Set(starts), todo=[...starts];
    while(todo.length) {const id=todo.pop()!;for(const e of edges) if(!accessible || e.stepFree) {const next=e.from===id?e.to:e.to===id?e.from:undefined;if(next && !seen.has(next)) {seen.add(next);todo.push(next);}}}
    return seen;
  }
  const any=reachable(s.entrances.map(x=>x.id),false), accessible=reachable(s.entrances.filter(x=>x.stepFree).map(x=>x.id),true);
  if(!s.exits.length) add('missing_exit','exits','At least one exit is required');
  else if(!s.exits.some(x=>any.has(x.id))) add('exit_unreachable','exits','No exit is connected to an entrance by a documented clear route');
  for(const bay of s.wheelchairBays) {
    if(!accessible.has(bay.seatId)) add('accessible_route','routes',`No documented step-free route reaches bay ${bay.seatId}`);
    const fromBay=reachable([bay.seatId],false);
    if(!s.exits.some(exit=>fromBay.has(exit.id))) add('exit_unreachable','exits',`No documented exit route from bay ${bay.seatId}`);
  }
}
