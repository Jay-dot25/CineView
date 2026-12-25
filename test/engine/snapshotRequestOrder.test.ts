import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSnapshot } from '@/lib/seatApi';

describe('snapshot request ordering',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('ignores an earlier GET that finishes after a later request for the same showtime',async()=>{
  const callbacks: ((value:{ok:boolean;json:()=>Promise<unknown>})=>void)[]=[];
  vi.stubGlobal('fetch',vi.fn(()=>new Promise(resolve=>{callbacks.push(resolve);})));
  const older=fetchSnapshot('show-a'),newer=fetchSnapshot('show-a'),independent=fetchSnapshot('show-b');
  const response=(showtimeId:string,revision:string)=>({ok:true,json:async()=>({showtimeId,revision,serverTime:1,seats:{A:'available'},ownLocks:[]})});
  // Different showtimes proceed independently; same-showtime requests are serialized.
  await vi.waitFor(()=>expect(callbacks).toHaveLength(2));
  callbacks[1](response('show-b','1')); expect((await independent)?.revision).toBe('1');
  callbacks[0](response('show-a','1')); expect(await older).toBeNull();
  await vi.waitFor(()=>expect(callbacks).toHaveLength(3));
  callbacks[2](response('show-a','2')); expect((await newer)?.revision).toBe('2');
 });
});
