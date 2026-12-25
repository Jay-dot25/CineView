"use client";
import { useEffect, useMemo, useState } from 'react';
import { useBookingStore } from '@/store/useBookingStore';
import { VIEWER_PROFILES, type Metric } from '@/engine/viewing/optics';
import { compareSeats, PROFILE_WEIGHTS, type Objective, type RecommendationProfile } from '@/engine/viewing/recommender';
import { viewingContext } from '@/engine/viewing/context';

const control='rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white';
export default function ViewingControls({embed=false}:{embed?:boolean} = {}) {
 const s=useBookingStore();
 const [open,setOpen]=useState(false);
 const setViewingEnabled=s.setViewingEnabled;
 useEffect(()=>{setViewingEnabled(true);return ()=>setViewingEnabled(false);},[setViewingEnabled]);
 const activeId=s.focusedSeatId ?? s.selectedSeatIds[0] ?? s.screening?.bestSeatId;
 const active=s.viewingRanked.find(r=>r.seatId===activeId);
 const comparisons=useMemo(()=>{
  if(!open || !s.screening || !s.comparedSeatIds.length) return [];
  try{const ctx=viewingContext(s.screening,s.viewerProfile,s.screenScale).context;if(s.audienceSimulation){ctx.opticalOccupancy=s.audienceSimulation.occupancy;ctx.occupantHeadTopM=s.audienceSimulation.headTopM;}return compareSeats(s.comparedSeatIds,ctx);}catch{return [];}
 },[open,s.screening,s.viewerProfile,s.screenScale,s.comparedSeatIds,s.audienceSimulation]);
 if(!s.screening)return null;
 const seat=s.screening.seats.find(x=>x.id===activeId);
 return <details className="z-30 shrink-0 border-t border-slate-700 bg-slate-900 text-slate-100">
  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold">Viewing analysis & comparison</summary>
  <div className="max-h-[45vh] overflow-auto p-3 text-xs space-y-3">
   <p>Geometry is {s.viewingEstimated?'estimated from the seat grid':'modeled from the hall spec'}. Calculated values depend on that geometry; approximations include sampled visibility and assumed heads. Not clinical, accessibility or code certification.</p>
   <div className="flex flex-wrap gap-3 items-end">
    <label>Viewer eye height<br/><select className={control} value={s.viewerProfile.id} onChange={e=>{const p=Object.values(VIEWER_PROFILES).find(v=>v.id===e.target.value);s.setViewerProfile(p??{id:'custom',name:'Custom',seatedEyeHeightM:s.viewerProfile.seatedEyeHeightM});}}>{Object.values(VIEWER_PROFILES).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}<option value="custom">Custom</option></select></label>
    <label>Above row floor: {s.viewerProfile.seatedEyeHeightM.toFixed(2)} m<br/><input aria-label="Custom seated eye height above row floor" type="range" min="0.75" max="1.45" step="0.01" value={s.viewerProfile.seatedEyeHeightM} onChange={e=>s.setViewerProfile({id:'custom',name:'Custom',seatedEyeHeightM:Number(e.target.value)})}/></label>
    <label>Recommendation profile<br/><select className={control} value={s.recommendationProfileId} onChange={e=>s.setRecommendationProfileId(e.target.value as RecommendationProfile)}>{Object.keys(PROFILE_WEIGHTS).map(id=><option key={id} value={id}>{id.replaceAll('-',' ')}</option>)}</select></label>
    <button className={control} disabled={s.viewingStatus!=='ready'||!s.viewingRanked.length} onClick={s.recommendBest}>Recommend Best</button>
    <span role="status">{s.viewingStatus==='loading'?'Calculating…':s.viewingStatus==='error'?'Analysis unavailable':s.viewingStatus==='ready'?`Best available: ${s.viewingRanked[0]?.seatId??'none'}`:''}</span>
   </div>
   <details><summary className="cursor-pointer">Custom objective weights</summary><div className="grid gap-2 sm:grid-cols-2">{(Object.keys(PROFILE_WEIGHTS[s.recommendationProfileId]) as Objective[]).map(k=><label key={k}>{k}: {s.customWeights[k]??PROFILE_WEIGHTS[s.recommendationProfileId][k]} <input type="range" min="0" max="20" step="0.5" value={s.customWeights[k]??PROFILE_WEIGHTS[s.recommendationProfileId][k]} onChange={e=>s.setCustomWeight(k,Number(e.target.value))}/></label>)}</div><button className={control} onClick={s.resetCustomWeights}>Reset weights</button></details>
   {seat && <div><p>Current seat: {seat.id} · {embed && seat.price<=0?'Price unavailable':`₹${seat.price}`} · {embed?'accessibility unverified':seat.accessibility??'standard'} · {embed && seat.status==='booked'?'unavailable or unconfirmed':seat.status}</p><button className={control} onClick={()=>s.toggleComparedSeat(seat.id)} disabled={!s.comparedSeatIds.includes(seat.id)&&s.comparedSeatIds.length>=4}>{s.comparedSeatIds.includes(seat.id)?'Remove from comparison':'Add to comparison'}</button></div>}
   {active && <div><p>{active.explanation.summary}</p><p>Strengths: {active.explanation.strengths.join('; ')||'None identified'}</p><p>Tradeoffs: {active.explanation.tradeoffs.join('; ')||'None identified by weighted thresholds'}</p><p>Obstructions: {active.explanation.obstructions.map(o=>`${o.kind} ${o.id} (${o.blockedSamples} samples)`).join('; ')||'None sampled'}</p><p>{active.explanation.warnings.join(' ')}</p><div className="grid gap-x-4 sm:grid-cols-2">{Object.entries(active.explanation.metrics).map(([key,m])=><span key={key}>{key}: {m ? format(m) : 'not modeled'}</span>)}</div></div>}
   {s.selectedSeatIds.map(id=><button key={id} className={control} disabled={s.comparedSeatIds.includes(id)||s.comparedSeatIds.length>=4} onClick={()=>s.toggleComparedSeat(id)}>Add selected {id}</button>)}
   <button className={control} onClick={()=>setOpen(!open)} aria-expanded={open}>Compare seats ({s.comparedSeatIds.length}/4)</button>
   {open && <div className="grid gap-2 sm:grid-cols-2">{comparisons.map((result,i)=>{const item=s.screening!.seats.find(x=>x.id===result.seatId);const rank=s.viewingRanked.find(x=>x.seatId===result.seatId);const reference=s.screening!.seats.find(x=>x.id===s.comparedSeatIds[0]);const refRank=s.viewingRanked.find(x=>x.seatId===s.comparedSeatIds[0]);return <article key={result.seatId} className="rounded border border-slate-600 p-2 space-y-1"><h3 className="font-bold">{result.seatId}{i===0?' · reference':''}</h3><p>{embed && (!item || !reference || item.price<=0 || reference.price<=0)?'Price unavailable':`₹${item?.price} (Δ ${item && reference ? item.price-reference.price : '—'})`} · {embed?'accessibility unverified':`${item?.accessibility??'standard'} (reference: ${reference?.accessibility??'standard'})`} · {item?.status} · profile score: {rank?rank.score.toFixed(1):'unavailable'} (Δ {rank&&refRank?(rank.score-refRank.score).toFixed(1):'—'})</p>{(['horizontalFovDeg','verticalFovDeg','viewingDistanceM','verticalTiltDeg','screenVisibilityPct'] as const).map(key=><p key={key}>{key}: {format(result.metrics[key])} · Δ {result.deltaFromFirst[key]?.toFixed(1)??'—'}</p>)}<p>Tradeoffs: {rank?.explanation.tradeoffs.join('; ')||'None identified or seat unavailable'}</p><button className={control} onClick={()=>s.previewComparedSeat(result.seatId)}>Preview Seat</button>{' '}<button className={control} onClick={()=>s.toggleComparedSeat(result.seatId)}>Remove</button></article>;})}</div>}
  </div>
 </details>;
}
function format(m:Metric){return `${m.value.toFixed(1)} ${m.unit} (${m.valueKind==='approximation'?'modeled approximation':'calculated'})`;}
