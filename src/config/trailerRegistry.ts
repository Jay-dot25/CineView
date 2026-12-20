/**
 * ---------------------------------------------------------------------------
 * Local trailer pin registry
 * ---------------------------------------------------------------------------
 * Hard override for halls whose trailer must be an exact file or video:
 * pin by BMS `eventCode` (e.g. "ET00526400") or by normalized
 * `searchTitle + language`. A pin always wins — no TMDB or YouTube quota
 * is spent, and the resolution is deterministic offline.
 *
 *   export const TRAILER_REGISTRY: TrailerRegistry = {
 *     ET00526400: { kind: "youtube", id: "dQw4w9WgXcQ" },
 *     "avengers: doomsday|telugu": { kind: "mp4", id: "/trailers/doomsday.mp4" },
 *   };
 * ---------------------------------------------------------------------------
 */

export interface TrailerPin {
  kind: "mp4" | "youtube";
  /** MP4 URL or YouTube video id, depending on `kind`. */
  id: string;
}

export type TrailerRegistry = Record<string, TrailerPin>;

/**
 * Normalize a cleaned title + language into a stable registry/cache key:
 * lowercase, collapsed whitespace, `title|language` (empty language keeps
 * the pipe so keys never collide with event codes).
 */
export function normalizeTrailerKey(title: string, language?: string | null): string {
  const t = (title ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const l = (language ?? "").trim().toLowerCase();
  return `${t}|${l}`;
}

/** Pinned trailers keyed by event code or `normalized title|language`. */
export const TRAILER_REGISTRY: TrailerRegistry = {};
