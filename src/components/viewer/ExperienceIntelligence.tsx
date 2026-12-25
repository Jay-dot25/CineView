'use client';
import { useMemo, useState } from 'react';
import { useBookingStore, MAX_SEATS } from '@/store/useBookingStore';
import { AUDIENCE_HEIGHT_PRESETS } from '@/engine/occupancy/simulator';
import { acousticView, routeView } from '@/engine/intelligence/viewModels';
import type { GroupCandidate } from '@/engine/grouping/optimizer';

const field='rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white';
type Tab='Group Finder'|'Crowd Sim'|'Accessibility'|'Acoustics';
const tabs:Tab[]=['Group Finder','Crowd Sim','Accessibility','Acoustics'];
export default function ExperienceIntelligence({embed=false}:{embed?:boolean}){
 const s=useBookingStore(),[tab,setTab]=useState<Tab>('Group Finder');
 const spec=s.screening?.spec,focused=s.focusedSeatId??s.selectedSeatIds[0]??null;
 const routes=useMemo(()=>tab==='Accessibility'?routeView(spec,focused):null,[tab,spec,focused]);
 const acoustic=useMemo(()=>tab==='Acoustics'?acousticView(spec,s.viewerProfile):null,[tab,spec,s.viewerProfile]);
 if(!s.screening)return null;
 const unknownPrices=embed && s.screening.seats.some(seat=>seat.price<=0);
 const choose=(g:GroupCandidate)=>s.previewGroup(g);
 const selectedSound=acoustic?.data.seats.find(x=>x.seatId===focused);
 return <details className="z-30 shrink-0 border-t border-slate-700 bg-slate-900 text-slate-100">
  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold">Experience Intelligence</summary>
  <div className="max-h-[36vh] overflow-auto p-3 text-xs">
   <div role="tablist" aria-label="Experience intelligence" className="mb-2 flex flex-wrap gap-1">{tabs.map(t=><button type="button" role="tab" aria-selected={tab===t} className={`${field} ${tab===t?'border-sky-400':''}`} onClick={()=>setTab(t)} key={t}>{t}</button>)}</div>
   {tab==='Group Finder'&&<div className="space-y-2">
    <div className="flex flex-wrap gap-3"><label>Group size <input className={`${field} w-16`} type="number" min={1} max={8} value={s.groupQuery.groupSize} onChange={e=>s.setGroupQuery({groupSize:Number(e.target.value)})}/></label>
     <label><input type="checkbox" checked={s.groupQuery.allowMultiRow} onChange={e=>s.setGroupQuery({allowMultiRow:e.target.checked})}/> Allow multi-row blocks</label>
     <label><input type="checkbox" checked={s.groupQuery.preferCenter} onChange={e=>s.setGroupQuery({preferCenter:e.target.checked})}/> Prefer center</label>
     <label><input type="checkbox" checked={s.groupQuery.preferAisleSeat} onChange={e=>s.setGroupQuery({preferAisleSeat:e.target.checked})}/> Prefer aisle</label>
     <label><input type="checkbox" checked={s.groupQuery.requireWheelchairWithCompanion} onChange={e=>s.setGroupQuery({requireWheelchairWithCompanion:e.target.checked})}/> Wheelchair + companion</label>
     <label>Max total ₹ <input className={`${field} w-24`} type="number" min={0} disabled={unknownPrices} value={s.groupQuery.maxTotalPrice??''} onChange={e=>s.setGroupQuery({maxTotalPrice:e.target.value===''?null:Number(e.target.value)})}/></label>
    </div>
    {unknownPrices && <p>Some prices are unavailable. Budget filtering is disabled; verify prices on the booking site. {s.groupQuery.maxTotalPrice!==null && <button type="button" className="underline" onClick={()=>s.setGroupQuery({maxTotalPrice:null})}>Clear previous budget</button>}</p>}
    {embed && <p>Accessibility features and routes are not verified from this seat map. Confirm requirements with the cinema.</p>}
    <p>Search uses contiguous same-row or aligned multi-row blocks; arbitrary dispersed groups are not supported. Booking cap: {MAX_SEATS}.</p>
    <button className={field} disabled={unknownPrices && s.groupQuery.maxTotalPrice!==null} onClick={s.runGroupFinder}>Find group</button>{' '}
    <button className={field} disabled={!s.groupPreviewIds.length} onClick={s.applyGroup}>Select These Seats</button>
    {s.groupError&&<p role="alert">{s.groupError}</p>}
    {s.groupResult&&<div className="space-y-1">{!s.groupResult.best&&<p>No strict match. Alternatives explicitly relax constraints:</p>}{[...(s.groupResult.best?[s.groupResult.best]:[]),...s.groupResult.nearMatches].map((g,i)=><button key={i} className={`${field} block text-left`} onClick={()=>choose(g)}>{g.seats.map(x=>x.id).join(', ')} · {g.kind} · {embed && g.seats.some(seat=>seat.price<=0)?"Price unavailable":`₹${g.totalPrice}`} · worst {Math.min(...g.memberScores.map(x=>x.score)).toFixed(1)} · {embed && g.seats.some(seat=>seat.price<=0)?"Group ranking uses modeled viewing geometry.":g.explanation} {g.relaxedConstraints.length?`Relaxed: ${g.relaxedConstraints.join(', ')}`:''}</button>)}</div>}
   </div>}
   {tab==='Crowd Sim'&&<div className="space-y-2"><p className="font-semibold text-sky-300">Simulation preview — booking inventory is unchanged.</p><div className="flex flex-wrap gap-2">
    <label>Scenario <select className={field} value={s.occupancyScenario.mode} onChange={e=>s.setOccupancyScenario({mode:e.target.value as typeof s.occupancyScenario.mode})}>{['live','empty','partial','full','randomized','worst-case'].map(x=><option key={x} value={x}>{x==='live'?'Live Inventory':x}</option>)}</select></label>
    <label>Height preset <select className={field} value={s.occupancyScenario.heightPreset} onChange={e=>s.setOccupancyScenario({heightPreset:e.target.value as typeof s.occupancyScenario.heightPreset})}>{Object.keys(AUDIENCE_HEIGHT_PRESETS).map(x=><option key={x}>{x}</option>)}</select></label>
    <label>Ratio <input aria-label="Simulation occupancy ratio" type="range" min={0} max={1} step={0.05} value={s.occupancyScenario.partialRatio} onChange={e=>s.setOccupancyScenario({partialRatio:Number(e.target.value)})}/> {Math.round(s.occupancyScenario.partialRatio*100)}%</label>
    <button className={field} onClick={()=>s.setOccupancyScenario({seed:(s.occupancyScenario.seed+1)>>>0})}>Reseed ({s.occupancyScenario.seed})</button></div>
    {s.occupancyScenario.mode!=='live'&&(s.audienceSimulation?<><p>{s.audienceSimulation.summary.occupiedCount}/{s.audienceSimulation.summary.seatCount} modeled occupants · mean sampled visibility {s.audienceSimulation.summary.meanVisibilityPct.toFixed(1)}%</p><p>{s.audienceSimulation.uncertaintyNote}</p></>:<p role="status">{s.viewingStatus==='error'?'Simulation unavailable':'Calculating simulation…'}</p>)}
   </div>}
   {tab==='Accessibility'&&<div className="space-y-2"><button className={field} onClick={()=>s.setActiveOverlay(s.activeOverlay==='accessibility'?'none':'accessibility')}>{s.activeOverlay==='accessibility'?'Hide':'Show'} Accessibility & Egress</button> <label>Reference <select className={field} value={s.accessibilityStandard} onChange={()=>{}}><option value="ADA 2010">ADA 2010</option></select></label><p>Modeled geometric check, not a physical survey or legal certification.</p>{routes?<><p>Status: {routes.inspection.status} · {routes.inspection.seatEgress.filter(x=>x.status==='verified-in-model').length}/{routes.inspection.seatEgress.length} modeled seats reachable</p><p>Overlay: cyan step-free edges; amber focused shortest clear path; red blocked edges. Companion links are shown where modeled.</p><p>Focused seat: {routes.inspection.seatEgress.find(x=>x.seatId===focused)?.distanceM?.toFixed(1)??'—'} m to modeled exit</p>{routes.inspection.bays.map(b=><p key={b.seatId}>{b.seatId} + {b.companionSeatId}: {b.status}; companion {b.companionConnected?'connected':'not verified'}</p>)}</>:<p>Unverified (missing walkway geometry).</p>}</div>}
   {tab==='Acoustics'&&<div className="space-y-2"><button className={field} onClick={()=>s.setActiveOverlay(s.activeOverlay==='acoustics'?'none':'acoustics')}>{s.activeOverlay==='acoustics'?'Hide':'Show'} Acoustic Coverage</button><p>Uncalibrated geometric approximation: reverberation, reflections, room modes and hardware calibration are not modeled.</p>{acoustic?<><p>Relative SPL {selectedSound?.relativeSplDb.toFixed(1)??'—'} dB · L/R balance {selectedSound?.channelBalanceScore.toFixed(1)??'—'} · surround {selectedSound?.surroundCoverageScore.toFixed(1)??'—'} · hall variance {acoustic.data.stats.varianceDb2.toFixed(2)} dB²</p><p>Heatmap: low relative dB <span className="text-blue-400">●</span> to high <span className="text-red-400">●</span>; not calibrated SPL.</p></>:<p>Unavailable: no modeled speaker layout.</p>}</div>}
  </div>
 </details>;
}
