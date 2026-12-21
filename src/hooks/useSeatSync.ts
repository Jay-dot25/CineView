'use client';
import { useEffect } from 'react';
import { useBookingStore } from '@/store/useBookingStore';
import { useAuthStore } from '@/store/useAuthStore';
import { isSnapshot } from '@/lib/seatApi';

export const seatStreamUrl = (showtimeId:string) => `/api/seats/stream?showtimeId=${encodeURIComponent(showtimeId)}`;

/** EventSource retries with bounded exponential backoff; each reconnect receives a fresh snapshot. */
export function useSeatSync() {
  const showtimeId=useBookingStore(s=>s.showtimeId);
  const userId=useAuthStore(s=>s.user?.id);
  useEffect(()=>{
    if(!showtimeId) return;
    let closed=false, timer: ReturnType<typeof setTimeout> | undefined, source:EventSource | undefined, attempts=0;
    const connect=()=>{
      if(closed) return;
      useBookingStore.getState().setSyncStatus(attempts ? 'reconnecting' : 'connecting');
      source=new EventSource(seatStreamUrl(showtimeId));
      source.onopen=()=>{attempts=0; useBookingStore.getState().setSyncStatus('connected');};
      const apply=(event:MessageEvent)=>{try{const data:unknown=JSON.parse(event.data); if(isSnapshot(data,showtimeId)) useBookingStore.getState().applySnapshot(data);}catch{/* Ignore malformed events; reconnect snapshot remains authoritative. */}};
      source.addEventListener('snapshot',apply);
      source.addEventListener('update',apply);
      source.onerror=()=>{source?.close(); if(!closed){useBookingStore.getState().setSyncStatus('reconnecting'); timer=setTimeout(connect,Math.min(30000,1000*2**Math.min(attempts++,5)));}};
    };
    connect();
    return ()=>{closed=true; source?.close(); if(timer) clearTimeout(timer);};
  },[showtimeId,userId]);
}
