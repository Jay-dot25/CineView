import flagship from './flagship.json';
import { auditoriumSpecSchema, type AuditoriumSpec } from './schema';
import { buildPresetWalkwayGraph } from './modeledWalkways';

type Row = AuditoriumSpec['rows'][number];
function makeRow(label:string,index:number,zoneId:string,z:number,elevation:number,curved=false):Row {
  const row:Row={label,zoneId,shape:curved?'curved':'straight',z,elevation,seatPitch:0.65,rowSpacing:1.1,riserHeight:index?0.3:0,aisles:[],seats:[]};
  if(curved) {row.arcRadius=30;row.arcCenterX=0;}
  row.seats=Array.from({length:14},(_,i)=>({id:`${label}-${i+1}`,label:String(i+1),number:i+1,x:(i-6.5)*row.seatPitch,gridCol:i,gridRow:index,category:'Executive',tier:'standard',tierLabel:'Standard',price:220,accessibility:'standard' as const}));
  return row;
}
const entrance=(id:string,x:number,z:number)=>({id,position:{x,y:0,z},stepFree:true});
const exit=(id:string,x:number,z:number)=>({id,position:{x,y:0,z}});
const room={width:18,depth:30,height:12,ceilingHeight:12,frontZ:-1,acousticWallBounds:{minX:-9,maxX:9,minZ:-1,maxZ:29}};
const base:AuditoriumSpec={id:'curved-dolby',name:'Curved Dolby (illustrative)',room,screen:{kind:'curved',width:12,height:5,bottomElevation:1,z:0,curvatureRadius:20,arcAngleDeg:2*Math.asin(12/40)*180/Math.PI},zones:[{id:'main',kind:'main',deckElevation:0,deckDepth:28}],rows:['A','B','C','D','E','F'].map((r,i)=>({...makeRow(r,i,'main',6+i*1.4,i*0.3,true),rowSpacing:1.4})),obstacles:[],entrances:[entrance('front',-8,5)],exits:[exit('left',-8,20),exit('right',8,20)],wheelchairBays:[{seatId:'E-1',clearanceWidth:1.2,clearanceDepth:1.6,companionSeatId:'E-2'}],routeAnchors:[{id:'front-access',kind:'entrance',position:{x:-8,y:0,z:5}}],speakers:[]};
// Reserve a real bay at the front, with a level route and adjacent companion.
base.wheelchairBays[0].seatId='A-1'; base.wheelchairBays[0].companionSeatId='A-2';
base.rows[0].seats[0].x=-5.5; base.rows[0].seats[1].x=-4.5;
base.rows[0].seats[0].accessibility='wheelchair';base.rows[0].seats[1].accessibility='companion';
const baseBayZ=6-(30-Math.sqrt(30*30-5.5*5.5));
base.routeAnchors=[{id:'bay-approach',kind:'route',position:{x:-8,y:0,z:baseBayZ}}];
base.routes=[{from:'front',to:'bay-approach',width:0.92,stepFree:true},{from:'bay-approach',to:'A-1',width:0.92,stepFree:true},{from:'bay-approach',to:'left',width:0.92,stepFree:true}];
const balcony:AuditoriumSpec={id:'balcony-multiplex',name:'Balcony Multiplex (illustrative)',room,screen:{kind:'flat',width:12,height:5,bottomElevation:1,z:0},zones:[{id:'main',kind:'main',deckElevation:0,deckDepth:18},{id:'balcony',kind:'balcony',deckElevation:4,deckDepth:8,overhangZ:18,railingHeight:1.1}],rows:[...['A','B','C','D','E'].map((r,i)=>makeRow(r,i,'main',6+i*1.1,i*0.3)),...['F','G','H'].map((r,i)=>makeRow(r,i,'balcony',19+i*1.1,4+i*0.3))],obstacles:[{id:'left-pillar',kind:'pillar',position:{x:-8,y:0,z:15},radius:0.3,height:8},{id:'right-pillar',kind:'pillar',position:{x:8,y:0,z:15},radius:0.3,height:8},{id:'balcony-railing',kind:'railing',position:{x:0,y:4,z:18},width:12,depth:0.1,height:1.1}],entrances:[entrance('front',-8,5),{id:'rear-step-free',position:{x:8,y:4,z:23},stepFree:true}],exits:[exit('front-exit',-8,5),{id:'rear-exit',position:{x:8,y:4,z:23}}],wheelchairBays:[{seatId:'A-1',clearanceWidth:1.2,clearanceDepth:1.6,companionSeatId:'A-2'},{seatId:'F-1',clearanceWidth:1.2,clearanceDepth:1.6,companionSeatId:'F-2'}],routeAnchors:[{id:'front-route',kind:'entrance',position:{x:-8,y:0,z:5}},{id:'rear-route',kind:'entrance',position:{x:8,y:4,z:23}}],speakers:[]};
for(const row of [balcony.rows[0],balcony.rows[5]]) {row.seats[0].x=-5.5;row.seats[1].x=-4.5;row.seats[0].accessibility='wheelchair';row.seats[1].accessibility='companion';}
balcony.entrances[1].position={x:-8,y:4,z:19};
balcony.exits[1].position={x:-8,y:4,z:23};
balcony.routeAnchors=[{id:'front-bay-approach',kind:'route',position:{x:-8,y:0,z:6}}];
balcony.routes=[{from:'front',to:'front-bay-approach',width:0.92,stepFree:true},{from:'front-bay-approach',to:'A-1',width:0.92,stepFree:true},{from:'front','to':'front-exit',width:0.92,stepFree:true},{from:'rear-step-free',to:'F-1',width:0.92,stepFree:true},{from:'rear-step-free',to:'rear-exit',width:0.92,stepFree:true}];
/** Illustrative speaker positions and aims, not surveyed or calibrated. */
function defaultSpeakers(spec:AuditoriumSpec):NonNullable<AuditoriumSpec['speakers']> {
 const x=spec.screen.width*0.32,z=spec.screen.z+0.2,y=Math.min(spec.room.ceilingHeight-0.5,spec.screen.bottomElevation+spec.screen.height*0.65),rear=spec.room.frontZ+spec.room.depth-1,side=spec.room.width/2-0.5;
 return [
  {id:'L',position:{x:-x,y,z},orientation:{x:0.2,y:-0.1,z:1},channelRole:'L'},
  {id:'C',position:{x:0,y,z},orientation:{x:0,y:-0.1,z:1},channelRole:'C'},
  {id:'R',position:{x,y,z},orientation:{x:-0.2,y:-0.1,z:1},channelRole:'R'},
  {id:'LFE',position:{x:0,y:0.5,z},orientation:{x:0,y:0,z:1},channelRole:'LFE'},
  {id:'LS',position:{x:-side,y,z:rear},orientation:{x:1,y:-0.2,z:-0.3},channelRole:'LS'},
  {id:'RS',position:{x:side,y,z:rear},orientation:{x:-1,y:-0.2,z:-0.3},channelRole:'RS'},
  {id:'TOP',position:{x:0,y:spec.room.ceilingHeight-0.3,z:(z+rear)/2},orientation:{x:0,y:-1,z:0},channelRole:'OVERHEAD'},
 ];
}
export const AUDITORIUM_PRESETS: Record<string,AuditoriumSpec> = {
 'imax-flagship':auditoriumSpecSchema.parse(flagship),
 'curved-dolby':auditoriumSpecSchema.parse(base),
 'balcony-multiplex':auditoriumSpecSchema.parse(balcony),
};

for(const spec of Object.values(AUDITORIUM_PRESETS)) {
 if(!spec.speakers?.length) spec.speakers=defaultSpeakers(spec);
 spec.walkwayGraph=buildPresetWalkwayGraph(spec);
}
