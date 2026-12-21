import type { AuditoriumSpec } from '../auditorium/schema';
import type { Seat, SeatStatus } from '../../types';
import { backrestBounds, chairForCategory } from './chairGeometry';

export type ValueKind = 'calculated' | 'approximation';
export interface Metric {value:number;unit:'m'|'ratio'|'deg'|'percent';valueKind:ValueKind}
export interface ViewerProfile {id:string;name:string;seatedEyeHeightM:number}
/** Seated eye height is measured from the row floor, including the chair. */
export const VIEWER_PROFILES:Record<'child'|'shortAdult'|'averageAdult'|'tallAdult',ViewerProfile>={
  child:{id:'child',name:'Child',seatedEyeHeightM:0.82},shortAdult:{id:'shortAdult',name:'Short Adult',seatedEyeHeightM:1.02},averageAdult:{id:'averageAdult',name:'Average Adult',seatedEyeHeightM:1.15},tallAdult:{id:'tallAdult',name:'Tall Adult',seatedEyeHeightM:1.28},
};
export interface OpticalSeat {id:string;x:number;y:number;z:number;yaw?:number;category?:string;accessibility?:string}
export interface OpticalContext {spec:AuditoriumSpec;seats:OpticalSeat[];occupancy:Record<string,SeatStatus>;viewer?:ViewerProfile; /** Head-top height above seat floor, in metres. */ occupantHeadTopM?:Record<string,number>; /** Disable conservative broad phase for verification. */ headBroadPhase?:boolean}
export interface ObstructionCause {kind:'head'|'chair'|'pillar'|'wall'|'railing'|'balcony';id:string;blockedSamples:number}
export interface OpticalMetrics {
 viewingDistanceM:Metric;distanceToScreenWidthRatio:Metric;distanceToScreenHeightRatio:Metric;
 horizontalFovDeg:Metric;verticalFovDeg:Metric;horizontalOffAxisDeg:Metric;estimatedNeckYawDeg:Metric;
 verticalTiltDeg:Metric;verticalTiltTopDeg:Metric;verticalTiltBottomDeg:Metric;sightlineClearanceM:Metric|null;screenVisibilityPct:Metric;
}
export interface OpticalResult {seatId:string;viewer:ViewerProfile;eye:{x:number;y:number;z:number};metrics:OpticalMetrics;obstructions:ObstructionCause[];samples:{visible:number;total:number};warnings:string[]}
type Point={x:number;y:number;z:number};
const DEG=180/Math.PI, HEAD_RADIUS=0.12, HEAD_EYE_HEIGHT=1.15;
/** Shared floor-to-eye offset; usable in a render loop without allocation. */
export function eyeHeightAboveFloor(viewer:ViewerProfile):number {
 if(!Number.isFinite(viewer.seatedEyeHeightM) || viewer.seatedEyeHeightM<=0 || viewer.seatedEyeHeightM>2) throw new Error('Invalid viewer eye height');
 return viewer.seatedEyeHeightM;
}
export const SEATED_EYE_FORWARD_M = 0.22;
export function viewerEyePosition(seat:Pick<OpticalSeat,'x'|'y'|'z'|'yaw'>,viewer:ViewerProfile):Point {const yaw=seat.yaw ?? 0;return {x:seat.x-SEATED_EYE_FORWARD_M*Math.sin(yaw),y:seat.y+eyeHeightAboveFloor(viewer),z:seat.z-SEATED_EYE_FORWARD_M*Math.cos(yaw)};}
const metric=(value:number,unit:Metric['unit'],valueKind:ValueKind='calculated'):Metric=>({value,unit,valueKind});
const delta=(a:Point,b:Point):Point=>({x:b.x-a.x,y:b.y-a.y,z:b.z-a.z});
const norm=(v:Point)=>Math.hypot(v.x,v.y,v.z);
const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x));
function angle(a:Point,b:Point) {return Math.acos(clamp((a.x*b.x+a.y*b.y+a.z*b.z)/(norm(a)*norm(b)),-1,1))*DEG;}
function signedAngle(deg:number) {return ((deg+180)%360+360)%360-180;}
function screenPoint(s:AuditoriumSpec['screen'],x:number,y:number):Point {
 if(s.kind==='flat') return {x,y,z:s.z};
 const r=s.curvatureRadius;
 if(!r || r<s.width/2) throw new Error('Invalid curved screen radius');
 return {x,y,z:s.z+r-Math.sqrt(Math.max(0,r*r-x*x))};
}
/** Returns intersection with a closed axis-aligned box on the open eye-to-screen segment. */
function rayBox(a:Point,b:Point,min:Point,max:Point):boolean {
 let lo=0,hi=1;
 for(const key of ['x','y','z'] as const){const d=b[key]-a[key];if(Math.abs(d)<1e-10){if(a[key]<min[key] || a[key]>max[key]) return false;continue;}let t=(min[key]-a[key])/d,u=(max[key]-a[key])/d;if(t>u)[t,u]=[u,t];lo=Math.max(lo,t);hi=Math.min(hi,u);if(lo>hi)return false;}
 return hi>1e-7 && lo<1-1e-7;
}
function raySphere(a:Point,b:Point,c:Point,r:number):boolean {
 const v=delta(a,b),w=delta(c,a),A=v.x*v.x+v.y*v.y+v.z*v.z,B=2*(w.x*v.x+w.y*v.y+w.z*v.z),C=w.x*w.x+w.y*w.y+w.z*w.z-r*r,disc=B*B-4*A*C;
 if(A===0 || disc<0)return false;const q=Math.sqrt(disc);return (-B+q)/(2*A)>1e-7 && (-B-q)/(2*A)<1-1e-7;
}
/** Finite upright cylinder, including end caps. */
function rayCylinder(a:Point,b:Point,c:Point,r:number,height:number):boolean {
 const dx=b.x-a.x,dz=b.z-a.z,dy=b.y-a.y,ox=a.x-c.x,oz=a.z-c.z,A=dx*dx+dz*dz,B=2*(ox*dx+oz*dz),C=ox*ox+oz*oz-r*r;
 let lo=0,hi=1;
 if(A<1e-14){if(C>0)return false;}else {const disc=B*B-4*A*C;if(disc<0)return false;const q=Math.sqrt(disc);lo=Math.max(lo,(-B-q)/(2*A));hi=Math.min(hi,(-B+q)/(2*A));}
 if(Math.abs(dy)<1e-12){if(a.y<c.y || a.y>c.y+height)return false;}else {let t=(c.y-a.y)/dy,u=(c.y+height-a.y)/dy;if(t>u)[t,u]=[u,t];lo=Math.max(lo,t);hi=Math.min(hi,u);}
 return lo<=hi && hi>1e-7 && lo<1-1e-7;
}
function chairLocal(point:Point, chair:OpticalSeat):Point {
 const yaw=chair.yaw ?? 0,dx=point.x-chair.x,dz=point.z-chair.z,c=Math.cos(yaw),s=Math.sin(yaw);
 return {x:c*dx-s*dz,y:point.y-chair.y,z:s*dx+c*dz};
}
/** Deterministic geometric model, not a measured view or a safety certification. */
export function calculateOptics(context:OpticalContext,seat:OpticalSeat):OpticalResult {
 const {spec,occupancy}=context,s=spec.screen,viewer=context.viewer??VIEWER_PROFILES.averageAdult;
 if(!Number.isFinite(viewer.seatedEyeHeightM) || viewer.seatedEyeHeightM<=0 || viewer.seatedEyeHeightM>2 || ![seat.x,seat.y,seat.z,seat.yaw??0,s.width,s.height,s.z,s.bottomElevation].every(Number.isFinite) || context.seats.some(x=>![x.x,x.y,x.z].every(Number.isFinite)) || s.width<=0 || s.height<=0) throw new Error('Invalid seat, screen or viewer geometry');
 const eye=viewerEyePosition(seat,viewer), cy=s.bottomElevation+s.height/2,center=screenPoint(s,0,cy),v=delta(eye,center),distance=norm(v);
 if(distance<1e-9) throw new Error('Eye coincides with screen centre');
 const edges:Point[]=[], subdivisions=s.kind==='curved'?64:1;
 for(let i=0;i<=subdivisions;i++) edges.push(delta(eye,screenPoint(s,s.width*(i/subdivisions-0.5),cy)));
 let hfov=0;for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++) hfov=Math.max(hfov,angle(edges[i],edges[j]));
 const top=screenPoint(s,0,s.bottomElevation+s.height),bottom=screenPoint(s,0,s.bottomElevation);
 if(norm(delta(eye,top))<1e-9 || norm(delta(eye,bottom))<1e-9 || edges.some(edge=>norm(edge)<1e-9)) throw new Error('Eye coincides with a screen reference point');
 const tilt=(p:Point)=>Math.atan2(p.y-eye.y,Math.hypot(p.x-eye.x,p.z-eye.z))*DEG;
 if(context.occupantHeadTopM && Object.values(context.occupantHeadTopM).some(h=>!Number.isFinite(h)||h<=HEAD_RADIUS*2||h>3)) throw new Error('Invalid occupant head-top height');
 const headTop=(id:string)=>context.occupantHeadTopM?.[id]??(HEAD_EYE_HEIGHT+HEAD_RADIUS);
 const headSeats=context.seats.filter(x=>x.id!==seat.id && occupancy[x.id]==='booked');
 // Any intersecting head sphere must overlap the entire screen/eye Z envelope.
 const edgeZ=screenPoint(s,s.width/2,cy).z, minRayZ=Math.min(eye.z,s.z,edgeZ)-HEAD_RADIUS,maxRayZ=Math.max(eye.z,s.z,edgeZ)+HEAD_RADIUS;
 const rayHeadSeats=context.headBroadPhase===false?headSeats:headSeats.filter(h=>h.z>=minRayZ && h.z<=maxRayZ);
 // Every rendered chair can occlude, even when no spectator is seated in it.
 // Bounds share dimensions with the mesh; they conservatively enclose its back.
 const allChairSeats=context.seats.filter(h=>h.id!==seat.id && h.accessibility!=='wheelchair' && h.z < eye.z+1 && h.z > Math.min(s.z,edgeZ)-1).map(h=>({seat:h,bounds:backrestBounds(chairForCategory(h.category)),eye:chairLocal(eye,h)}));
 const chairSeats=allChairSeats.filter(chair=>{
  if(context.headBroadPhase===false)return true;
  // If every ray to the screen is above the highest point of this chair,
  // none can hit it. Bounds are expanded for yaw and both screen Z extremes.
  const yaw=chair.seat.yaw??0,c=Math.cos(yaw),sn=Math.sin(yaw),b=chair.bounds;
  const zs=[b.min.x,b.max.x].flatMap(x=>[b.min.z,b.max.z].map(z=>chair.seat.z-sn*x+c*z));
  const zMin=Math.min(...zs),zMax=Math.max(...zs);
  if(zMax>=eye.z || zMin<=Math.max(s.z,edgeZ))return true;
  let maxT=0;
  for(const z of [zMin,zMax])for(const endZ of [s.z,edgeZ]) {
   const denom=endZ-eye.z;if(Math.abs(denom)<1e-9)return true;
   maxT=Math.max(maxT,clamp((z-eye.z)/denom,0,1));
  }
  const lowest=eye.y+Math.min(0,s.bottomElevation-eye.y)*maxT;
  return lowest<=chair.seat.y+b.max.y;
 });
 const causes=new Map<string,ObstructionCause>();let visible=0,total=0;
 const hits=(kind:ObstructionCause['kind'],id:string)=>{const k=`${kind}:${id}`,old=causes.get(k);if(old)old.blockedSamples++;else causes.set(k,{kind,id,blockedSamples:1});};
 for(let i=0;i<25;i++)for(let j=0;j<13;j++){
   const p=screenPoint(s,s.width*((i+0.5)/25-0.5),s.bottomElevation+s.height*(j+0.5)/13);let blocked=false;total++;
   for(const chair of chairSeats) if(rayBox(chair.eye,chairLocal(p,chair.seat),chair.bounds.min,chair.bounds.max)){hits('chair',chair.seat.id);blocked=true;}
   for(const h of rayHeadSeats) if(raySphere(eye,p,{x:h.x,y:h.y+headTop(h.id)-HEAD_RADIUS,z:h.z},HEAD_RADIUS)){hits('head',h.id);blocked=true;}
   for(const ob of spec.obstacles) {
     const centerOb=ob.position;let intersect=false;
     if(ob.kind==='pillar' && ob.radius!==undefined) intersect=rayCylinder(eye,p,centerOb,ob.radius,ob.height);
     else {const w=ob.width??0,d=ob.depth??0;intersect=rayBox(eye,p,{x:centerOb.x-w/2,y:centerOb.y,z:centerOb.z-d/2},{x:centerOb.x+w/2,y:centerOb.y+ob.height,z:centerOb.z+d/2});}
     if(intersect){hits(ob.kind,ob.id);blocked=true;}
   }
   for(const zone of spec.zones) if(zone.kind==='balcony' && zone.overhangZ!==undefined && zone.id!==('zoneId' in seat?seat.zoneId:undefined) && rayBox(eye,p,{x:-spec.room.width/2,y:zone.deckElevation-0.3,z:zone.overhangZ},{x:spec.room.width/2,y:zone.deckElevation,z:zone.overhangZ+zone.deckDepth})){hits('balcony',zone.id);blocked=true;}
   if(!blocked)visible++;
 }
 // Clearance is the signed vertical gap at each modelled head centre on the ray
 // to screen bottom, restricted to heads whose horizontal footprint overlaps it.
 let clearance:number|null=null;const bottomV=delta(eye,bottom);
 if(Math.abs(bottomV.z)>1e-9) for(const h of headSeats){const t=(h.z-eye.z)/bottomV.z;if(t<=0||t>=1)continue;const x=eye.x+t*bottomV.x;if(Math.abs(x-h.x)>HEAD_RADIUS)continue;const gap=eye.y+t*bottomV.y-(h.y+headTop(h.id));clearance=clearance===null?gap:Math.min(clearance,gap);}
 // Vertical bottom-ray clearance over each oriented chair's modeled top at
 // its backrest envelope, independent of occupancy.
 for(const chair of allChairSeats){
  const localBottom=chairLocal(bottom,chair.seat), a=chair.eye, bounds=chair.bounds;
  // Clip the bottom ray to the full X/Z footprint, then take the lower Y at
  // either end; this handles both upward and downward-looking sightlines.
  let lo=0,hi=1;
  for(const axis of ['x','z'] as const){
   const d=localBottom[axis]-a[axis];
   if(Math.abs(d)<1e-9){if(a[axis]<bounds.min[axis]||a[axis]>bounds.max[axis]){lo=1;hi=0;break;}continue;}
   let near=(bounds.min[axis]-a[axis])/d,far=(bounds.max[axis]-a[axis])/d;
   if(near>far)[near,far]=[far,near];lo=Math.max(lo,near);hi=Math.min(hi,far);
  }
  if(lo>hi || hi<=0 || lo>=1)continue;
  const dy=localBottom.y-a.y,gap=Math.min(a.y+lo*dy,a.y+hi*dy)-bounds.max.y;
  clearance=clearance===null?gap:Math.min(clearance,gap);
 }
 // Approximate minimum Euclidean solid clearance for the bottom-centre ray.
 // Head clearance above is signed vertical clearance; both are conservative
 // prototype diagnostics, not a guarantee of free passage of the entire image.
 const solids:{center:Point;half:Point;radius?:number}[]=[];
 for(const ob of spec.obstacles) solids.push({center:{x:ob.position.x,y:ob.position.y+ob.height/2,z:ob.position.z},half:{x:(ob.width??0)/2,y:ob.height/2,z:(ob.depth??0)/2},radius:ob.kind==='pillar'?ob.radius:undefined});
 for(const zone of spec.zones) if(zone.kind==='balcony' && zone.overhangZ!==undefined && zone.id!==('zoneId' in seat?seat.zoneId:undefined)) solids.push({center:{x:0,y:zone.deckElevation-0.15,z:zone.overhangZ+zone.deckDepth/2},half:{x:spec.room.width/2,y:0.15,z:zone.deckDepth/2}});
 for(const solid of solids) {
   let nearest=Infinity;
   for(let k=1;k<400;k++) {const t=k/400,p={x:eye.x+bottomV.x*t,y:eye.y+bottomV.y*t,z:eye.z+bottomV.z*t};
     const dx=solid.radius!==undefined?Math.hypot(p.x-solid.center.x,p.z-solid.center.z)-solid.radius:Math.abs(p.x-solid.center.x)-solid.half.x;
     const dy=Math.abs(p.y-solid.center.y)-solid.half.y,dz=solid.radius!==undefined?0:Math.abs(p.z-solid.center.z)-solid.half.z;
     const inside=solid.radius!==undefined?Math.max(dx,dy):Math.max(dx,dy,dz);
     const signed=Math.hypot(Math.max(dx,0),Math.max(dy,0),Math.max(dz,0))+Math.min(inside,0);nearest=Math.min(nearest,signed);
   }
   clearance=clearance===null?nearest:Math.min(clearance,nearest);
 }
 const yawToCenter=Math.atan2(-v.x,-v.z)*DEG, yawSeat=(seat.yaw??0)*DEG;
 return {seatId:seat.id,viewer:{...viewer},eye,metrics:{viewingDistanceM:metric(distance,'m'),distanceToScreenWidthRatio:metric(distance/s.width,'ratio'),distanceToScreenHeightRatio:metric(distance/s.height,'ratio'),horizontalFovDeg:metric(hfov,'deg',s.kind==='curved'?'approximation':'calculated'),verticalFovDeg:metric(angle(delta(eye,top),delta(eye,bottom)),'deg'),horizontalOffAxisDeg:metric(Math.abs(Math.atan2(eye.x,eye.z-s.z))*DEG,'deg'),estimatedNeckYawDeg:metric(signedAngle(yawToCenter-yawSeat),'deg','approximation'),verticalTiltDeg:metric(tilt(center),'deg','approximation'),verticalTiltTopDeg:metric(tilt(top),'deg','approximation'),verticalTiltBottomDeg:metric(tilt(bottom),'deg','approximation'),sightlineClearanceM:clearance===null?null:metric(clearance,'m','approximation'),screenVisibilityPct:metric(100*visible/total,'percent','approximation')},obstructions:[...causes.values()].sort((a,b)=>a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id)),samples:{visible,total},warnings:context.seats.some(s=>s.id!==seat.id && occupancy[s.id]===undefined)?['Occupancy is incomplete; unreported occupants are not modeled.']:[]};
}

