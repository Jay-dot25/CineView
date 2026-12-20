import { NextRequest, NextResponse } from "next/server";
import {
  resolveTrailer,
  trailerCacheKey,
  type TrailerResult,
} from "@/utils/trailerResolver";

/**
 * GET /api/trailer?title=...&url=...
 *
 * Movie-matched trailer lookup for the 3D screen. Resolution order lives in
 * `resolveTrailer` (registry → TMDB → YouTube Data API → default reel);
 * this route adds an in-memory TTL cache keyed by normalized
 * `eventCode || searchTitle + language`, so a room of users opening the same
 * movie spends one set of API quotas, not one per visitor.
 */

const TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_ENTRIES = 256;

const cache = new Map<string, { value: TrailerResult; expires: number }>();

function prune(now: number): void {
  for (const [k, v] of cache) {
    if (v.expires <= now) cache.delete(k);
  }
  // Hard cap: a burst of unique titles must not grow the map forever.
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const params = req.nextUrl.searchParams;
  const title = params.get("title") ?? "";
  const url = params.get("url") ?? "";

  const key = trailerCacheKey(title, url || undefined);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expires > now) {
    return NextResponse.json(hit.value);
  }

  const value = await resolveTrailer(title, url || undefined);
  prune(now);
  cache.set(key, { value, expires: now + TTL_MS });
  return NextResponse.json(value);
}

/* The cache and env keys are per-request runtime state, never prerendered. */
export const dynamic = "force-dynamic";
