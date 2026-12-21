import { NextRequest, NextResponse } from 'next/server';
import { getDatabase } from '@/server/db';
import { register, credentialsSchema } from '@/server/auth';
import { authError, checkOrigin, rateLimit, readJsonLimited } from '@/server/auth/http';
export async function POST(request: NextRequest) {
  try { checkOrigin(request); rateLimit(request, 'register', 10); const input = credentialsSchema.parse(await readJsonLimited(request)); const { db } = await getDatabase(); const user = await register(db, input.email, input.password); return NextResponse.json({ user }, { status: 201 }); }
  catch (error) { return authError(error); }
}
