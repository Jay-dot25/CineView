import { screeningFromGrid } from "@/store/useBookingStore";
import type { Screening } from "@/store/useBookingStore";
import type { Showtime } from "@/types";
import type { EmbedLayoutPayload } from "./bridge";
import { payloadToGrid } from "./payloadToGrid";

/**
 * Build a `Screening` from a scraped live seat map.
 *
 * The `Showtime` here is synthetic, there is no catalogue entry for someone
 * else's booking page, but every field is filled so the HUD, ticket and 3D
 * header keep working unchanged. The shared grid adapter applies the
 * explicitly estimated synthetic stage, screen height and rake; none of these
 * dimensions are extracted measurements of the live venue.
 */
export function screeningFromPayload(payload: EmbedLayoutPayload): Screening {
  const { grid, extras, statuses, sourceToGrid } = payloadToGrid(payload);

  const showtime: Showtime = {
    id: `embed-${(payload.sourceUrl ?? payload.movieTitle)
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .toLowerCase()
      .slice(0, 60)}`,
    movieId: "embed",
    theatreId: "embed",
    screenId: grid.id,
    dateKey: new Date().toISOString().slice(0, 10),
    time: extractTime(payload.theatreInfo) ?? "Showtime",
    time24: "19:00",
    language: "",
    format: grid.format,
    screenName: payload.screenName ?? "Live screen",
    tierLabels: grid.tiers.map((t) => t.label),
    priceFrom: Math.min(...grid.tiers.map((t) => t.price)),
    recliner: grid.tiers.some((t) => t.category === "Recliner"),
    occupancy: 0,
    availability: "available",
  };

  const domKeys = new Map<string, string>(), sourceIds = new Map<string, string>();
  for (const [seatId, extra] of extras) { domKeys.set(seatId, extra.domKey); sourceIds.set(seatId, extra.sourceId); }

  /* The seats the user already picked on the page, in the order they appear on
     the map. `statuses` says a seat is `selected`; this says which ones, and
     the store turns them into a real selection with a real subtotal. */
  const preselected: string[] = [];
  for (const row of [...payload.rows].sort((a, b) => a.rowIndex - b.rowIndex)) {
    for (const seat of row.seats) {
      if (seat.status !== "selected") continue;
      const gridId = sourceToGrid.get(seat.id);
      if (gridId && !preselected.includes(gridId)) preselected.push(gridId);
    }
  }

  return screeningFromGrid(grid, {
    showtime,
    occupancy: 0,
    statuses,
    domKeys,
    sourceIds,
    preselected,
    embed: {
      movieTitle: payload.movieTitle,
      theatreInfo: payload.theatreInfo,
      sourceUrl: payload.sourceUrl,
    },
  });
}

/** Pull a `HH:MM AM/PM` fragment out of the theatre info line, if present. */
function extractTime(info: string): string | null {
  const m = info.match(/\b\d{1,2}:\d{2}\s?(?:AM|PM)\b/i);
  return m ? m[0].toUpperCase() : null;
}

/**
 * Identity of the *screen* a payload describes: movie, full theatre line
 * (which carries the date and showtime) and screen name.
 *
 * Two `CINEVIEW_LOAD_LAYOUT` messages with the same identity are two reads of
 * the map already on screen — a status refresh that must preserve the user's
 * selection, focus and camera — while a different identity is a different hall
 * and may legitimately start over. Pure, so the contract is testable without
 * mounting the embed.
 */
export function screenIdentity(payload: EmbedLayoutPayload): string {
  return [
    payload.movieTitle ?? "",
    payload.theatreInfo ?? "",
    payload.screenName ?? "",
    payload.sourceUrl ?? "",
  ].join("\u0000");
}
