import { NextRequest, NextResponse } from 'next/server';
import { getDatabase } from '@/server/db';
import { login, credentialsSchema, COOKIE, cookieOptions } from '@/server/auth';
import { authError, checkOrigin, rateLimit, readJsonLimited } from '@/server/auth/http';
export async function POST(request: NextRequest) {
  try { checkOrigin(request); rateLimit(request, 'login', 10); const input = credentialsSchema.parse(await readJsonLimited(request)); const { db } = await getDatabase(); const result = await login(db, input.email, input.password); const res = NextResponse.json({ user: result.user }); res.cookies.set(COOKIE, result.cookie, cookieOptions); return res; }
  catch (error) { return authError(error); }
}
