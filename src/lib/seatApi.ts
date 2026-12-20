import type { SeatStatus } from "@/types";

export type SeatAction = "lock" | "unlock" | "book";

function channelName(showtimeId: string) {
  return `cineview-seats:${showtimeId}`;
}

/** Post a mutation for one showtime and broadcast it to other tabs. */
export async function postSeats(
  action: SeatAction,
  showtimeId: string,
  ids: string[]
): Promise<Record<string, SeatStatus>> {
  try {
    const res = await fetch("/api/seats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, showtime: showtimeId, ids }),
    });
    const json = (await res.json()) as { seats: Record<string, SeatStatus> };
    broadcast(showtimeId, json.seats);
    return json.seats ?? {};
  } catch {
    // Offline / static export: keep the UI usable with local state only.
    return {};
  }
}

/** Instantly push a status snapshot to other tabs in the same browser. */
export function broadcast(
  showtimeId: string,
  statuses: Record<string, SeatStatus>
) {
  if (typeof BroadcastChannel === "undefined") return;
  const ch = new BroadcastChannel(channelName(showtimeId));
  ch.postMessage({ showtimeId, statuses });
  setTimeout(() => ch.close(), 0);
}

/** Poll the server for the latest snapshot of one showtime. */
export async function fetchSeats(
  showtimeId: string
): Promise<Record<string, SeatStatus> | null> {
  try {
    const res = await fetch(
      `/api/seats?showtime=${encodeURIComponent(showtimeId)}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { seats: Record<string, SeatStatus> };
    return json.seats ?? null;
  } catch {
    return null;
  }
}
