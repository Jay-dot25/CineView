import { auditoriumSpecSchema, type AuditoriumSeat, type AuditoriumSpec } from './schema';

/** Deterministic geometry: curved rows follow a circular chord; yaw points inward.
 * Invalid curve dimensions throw, rather than returning NaN or invented geometry. */
export function generateSeatsFromSpec(input: AuditoriumSpec): AuditoriumSeat[] {
  const spec=auditoriumSpecSchema.parse(input);
  return spec.rows.flatMap(row => row.seats.map(seat => {
    let z=row.z, yaw=0;
    if(row.shape==='curved') {
      const radius=row.arcRadius, center=row.arcCenterX ?? 0;
      if(!radius || radius<=0 || Math.abs(seat.x-center)>radius) throw new Error(`Invalid arc for row ${row.label}`);
      const dx=seat.x-center;
      z=row.z - (radius-Math.sqrt(radius*radius-dx*dx));
      yaw=-Math.asin(dx/radius);
    }
    return {...seat,row:row.label,zoneId:row.zoneId,y:row.elevation,z,yaw};
  }));
}
