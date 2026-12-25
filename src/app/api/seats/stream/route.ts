import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, ensureShowtime } from '@/server/db';
import { COOKIE, getSession } from '@/server/auth';
import { createBookingService } from '@/server/booking/service';
import { rateLimit, authError } from '@/server/auth/http';
import { logEvent } from '@/server/logger';
import { seatHub } from '@/server/realtime/hub';
import { ensureInventoryConsumer } from '@/server/realtime/consumerRuntime';
import { eventCursor, parseEventCursor, readReplayBatch } from '@/server/realtime/replay';
import { enqueueSseBytes, SSE_QUEUE_BYTES } from '@/server/realtime/sseBuffer';
import { serializeAsync } from '@/server/realtime/serializeAsync';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const lifecycle = globalThis as typeof globalThis & { cineviewShutdownState?: {stopping: boolean; streams: Set<() => void>; disconnect: (id:string) => boolean} };

type StreamMetrics = { connections:number; readers:number; reads:number; empty:number; failures:number; events:number; overflows:number; maxQueuedBytes:number };
const globalMetrics = globalThis as typeof globalThis & { cineviewSseMetrics?:StreamMetrics; cineviewSseMetricsTimer?:ReturnType<typeof setInterval> };
const metrics = globalMetrics.cineviewSseMetrics ??= {connections:0,readers:0,reads:0,empty:0,failures:0,events:0,overflows:0,maxQueuedBytes:0};
function ensureMetricsTimer() {
  if (globalMetrics.cineviewSseMetricsTimer) return;
  const timer=setInterval(()=>{
    if(!metrics.connections && !metrics.reads && !metrics.failures && !metrics.overflows) return;
    logEvent('info','sse.metrics',{activeConnections:metrics.connections,activeReaders:metrics.readers,replayReads:metrics.reads,emptyPolls:metrics.empty,readFailures:metrics.failures,replayedEvents:metrics.events,queueOverflows:metrics.overflows,maxQueuedBytes:metrics.maxQueuedBytes});
    metrics.reads=0;metrics.empty=0;metrics.failures=0;metrics.events=0;metrics.overflows=0;metrics.maxQueuedBytes=0;
  },30000);
  timer.unref(); globalMetrics.cineviewSseMetricsTimer=timer;
}
export async function GET(request: NextRequest) {
  if (lifecycle.cineviewShutdownState?.stopping) return NextResponse.json({error:'Server shutting down'}, {status:503,headers:{'Retry-After':'2'}});
  try { rateLimit(request,'seat-stream',30); } catch(error) { return authError(error); }
  const showtimeId = request.nextUrl.searchParams.get('showtimeId') ?? request.nextUrl.searchParams.get('showtime') ?? 'imax-flagship';
  if (!z.string().min(1).max(200).safeParse(showtimeId).success) return NextResponse.json({ error: 'Invalid showtime' }, { status: 400 });
  let db: Awaited<ReturnType<typeof getDatabase>>['db'];
  try { ({ db } = await getDatabase()); }
  catch { logEvent('error','sse.database_unavailable'); return NextResponse.json({ error: 'Inventory stream unavailable' }, { status: 503, headers: { 'Retry-After': '2' } }); }
  const service = createBookingService(db);
  try {
    if (!await ensureShowtime(db, showtimeId)) return NextResponse.json({ error: 'Unknown showtime' }, { status: 404 });
    await service.getSeatSnapshot(showtimeId);
  } catch { logEvent('error','sse.database_unavailable'); return NextResponse.json({ error: 'Inventory stream unavailable' }, { status: 503, headers: { 'Retry-After': '2' } }); }
  try { await ensureInventoryConsumer(); }
  catch { return NextResponse.json({ error: 'Inventory stream unavailable' }, { status: 503 }); }
  const rawCursor = request.headers.get('last-event-id') ?? request.nextUrl.searchParams.get('cursor');
  const parsedCursor = rawCursor === null ? null : parseEventCursor(rawCursor, showtimeId);
  if (rawCursor !== null) logEvent('info','sse.reconnect',{validCursor:parsedCursor !== null});
  if (rawCursor !== null && parsedCursor === null) logEvent('warn','sse.invalid_cursor');
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false, busy = false, dirty = false, ready = false;
      let cursor = parsedCursor ?? '0', requireAnchor = parsedCursor !== null;
      let pollTimer: ReturnType<typeof setInterval>, heartbeatTimer: ReturnType<typeof setInterval>;
      metrics.connections++; ensureMetricsTimer();
      logEvent('info','sse.connected',{activeConnections:metrics.connections});
      const close = (reason: string) => {
        if (closed) return;
        cleanup();
        try { controller.close(); } catch { /* already cancelled */ }
        if (reason === 'slow_client') {
          logEvent('warn','sse.slow_client');
          const id=request.headers.get('x-cineview-internal-stream');
          if (id && lifecycle.cineviewShutdownState?.disconnect(id)) logEvent('info','sse.transport_terminated');
        }
      };
      const enqueue = (data: string) => {
        if (closed) return false;
        // Bound the Web Streams queue by bytes, not by number of frames.
        // The transport and one in-progress serialization are separate buffers.
        if (data.length > SSE_QUEUE_BYTES) { metrics.overflows++; logEvent('warn','sse.queue_overflow',{limitBytes:SSE_QUEUE_BYTES}); close('slow_client'); return false; }
        const bytes=encoder.encode(data), result=enqueueSseBytes(controller,bytes);
        metrics.maxQueuedBytes=Math.max(metrics.maxQueuedBytes,result.queuedBytes);
        if (!result.accepted) { metrics.overflows++; logEvent('warn','sse.queue_overflow',{queuedBytes:result.queuedBytes,frameBytes:bytes.byteLength,limitBytes:SSE_QUEUE_BYTES}); close('slow_client'); return false; }
        return true;
      };
      // Keep this stream's snapshot reads ordered; other streams remain independent.
      const snapshot = serializeAsync(async () => {
        if (closed) throw new Error('Stream closed');
        const user = await getSession(db, request.cookies.get(COOKIE)?.value);
        // A peer can disconnect while session validation is awaiting the database.
        // Do not initiate the much larger snapshot transaction after cleanup.
        if (closed) throw new Error('Stream closed');
        return service.getSeatSnapshot(showtimeId, user?.id);
      });
      const sendSnapshot = (event: 'snapshot' | 'update', value: Awaited<ReturnType<typeof snapshot>>, id?: string) =>
        enqueue(`${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
      const pump = async () => {
        if (closed || !ready) return;
        if (busy) { dirty = true; return; }
        busy = true;
        try {
          do {
            dirty = false;
            const started = Date.now();
            metrics.readers++; metrics.reads++;
            let result: Awaited<ReturnType<typeof readReplayBatch>>;
            try { result = await readReplayBatch(db, showtimeId, cursor, 100, requireAnchor); }
            catch(error) { metrics.failures++; throw error; }
            finally { metrics.readers--; }
            if (!result.revisions.length && !result.gap) metrics.empty++;
            metrics.events += result.revisions.length;
            if (closed) break;
            if (result.gap) {
              logEvent('warn','sse.replay_gap');
              const fresh = await snapshot();
              if (!sendSnapshot('snapshot', fresh, eventCursor(showtimeId, fresh.revision))) break;
              cursor = fresh.revision; requireAnchor = false;
              logEvent('info','sse.snapshot_fallback');
              dirty = true;
              continue;
            }
            if (result.revisions.length) {
              let frames = '';
              for (const revision of result.revisions) frames += `id: ${eventCursor(showtimeId, revision)}\nevent: inventory\ndata: ${JSON.stringify({showtimeId,revision})}\n\n`;
              // Existing clients listen for update; provide an authorized full snapshot.
              // It has no id so it cannot skip an undelivered replay event.
              const fresh = await snapshot();
              frames += `event: update\ndata: ${JSON.stringify(fresh)}\n\n`;
              if (!enqueue(frames)) break;
              cursor = result.revisions[result.revisions.length - 1]; requireAnchor = true;
              logEvent('info','sse.replay_batch',{count:result.revisions.length,latencyMs:Date.now()-started});
              if (result.revisions.length === 100 || BigInt(cursor) < BigInt(result.head)) dirty = true;
            }
          } while (dirty && !closed);
        } catch { if (!closed) { logEvent('error','sse.replay_failed'); close('error'); } }
        finally { busy = false; }
      };
      const wake = () => { if (busy) dirty = true; else void pump(); };
      const unsubscribe = seatHub.subscribe(showtimeId, wake);
      pollTimer = setInterval(wake,1000);
      // Heartbeats also refresh expiry, which can change without a revision.
      let expirySnapshotPending = false;
      heartbeatTimer = setInterval(() => { if (!closed && enqueue(': heartbeat\n\n') && !expirySnapshotPending) void sendExpirySnapshot(); },15000);
      const sendExpirySnapshot = async () => {
        expirySnapshotPending = true;
        try { const fresh = await snapshot(); if (!closed) sendSnapshot('update',fresh); }
        catch { if (!closed) { logEvent('error','sse.snapshot_failed'); close('error'); } }
        finally { expirySnapshotPending = false; }
      };
      const shutdownStream = () => close('shutdown');
      lifecycle.cineviewShutdownState?.streams.add(shutdownStream);
      cleanup = () => {
        if (closed) return; closed = true; clearInterval(pollTimer); clearInterval(heartbeatTimer); unsubscribe();
        request.signal.removeEventListener('abort', cleanup);
        lifecycle.cineviewShutdownState?.streams.delete(shutdownStream);
        metrics.connections = Math.max(0,metrics.connections-1);
        logEvent('info','sse.disconnected',{activeConnections:metrics.connections});
      };
      request.signal.addEventListener('abort', cleanup, { once: true });
      if (request.signal.aborted || lifecycle.cineviewShutdownState?.stopping) { close('shutdown'); return; }
      void (async () => {
        try {
          const initial = await snapshot();
          if (closed) return;
          if (parsedCursor === null) {
            cursor = initial.revision;
            if (!sendSnapshot('snapshot',initial,eventCursor(showtimeId,cursor))) return;
            if (rawCursor !== null) logEvent('info','sse.snapshot_fallback');
          } else if (!sendSnapshot('snapshot',initial)) return;
          ready = true;
          // Subscription was installed first, but the durable query closes the
          // snapshot-to-stream gap even if every hub wake-up was missed.
          void pump();
        } catch { if (!closed) { logEvent('error','sse.snapshot_failed'); close('error'); } }
      })();
    },
    cancel() { cleanup(); },
  }, { highWaterMark: SSE_QUEUE_BYTES, size: chunk => chunk.byteLength });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform', Vary: 'Cookie', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' } });
}
