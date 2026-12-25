import { describe, expect, it } from 'vitest';
import { enqueueSseBytes } from '@/server/realtime/sseBuffer';

describe('SSE byte queue',()=>{
 it('bounds queued bytes and allows another client to drain independently',async()=>{
  let first!:ReadableStreamDefaultController<Uint8Array>,second!:ReadableStreamDefaultController<Uint8Array>;
  const strategy={highWaterMark:8,size:(chunk:Uint8Array)=>chunk.byteLength};
  const slow=new ReadableStream<Uint8Array>({start(c){first=c;}},strategy);
  const fast=new ReadableStream<Uint8Array>({start(c){second=c;}},strategy);
  expect(enqueueSseBytes(first,new Uint8Array(6),8)).toEqual({accepted:true,queuedBytes:6});
  expect(enqueueSseBytes(first,new Uint8Array(3),8)).toEqual({accepted:false,queuedBytes:6});
  expect(enqueueSseBytes(second,new Uint8Array(8),8)).toEqual({accepted:true,queuedBytes:8});
  const reader=fast.getReader();expect((await reader.read()).value?.byteLength).toBe(8);
  expect(enqueueSseBytes(second,new Uint8Array(1),8)).toEqual({accepted:true,queuedBytes:1});
  await reader.cancel();await slow.cancel();
 });
 it('rejects an individual oversized frame without queueing it',async()=>{
  let controller!:ReadableStreamDefaultController<Uint8Array>;
  const stream=new ReadableStream<Uint8Array>({start(c){controller=c;}},{highWaterMark:8,size:chunk=>chunk.byteLength});
  expect(enqueueSseBytes(controller,new Uint8Array(9),8)).toEqual({accepted:false,queuedBytes:0});
  expect(controller.desiredSize).toBe(8);await stream.cancel();
 });
});
