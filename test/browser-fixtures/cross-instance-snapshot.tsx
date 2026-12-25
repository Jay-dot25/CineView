/** Browser-only adversarial fixture: imports the actual store and SSE hook. */
import React, {useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {AUDITORIUM_PRESETS} from '@/engine/auditorium/presets';
import {screeningFromSpec} from '@/engine/auditorium/screening';
import {useBookingStore} from '@/store/useBookingStore';
import {useAuthStore} from '@/store/useAuthStore';
import {fetchSnapshot,isSnapshot,orderSnapshot} from '@/lib/seatApi';
import {useSeatSync} from '@/hooks/useSeatSync';

const showtime='curved-dolby';
const state=()=>{const s=useBookingStore.getState();return {revision:s.snapshotVersions[showtime]?.revision??null,seats:Object.fromEntries((s.screening?.seats??[]).map(x=>[x.id,x.status])),status:s.syncStatus};};
const w=window as unknown as Window & {fixture:{state:typeof state;startDelayed:()=>Promise<{revision:string|undefined}>}};
w.fixture={state,async startDelayed(){
  // This adversarial request intentionally bypasses the production serialized
  // read lane. On arrival it goes through the real snapshot validator/orderer
  // and the same Zustand applySnapshot function as the production hook.
  const response=await fetch(`/api/seats?showtime=${showtime}&test-delayed=1`,{cache:'no-store'});if(!response.ok)throw Error('delayed read failed');const body:unknown=await response.json();if(!isSnapshot(body,showtime))throw Error('invalid snapshot');useBookingStore.getState().applySnapshot(orderSnapshot(body));return {revision:body.revision};
}};
function Fixture(){
  useSeatSync();const rev=useBookingStore(s=>s.snapshotVersions[showtime]?.revision??'');const status=useBookingStore(s=>s.syncStatus);const seats=useBookingStore(s=>s.screening?.seats);
  useEffect(()=>{void useAuthStore.getState().refresh();},[]);
  return <main><output data-testid="revision">{rev}</output><output data-testid="sync">{status}</output><output data-testid="inventory">{JSON.stringify(Object.fromEntries((seats??[]).map(s=>[s.id,s.status])))}</output></main>;
}
useBookingStore.getState().loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS[showtime]));
createRoot(document.getElementById('root')!).render(<Fixture/>);
void fetchSnapshot(showtime).then(snapshot=>{if(snapshot)useBookingStore.getState().applySnapshot(snapshot);});
