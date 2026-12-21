import { generateSeatsFromSpec } from '../auditorium/generator';
import { validateAuditoriumSpec } from '../auditorium/validator';
import { recommend, type RecommendationContext, type RecommendationProfile } from '../viewing/recommender';
import type { AuditoriumSeat, AuditoriumSpec } from '../auditorium/schema';

export interface AdjacentGroupOptions {groupSize:number;requireAdjacent:true;allowSplitAcrossAisle?:boolean;allowMultiRow?:boolean;preferAisleSeat?:boolean;preferCenter?:boolean;maxTotalPrice?:number;maxPerSeatPrice?:number;requireWheelchairWithCompanion?:boolean;bookingCap?:number;profile?:RecommendationProfile;maxAlternatives?:number}
export interface GroupCandidate {seats:AuditoriumSeat[];totalPrice:number;memberScores:{seatId:string;score:number}[];groupScore:number;relaxedConstraints:string[];explanation:string;kind:'same-row-contiguous'|'aisle-split'|'multi-row-stacked'}
type Row=AuditoriumSpec['rows'][number];
type Window={seats:AuditoriumSeat[];row:Row;split:boolean;minCol:number;maxCol:number};
/** Exact enumeration of same-row and column-overlapping, consecutive-row contiguous blocks. */
export function optimizeAdjacentGroup(context:RecommendationContext,options:AdjacentGroupOptions):{best:GroupCandidate|null;nearMatches:GroupCandidate[];limitations:string[]} {
 const k=options.groupSize,cap=options.bookingCap??8;
 if(!Number.isInteger(k)||k<1||k>8||!Number.isInteger(cap)||cap<1||k>cap||options.requireAdjacent!==true||[options.maxTotalPrice,options.maxPerSeatPrice].some(v=>v!==undefined&&(!Number.isFinite(v)||v<0))||!Number.isInteger(options.maxAlternatives??3)||(options.maxAlternatives??3)<0)throw new Error('Invalid group options or booking cap');
 const ranked=recommend({...context,groupSize:k},options.profile??'best-overall'),scores=new Map(ranked.map(x=>[x.seatId,x.score])),seats=generateSeatsFromSpec(context.spec),valid=options.requireWheelchairWithCompanion?validateAuditoriumSpec(context.spec).valid:true,candidates:GroupCandidate[]=[];
 const rows=[...context.spec.rows].sort((a,b)=>a.zoneId.localeCompare(b.zoneId)||a.z-b.z||a.label.localeCompare(b.label));
 const windows:Window[][]=rows.map(row=>{
  const ordered=seats.filter(s=>s.row===row.label).sort((a,b)=>a.x-b.x||a.id.localeCompare(b.id)),out:Window[]=[];
  for(let start=0;start<ordered.length;start++){let split=false;
   for(let end=start;end<ordered.length&&end-start<k;end++){
    const b=ordered[end];if(!scores.has(b.id))break;
    if(end>start){const a=ordered[end-1],aisle=row.aisles.some(x=>x.minX>=a.x&&x.maxX<=b.x),paired=context.spec.wheelchairBays.some(bay=>(bay.seatId===a.id&&bay.companionSeatId===b.id)||(bay.seatId===b.id&&bay.companionSeatId===a.id));
     if(aisle)split=true;else if(b.gridCol!==a.gridCol+1||(!paired&&b.x-a.x>row.seatPitch*1.35))break;
    }
    if(!split||options.allowSplitAcrossAisle)out.push({seats:ordered.slice(start,end+1),row,split,minCol:Math.min(...ordered.slice(start,end+1).map(s=>s.gridCol)),maxCol:Math.max(...ordered.slice(start,end+1).map(s=>s.gridCol))});
   }
  }return out;
 });
 function evaluate(parts:Window[]){
  const group=parts.flatMap(x=>x.seats),multi=parts.length>1,split=parts.some(x=>x.split),kind:GroupCandidate['kind']=multi?'multi-row-stacked':split?'aisle-split':'same-row-contiguous';
  const relaxed:string[]=[];if(multi&&!options.allowMultiRow)relaxed.push('requireAdjacent: multi-row stacked');if(split)relaxed.push('requireAdjacent: split across declared aisle');
  const totalPrice=group.reduce((a,b)=>a+b.price,0);
  if(options.maxTotalPrice!==undefined&&totalPrice>options.maxTotalPrice)relaxed.push('maxTotalPrice');
  if(options.maxPerSeatPrice!==undefined&&group.some(s=>s.price>options.maxPerSeatPrice!))relaxed.push('maxPerSeatPrice');
  if(options.requireWheelchairWithCompanion){const ids=new Set(group.map(s=>s.id));if(!valid||!context.spec.wheelchairBays.some(b=>ids.has(b.seatId)&&!!b.companionSeatId&&ids.has(b.companionSeatId)))relaxed.push('requireWheelchairWithCompanion');}
  const memberScores=group.map(s=>({seatId:s.id,score:scores.get(s.id)!})),average=memberScores.reduce((a,b)=>a+b.score,0)/k,worst=Math.min(...memberScores.map(s=>s.score)),center=group.reduce((a,b)=>a+Math.abs(b.x),0)/k;
  let distance=0,pairs=0;for(let i=0;i<k;i++)for(let j=i+1;j<k;j++){distance+=Math.hypot(group[i].x-group[j].x,group[i].y-group[j].y,group[i].z-group[j].z);pairs++;}
  const proximity=pairs?Math.max(0,1-distance/pairs/5):1;
  const aisleEnd=parts.some(part=>{const rowSeats=seats.filter(s=>s.row===part.row.label).sort((a,b)=>a.x-b.x);return part.seats.some(s=>part.row.aisles.some(a=>Math.abs(s.x-a.minX)<=part.row.seatPitch||Math.abs(s.x-a.maxX)<=part.row.seatPitch)||s.id===rowSeats[0].id||s.id===rowSeats[rowSeats.length-1].id);});
  const score=0.6*average+0.3*worst+(multi?1:split?2:5)+5*proximity+(options.preferCenter?5*Math.max(0,1-center/(context.spec.room.width/2)):0)+(options.preferAisleSeat&&aisleEnd?5:0);
  candidates.push({seats:group,totalPrice,memberScores,groupScore:score,relaxedConstraints:relaxed,kind,explanation:`${kind}: mean ${average.toFixed(1)}, worst ${worst.toFixed(1)}, average separation ${pairs?(distance/pairs).toFixed(2):'0.00'} m; total ₹${totalPrice}.`});
 }
 // Enumerate every contiguous run per row, and every consecutive-row stack with a common grid column.
 function visit(index:number,parts:Window[],count:number,lo:number,hi:number){
  if(count===k){evaluate(parts);return;}if(index>=rows.length)return;
  for(const w of windows[index]){if(count+w.seats.length>k)continue;if(parts.length && (w.row.zoneId!==parts[0].row.zoneId || w.row.z-rows[index-1].z>Math.max(w.row.rowSpacing,rows[index-1].rowSpacing)*1.6))continue;
   const l=Math.max(lo,w.minCol),h=Math.min(hi,w.maxCol);if(l>h)continue;
   visit(index+1,[...parts,w],count+w.seats.length,l,h);
  }
 }
 for(let i=0;i<rows.length;i++)visit(i,[],0,-Infinity,Infinity);
 const sort=(a:GroupCandidate,b:GroupCandidate)=>b.groupScore-a.groupScore||a.seats.map(s=>s.id).join(',').localeCompare(b.seats.map(s=>s.id).join(','));
 const strict=candidates.filter(x=>!x.relaxedConstraints.length).sort(sort),near=candidates.filter(x=>x.relaxedConstraints.length).sort((a,b)=>a.relaxedConstraints.length-b.relaxedConstraints.length||sort(a,b)),best=strict[0]??null;
 if(best)best.explanation+=` Highest score among ${strict.length} feasible modeled blocks.`;
 return {best,nearMatches:best?[]:near.slice(0,options.maxAlternatives??3),limitations:['Search covers column-overlapping blocks in consecutive rows, not every arbitrary noncontiguous seating set.','Wheelchair pairing uses whole-spec validation, not verified companion route connectivity.']};
}
