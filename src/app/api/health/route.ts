import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDatabase } from '@/server/db';
import { rateLimit, authError } from '@/server/auth/http';
import { logEvent } from '@/server/logger';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request:NextRequest){try{rateLimit(request,'health',240);}catch(error){return authError(error);}const timestamp=new Date().toISOString();try{const {db}=await getDatabase();await db.execute(sql`SELECT 1`);return NextResponse.json({status:'ok',db:'up',timestamp},{headers:{'Cache-Control':'no-store'}});}catch{logEvent('error','health.database_unavailable');return NextResponse.json({status:'unavailable',db:'down',timestamp},{status:503,headers:{'Cache-Control':'no-store'}});}}
