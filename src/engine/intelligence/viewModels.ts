import type { AuditoriumSpec } from '../auditorium/schema';
import { inspectWalkwayGraph } from '../accessibility/routes';
import { estimateAcoustics } from '../acoustics/estimator';
import type { ViewerProfile } from '../viewing/optics';

export function acousticView(spec:AuditoriumSpec|undefined,viewer:ViewerProfile){
 if(!spec?.speakers?.length)return null;
 const data=estimateAcoustics(spec,viewer),span=data.stats.maxDb-data.stats.minDb;
 const colors=Object.fromEntries(data.seats.map(s=>{const t=span>1e-9?(s.relativeSplDb-data.stats.minDb)/span:0.5;const red=Math.round(40+190*t),blue=Math.round(200-150*t);return [s.seatId,`rgb(${red},100,${blue})`];}));
 return {data,colors};
}
export function routeView(spec:AuditoriumSpec|undefined,seatId:string|null){
 if(!spec?.walkwayGraph)return null;
 const inspection=inspectWalkwayGraph(spec),graph=spec.walkwayGraph,nodes=new Map(graph.nodes.map(n=>[n.id,n]));
 const seat=graph.nodes.find(n=>n.seatId===seatId&&['seat','companion-seat','wheelchair-bay'].includes(n.kind));
 const exits=new Set(graph.nodes.filter(n=>n.kind==='exit').map(n=>n.id));
 const distances=new Map<string,number>(),previous=new Map<string,{node:string;edge:string}>(),remaining=new Set(nodes.keys());
 if(seat&&inspection.status!=='unverified')distances.set(seat.id,0);
 let end:string|undefined;
 while(remaining.size){let id:string|undefined,d=Infinity;for(const x of remaining){const v=distances.get(x)??Infinity;if(v<d){id=x;d=v;}}if(!id)break;if(exits.has(id)){end=id;break;}remaining.delete(id);
  for(const e of inspection.checks){if(!e.clear)continue;const next=e.from===id?e.to:e.to===id?e.from:undefined;if(!next||!remaining.has(next))continue;const nd=d+e.lengthM;if(nd<(distances.get(next)??Infinity)){distances.set(next,nd);previous.set(next,{node:id,edge:e.id});}}
 }
 const focusedEdges=new Set<string>();while(end&&previous.has(end)){const p=previous.get(end)!;focusedEdges.add(p.edge);end=p.node;}
 return {inspection,focusedEdges};
}
