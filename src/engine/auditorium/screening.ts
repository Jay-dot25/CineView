import type { AuditoriumGrid, Seat, SeatCategory, Showtime } from '@/types';
import type { Screening } from '@/store/useBookingStore';
import { buildGridLayout, presetFromLayout } from '@/config/theatreGeometry';
import { findBestAvailable, scoreAllSeats } from '@/utils/seatScoring';
import { generateSeatsFromSpec } from './generator';
import type { AuditoriumSpec } from './schema';

/** Adapter to the existing booking interfaces. Seat positions remain spec-authoritative. */
export function screeningFromSpec(spec:AuditoriumSpec):Screening {
  const generated=generateSeatsFromSpec(spec), cols=Math.max(...generated.map(s=>s.gridCol))+1;
  const tiers=Array.from(new Set(generated.map(s=>s.tier))).map(id=>{const s=generated.find(x=>x.tier===id)!;return {id,label:s.tierLabel,price:s.price,category:(['Normal','Executive','Premium','Recliner'].includes(s.category)?s.category:'Executive') as SeatCategory,color:'#3f7fbf'};});
  const grid:AuditoriumGrid={id:spec.id,screenName:spec.name,format:'Demo',rowOrder:'frontToBack',gridCols:cols,rows:spec.rows.map(row=>({kind:'row',label:row.label,cells:Array.from({length:cols},(_,i)=>{const s=row.seats.find(x=>x.gridCol===i);return s?{kind:'seat',number:s.number,label:s.label,tier:s.tier}:null;})})),tiers,seatPitch:spec.rows[0].seatPitch,rowSpacing:spec.rows[0].rowSpacing,aisleRowDepth:1,riserHeight:spec.rows[0].riserHeight,startZ:spec.rows[0].z,screenWidth:spec.screen.width,screenHeight:spec.screen.height,ceilingHeight:spec.room.ceilingHeight,sideMargin:1};
  const original=buildGridLayout(grid),end=spec.room.frontZ+spec.room.depth;
  const seats:Seat[]=generated.map(s=>({id:s.id,row:s.row,number:s.number,label:s.label,category:(['Normal','Executive','Premium','Recliner'].includes(s.category)?s.category:'Executive') as SeatCategory,tier:s.tier,tierLabel:s.tierLabel,price:s.price,gridCol:s.gridCol,gridRow:s.gridRow,x:s.x,y:s.y,z:s.z,yaw:s.yaw,zoneId:s.zoneId,accessibility:s.accessibility,status:'available',score:0,best:false}));
  const slots=original.slots.map(slot=>{const r=spec.rows.find(x=>x.label===slot.entry.label);return r?{...slot,y:r.elevation,z:r.z,depth:r.rowSpacing,riser:r.riserHeight}:slot;});
  const layout={...original,grid,seats,slots,aisleSlots:[],width:spec.room.width,depth:spec.room.depth,centerZ:spec.room.frontZ+spec.room.depth/2,zMin:spec.room.frontZ,zMax:end,rearWallY:end,roomLength:spec.room.depth,ceilingHeight:spec.room.ceilingHeight,ceilFront:spec.room.ceilingHeight,ceilRear:spec.room.ceilingHeight,backY:Math.max(...seats.map(s=>s.y)),screenWidth:spec.screen.width,screenHeight:spec.screen.height,screenBottom:spec.screen.bottomElevation,screenZ:spec.screen.z,screenCenter:{x:0,y:spec.screen.bottomElevation+spec.screen.height/2,z:spec.screen.z}};
  const preset=presetFromLayout(layout),scored=scoreAllSeats(seats,preset),bestSeatId=findBestAvailable(scored)?.id??null,flagged=scored.map(s=>({...s,best:s.id===bestSeatId}));
  const showtime:Showtime={id:spec.id,movieId:'demo',theatreId:'demo',screenId:spec.id,dateKey:'Illustrative',time:'Demo',time24:'00:00',language:'',format:'Demo',screenName:spec.name,tierLabels:tiers.map(t=>t.label),priceFrom:Math.min(...seats.map(s=>s.price)),recliner:false,occupancy:0,availability:'available'};
  return {spec,showtime,grid,layout:{...layout,seats:flagged},preset,seats:flagged,bestSeatId};
}
