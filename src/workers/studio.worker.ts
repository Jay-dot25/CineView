import { analyzeAuditorium } from '../engine/studio/analyzer';
import { optimizeLayout } from '../engine/studio/optimizer';
import { compareAnalyses } from '../engine/studio/whatIf';
import type { AuditoriumSpec } from '../engine/auditorium/schema';
import type { StudioAssumptions } from '../engine/studio/analyzer';
import type { OperatorObjective } from '../engine/studio/optimizer';
type Message={kind:'analysis';baseline:AuditoriumSpec;draft:AuditoriumSpec;assumptions:StudioAssumptions}|{kind:'optimizer';draft:AuditoriumSpec;assumptions:StudioAssumptions;objective:OperatorObjective};
self.onmessage=(event:MessageEvent<Message>)=>{try{const m=event.data;if(m.kind==='analysis'){const baseline=analyzeAuditorium(m.baseline,m.assumptions),draft=JSON.stringify(m.baseline)===JSON.stringify(m.draft)?baseline:analyzeAuditorium(m.draft,m.assumptions);self.postMessage({ok:true,value:{baseline,draft,comparison:{baseline,variant:draft,...compareAnalyses(baseline,draft)}}});}else self.postMessage({ok:true,value:optimizeLayout(m.draft,m.assumptions,{objective:m.objective})});}catch(error){self.postMessage({ok:false,error:error instanceof Error?error.message:'Studio analysis failed'});}};