/** Exact legacy planar projection, kept separate from the richer 3D FOV model. */
export function legacyPlanarProjection(pos:Pick<Seat,'x'|'y'|'z'>,screen:{width:number;height?:number;bottom:number;z:number},prev:{y:number;z:number}|null,eyeAboveFloor:number) {
 const X=pos.x,Y=Math.max(pos.z-screen.z,1e-6),Ze=pos.y+eyeAboveFloor,half=screen.width/2,H=screen.height??screen.width/2.39,Zb=screen.bottom,Zc=Zb+H/2,Zt=Zb+H,dH=Math.hypot(X,Y);
 return {hfov:(Math.atan2(half-X,Y)-Math.atan2(-half-X,Y))*DEG,vertCenter:Math.atan2(Zc-Ze,dH)*DEG,vertTop:Math.atan2(Zt-Ze,dH)*DEG,vertBottom:Math.atan2(Zb-Ze,dH)*DEG,offAxis:Math.atan(Math.abs(X)/Y)*DEG,distortion:1/Math.cos(Math.atan(Math.abs(X)/Y)),cValueMm:prev===null?null:Math.round((Zb+(Ze-Zb)*((prev.z-screen.z)/Y)-(prev.y+eyeAboveFloor))*1000),dist3D:Math.hypot(X,Y,Zc-Ze)};
}

/** Compatibility-only 0–100 legacy score. The new recommender exposes separate objectives. */
export function legacyCompositeScore(m:{hfov:number;offAxis:number;vertCenter:number;vertTop:number;cValueMm:number|null},obstructed:boolean):number {
 const f=m.hfov,off=Math.abs(m.offAxis),vert=Math.abs(m.vertCenter),top=m.vertTop,c=m.cValueMm;
 const fov=f<=30||f>=80?0:f<40?(f-30)/10*100:f<=55?100:(80-f)/25*100;
 const center=off<=15?100:off>=35?0:(35-off)/20*100;
 const vertical=vert<=10?100:vert>=30?0:(30-vert)/20*100;
 const upper=top<=35?100:top>=50?0:(50-top)/15*100;
 const clearance=c===null?100:c>=150?100:c<=90?0:(c-90)/60*100;
 return clamp(Math.round((0.3*fov+0.25*center+0.15*vertical+0.15*upper+0.15*clearance)*(obstructed?0.75:1)),0,100);
}
