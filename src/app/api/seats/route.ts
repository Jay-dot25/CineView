import { NextRequest, NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { getDatabase, ensureShowtime } from '@/server/db';
import { COOKIE, getSession, AuthError } from '@/server/auth';
import { checkOrigin, rateLimit, readJsonLimited } from '@/server/auth/http';
import { logEvent } from '@/server/logger';
import { BookingError, createBookingService } from '@/server/booking/service';
import { SandboxPaymentError, SandboxPaymentProvider } from '@/server/booking/payment';

export const dynamic = 'force-dynamic';
const mutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('lock'), showtime: z.string().min(1).max(200).optional(), showtimeId: z.string().min(1).max(200).optional(), ids: z.array(z.string().min(1).max(100)).min(1).max(8) }).strict(),
  z.object({ action: z.literal('unlock'), showtime: z.string().min(1).max(200).optional(), showtimeId: z.string().min(1).max(200).optional(), ids: z.array(z.string().min(1).max(100)).min(1).max(8), holdIds: z.array(z.string().uuid()).min(1).max(8) }).strict(),
  z.object({ action: z.literal('book'), showtime: z.string().min(1).max(200).optional(), showtimeId: z.string().min(1).max(200).optional(), ids: z.array(z.string().min(1).max(100)).min(1).max(8), payment: z.enum(['approved','declined']) }).strict(),
  z.object({ action: z.literal('cancel'), bookingId: z.string().uuid(), showtime: z.string().min(1).max(200).optional(), showtimeId: z.string().min(1).max(200).optional() }).strict(),
]);
function failure(error: unknown) {
  if (error instanceof BookingError || error instanceof AuthError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof ZodError || error instanceof SyntaxError) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  if (error instanceof SandboxPaymentError) return NextResponse.json({ error: error.message }, { status: 402 });
  logEvent('error','api.seats_failed');
  return NextResponse.json({ error: 'Seat service unavailable' }, { status: 500 });
}
export async function GET(request: NextRequest) {
  try {
    rateLimit(request,'seats-read',180);
    const showtime = request.nextUrl.searchParams.get('showtimeId') ?? request.nextUrl.searchParams.get('showtime') ?? 'imax-flagship';
    z.string().min(1).max(200).parse(showtime);
    const { db } = await getDatabase();
    const user = await getSession(db, request.cookies.get(COOKIE)?.value);
    const service = createBookingService(db);
    if (request.nextUrl.searchParams.get('reservations') === '1') {
      if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      return NextResponse.json(await service.getUserActiveReservations(user.id), { headers: { 'Cache-Control': 'no-store' } });
    }
    if (!showtime || !await ensureShowtime(db, showtime)) return NextResponse.json({ error: 'Unknown showtime' }, { status: 404 });
    return NextResponse.json(await service.getSeatSnapshot(showtime, user?.id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    checkOrigin(request); rateLimit(request, 'seats', 60);
    const { db } = await getDatabase();
    const user = await getSession(db, request.cookies.get(COOKIE)?.value);
    if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    const input = mutation.parse(await readJsonLimited(request));
    rateLimit(request, `seats-user:${user.id}`, 60);
    if (input.action === 'cancel') { if (input.showtime && input.showtimeId && input.showtime !== input.showtimeId) return NextResponse.json({error:'Conflicting showtime identifiers'}, {status:400}); await createBookingService(db).cancelBooking(user.id, input.bookingId, input.showtimeId ?? input.showtime); return NextResponse.json({ ok: true }); }
    if (input.showtime && input.showtimeId && input.showtime !== input.showtimeId) return NextResponse.json({error:'Conflicting showtime identifiers'}, {status:400});
    const showtimeId = input.showtimeId ?? input.showtime ?? 'imax-flagship';
    if (!await ensureShowtime(db, showtimeId)) return NextResponse.json({ error: 'Unknown showtime' }, { status: 404 });
    const service = createBookingService(db, undefined, new SandboxPaymentProvider(input.action === 'book' && input.payment === 'declined'));
    let bookingId: string | undefined;
    if (input.action === 'lock') await service.lockSeats(user.id, showtimeId, input.ids);
    else if (input.action === 'unlock') await service.unlockSeats(user.id, showtimeId, input.ids, input.holdIds);
    else bookingId = (await service.confirmBooking(user.id, showtimeId, input.ids, request.headers.get('Idempotency-Key') ?? '')).bookingId;
    return NextResponse.json({ ...(await service.getSeatSnapshot(showtimeId, user.id)), bookingId }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return failure(error); }
}
