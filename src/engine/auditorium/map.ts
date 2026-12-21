import type { AuditoriumSpec } from './schema';
/** Row grouping is kept in author order, independent of seat availability. */
export function groupRowsByZone(spec:AuditoriumSpec) {
  return spec.zones.map(zone=>({zone,rows:spec.rows.filter(row=>row.zoneId===zone.id)})).filter(group=>group.rows.length>0);
}
export function obstacleNearSeat(spec:AuditoriumSpec, seat:{x:number;y:number;z:number}) {
  return spec.obstacles.some(ob=>seat.y<ob.position.y+ob.height && seat.y+1.2>ob.position.y && Math.hypot(seat.x-ob.position.x,seat.z-ob.position.z)<2+(ob.kind==='pillar'?(ob.radius??0):Math.max(ob.width,ob.depth)/2));
}
