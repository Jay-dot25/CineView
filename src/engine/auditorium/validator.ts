import { auditoriumSpecSchema, type AuditoriumSpec } from './schema';
import { generateSeatsFromSpec } from './generator';
import { validateGeometry } from './geometryValidation';
export interface GeometryIssue { code:string; path:string; message:string }
export interface ValidationResult { valid:boolean; errors:GeometryIssue[]; warnings:GeometryIssue[] }
/** Geometric sanity checks, NOT accessibility, building-code or safety certification. */
export function validateAuditoriumSpec(input: unknown): ValidationResult {
  const errors:GeometryIssue[]=[], warnings:GeometryIssue[]=[];
  const add=(code:string,path:string,message:string,warning=false)=>(warning?warnings:errors).push({code,path,message});
  const parsed=auditoriumSpecSchema.safeParse(input);
  if(!parsed.success) {for(const issue of parsed.error.issues) add('schema',issue.path.join('.'),issue.message); return {valid:false,errors,warnings};}
  const s:AuditoriumSpec=parsed.data, r=s.room, screen=s.screen;
  for(const [name,value] of Object.entries({width:r.width,depth:r.depth,height:r.height,ceilingHeight:r.ceilingHeight})) if(value<=0) add('room_dimension',`room.${name}`,'Must be positive');
  if(r.ceilingHeight>r.height) add('ceiling_height','room.ceilingHeight','Ceiling exceeds room height');
  const bounds=r.acousticWallBounds;
  if(bounds.minX>=bounds.maxX || bounds.minZ>=bounds.maxZ || bounds.minX < -r.width/2 || bounds.maxX > r.width/2 || bounds.minZ<r.frontZ || bounds.maxZ>r.frontZ+r.depth) add('wall_bounds','room.acousticWallBounds','Wall bounds invalid or outside room');
  if(screen.width<=0 || screen.height<=0 || screen.bottomElevation<0) add('screen_dimension','screen','Screen dimensions/elevation invalid');
  if(screen.width>r.width || screen.bottomElevation+screen.height>r.ceilingHeight) add('screen_bounds','screen','Screen exceeds room envelope');
  if(screen.z<r.frontZ || screen.z>r.frontZ+r.depth) add('screen_bounds','screen.z','Screen is outside room');
  if(screen.kind==='curved') {
    const rad=screen.curvatureRadius, angle=screen.arcAngleDeg;
    if(!rad || rad<=0 || rad*2<screen.width || !angle || angle<=0 || angle>180) add('screen_curve','screen','Curved screen requires positive radius, angle up to 180°, and chord no wider than diameter');
    else if(Math.abs(2*rad*Math.sin(angle*Math.PI/360)-screen.width)>0.01) add('screen_curve','screen','Radius, chord and arc angle disagree');
  }
  const zoneIds=new Set<string>();
  for(const zone of s.zones) {
    if(zoneIds.has(zone.id)) add('duplicate_zone','zones',`Duplicate zone ${zone.id}`); zoneIds.add(zone.id);
    if(zone.deckElevation<0 || zone.deckDepth<=0 || zone.deckElevation>=r.ceilingHeight) add('deck_dimension','zones',`Invalid deck ${zone.id}`);
    if(zone.kind==='balcony') {
      if(zone.overhangZ===undefined || zone.overhangZ<r.frontZ || zone.overhangZ>r.frontZ+r.depth) add('balcony_overhang','zones',`Invalid overhang for ${zone.id}`);
      if(!zone.railingHeight || zone.railingHeight<=0) add('balcony_railing','zones',`Balcony ${zone.id} needs front railing`);
      if(r.ceilingHeight-zone.deckElevation<2) add('balcony_headroom','zones',`Insufficient headroom for ${zone.id}`);
      if(zone.deckElevation<2) add('balcony_clearance','zones',`Insufficient clearance below ${zone.id}`);
    }
  }
  const labels=new Set<string>(), seatIds=new Set<string>();
  for(const row of s.rows) {
    if(labels.has(row.label)) add('duplicate_row','rows',`Duplicate row ${row.label}`); labels.add(row.label);
    if(!zoneIds.has(row.zoneId)) add('unknown_zone','rows',`Unknown zone ${row.zoneId}`);
    const zone=s.zones.find(z=>z.id===row.zoneId);
    if(zone && row.elevation<zone.deckElevation) add('deck_elevation','rows',`Row ${row.label} is below its deck`);
    if(row.seatPitch<=0 || row.rowSpacing<=0 || row.riserHeight<0) add('row_dimension','rows',`Invalid pitch, spacing or riser in ${row.label}`);
    if(row.rowSpacing<0.75) add('row_clearance','rows',`Row ${row.label} has insufficient declared spacing`);
    if(row.shape==='curved' && (!row.arcRadius || row.arcRadius<=0 || row.seats.some(x=>Math.abs(x.x-(row.arcCenterX??0))>row.arcRadius!))) add('row_curve','rows',`Invalid arc for ${row.label}`);
    const xs = row.seats.map(seat=>seat.x).sort((a,b)=>a-b);
    if(xs.some((x,i)=>i>0 && x-xs[i-1] < row.seatPitch-1e-7)) add('seat_clearance','rows',`Seats in ${row.label} are closer than the declared pitch`);
    for(const aisle of row.aisles) {
      if(aisle.maxX-aisle.minX<0.9) add('aisle_clearance','rows',`Aisle in ${row.label} is too narrow`);
      if(row.seats.some(seat=>seat.x>aisle.minX && seat.x<aisle.maxX)) add('aisle_obstruction','rows',`Seat in ${row.label} occupies an aisle`);
    }
    for(const seat of row.seats) { if(seatIds.has(seat.id)) add('duplicate_seat','rows',`Duplicate seat ${seat.id}`); seatIds.add(seat.id); }
  }
  for(const zone of s.zones) {
    const rows=s.rows.filter(row=>row.zoneId===zone.id).sort((a,b)=>a.z-b.z);
    for(let i=1;i<rows.length;i++) if(rows[i].z-rows[i-1].z<0.75) add('row_clearance','rows',`Rows ${rows[i-1].label} and ${rows[i].label} are too close`);
  }
  try {
    const seats=generateSeatsFromSpec(s);
    validateGeometry(s,seats,add);
    for(const seat of seats) {
      if(Math.abs(seat.x)>r.width/2 || seat.z<r.frontZ || seat.z>r.frontZ+r.depth || seat.y<0 || seat.y+1.2>r.ceilingHeight) add('seat_bounds','rows',`Seat ${seat.id} is outside the room`);
      if(seat.z<=screen.z) add('screen_intersection','screen',`Screen intersects or sits behind ${seat.id}`);
      for(const deck of s.zones.filter(z=>z.kind==='balcony' && z.id!==seat.zoneId && z.overhangZ!==undefined))
        if(seat.z>=deck.overhangZ! && seat.z<=deck.overhangZ!+deck.deckDepth && seat.y<deck.deckElevation && seat.y+2>deck.deckElevation) add('balcony_clearance','zones',`Seat ${seat.id} has insufficient clearance beneath ${deck.id}`);
      for(const ob of s.obstacles) {
        const dx=Math.abs(seat.x-ob.position.x), dz=Math.abs(seat.z-ob.position.z);
        const within=ob.kind==='pillar' && ob.radius!==undefined ? Math.hypot(dx,dz)<ob.radius+0.25 : dx<((ob.width??0)/2+0.25) && dz<((ob.depth??0)/2+0.25);
        if(within && seat.y<ob.position.y+ob.height && seat.y+1.2>ob.position.y) add('obstacle_collision','obstacles',`Seat ${seat.id} intersects ${ob.id}`);
      }
    }
  } catch { add('geometry_generation','rows','Could not generate or validate seat geometry'); }
  for(const ob of s.obstacles) if(ob.height<=0 || (ob.kind==='pillar' && !(ob.radius && ob.radius>0) && !(ob.width && ob.width>0 && ob.depth && ob.depth>0)) || (ob.kind!=='pillar' && (ob.width<=0 || ob.depth<=0))) add('obstacle_dimension','obstacles',`Invalid dimensions for ${ob.id}`);

  for(const bay of s.wheelchairBays) {
    if(!seatIds.has(bay.seatId) || bay.clearanceWidth<0.9 || bay.clearanceDepth<1.2) add('wheelchair_clearance','wheelchairBays',`Invalid wheelchair bay ${bay.seatId}`);
    const baySeat=s.rows.flatMap(row=>row.seats).find(seat=>seat.id===bay.seatId);
    if(baySeat?.accessibility!=='wheelchair') add('wheelchair_tag','wheelchairBays',`Bay ${bay.seatId} must be tagged wheelchair`);
    if(bay.companionSeatId && s.rows.flatMap(row=>row.seats).find(seat=>seat.id===bay.companionSeatId)?.accessibility!=='companion') add('companion','wheelchairBays',`Companion for ${bay.seatId} is missing or untagged`);
  }
  if(s.wheelchairBays.length && !s.entrances.some(x=>x.stepFree)) add('access_entrance','entrances','Wheelchair bays have no step-free entrance',true);
  return {valid:errors.length===0,errors,warnings};
}
