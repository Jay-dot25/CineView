'use client';
import { useEffect } from 'react';
import { useBookingStore } from '@/store/useBookingStore';
import { useAuthStore } from '@/store/useAuthStore';
import { fetchSnapshot, isSnapshot } from '@/lib/seatApi';
import { reconnectDelay } from '@/lib/reconnect';
import { reconciliationTrace as trace } from '@/lib/reconciliationTrace';

export const seatStreamUrl = (showtimeId:string) => `/api/seats/stream?showtimeId=${encodeURIComponent(showtimeId)}`;

/** Reconnect with the last observed cursor; every connection starts with an authorized snapshot. */
export function useSeatSync() {
  const showtimeId=useBookingStore(s=>s.showtimeId);
  const userId=useAuthStore(s=>s.user?.id);
  const generation=useAuthStore(s=>s.generation);
  useEffect(()=>{
    if(!showtimeId) return;
    trace('stream.effect_start',{showtimeId,generation});
    let closed=false, timer: ReturnType<typeof setTimeout> | undefined, source:EventSource | undefined, attempts=0;
    let cursor='', cursorRevision: bigint | undefined, refreshing=false, refreshAgain=false, refreshTimer: ReturnType<typeof setTimeout> | undefined, lastRefresh=0;
    const acceptCursor=(id:string, reset=false)=>{const revision=id.slice(id.lastIndexOf('.')+1);if(!/^(0|[1-9][0-9]{0,18})$/.test(revision))return false;const next=BigInt(revision);if(!reset && cursorRevision!==undefined && next<=cursorRevision)return false;cursor=id;cursorRevision=next;return true;};
    const refresh=()=>{
      trace('refresh.request',{showtimeId,closed,refreshing,waiting:!!refreshTimer});
      if(closed) return;
      refreshAgain=true;
      if(refreshing || refreshTimer) return;
      // Replay can contain thousands of invalidations. Coalesce them rather
      // than exhausting the read rate limit before the final snapshot arrives.
      const delay=Math.max(0,1000-(performance.now()-lastRefresh));
      trace('refresh.scheduled',{showtimeId,delay});
      refreshTimer=setTimeout(()=>{
        trace('refresh.timer',{showtimeId,closed});refreshTimer=undefined;if(closed)return;
        refreshing=true;refreshAgain=false;lastRefresh=performance.now();
        void fetchSnapshot(showtimeId).then(fresh=>{
          trace('refresh.result',{showtimeId,closed,revision:fresh?.revision,hasSnapshot:!!fresh});
          if(!closed && fresh)useBookingStore.getState().applySnapshot(fresh);
          else if(!closed)refreshAgain=true;
        }).finally(()=>{refreshing=false;if(refreshAgain&&!closed)refresh();});
      },delay);
    };
    const connect=()=>{
      if(closed) return;
      useBookingStore.getState().setSyncStatus(attempts ? 'reconnecting' : 'connecting');
      const connection=new EventSource(seatStreamUrl(showtimeId)+(cursor?`&cursor=${encodeURIComponent(cursor)}`:''));
      source=connection;
      const apply=(event:MessageEvent)=>{try{const data:unknown=JSON.parse(event.data); if(!closed && source===connection && isSnapshot(data,showtimeId)) {void refresh();if(event.type==='snapshot'){attempts=0;useBookingStore.getState().setSyncStatus('connected');if(event.lastEventId)acceptCursor(event.lastEventId,true);}}}catch{/* Reconnect will obtain an authoritative snapshot. */}};
      source.addEventListener('snapshot',apply);
      source.addEventListener('update',apply);
      source.addEventListener('inventory',(event:MessageEvent)=>{
        if(closed || source!==connection){trace('event.inactive',{showtimeId,closed});return;}
        try {
          const data=JSON.parse(event.data) as {showtimeId?:unknown;revision?:unknown};
          if(data.showtimeId!==showtimeId || typeof data.revision!=='string' || !/^(0|[1-9][0-9]{0,18})$/.test(data.revision)){trace('event.invalid',{showtimeId});return;}
          trace('event.inventory',{showtimeId,revision:data.revision,generation});
          if(event.lastEventId && event.lastEventId.slice(event.lastEventId.lastIndexOf('.')+1)!==data.revision){console.warn('Invalid inventory cursor; refreshing snapshot');void refresh();return;}
          if(event.lastEventId && !acceptCursor(event.lastEventId)){trace('event.cursor_duplicate',{showtimeId,revision:data.revision});return;}
          const versions=useBookingStore.getState().snapshotVersions;
          const current=Object.prototype.hasOwnProperty.call(versions,showtimeId)?versions[showtimeId]?.revision:undefined;
          trace('event.compare',{showtimeId,revision:data.revision,current});
          if(!current || BigInt(data.revision)>BigInt(current)) {
            if(current && BigInt(data.revision)>BigInt(current)+1n) console.warn('Inventory revision gap; refreshing snapshot');
            void refresh();
          }
        } catch { /* malformed events cannot advance application state */ }
      });
      source.onerror=()=>{trace('stream.error',{showtimeId,closed});if(closed || source!==connection)return;connection.close();useBookingStore.getState().setSyncStatus('reconnecting');timer=setTimeout(connect,reconnectDelay(attempts++));};
    };
    const visible=()=>{if(document.visibilityState==='visible')void refresh();};
    document.addEventListener('visibilitychange',visible);
    connect();
    return ()=>{trace('stream.effect_close',{showtimeId,generation});closed=true; source?.close(); if(timer) clearTimeout(timer); if(refreshTimer) clearTimeout(refreshTimer); document.removeEventListener('visibilitychange',visible);};
  },[showtimeId,userId,generation]);
}
