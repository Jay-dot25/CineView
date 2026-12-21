import type { Screening } from '@/store/useBookingStore';
import type { AuditoriumSpec } from '@/engine/auditorium/schema';
import type { ViewerProfile } from './optics';
import type { RecommendationContext } from './recommender';

/** Convert legacy grid geometry without inventing architecture or accessibility. */
export function viewingContext(screening:Screening,viewer:ViewerProfile,screenScale=1):{context:RecommendationContext;estimated:boolean} {
 const {layout,seats,preset}=screening;
 let spec:AuditoriumSpec;
 if(screening.spec) {
  const source=screening.spec,scale=Math.min(source.screen.width*screenScale,layout.width-0.6)/source.screen.width;
  spec={...source,screen:{...source.screen,width:source.screen.width*scale,height:source.screen.height*scale,curvatureRadius:source.screen.curvatureRadius===undefined?undefined:source.screen.curvatureRadius*scale}};
 } else {
  const labels=Array.from(new Set(seats.map(s=>s.row)));
  spec={id:`estimated-${screening.showtime.id}`,name:'Estimated grid geometry',room:{width:layout.width,depth:layout.depth,height:layout.ceilingHeight,ceilingHeight:layout.ceilingHeight,frontZ:layout.zMin,acousticWallBounds:{minX:-layout.width/2,maxX:layout.width/2,minZ:layout.zMin,maxZ:layout.zMax}},screen:{kind:'flat',...preset.screen},zones:[{id:'main',kind:'main',deckElevation:0,deckDepth:layout.depth}],rows:labels.map(label=>{
   const row=seats.filter(s=>s.row===label), slot=layout.slots.find(x=>x.entry.kind==='row' && x.entry.label===label);
   return {label,zoneId:'main',shape:'straight' as const,z:row[0].z,elevation:row[0].y,seatPitch:layout.seatPitch,rowSpacing:slot?.depth??1,riserHeight:0,aisles:[],seats:row.map(s=>({id:s.id,label:s.label,number:s.number,x:s.x,gridCol:s.gridCol,gridRow:s.gridRow,category:s.category,tier:s.tier,tierLabel:s.tierLabel,price:s.price,accessibility:s.accessibility??'standard'}))};
  }),obstacles:[],entrances:[],exits:[],wheelchairBays:[],routeAnchors:[]};
 }
 return {context:{spec,occupancy:Object.fromEntries(seats.map(s=>[s.id,s.status])),viewer},estimated:!screening.spec};
}
