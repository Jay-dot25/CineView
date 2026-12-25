"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useLowGraphics, setLowGraphics } from "@/hooks/useGraphicsMode";
import { useBookingStore } from "@/store/useBookingStore";
import { VIEWER_PROFILES } from "@/engine/viewing/optics";
import { acousticView } from "@/engine/intelligence/viewModels";
import ExperienceIntelligence from "@/components/viewer/ExperienceIntelligence";
import ViewingControls from "@/components/viewer/ViewingControls";
import SeatMatrix, { ScreenBar } from "@/components/booking/SeatMatrix";
import HUD from "@/components/HUD";
import type { GridLayout, RecommendMode } from "@/types";
import type { AuditoriumSpec } from "@/engine/auditorium/schema";
import { CloseIcon } from "@/components/ui/icons";

interface Props {
  title:string; subtitle?:string; meta?:ReactNode; actions?:ReactNode;
  layout:GridLayout|null; spec?:AuditoriumSpec; selectedIds:string[];
  onToggleSeat:(id:string)=>void; onHoverSeat?:(id:string|null)=>void;
  screenLabel:string; children:ReactNode; embed?:boolean; embedCanApply?:boolean; onApply?:()=>void;
}
type View='map'|'split'|'stage';
type Drawer='Seat'|'Finder'|'Trailer'|'Analysis';
const tool='shrink-0 rounded px-2 py-1.5 text-xs text-slate-200 hover:bg-ink-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400';

