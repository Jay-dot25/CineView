// @vitest-environment jsdom
// Client fault-injection: mocked fetch/EventSource with the real hook, serialized
// snapshot lane and store. Cross-instance PostgreSQL evidence is tested separately.
import {act,createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {useSeatSync} from '@/hooks/useSeatSync';
import {useBookingStore} from '@/store/useBookingStore';
import {useAuthStore} from '@/store/useAuthStore';
import {advanceAuthEpoch} from '@/lib/authEpoch';
import {AUDITORIUM_PRESETS} from '@/engine/auditorium/presets';
import {screeningFromSpec} from '@/engine/auditorium/screening';

const showtimeId='curved-dolby',seat='A-1';
const snap=(revision:string,status:'available'|'locked')=>({showtimeId,revision,serverTime:1,seats:{[seat]:status},ownLocks:[]});
const ok=(revision:string,status:'available'|'locked')=>({ok:true,status:200,json:async()=>snap(revision,status)});
const eventId=(rev:string)=>`v1.Y3VydmVkLWRvbGJ5.${rev}`;
class TestSource extends EventTarget {
 static all:TestSource[]=[]; closed=false;
 constructor(public url:string){super();TestSource.all.push(this);}
 close(){this.closed=true;}
 inventory(revision:string){this.dispatchEvent(new MessageEvent('inventory',{data:JSON.stringify({showtimeId,revision}),lastEventId:eventId(revision)}));}
}
const current=()=>({revision:useBookingStore.getState().snapshotVersions[showtimeId]?.revision,status:useBookingStore.getState().screening?.seats.find(s=>s.id===seat)?.status});
const waitRevision=async(revision:string,status:string)=>vi.waitFor(()=>expect(current()).toEqual({revision,status}),{timeout:5000,interval:15});
function View(){useSeatSync();return null;}
let root:Root,container:HTMLDivElement;
async function send(source:TestSource,revision:string){await act(async()=>{source.inventory(revision);});}
async function mount(){container=document.createElement('div');document.body.append(container);root=createRoot(container);await act(async()=>{root.render(createElement(View));});return TestSource.all.at(-1)!;}

describe('SSE reconciliation with controlled client faults',()=>{
 beforeEach(()=>{(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;TestSource.all=[];vi.stubGlobal('EventSource',TestSource);useBookingStore.setState({snapshotVersions:{},showtimeId:null,screening:null,selectedSeatIds:[]});useBookingStore.getState().loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS[showtimeId]));useBookingStore.getState().applySnapshot(snap('1','available'));});
 afterEach(async()=>{if(root)await act(async()=>root.unmount());container?.remove();vi.unstubAllGlobals();});
 it('waits for a delayed snapshot after a prompt event',async()=>{
  let resolve!:(value:ReturnType<typeof ok>)=>void;const fetch=vi.fn(()=>new Promise<ReturnType<typeof ok>>(r=>{resolve=r;}));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));expect(current()).toEqual({revision:'1',status:'available'});resolve(ok('2','locked'));await waitRevision('2','locked');
 });
 it('does not dispatch until a deliberately held refresh timer is allowed to run',async()=>{
  // Test-only scheduler fault injection: no assertion that production timers
  // or a real browser are guaranteed to fire by a particular wall time.
  const fetch=vi.fn().mockResolvedValue(ok('2','locked'));vi.stubGlobal('fetch',fetch);const source=await mount();const native=globalThis.setTimeout;let held:(()=>void)|undefined;
  vi.stubGlobal('setTimeout',((callback:TimerHandler,delay?:number,...args:unknown[])=>{if(!held&&typeof callback==='function'&&typeof delay==='number'&&delay<=1000){held=()=>callback(...args);return 123 as unknown as ReturnType<typeof setTimeout>;}return native(callback,delay,...args);}) as typeof setTimeout);
  await send(source,'2');expect(held).toBeDefined();expect(fetch).not.toHaveBeenCalled();vi.stubGlobal('setTimeout',native);held!();await waitRevision('2','locked');expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('retries an HTTP error without advancing inventory',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce({ok:false,status:503}).mockResolvedValueOnce(ok('2','locked'));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await waitRevision('2','locked');expect(fetch).toHaveBeenCalledTimes(2);
 });
 it('retries an aborted request',async()=>{
  const fetch=vi.fn().mockRejectedValueOnce(new DOMException('aborted','AbortError')).mockResolvedValueOnce(ok('2','locked'));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await waitRevision('2','locked');expect(fetch).toHaveBeenCalledTimes(2);
 });
 it('ignores duplicate SSE cursor without another GET',async()=>{
  const fetch=vi.fn().mockResolvedValue(ok('2','locked'));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await waitRevision('2','locked');await send(source,'2');await new Promise(resolve=>setTimeout(resolve,1150));expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('serializes a newer revision behind an in-flight older refresh',async()=>{
  let resolve!:(value:ReturnType<typeof ok>)=>void;const fetch=vi.fn().mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValueOnce(ok('3','locked'));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));await send(source,'3');expect(fetch).toHaveBeenCalledTimes(1);resolve(ok('2','available'));await waitRevision('3','locked');expect(fetch).toHaveBeenCalledTimes(2);
 });
 it('rejects a pending previous-account snapshot and refreshes on the new stream',async()=>{
  let resolve!:(value:ReturnType<typeof ok>)=>void;const fetch=vi.fn().mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValueOnce(ok('2','locked'));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));await act(async()=>{useAuthStore.setState({generation:advanceAuthEpoch()});});expect(source.closed).toBe(true);resolve(ok('2','available'));await vi.waitFor(()=>expect(TestSource.all.length).toBeGreaterThan(1));await send(TestSource.all.at(-1)!,'2');await waitRevision('2','locked');expect(fetch).toHaveBeenCalledTimes(2);
 });
 it('refreshes pending-allocation creation and release invalidations',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(ok('2','locked')).mockResolvedValueOnce(ok('3','available'));vi.stubGlobal('fetch',fetch);const source=await mount();await send(source,'2');await waitRevision('2','locked');await send(source,'3');await waitRevision('3','available');expect(fetch).toHaveBeenCalledTimes(2);
 });
});
