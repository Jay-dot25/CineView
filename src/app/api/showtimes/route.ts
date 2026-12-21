import { NextRequest, NextResponse } from 'next/server';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { getDatabase, ensureShowtime } from '@/server/db';
import { rateLimit, authError } from '@/server/auth/http';
export const dynamic = 'force-dynamic';
/** Illustrative digital-twin catalogue; existing dated cinema listings remain unchanged. */
export async function GET(request:NextRequest) {
  try { rateLimit(request,'showtimes',120);
  const { db } = await getDatabase();
  const shows = await Promise.all(Object.values(AUDITORIUM_PRESETS).map(async spec => {
    await ensureShowtime(db,spec.id);
    return { id:spec.id, showtimeId:spec.id, movie:{id:'demo',title:'Illustrative screening'}, hall:{id:spec.id,name:spec.name}, spec };
  }));
  return NextResponse.json({showtimes:shows}, {headers:{'Cache-Control':'no-store'}});
  } catch(error) { return authError(error); }
}
