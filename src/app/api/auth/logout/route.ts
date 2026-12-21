import { NextRequest, NextResponse } from 'next/server';
import { getDatabase } from '@/server/db';
import { logout, COOKIE, cookieOptions } from '@/server/auth';
import { authError, checkOrigin, rateLimit } from '@/server/auth/http';
export async function POST(request: NextRequest) {
  try { checkOrigin(request); rateLimit(request, 'logout'); const { db } = await getDatabase(); await logout(db, request.cookies.get(COOKIE)?.value); const res = NextResponse.json({ ok: true }); res.cookies.set(COOKIE, '', { ...cookieOptions, maxAge: 0 }); return res; }
  catch (error) { return authError(error); }
}
