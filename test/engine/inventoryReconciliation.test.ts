import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { fetchSnapshot, postSeats, orderSnapshot, SeatApiError } from '@/lib/seatApi';
import { useBookingStore } from '@/store/useBookingStore';

const showtimeId='curved-dolby', seat='A-1';
const snapshot=(revision:string,status:'available'|'locked'|'booked',own:boolean,clock:number)=>({showtimeId,revision,serverTime:clock,snapshotTime:String(clock*1000),seats:{[seat]:status},ownLocks:own?[{seatId:seat,holdId:'11111111-1111-4111-8111-111111111111',expiresAt:9000}]:[]});
const current=()=>({status:useBookingStore.getState().screening?.seats.find(s=>s.id===seat)?.status,own:useBookingStore.getState().ownLockedSeatIds});
describe('inventory authoritative read ordering',()=>{
 beforeEach(()=>{useBookingStore.setState({snapshotVersions:{},showtimeId:null,screening:null,selectedSeatIds:[]});useBookingStore.getState().loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS[showtimeId]));});
 afterEach(()=>vi.unstubAllGlobals());
 it('accepts a later serial response after clock rollback and forward, including ownership',()=>{
  const apply=useBookingStore.getState().applySnapshot;
  const delayed=orderSnapshot(snapshot('8','locked',true,3000));
  apply(orderSnapshot(snapshot('8','available',false,6000)));apply(delayed);
  expect(current()).toEqual({status:'available',own:[]});
  apply(orderSnapshot(snapshot('8','locked',true,4000)));
  expect(current()).toEqual({status:'locked',own:[seat]});
  apply(orderSnapshot(snapshot('8','available',false,10000)));
  expect(current()).toEqual({status:'available',own:[]});
 });
 it('gives BIGINT revision priority over sequence, preserving status and ownership',()=>{
  const apply=useBookingStore.getState().applySnapshot;
  const earlierOrderHigherRevision=orderSnapshot(snapshot('9007199254740994','locked',true,3000));
  apply(orderSnapshot(snapshot('9007199254740993','available',false,9000)));
  apply(earlierOrderHigherRevision);
  expect(current()).toEqual({status:'locked',own:[seat]});
  apply(orderSnapshot(snapshot('9007199254740993','booked',false,12000)));
  expect(current()).toEqual({status:'locked',own:[seat]});
 });
 it('reconciles a delayed mutation response after a newer read',async()=>{
  let resolvePost!: (value:{ok:boolean;json:()=>Promise<unknown>})=>void;
  const response=(value:unknown)=>({ok:true,json:async()=>value});
  vi.stubGlobal('fetch',vi.fn((_url:string,opts?:RequestInit)=>{
   if(opts?.method==='POST')return new Promise(resolve=>{resolvePost=resolve;});
   return Promise.resolve(response(snapshot('10','locked',true,4000)));
  }));
  const mutation=postSeats('lock',showtimeId,[seat]);
  const authoritative=await fetchSnapshot(showtimeId);expect(authoritative).not.toBeNull();
  useBookingStore.getState().applySnapshot(authoritative!);
  expect(current()).toEqual({status:'locked',own:[seat]});
  resolvePost(response(snapshot('9','locked',true,9000)));
  const refreshed=await mutation;useBookingStore.getState().applySnapshot(refreshed);
  expect(current()).toEqual({status:'locked',own:[seat]});
  expect(useBookingStore.getState().snapshotVersions[showtimeId].revision).toBe('10');
 });
 it('marks a failed post-mutation refresh uncertain and accepts a later recovery read',async()=>{
  let reads=0;
  const response=(value:unknown)=>({ok:true,json:async()=>value});
  vi.stubGlobal('fetch',vi.fn((_url:string,opts?:RequestInit)=>{
   if(opts?.method==='POST')return Promise.resolve(response(snapshot('2','locked',true,4000)));
   return ++reads===1?Promise.reject(new Error('offline')):Promise.resolve(response(snapshot('3','booked',false,5000)));
  }));
  const outcome=await postSeats('lock',showtimeId,[seat]).catch(error=>error);
  expect(outcome).toBeInstanceOf(SeatApiError);expect(outcome.uncertain).toBe(true);
  expect(outcome.message).not.toMatch(/Booking completed/);
  const recovered=await fetchSnapshot(showtimeId);expect(recovered).not.toBeNull();
  useBookingStore.getState().applySnapshot(recovered!);
  expect(useBookingStore.getState().snapshotVersions[showtimeId].revision).toBe('3');
  expect(current()).toEqual({status:'booked',own:[]});
 });
 it.each([
  ['lock','available','locked',true],
  ['unlock','locked','available',false],
  ['book','locked','booked',false],
 ] as const)('serializes old GET and fresh read after %s',async(action,oldStatus,newStatus,owns)=>{
  const gets:((r:{ok:boolean;json:()=>Promise<unknown>})=>void)[]=[];
  const response=(v:unknown)=>({ok:true,json:async()=>v});
  vi.stubGlobal('fetch',vi.fn((_url:string,opts?:RequestInit)=>{
   if(opts?.method==='POST')return Promise.resolve(response({...snapshot('2',newStatus,owns,4000),...(action==='book'?{bookingId:'booking-id'}:{})}));
   return new Promise(resolve=>gets.push(resolve));
  }));
  const old=fetchSnapshot(showtimeId);
  await vi.waitFor(()=>expect(gets).toHaveLength(1));
  const mutation=postSeats(action,showtimeId,[seat],'idempotency-key','approved',['11111111-1111-4111-8111-111111111111']);
  await vi.waitFor(()=>expect(vi.mocked(fetch).mock.calls.some(([,options])=>options?.method==='POST')).toBe(true));
  // Let POST resolve and enqueue its read before releasing the previous GET.
  await vi.waitFor(()=>expect(vi.mocked(fetch).mock.calls.length).toBe(2));
  await Promise.resolve();await Promise.resolve();
  gets[0](response(snapshot('1',oldStatus,oldStatus==='locked',6000)));
  const oldResult=await old;if(oldResult)useBookingStore.getState().applySnapshot(oldResult);
  await vi.waitFor(()=>expect(gets).toHaveLength(2));
  gets[1](response(snapshot('2',newStatus,owns,4000)));
  const fresh=await mutation;useBookingStore.getState().applySnapshot(fresh);
  if(oldResult)useBookingStore.getState().applySnapshot(oldResult);
  expect(current()).toEqual({status:newStatus,own:owns?[seat]:[]});
 });
});
