'use client';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import Navbar from '@/components/site/Navbar';
import ViewerShell from '@/components/viewer/ViewerShell';
import HUD from '@/components/HUD';
import BookingModal from '@/components/BookingModal';
import { useBookingStore } from '@/store/useBookingStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useSeatSync } from '@/hooks/useSeatSync';
import type { AuditoriumSpec } from '@/engine/auditorium/schema';
import { fetchAuditoriumSpecs } from '@/engine/auditorium/catalogue';
import { screeningFromSpec } from '@/engine/auditorium/screening';
const SceneCanvas=dynamic(()=>import('@/components/SceneCanvas'),{ssr:false});

export default function AuditoriumsPage() {
  const [specs,setSpecs]=useState<AuditoriumSpec[]>([]),[error,setError]=useState('');
  const active=useBookingStore(s=>s.screening),load=useBookingStore(s=>s.loadScreeningObject),selected=useBookingStore(s=>s.selectedSeatIds),toggle=useBookingStore(s=>s.toggleSeat),hover=useBookingStore(s=>s.setHovered),phase=useBookingStore(s=>s.booking.phase),locks=useBookingStore(s=>s.ownLockedSeatIds),resume=useBookingStore(s=>s.resumeCheckout),sync=useBookingStore(s=>s.syncStatus);
  const user=useAuthStore(s=>s.user),loadReservations=useAuthStore(s=>s.loadReservations);
  useSeatSync();
  useEffect(()=>{const controller=new AbortController();fetchAuditoriumSpecs(controller.signal).then(parsed=>{if(!parsed.length) throw new Error('No auditoriums available');setSpecs(parsed);load(screeningFromSpec(parsed.find(x=>x.id==='imax-flagship')??parsed[0]));}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Unable to load auditoriums');});return ()=>controller.abort();},[load]);
  useEffect(()=>{if(user && active?.spec) void loadReservations().catch(()=>{});},[user,active?.showtime.id,active?.spec,loadReservations]);
  const switchHall=(id:string)=>{const spec=specs.find(s=>s.id===id);if(spec && spec.id!==active?.showtime.id) load(screeningFromSpec(spec));};
  return <main className="flex h-screen min-h-0 flex-col bg-ink-950"><Navbar />
    {error ? <p role="alert" className="p-4 text-paper-50">{error}</p> : !active?.spec ? <p className="p-4 text-paper-50">Loading illustrative auditoriums…</p> : <div className="min-h-0 flex-1"><ViewerShell title="Auditorium demos" subtitle={`Illustrative only · ${sync}`} layout={active.layout} spec={active.spec} selectedIds={selected} onToggleSeat={toggle} onHoverSeat={hover} screenLabel={active.spec.screen.kind==='curved'?'Curved screen':'Screen this way'} actions={<><label className="sr-only" htmlFor="auditorium">Auditorium</label><select id="auditorium" value={active.showtime.id} disabled={!['idle','confirmed'].includes(phase)} onChange={e=>switchHall(e.target.value)} className="max-w-[165px] rounded border border-ink-600 bg-ink-900 px-1 py-2 text-xs text-paper-50">{specs.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>{locks.length>0 && phase==='idle' && <button onClick={resume} className="border border-ink-600 px-2 py-1 text-xs">Resume hold</button>}</>}><div className="absolute inset-0"><SceneCanvas /></div><HUD /></ViewerShell></div>}
    <BookingModal />
  </main>;
}
