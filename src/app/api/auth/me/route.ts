import { NextRequest, NextResponse } from 'next/server';
import { getDatabase } from '@/server/db';
import { getSession, COOKIE } from '@/server/auth';
import { authError, rateLimit } from '@/server/auth/http';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try { rateLimit(request,'auth-me',120); const { db } = await getDatabase(); const user = await getSession(db, request.cookies.get(COOKIE)?.value); return NextResponse.json({ user }, { status: user ? 200 : 401, headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return authError(error); }
}
