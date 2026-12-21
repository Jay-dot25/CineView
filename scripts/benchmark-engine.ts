import { performance } from 'node:perf_hooks';
import { AUDITORIUM_PRESETS } from '../src/engine/auditorium/presets';
import { generateSeatsFromSpec } from '../src/engine/auditorium/generator';
import { calculateOptics, VIEWER_PROFILES } from '../src/engine/viewing/optics';
import { simulateAudience } from '../src/engine/occupancy/simulator';
import { optimizeAdjacentGroup } from '../src/engine/grouping/optimizer';
import { inspectWalkwayGraph } from '../src/engine/accessibility/routes';
import { optimizeLayout } from '../src/engine/studio/optimizer';
import type { AuditoriumSpec } from '../src/engine/auditorium/schema';
function stressSpec():AuditoriumSpec {const spec=JSON.parse(JSON.stringify(AUDITORIUM_PRESETS['curved-dolby'])) as AuditoriumSpec;spec.id='benchmark-1000';spec.name='Synthetic benchmark 1000';spec.room={...spec.room,width:40,depth:70,height:20,ceilingHeight:20,acousticWallBounds:{minX:-20,maxX:20,minZ:-1,maxZ:69}};spec.screen={kind:'flat',width:12,height:5,bottomElevation:1,z:0};const template=spec.rows[1];spec.rows=Array.from({length:25},(_,r)=>({...template,label:`R${r}`,shape:'straight',arcRadius:undefined,z:5+r*1.5,elevation:r*.2,rowSpacing:1.5,seats:Array.from({length:40},(_,i)=>({...template.seats[i%template.seats.length],id:`R${r}-${i}`,label:String(i+1),number:i+1,x:(i-19.5)*.65,gridCol:i,gridRow:r,accessibility:'standard'}))}));spec.obstacles=[];spec.wheelchairBays=[];spec.routes=[];spec.routeAnchors=[];delete spec.walkwayGraph;return spec;}
const assumptions={viewer:VIEWER_PROFILES.averageAdult,occupancy:{mode:'empty' as const,seed:1,ratio:.55,heightPreset:'mixed-adult' as const},standard:'ADA 2010' as const};
function measure(name:string,fn:()=>unknown){const start=performance.now(),value=fn();console.log(`${name}\t${(performance.now()-start).toFixed(2)} ms`);return value;}
console.log(`Node ${process.version}; ${process.platform}/${process.arch}; single run, cold workload; timings are wall-clock.`);
for(const [id,spec] of [['imax-flagship',AUDITORIUM_PRESETS['imax-flagship']],['balcony-multiplex',AUDITORIUM_PRESETS['balcony-multiplex']],['synthetic-1000',stressSpec()]] as const) measure(`generate + all-seat optics ${id}`,()=>{const seats=generateSeatsFromSpec(spec),occupancy=Object.fromEntries(seats.map(s=>[s.id,'available' as const]));for(const seat of seats)calculateOptics({spec,seats,occupancy,viewer:VIEWER_PROFILES.averageAdult},seat);return seats.length;});
const spec=AUDITORIUM_PRESETS['curved-dolby'],seats=generateSeatsFromSpec(spec),occupancy=Object.fromEntries(seats.map(s=>[s.id,'available' as const]));
measure('worst-case audience curved-dolby',()=>simulateAudience(spec,{mode:'worst-case',seed:1,occupancyRatio:.55}));
measure('multi-row group curved-dolby',()=>optimizeAdjacentGroup({spec,occupancy},{groupSize:4,requireAdjacent:true,allowMultiRow:true}));
measure('walkway traversal curved-dolby',()=>inspectWalkwayGraph(spec));
measure('studio sweep curved-dolby default grid',()=>optimizeLayout(spec,assumptions));
