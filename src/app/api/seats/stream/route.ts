import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, ensureShowtime } from '@/server/db';
import { COOKIE, getSession } from '@/server/auth';
import { createBookingService } from '@/server/booking/service';
import { rateLimit, authError } from '@/server/auth/http';
import { seatHub } from '@/server/realtime/hub';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try { rateLimit(request,'seat-stream',30); } catch(error) { return authError(error); }
  const showtimeId = request.nextUrl.searchParams.get('showtimeId') ?? request.nextUrl.searchParams.get('showtime') ?? 'imax-flagship';
  if (!z.string().min(1).max(200).safeParse(showtimeId).success) return NextResponse.json({ error: 'Invalid showtime' }, { status: 400 });
  const { db } = await getDatabase();
  const service = createBookingService(db);
  try { if (!await ensureShowtime(db, showtimeId)) throw new Error('Unknown showtime'); await service.getSeatSnapshot(showtimeId); }
  catch { return NextResponse.json({ error: 'Unknown showtime' }, { status: 404 }); }
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let closed = false, pending = false, dirty = false;
      let previous: Record<string, string> | null = null;
      const push = async () => {
        if (closed) return;
        if (pending) { dirty = true; return; }
        pending = true;
        try {
          do {
            dirty = false;
            const user = await getSession(db, request.cookies.get(COOKIE)?.value);
            const snapshot = await service.getSeatSnapshot(showtimeId, user?.id);
            const event = previous ? 'update' : 'snapshot';
            const changed = previous ? Object.fromEntries(Object.entries(snapshot.seats).filter(([id,status]) => previous![id] !== status)) : snapshot.seats;
            previous = snapshot.seats;
            if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify({ ...snapshot, seats: changed })}\n\n`));
          } while (dirty && !closed);
        } catch { if (!closed) { cleanup(); controller.close(); } }
        finally { pending = false; }
      };
      const unsubscribe = seatHub.subscribe(showtimeId, () => { void push(); });
      // Snapshot on heartbeat also makes expired holds visible without mutations.
      const timer = setInterval(() => { if (!closed) { controller.enqueue(encoder.encode(': heartbeat\n\n')); void push(); } }, 15000);
      cleanup = () => { if (closed) return; closed = true; clearInterval(timer); unsubscribe(); request.signal.removeEventListener('abort', cleanup); };
      request.signal.addEventListener('abort', cleanup, { once: true });
      void push();
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform', Vary: 'Cookie', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' } });
}
