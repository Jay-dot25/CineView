import { NextResponse } from "next/server";
import { getGrid, getShowtime } from "@/data/vijayawadaData";
import { buildGridLayout } from "@/config/theatreGeometry";
import type { SeatStatus } from "@/types";

/**
 * Lightweight in-memory seat inventory, one map per **showtime**.
 *
 * Statuses: "available" | "locked" | "booked".
 * Temporary locks auto-expire after LOCK_TTL so an abandoned checkout frees the
 * seats. State lives in the server process, fine for this prototype, and the
 * keying (showtimeId) is what keeps two shows in the same hall independent.
 */

const LOCK_TTL = 3 * 60 * 1000; // 3 minutes

type Entry = { status: SeatStatus; lockedAt?: number };
type Store = Map<string, Map<string, Entry>>;

let store: Store | null = null;

/** Deterministic starting inventory for a showtime. */
function seedFor(showtimeId: string): Map<string, Entry> {
  const m = new Map<string, Entry>();
  const showtime = getShowtime(showtimeId);
  if (!showtime) return m;
  const grid = getGrid(showtime.screenId);
  if (!grid) return m;
  const layout = buildGridLayout(grid, showtime.id, showtime.occupancy);
  for (const s of layout.seats) m.set(s.id, { status: s.status });
  return m;
}

function room(showtimeId: string): Map<string, Entry> {
  if (!store) store = new Map();
  let m = store.get(showtimeId);
  if (!m) {
    m = seedFor(showtimeId);
    store.set(showtimeId, m);
  }
  return m;
}

function expireLocks(m: Map<string, Entry>) {
  const now = Date.now();
  for (const [id, e] of m) {
    if (e.status === "locked" && e.lockedAt && now - e.lockedAt > LOCK_TTL) {
      m.set(id, { status: "available" });
    }
  }
}

function snapshot(m: Map<string, Entry>): Record<string, SeatStatus> {
  const out: Record<string, SeatStatus> = {};
  for (const [id, e] of m) out[id] = e.status;
  return out;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const showtimeId = url.searchParams.get("showtime") ?? "";
  if (!showtimeId || !getShowtime(showtimeId)) {
    return NextResponse.json(
      { error: "unknown showtime" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  const m = room(showtimeId);
  expireLocks(m);
  return NextResponse.json(
    { showtimeId, seats: snapshot(m), serverTime: Date.now() },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: Request) {
  let body: { action?: string; ids?: unknown; showtime?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const showtimeId = typeof body.showtime === "string" ? body.showtime : "";
  if (!showtimeId || !getShowtime(showtimeId)) {
    return NextResponse.json(
      { error: "unknown showtime" },
      { status: 400 }
    );
  }

  const m = room(showtimeId);
  expireLocks(m);

  const action = body.action;
  const ids = Array.isArray(body.ids)
    ? (body.ids as unknown[]).filter((x): x is string => typeof x === "string")
    : [];

  if (action === "lock") {
    for (const id of ids) {
      const e = m.get(id);
      if (e && e.status === "available") {
        m.set(id, { status: "locked", lockedAt: Date.now() });
      }
    }
  } else if (action === "unlock") {
    for (const id of ids) {
      const e = m.get(id);
      if (e && e.status === "locked") m.set(id, { status: "available" });
    }
  } else if (action === "book") {
    for (const id of ids) {
      const e = m.get(id);
      if (e && (e.status === "available" || e.status === "locked")) {
        m.set(id, { status: "booked" });
      }
    }
  }

  return NextResponse.json(
    { showtimeId, seats: snapshot(m) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
