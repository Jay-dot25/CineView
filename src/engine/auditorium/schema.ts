/** Pure, JSON-serializable geometry contract. Metres, Y up, screen toward -Z. */
import { z } from 'zod';
const finite = z.number().finite();
const point = z.object({x:finite,y:finite,z:finite}).strict();
const seat = z.object({id:z.string().min(1),label:z.string().min(1),number:z.number().int(),x:finite,gridCol:z.number().int().nonnegative(),gridRow:z.number().int().nonnegative(),category:z.string().min(1),tier:z.string().min(1),tierLabel:z.string().min(1),price:finite.nonnegative(),accessibility:z.enum(['standard','wheelchair','companion'])}).strict();
const row = z.object({label:z.string().min(1),zoneId:z.string().min(1),shape:z.enum(['straight','curved']),z:finite,elevation:finite,seatPitch:finite,rowSpacing:finite,riserHeight:finite,arcRadius:finite.optional(),arcCenterX:finite.optional(),aisles:z.array(z.object({minX:finite,maxX:finite}).strict()),seats:z.array(seat).min(1)}).strict();
const obstacle = z.discriminatedUnion('kind',[
 z.object({id:z.string().min(1),kind:z.literal('pillar'),position:point,height:finite,radius:finite.optional(),width:finite.optional(),depth:finite.optional()}).strict(),
 z.object({id:z.string().min(1),kind:z.enum(['wall','railing']),position:point,width:finite,depth:finite,height:finite}).strict(),
]);
export const auditoriumSpecSchema = z.object({
 id:z.string().min(1),name:z.string().min(1),
 room:z.object({width:finite,depth:finite,height:finite,ceilingHeight:finite,frontZ:finite,acousticWallBounds:z.object({minX:finite,maxX:finite,minZ:finite,maxZ:finite}).strict()}).strict(),
 screen:z.object({kind:z.enum(['flat','curved']),width:finite,height:finite,bottomElevation:finite,z:finite,curvatureRadius:finite.optional(),arcAngleDeg:finite.optional()}).strict(),
 zones:z.array(z.object({id:z.string().min(1),kind:z.enum(['main','balcony']),deckElevation:finite,deckDepth:finite,overhangZ:finite.optional(),railingHeight:finite.optional()}).strict()).min(1),
 rows:z.array(row).min(1), obstacles:z.array(obstacle),
 entrances:z.array(z.object({id:z.string().min(1),position:point,stepFree:z.boolean()}).strict()),
 exits:z.array(z.object({id:z.string().min(1),position:point}).strict()),
 wheelchairBays:z.array(z.object({seatId:z.string().min(1),clearanceWidth:finite,clearanceDepth:finite,companionSeatId:z.string().optional()}).strict()),
 routeAnchors:z.array(z.object({id:z.string().min(1),position:point,kind:z.enum(['entrance','route','exit'])}).strict()),
 /** Explicit traversable route segments; node IDs refer to entrances, exits, anchors or bay seat IDs. */
 routes:z.array(z.object({from:z.string().min(1),to:z.string().min(1),width:finite,stepFree:z.boolean()}).strict()).optional(),
 /** Explicit step footprints; unmodelled stairs cannot be inferred from this spec. */
 steps:z.array(z.object({id:z.string().min(1),position:point,width:finite.positive(),depth:finite.positive(),rise:finite.positive()}).strict()).optional(),
 speakers:z.array(z.object({id:z.string().min(1),position:point,orientation:point,channelRole:z.string().min(1)}).strict()).optional(),
 /** Explicit modeled topology. It is a design assumption, not survey evidence. */
 walkwayGraph:z.object({
  provenance:z.literal('modeled'), complete:z.boolean(),
  nodes:z.array(z.object({id:z.string().min(1),kind:z.enum(['entrance','accessible-entrance','exit','aisle-junction','row-access','seat','wheelchair-bay','companion-seat']),position:point,seatId:z.string().optional(),rowLabel:z.string().optional(),referenceId:z.string().optional()}).strict()),
  edges:z.array(z.object({id:z.string().min(1),from:z.string().min(1),to:z.string().min(1),widthM:finite.positive(),transition:z.enum(['level','ramp','stairs']),slopePct:finite.nonnegative().optional(),surfaceType:z.string().min(1)}).strict()),
 }).strict().optional(),
}).strict();
export type AuditoriumSpec = z.infer<typeof auditoriumSpecSchema>;
export type AuditoriumSeat = AuditoriumSpec['rows'][number]['seats'][number] & {row:string;zoneId:string;y:number;z:number;yaw:number};