export default function ViewerShell({title,subtitle,meta,actions,layout,spec,selectedIds,onToggleSeat,onHoverSeat,screenLabel,children,embed=false,embedCanApply=true,onApply}:Props) {
  const low=useLowGraphics(), [view,setView]=useState<View>('stage'), [drawerOpen,setDrawerOpen]=useState(false),[tab,setTab]=useState<Drawer>('Seat');
  const s=useBookingStore();
  const focused=s.screening?.seats.find(x=>x.id===(s.hoveredSeatId ?? s.focusedSeatId));
  const acoustic=useMemo(()=>s.activeOverlay==='acoustics'?acousticView(spec,s.viewerProfile):null,[s.activeOverlay,spec,s.viewerProfile]);
  const choose=(mode:RecommendMode)=>{s.setRecommendMode(mode);useBookingStore.getState().recommend();};
  return <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-ink-950 text-paper-50">
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-ink-700 bg-ink-900 px-3 py-2">
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{title}</p>{subtitle&&<p className="truncate text-[11px] text-slate-400">{subtitle}</p>}</div>
      {meta}{actions}
      <div className="flex max-w-full flex-wrap items-center gap-1" aria-label="Viewer controls">
        {([['map','2D Map'],['split','Split'],['stage','3D Stage']] as const).map(([id,label])=><button key={id} type="button" onClick={()=>setView(id)} aria-pressed={view===id} className={`${tool} ${view===id?'bg-ink-600':''}`}>{label}</button>)}
        <span aria-hidden className="mx-1 h-5 border-l border-ink-600"/>
        <button type="button" className={tool} onClick={s.enterSeatView} aria-pressed={s.cameraMode==='firstPerson'}>Seat View</button>
        <button type="button" className={tool} onClick={()=>s.setCameraMode('center')} aria-pressed={s.cameraMode==='center'}>Center Hall</button>
        <button type="button" className={tool} onClick={()=>s.setCameraMode('aerial')} aria-pressed={s.cameraMode==='aerial'}>Aerial</button>
        <button type="button" aria-pressed={low} onClick={()=>setLowGraphics(!low)} className={`${tool} border border-ink-600`}>{low?'Enable 3D':'2D Only / Low-Graphics Mode'}</button>
        <button type="button" className={`${tool} border border-ink-600`} aria-expanded={drawerOpen} aria-controls="viewer-tools" onClick={()=>setDrawerOpen(!drawerOpen)}>Details & tools</button>
      </div>
    </header>
    {embed && <p className="shrink-0 border-b border-ink-700 bg-ink-900 px-3 py-1.5 text-[11px] text-slate-300">Layout and viewing scores are estimates. Availability and prices may be incomplete or change; verify on the booking site. No reservation is made here.</p>}
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {view!=='stage' && layout && <section aria-label="2D seat map" className={`${view==='split'?'w-2/5 max-w-sm':'flex-1'} flex min-w-0 shrink-0 flex-col border-r border-ink-700 bg-ink-900`}>
        <div className="shrink-0 border-b border-ink-700 p-2"><ScreenBar label={screenLabel} tone="dark" curved={spec?.screen.kind==='curved'}/></div>
        <div className="min-h-0 flex-1 overflow-auto p-2"><SeatMatrix layout={layout} spec={spec} selectedIds={selectedIds} groupPreviewIds={s.groupPreviewIds} acousticColors={acoustic?.colors} onToggle={onToggleSeat} onHover={onHoverSeat} compact tone="dark" embed={embed}/></div>
      </section>}
      <section aria-label="3D auditorium" className={`relative min-w-0 flex-1 ${view==='map'?'hidden':''}`}>
        {children}
        {s.hoveredSeatId && focused && <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-2"><span className="rounded-full bg-ink-900/95 px-3 py-1 text-xs text-paper-50 shadow-lg">Row {focused.row} · Seat {focused.label}{focused.metrics?` · ${focused.metrics.hfov.toFixed(0)}° FOV`:''} · {embed && focused.status==='booked'?'unavailable or unconfirmed':focused.status}</span></div>}
      </section>
      <aside id="viewer-tools" aria-label="Seat details and tools" className={`${drawerOpen?'flex':'hidden'} w-[min(19rem,75%)] min-w-0 shrink-0 flex-col border-l border-ink-700 bg-ink-900`}>
        <div className="flex shrink-0 flex-wrap border-b border-ink-700" role="tablist" aria-label="Viewer tools">{(['Seat','Finder','Trailer','Analysis'] as Drawer[]).map(name=><button type="button" role="tab" aria-selected={tab===name} key={name} onClick={()=>setTab(name)} className={`${tool} ${tab===name?'bg-ink-600':''}`}>{name}</button>)}</div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
          {tab==='Seat' && <div className="space-y-3"><h2 className="text-sm font-semibold">Seat details</h2>{focused?<p>Row {focused.row} · Seat {focused.label} · {embed && focused.price<=0?"Price unavailable":`₹${focused.price}`}<br/>{focused.metrics?`Modeled FOV ${focused.metrics.hfov.toFixed(1)}°`: 'Viewing metrics unavailable'}</p>:<p className="text-slate-400">Hover or select a chair.</p>}
            <label className="block">Viewer eye height <select className="mt-1 block w-full bg-ink-800 p-2" value={s.viewerProfile.id} onChange={e=>{const profile=Object.values(VIEWER_PROFILES).find(p=>p.id===e.target.value);if(profile)s.setViewerProfile(profile);}}>{Object.values(VIEWER_PROFILES).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}{s.viewerProfile.id==='custom'&&<option value="custom">Custom</option>}</select></label>
            <label className="block">Eye above row floor: {s.viewerProfile.seatedEyeHeightM.toFixed(2)} m<input className="block w-full" aria-label="Eye height above row floor" type="range" min="0.75" max="1.45" step="0.01" value={s.viewerProfile.seatedEyeHeightM} onChange={e=>s.setViewerProfile({id:'custom',name:'Custom',seatedEyeHeightM:Number(e.target.value)})}/></label>
            <label className="block">Screen size: {s.screenScale.toFixed(2)}×<input className="block w-full" aria-label="Screen size" type="range" min="0.8" max="1.3" step="0.05" value={s.screenScale} onChange={e=>s.setScreenScale(Number(e.target.value))}/></label>
            <button className="rounded border border-ink-600 px-2 py-1" type="button" onClick={()=>s.setCameraMode('side')}>Side View</button>
            <p className="text-slate-400">Sightlines and dimensions are modeled, not a physical survey.</p></div>}
          {tab==='Finder' && <div className="space-y-3"><h2 className="text-sm font-semibold">Smart Seat Finder</h2><p className="text-slate-400">Heuristic suggestions based on the modeled layout, not a guarantee of the best view.</p><div className="flex flex-wrap gap-2">{([['bestOverall','Best Overall'],['immersion','Immersion'],['aisleAccess','Aisle']] as const).map(([mode,label])=><button key={mode} className="rounded border border-ink-600 px-2 py-1" type="button" onClick={()=>choose(mode)}>{label}</button>)}<button type="button" className="rounded border border-ink-600 px-2 py-1" onClick={()=>setTab('Analysis')}>Group</button></div>{s.recommendation&&<p>{s.recommendation.reason}</p>}</div>}
          {tab==='Trailer' && <div className="space-y-3"><h2 className="text-sm font-semibold">Trailer preview</h2><p>{s.trailerLabel}</p><div className="flex gap-2"><button className="rounded border border-ink-600 px-2 py-1" onClick={s.toggleTrailerPlay}>{s.trailerPlaying?'Pause':'Play'}</button><button className="rounded border border-ink-600 px-2 py-1" onClick={s.toggleTrailerMute}>{s.trailerMuted?'Unmute':'Mute'}</button></div><label className="block">YouTube URL or ID<input className="mt-1 w-full bg-ink-800 p-2" value={s.trailerOverride} onChange={e=>s.setTrailerOverride(e.target.value)}/></label></div>}
          <div className={tab==='Analysis'?'':'hidden'}><ExperienceIntelligence embed={embed}/><ViewingControls embed={embed}/><div id="viewer-model-controls"/></div>
        </div>
      </aside>
    </div>
    <HUD embed={embed} embedCanApply={embedCanApply} onApply={onApply}/>
  </div>;
}

export function CloseButton({onClick,label}:{onClick:()=>void;label:string}) {return <button type="button" onClick={onClick} aria-label={label} className="flex h-8 items-center gap-1 border border-ink-600 px-2 text-xs"><CloseIcon size={13}/><span className="hidden sm:inline">{label}</span></button>;}
