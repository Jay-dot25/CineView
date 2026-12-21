/** Conservative axis-aligned envelopes in metres; not code compliance or an egress simulation. */
export const RULES = {
  seatWidth: 0.50, seatDepth: 0.70, seatHeight: 1.20, obstacleMargin: 0.05,
  screenClearance: 1, aisleWidth: 0.915, headroom: 2.03, railingHeight: 1.067,
  // ADA 2010 §§ 802.1.2, 802.1.3 and 403.5.1: 36 in clear width,
  // 60 in side-approach length; 36 in accessible-route width. These are
  // conservative selected geometry rules, not a determination of compliance.
  bayWidth: 0.9144, bayDepth: 1.524, routeWidth: 0.9144,
  companionGap: 0.15, levelTolerance: 0.02, maxRouteSlope: 1/12,
} as const;
export type Rect = {minX:number;maxX:number;minZ:number;maxZ:number};
export function rect(x:number,z:number,width:number,depth:number):Rect {return {minX:x-width/2,maxX:x+width/2,minZ:z-depth/2,maxZ:z+depth/2};}
export function overlaps(a:Rect,b:Rect) {return a.minX<b.maxX-1e-8 && a.maxX>b.minX+1e-8 && a.minZ<b.maxZ-1e-8 && a.maxZ>b.minZ+1e-8;}
export function circleRect(x:number,z:number,r:number,a:Rect) {
  const dx=Math.max(a.minX-x,0,x-a.maxX), dz=Math.max(a.minZ-z,0,z-a.maxZ);
  return dx*dx+dz*dz < r*r-1e-10;
}
/** Segment against an expanded axis-aligned rectangle (slab intersection). */
export function segmentRect(a:{x:number;z:number},b:{x:number;z:number},box:Rect,margin:number) {
  let lo=0,hi=1;
  for(const [start,delta,min,max] of [[a.x,b.x-a.x,box.minX-margin,box.maxX+margin],[a.z,b.z-a.z,box.minZ-margin,box.maxZ+margin]]) {
    if(Math.abs(delta)<1e-9) {if(start<min || start>max) return false;continue;}
    let t1=(min-start)/delta,t2=(max-start)/delta;if(t1>t2) [t1,t2]=[t2,t1];
    lo=Math.max(lo,t1);hi=Math.min(hi,t2);if(lo>hi) return false;
  }
  return true;
}
