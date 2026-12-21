import type { AuditoriumSpec } from '../engine/auditorium/schema';
import type { StudioAssumptions, StudioAnalysis } from '../engine/studio/analyzer';
import type { OperatorObjective, optimizeLayout } from '../engine/studio/optimizer';
import type { StudioComparison } from '../engine/studio/whatIf';
type AnalysisResult={baseline:StudioAnalysis;draft:StudioAnalysis;comparison:StudioComparison};
type Work={kind:'analysis';baseline:AuditoriumSpec;draft:AuditoriumSpec;assumptions:StudioAssumptions}|{kind:'optimizer';draft:AuditoriumSpec;assumptions:StudioAssumptions;objective:OperatorObjective};
const pending=new Map<string,()=>void>();
export function cancelStudioWorkers(){for(const cancel of pending.values())cancel();pending.clear();}
/** null means Worker is unavailable or cancelled; callers retain a Node/non-Worker fallback. */
export async function runStudioWorker<T extends AnalysisResult|ReturnType<typeof optimizeLayout>>(work:Work):Promise<T|null>{
 if(typeof Worker==='undefined')return null;
 pending.get(work.kind)?.();
 let worker:Worker;try{worker=new Worker(new URL('./studio.worker.ts',import.meta.url));}catch{return null;}
 return new Promise((resolve,reject)=>{let settled=false;const finish=(value:T|null,error?:string)=>{if(settled)return;settled=true;worker.terminate();if(pending.get(work.kind)===cancel)pending.delete(work.kind);if(error)reject(new Error(error));else resolve(value);};const cancel=()=>finish(null);pending.set(work.kind,cancel);worker.onmessage=(e:MessageEvent<{ok:boolean;value:T;error:string}>)=>e.data.ok?finish(e.data.value):finish(null,e.data.error);worker.onerror=()=>finish(null);try{worker.postMessage(work);}catch{finish(null);}});
}
