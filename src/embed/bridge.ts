import type { SeatStatus } from "@/types";

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: bridge protocol
 * ---------------------------------------------------------------------------
 * The Chrome extension scrapes a live seat map (e.g. district.in) and posts it
 * into the `/embed` route. This file is the single contract shared by all three
 * parties, so it lives in the app rather than only in the extension folder:
 *
 *   content script   sends CINEVIEW_LOAD_LAYOUT    to   /embed (this app)
 *   /embed           sends CINEVIEW_SEAT_TOGGLED   to   content script
 *   content script   applies it to the real DOM
 *
 * Everything crossing the boundary is plain JSON, no class instances, no
 * functions, because `postMessage` structured-clones the payload and the
 * extension's injector may run in a different world.
 * ---------------------------------------------------------------------------
 */

export const MSG_LOAD_LAYOUT = "CINEVIEW_LOAD_LAYOUT";
export const MSG_SEATS_CHANGED = "CINEVIEW_SEATS_CHANGED";
export const MSG_READY = "CINEVIEW_EMBED_READY";
/**
 * Viewer to host: "I have applied that layout."
 *
 * The host re-sends until it hears this. Readiness alone is not proof of
 * delivery: the viewer can mount and announce before the host's listener is
 * attached, and a single fire-and-forget post can land before this frame's
 * listener exists.
 */
export const MSG_ACK = "CINEVIEW_ACK";
/**
 * Host to viewer: the user clicked a seat on the *page's* own 2D map.
 * The viewer applies it as a toggle so both surfaces stay identical.
 */
export const MSG_TOGGLE_SEAT = "CINEVIEW_TOGGLE_SEAT";
/** Host to viewer: re-parse the same screen, keep the selection, refresh status. */

/** Horizontal position of the screen on the source page's seat map. */
export type ScreenPosition = "bottom" | "top";

export interface EmbedTier {
  name: string;
  price: number;
  rowLabels: string[];
}

/**
 * Statuses the host page can report.
 *
 * `selected` is the page's own "the user has picked this one". It is not a
 * `SeatStatus` (that is server inventory), it is intent, and the viewer turns
 * it into a real selection on load rather than treating it as unavailable.
 */
export type ScrapedSeatStatus = "available" | "booked" | "selected";

export interface EmbedSeat {
  /** e.g. `"F-10"`. */
  id: string;
  /** Printed seat number, e.g. `"10"`. */
  label: string;
  /** 0-based grid column, preserves exact gaps and aisles. */
  colIndex: number;
  status: ScrapedSeatStatus;
  /** Opaque key used to find the real DOM node on the host page. */
  domKey: string;
}

export interface EmbedRow {
  rowLabel: string;
  /** Physical order from the front row (closest to the screen) to the back. */
  rowIndex: number;
  hasCrossAisleBefore: boolean;
  tierName: string;
  price: number;
  seats: EmbedSeat[];
}

export interface EmbedLayoutPayload {
  movieTitle: string;
  /** e.g. `"17 Dec, 08:10 AM at Capital Cinemas Trendset Mall, Vijayawada"`. */
  theatreInfo: string;
  screenPosition: ScreenPosition;
  tiers: EmbedTier[];
  rows: EmbedRow[];
  /** Optional: the host page's URL, for diagnostics. */
  sourceUrl?: string;
  /** Optional: printed screen name, used in the 3D header. */
  screenName?: string;
}

export interface LoadLayoutMessage {
  type: typeof MSG_LOAD_LAYOUT;
  payload: EmbedLayoutPayload;
  /**
   * True when this is the same screen re-parsed (status refresh / Re-scan):
   * geometry is reloaded but the user's selection is preserved.
   */
  rescan?: boolean;
}

export interface ToggleSeatMessage {
  type: typeof MSG_TOGGLE_SEAT;
  /** Seat id in the viewer's own scheme, e.g. `"F-10"`. */
  seatId: string;
}

/**
 * Viewer to host: mirror ONE seat toggle onto the page.
 *
 * Carried per seat rather than as a diff, so the content script can decide
 * whether the page already agrees and skip a redundant click. `domKey` is the
 * element key the parser stamped, which is the only reliable way back to the
 * real button; `seatId` is included for diagnostics and for hosts that key
 * their own state by seat id.
 */
export const MSG_SEAT_TOGGLED = "CINEVIEW_TOGGLE_SEAT_APPLY";

export interface SeatToggledMessage {
  type: typeof MSG_SEAT_TOGGLED;
  seatId: string;
  domKey: string;
  /** The state the viewer believes the seat should now be in. */
  selected: boolean;
}

/** Sent back to the host page whenever the user's selection changes in 3D. */
export interface SeatsChangedMessage {
  type: typeof MSG_SEATS_CHANGED;
  payload: {
    selected: { seatId: string; domKey: string }[];
    deselected: { seatId: string; domKey: string }[];
  };
}

export interface ReadyMessage {
  type: typeof MSG_READY;
}

export type BridgeMessage =
  | LoadLayoutMessage
  | SeatsChangedMessage
  | ToggleSeatMessage
  | SeatToggledMessage
  | ReadyMessage;

/** Runtime guard, the payload comes from a content script, so verify it. */
export function isLoadLayoutMessage(data: unknown): data is LoadLayoutMessage {
  if (!data || typeof data !== "object") return false;
  const m = data as Record<string, unknown>;
  if (m.type !== MSG_LOAD_LAYOUT) return false;
  const p = m.payload as Record<string, unknown> | undefined;
  if (!p || typeof p !== "object") return false;
  return (
    typeof p.movieTitle === "string" &&
    typeof p.theatreInfo === "string" &&
    Array.isArray(p.rows) &&
    Array.isArray(p.tiers) &&
    (p.screenPosition === "bottom" || p.screenPosition === "top")
  );
}
