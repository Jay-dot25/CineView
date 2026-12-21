import type { AuditoriumSpec } from './schema';
import { generateSeatsFromSpec } from './generator';

type Graph=NonNullable<AuditoriumSpec['walkwayGraph']>;
/** Illustrative topology derived from preset rows and doors, not a physical survey. */
export function buildPresetWalkwayGraph(spec:AuditoriumSpec):Graph {
 const nodes:Graph['nodes']=[],edges:Graph['edges']=[],seats=generateSeatsFromSpec(spec);
 const node=(n:Graph['nodes'][number])=>{nodes.push(n);return n;};
 const edge=(id:string,a:Graph['nodes'][number],b:Graph['nodes'][number],widthM:number,transition:Graph['edges'][number]['transition'])=>{edges.push({id,from:a.id,to:b.id,widthM,transition,surfaceType:transition==='stairs'?'modeled-stairs':'modeled-floor'});};
 const doors=[...spec.entrances.map(x=>node({id:`entrance:${x.id}`,kind:x.stepFree?'accessible-entrance':'entrance',position:x.position,referenceId:x.id})),...spec.exits.map(x=>node({id:`exit:${x.id}`,kind:'exit',position:x.position,referenceId:x.id}))];
 const junctions:{node:Graph['nodes'][number];zone:string;row:string;side:'left'|'right'}[]=[];
 const b=spec.room.acousticWallBounds;
 for(const row of spec.rows){
  const rowSeats=seats.filter(s=>s.row===row.label).sort((a,b)=>a.x-b.x);
  const zone=spec.zones.find(z=>z.id===row.zoneId);
  const access=rowSeats.map(s=>node({id:`access:${s.id}`,kind:'row-access',seatId:s.id,rowLabel:row.label,position:{x:s.x,y:s.y,z:s.z-(row.shape==='curved'?0.72:0.55)}}));
  const zoneSeats=seats.filter(s=>s.zoneId===row.zoneId);
  const railHalf=zone?.kind==='balcony'?Math.max(0,...spec.obstacles.filter(o=>o.kind==='railing'&&Math.abs(o.position.y-zone.deckElevation)<0.1).map(o=>(o.width??0)/2+0.6)):0;
  const leftX=Math.max(b.minX+0.55,Math.min(Math.min(...zoneSeats.map(s=>s.x))-0.9,-railHalf));
  const rightX=Math.min(b.maxX-0.55,Math.max(Math.max(...zoneSeats.map(s=>s.x))+0.9,railHalf));
  const left=node({id:`aisle:${row.label}:left`,kind:'aisle-junction',rowLabel:row.label,position:{x:leftX,y:row.elevation,z:access[0].position.z}});
  const right=node({id:`aisle:${row.label}:right`,kind:'aisle-junction',rowLabel:row.label,position:{x:rightX,y:row.elevation,z:access[access.length-1].position.z}});
  junctions.push({node:left,zone:row.zoneId,row:row.label,side:'left'},{node:right,zone:row.zoneId,row:row.label,side:'right'});
  edge(`row:${row.label}:left`,left,access[0],0.3,'level');edge(`row:${row.label}:right`,access[access.length-1],right,0.3,'level');
  for(let i=0;i<rowSeats.length;i++){
   const s=rowSeats[i],kind=s.accessibility==='wheelchair'?'wheelchair-bay':s.accessibility==='companion'?'companion-seat':'seat';
   const seatNode=node({id:`seat:${s.id}`,kind,seatId:s.id,rowLabel:s.row,position:{x:s.x,y:s.y,z:s.z}});
   edge(`seat-access:${s.id}`,seatNode,access[i],0.3,'level');
   if(i){
    if(row.shape==='curved'&&row.arcRadius){
     const x=(access[i-1].position.x+access[i].position.x)/2,dx=x-(row.arcCenterX??0);
     const mid=node({id:`curve:${row.label}:${i}`,kind:'row-access',rowLabel:row.label,position:{x,y:row.elevation,z:row.z-(row.arcRadius-Math.sqrt(row.arcRadius**2-dx**2))-0.72}});
     edge(`row:${row.label}:${i}:0`,access[i-1],mid,0.3,'level');edge(`row:${row.label}:${i}:1`,mid,access[i],0.3,'level');
    }else edge(`row:${row.label}:${i}`,access[i-1],access[i],0.3,'level');
   }
  }
 }
 for(const zone of spec.zones)for(const side of ['left','right'] as const){const list=junctions.filter(j=>j.zone===zone.id&&j.side===side).sort((a,b)=>a.node.position.z-b.node.position.z);for(let i=1;i<list.length;i++){const a=list[i-1].node,c=list[i].node;edge(`aisle:${zone.id}:${side}:${i}`,a,c,1,Math.abs(a.position.y-c.position.y)>0.02?'stairs':'level');}}
 for(const d of doors){const ranked=[...junctions].sort((a,b)=>{const dist=(p:Graph['nodes'][number])=>Math.hypot(p.position.x-d.position.x,p.position.z-d.position.z)+Math.abs(p.position.y-d.position.y);return dist(a.node)-dist(b.node)||a.node.id.localeCompare(b.node.id);});if(ranked.length){const j=ranked[0].node;edge(`door:${d.id}`,d,j,1,Math.abs(d.position.y-j.position.y)>0.02?'stairs':'level');}}
 // Explicit routes inherited from preset design, including individual bay approaches.
 const legacy=new Map<string,Graph['nodes'][number]>();for(const d of doors)if(d.referenceId)legacy.set(d.referenceId,d);
 for(const anchor of spec.routeAnchors)legacy.set(anchor.id,node({id:`legacy:${anchor.id}`,kind:'aisle-junction',position:anchor.position}));
 for(const bay of spec.wheelchairBays){const s=seats.find(s=>s.id===bay.seatId),seatNode=nodes.find(n=>n.id===`seat:${bay.seatId}`);if(!s||!seatNode)continue;
  const attached=(spec.routes??[]).find(r=>r.from===s.id||r.to===s.id),width=attached?.width??0.92;
  const approach=node({id:`bay-approach:${s.id}`,kind:'aisle-junction',position:{x:s.x-bay.clearanceWidth/2-width/2,y:s.y,z:s.z}});legacy.set(s.id,approach);
  edge(`bay-entry:${s.id}`,approach,seatNode,width,'level');
  const companion=nodes.find(n=>n.id===`seat:${bay.companionSeatId}`);if(companion)edge(`companion:${s.id}`,seatNode,companion,0.92,'level');
 }
 for(let i=0;i<(spec.routes??[]).length;i++){const r=spec.routes![i],a=legacy.get(r.from),c=legacy.get(r.to);if(a&&c)edge(`declared:${i}:${r.from}:${r.to}`,a,c,r.width,r.stepFree?'level':'stairs');}
 return {provenance:'modeled',complete:true,nodes,edges};
}
