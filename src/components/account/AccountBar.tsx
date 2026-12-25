'use client';
import { useEffect, useState } from 'react';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import AuthForm from './AuthForm';
import { useAuthStore } from '@/store/useAuthStore';
import { useBookingStore } from '@/store/useBookingStore';
import { fetchSnapshot } from '@/lib/seatApi';
export default function AccountBar() {
  const {user,reservations,refresh,signOut,loadReservations}=useAuthStore();
  const [panel,setPanel]=useState<'auth'|'bookings'|null>(null), [error,setError]=useState('');
  const dialogRef=useDialogFocus(panel!==null,()=>setPanel(null));
  useEffect(()=>{void refresh();},[refresh]);
  const cancel=async (bookingId:string)=>{setError('');try{const showtimeId=reservations.find(x=>x.id===bookingId)?.showtimeId;const r=await fetch('/api/seats',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cancel',bookingId})});const data=await r.json();if(!r.ok) throw new Error(data.error);if(showtimeId && useBookingStore.getState().showtimeId===showtimeId){const snapshot=await fetchSnapshot(showtimeId);if(snapshot)useBookingStore.getState().applySnapshot(snapshot);}await loadReservations();}catch(e){setError(e instanceof Error ? e.message : 'Cancellation failed');}};
  return <>
    {user ? <div className="flex items-center gap-1 text-paper-100"><span className="hidden max-w-28 truncate text-xs md:block">{user.email}</span><button className="px-2 py-2 text-xs" onClick={()=>{void loadReservations();setPanel('bookings');}}>My Bookings</button><button className="px-2 py-2 text-xs" onClick={()=>{void signOut().then(()=>{useBookingStore.setState({ownLockedSeatIds:[],lockExpiresAt:null});}).catch(e=>{setError(e instanceof Error ? e.message : 'Sign out failed');setPanel('bookings');});}}>Sign out</button></div> : <button className="shrink-0 px-2 py-2 text-xs text-paper-100" onClick={()=>setPanel('auth')}>Sign in / Register</button>}
    {panel && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4"><div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={panel==='auth'?'Account':'My bookings'} className="max-h-[80vh] w-full max-w-md overflow-auto bg-ink-800 p-5 text-paper-50">
      {panel==='auth' ? <AuthForm onSuccess={()=>setPanel(null)} onCancel={()=>setPanel(null)} /> : <><h2 className="font-semibold">My Bookings</h2><p className="text-xs text-slate-400">Sandbox bookings, not valid for entry.</p>{error && <p role="alert">{error}</p>}{reservations.length===0 ? <p className="my-4 text-sm">No active bookings.</p> : <ul>{reservations.map(b=><li key={b.id} className="my-3 border border-ink-600 p-2 text-xs"><p>{b.showtimeId}</p><p>Seats: {b.seatIds.join(', ')}</p><p>Reference: {b.id}</p><button onClick={()=>void cancel(b.id)} className="mt-2 underline">Cancel booking</button></li>)}</ul>}<button className="mt-3 border border-ink-600 px-3 py-2 text-sm" onClick={()=>setPanel(null)}>Close</button></>}
    </div></div>}
  </>;
}
