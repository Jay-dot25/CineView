import { create } from "zustand";
import type {
  AuditoriumGrid,
  CameraMode,
  DisplayStatus,
  GridLayout,
  RecommendMode,
  ScreenPreset,
  Seat,
  SeatStatus,
  Showtime,
  TicketData,
} from "@/types";
import { buildGridLayout, presetFromLayout, occupancyFor } from "@/config/theatreGeometry";
import { CURRENCY, getGrid, getMovie, getShowtime, getTheatre } from "@/data/vijayawadaData";
import {
  findBestAvailable,
  recommendSeats,
  scaleScreenPreset,
  scoreAllSeats,
} from "@/utils/seatScoring";
import { postSeats } from "@/lib/seatApi";
import {
  DEFAULT_TRAILER_URL,
  extractYouTubeId,
  type TrailerResult,
} from "@/utils/trailerResolver";

export const MAX_SEATS = 8;

/** Everything the auditorium view needs for one showtime. */
export interface Screening {
  showtime: Showtime;
  grid: AuditoriumGrid;
  layout: GridLayout;
  preset: ScreenPreset;
  seats: Seat[];
  bestSeatId: string | null;
  /**
   * Set only when the layout came from an external seat map (the District
   * extension bridge). `domKey` maps a seat back to the host page's real DOM.
   */
  embed?: {
    domKeys: Map<string, string>;
    movieTitle: string;
    theatreInfo: string;
    sourceUrl?: string;
    /**
     * Seats the host page already had picked when the map was read.
     *
     * They are selected in the store on load, not just coloured: a user who
     * picked two seats on BookMyShow must see those two in the bottom bar with
     * their real subtotal, not an empty selection and a hint to start again.
     */
    preselected?: string[];
  };
}

/** Re-derive the layout object's seat list after a status change. */
function withSeats(layout: GridLayout, seats: Seat[]): GridLayout {
  return { ...layout, seats };
}

/** Build + score a screening from the exact grid for that showtime. */
export function buildScreening(showtimeId: string): Screening | null {
  const showtime = getShowtime(showtimeId);
  if (!showtime) return null;
  const grid = getGrid(showtime.screenId);
  if (!grid) return null;

  return screeningFromGrid(grid, {
    showtime,
    occupancy: showtime.occupancy,
  });
}

/**
 * Score + assemble a screening from any grid.
 *
 * Shared by the built-in catalogue and the extension bridge, so an externally
 * supplied seat map is scored by exactly the same geometry engine, a seat is
 * worth the same in 3D whether it came from our own data or a live page.
 */
export function screeningFromGrid(
  grid: AuditoriumGrid,
  opts: {
    showtime: Showtime;
    occupancy?: number;
    /** Pre-set statuses keyed by seat id (externally scraped maps). */
    statuses?: Map<string, SeatStatus>;
    /** domKey per seat id, for mapping back to the host page. */
    domKeys?: Map<string, string>;
    /** Seat ids the host page already had selected, in page order. */
    preselected?: string[];
    embed?: { movieTitle: string; theatreInfo: string; sourceUrl?: string };
  }
): Screening {
  const { showtime } = opts;
  const rawLayout = buildGridLayout(
    grid,
    showtime.id,
    opts.occupancy ?? 0
  );

  // Externally scraped statuses win over the generated occupancy pattern: the
  // live page is the authority on which seats are actually taken.
  let baseSeats = rawLayout.seats;
  if (opts.statuses && opts.statuses.size > 0) {
    baseSeats = baseSeats.map((seat) => {
      const st = opts.statuses!.get(seat.id);
      const domKey = opts.domKeys?.get(seat.id);
      if (!st && !domKey) return seat;
      return {
        ...seat,
        status: st === "booked" ? "booked" : "available",
        domKey: domKey ?? seat.domKey,
      };
    });
  } else if (opts.domKeys && opts.domKeys.size > 0) {
    baseSeats = baseSeats.map((seat) => {
      const domKey = opts.domKeys!.get(seat.id);
      return domKey ? { ...seat, domKey } : seat;
    });
  }

  const preset = presetFromLayout(rawLayout);
  const scored = scoreAllSeats(baseSeats, preset);
  const best = findBestAvailable(scored);
  const bestSeatId = best?.id ?? null;
  const seats = scored.map((s) =>
    s.id === bestSeatId ? { ...s, best: true } : s
  );
  // The layout must carry the *scored* seats, not the raw ones it was built
  // with: `layout.seats` is what every status update maps over, so leaving the
  // unscored array in place silently zeroed every Seat Quality Score on the
  // first poll.
  const layout = withSeats(rawLayout, seats);
  return {
    showtime,
    grid,
    layout,
    preset,
    seats,
    bestSeatId,
    embed: opts.embed
      ? {
          ...opts.embed,
          domKeys: opts.domKeys ?? new Map(),
          preselected: opts.preselected ?? [],
        }
      : undefined,
  };
}


type BookingPhase = "idle" | "locking" | "modal" | "confirmed";

interface BookingState {
  /* --- screening ------------------------------------------------------- */
  showtimeId: string | null;
  screening: Screening | null;

  /* --- interaction ----------------------------------------------------- */
  selectedSeatIds: string[];
  /**
   * Seat ids removed since the last selection change, so the caller can mirror
   * the *deselection* back to a host page (an extension cannot infer it from a
   * diff once several toggles happen between renders).
   */
  deselectedSeatIds: string[];
  /** Toggle history for Undo: each entry is a seat id that was toggled. */
  toggleHistory: string[];
  focusedSeatId: string | null;
  hoveredSeatId: string | null;
  cameraMode: CameraMode;
  /**
   * User screen-size multiplier (0.8–1.3) for the Adjusting Screen Size
   * control: PLF/Laser halls render bigger, small screens smaller, and every
   * Seat Quality Score is recomputed against the scaled screen live.
   */
  screenScale: number;
  trailerPlaying: boolean;
  trailerMuted: boolean;
  /** Active trailer for the 3D screen, resolved through /api/trailer. */
  trailer: TrailerResult | null;
  /** HUD chip: "Trailer · TMDB" / "Trailer · YouTube" / "Default Reel" … */
  trailerLabel: string;
  /** Raw user paste (YouTube URL or id) previewing a custom trailer. */
  trailerOverride: string;
  /** Dedupe key so inventory refreshes never re-spend API quotas. */
  trailerQueryKey: string | null;
  recommendMode: RecommendMode;
  recommendation: { ids: string[]; reason: string } | null;
  compareOpen: boolean;
  booking: { phase: BookingPhase; ticket: TicketData | null };

  /* --- actions --------------------------------------------------------- */
  loadScreening: (showtimeId: string) => void;
  /** Install an externally built screening (extension / embed route). */
  loadScreeningObject: (
    screening: Screening,
    options?: { preserveSelection?: boolean }
  ) => void;
  setSeatsStatus: (statuses: Record<string, SeatStatus>) => void;
  toggleSeat: (id: string) => void;
  /** Remove one seat from the selection (chip x, host-page mirror). */
  deselectSeat: (id: string) => void;
  /** Revert the most recent toggle. */
  undoLast: () => void;
  clearSelection: () => void;
  setFocusedSeat: (id: string | null) => void;
  setCameraMode: (mode: CameraMode) => void;
  /** Enter Seat View: focus the selected seat, else the best centre seat. */
  enterSeatView: () => void;
  /** Resize the screen (0.8–1.3) and rescore the house against it. */
  setScreenScale: (scale: number) => void;
  setRecommendMode: (mode: RecommendMode) => void;
  recommend: () => void;
  setHovered: (id: string | null) => void;
  toggleTrailerPlay: () => void;
  toggleTrailerMute: () => void;
  /** Re-resolve the trailer for the current movie (idempotent per key). */
  syncTrailer: () => void;
  /** Preview a pasted YouTube URL/id on the 3D screen ("" clears it). */
  setTrailerOverride: (value: string) => void;
  toggleCompare: () => void;

  openBooking: () => Promise<void>;
  cancelBooking: () => Promise<void>;
  confirmBooking: () => Promise<void>;
  dismissBooking: () => void;

  getSeat: (id: string | null) => Seat | null;
}

export const useBookingStore = create<BookingState>((set, get) => ({
  showtimeId: null,
  screening: null,

  selectedSeatIds: [],
  deselectedSeatIds: [],
  toggleHistory: [],
  focusedSeatId: null,
  hoveredSeatId: null,
  cameraMode: "aerial",
  screenScale: 1,
  trailerPlaying: true,
  trailerMuted: true,
  trailer: null,
  trailerLabel: "Default Reel",
  trailerOverride: "",
  trailerQueryKey: null,
  recommendMode: "bestOverall",
  recommendation: null,
  compareOpen: false,
  booking: { phase: "idle", ticket: null },

  /**
   * Load a screening. Rebuilding is idempotent, so navigating back and forth
   * between the 2D map and the 3D hall preserves the user's selection: callers
   * pass the ids they want re-applied after the swap.
   */
  loadScreening: (showtimeId) => {
    const current = get();
    if (current.showtimeId === showtimeId && current.screening) return;
    const next = buildScreening(showtimeId);
    if (!next) return;
    set({
      showtimeId,
      screening: next,
      // Always start with nothing selected. A stale selection from a previous
      // showtime is meaningless here, and an empty selection must stay empty.
      selectedSeatIds: [],
      deselectedSeatIds: [],
      toggleHistory: [],
      focusedSeatId: null,
      hoveredSeatId: null,
      cameraMode: "aerial",
      screenScale: 1,
      recommendation: null,
      booking: { phase: "idle", ticket: null },
    });
    // A new showtime is a new movie: resolve its matching trailer.
    get().syncTrailer();
  },

  /**
   * Apply an inventory snapshot from `/api/seats`.
   *
   * Polling fires every 2.5 s and almost always returns the statuses we already
   * hold, so this is deliberately conservative:
   *
   *   • if nothing changed, it returns `{}`, no `set()` at all;
   *   • if something did change, only the seats whose status actually differs
   *     get new objects, so untouched seats keep their identity.
   *
   * That matters because the 3D scene keys camera framing off `screening.layout`
   * and instanced mesh transforms off the seat objects. Rebuilding them on a
   * poll would remount the rig into its establishing shot, the "camera jumps
   * every two seconds" glitch.
   */
  /**
   * Install an externally built screening (embed / extension).
   *
   * Options:
   *   preserveSelection: keep the current selection (used when re-parsing the
   *     same screen after a Re-scan, or merging a status refresh). Defaults to
   *     false, because opening a *new* seat map must never inherit seats the
   *     user picked somewhere else.
   */
  loadScreeningObject: (screening, options) => {
    const current = get();
    const preserve = options?.preserveSelection === true;
    /* A layout for the *same showtime* is a status refresh of the map already
       on screen, whatever flag the caller remembered to pass: the click-back
       re-read after a 3D toggle arrives without one. After the first
       hydration, such a refresh can never reset the camera or drop the focus —
       the Seat View the user is sitting in belongs to them until they leave
       it, even when BookMyShow did not confirm the toggle. */
    const sameShowtime =
      current.screening !== null &&
      current.screening.showtime.id === screening.showtime.id;
    const keep = (preserve || sameShowtime) && current.screening !== null;

    // Keep only ids that still exist and are still selectable.
    let stillValid = keep
      ? current.selectedSeatIds.filter((id) => {
          const seat = screening.seats.find((x) => x.id === id);
          return seat && seat.status === "available";
        })
      : [];

    /* A fresh map carries the host page's own selection. BookMyShow lets a user
       pick seats before opening 3D, and those picks are what they came to look
       at, so they arrive selected, focused and priced rather than being thrown
       away and left for the user to repeat. */
    if (!keep) {
      const carried = (screening.embed?.preselected ?? [])
        .filter((id) => {
          const seat = screening.seats.find((x) => x.id === id);
          return !!seat && seat.status === "available";
        })
        .slice(0, MAX_SEATS);
      stillValid = Array.from(new Set(carried));
    }

    set({
      showtimeId: screening.showtime.id,
      screening,
      selectedSeatIds: stillValid,
      deselectedSeatIds: [],
      toggleHistory: keep ? current.toggleHistory : [],
      // The first pick on the page is the one the user is looking at, so it is
      // where the camera starts; a refresh keeps its own focus and mode, even
      // when the refreshed statuses empty the selection.
      focusedSeatId: keep
        ? current.focusedSeatId
        : stillValid.includes(current.focusedSeatId ?? "")
          ? current.focusedSeatId
          : stillValid[0] ?? null,
      hoveredSeatId: null,
      /* Seat View when something is selected, Aerial when nothing is: a
         camera starting inside the hall with no seat to sit in is the empty,
         disorienting view this avoids. A refresh never takes this decision
         again — only a genuinely new map does. */
      cameraMode: keep
        ? current.cameraMode
        : stillValid.length === 0
          ? "aerial"
          : "firstPerson",
      screenScale: keep ? current.screenScale : 1,
      recommendation: null,
      booking: { phase: "idle", ticket: null },
    });
    // Standalone and /embed layouts both land here: fetch the movie's
    // trailer as soon as a genuinely new map is on screen.
    get().syncTrailer();
  },

  setSeatsStatus: (statuses) =>
    set((s) => {
      const screening = s.screening;
      if (!screening) return {};

      // Compare against what we hold *before* allocating anything.
      const current = new Map(screening.seats.map((seat) => [seat.id, seat.status]));
      let changed = false;
      for (const id in statuses) {
        const next = statuses[id];
        if (next && current.get(id) !== next) {
          changed = true;
          break;
        }
      }
      if (!changed) return {};

      let seatsChanged = false;
      const seats = screening.seats.map((seat) => {
        const next = statuses[seat.id];
        if (!next || next === seat.status) return seat;
        seatsChanged = true;
        return { ...seat, status: next };
      });
      if (!seatsChanged) return {};

      // Drop any selected seat that has been taken by someone else.
      const selectedSeatIds = s.selectedSeatIds.filter((id) => {
        const st = statuses[id];
        return st === undefined || st === "available";
      });
      const focusedSeatId = selectedSeatIds.includes(s.focusedSeatId ?? "")
        ? s.focusedSeatId
        : selectedSeatIds[selectedSeatIds.length - 1] ?? null;

      // Only re-elect the "best available" seat when the previous winner was
      // taken, so a poll cannot churn the flag across the whole house.
      const previousBest = screening.seats.find((x) => x.best);
      const previousBestStillFree =
        previousBest != null &&
        seats.some((x) => x.id === previousBest.id && x.status === "available");
      const best = previousBestStillFree ? previousBest : findBestAvailable(seats);
      const bestId = best?.id ?? null;

      // Patch only the seats whose flag actually needs to change, so every
      // other seat keeps its object identity.
      const flagged =
        bestId === (previousBest?.id ?? null)
          ? seats
          : seats.map((x) => {
              const shouldBeBest = x.id === bestId;
              if (!!x.best === shouldBeBest) return x;
              return { ...x, best: shouldBeBest };
            });

      return {
        screening: {
          ...screening,
          seats: flagged,
          layout: withSeats(screening.layout, flagged),
          bestSeatId: best?.id ?? null,
        },
        selectedSeatIds,
        focusedSeatId,
        cameraMode: selectedSeatIds.length > 0 ? s.cameraMode : "aerial",
      };
    }),

  toggleSeat: (id) =>
    set((s) => {
      if (!s.screening) return {};
      const seat = s.screening.seats.find((x) => x.id === id);
      if (!seat || seat.status !== "available") return {};
      const wasSelected = s.selectedSeatIds.includes(id);
      let selectedSeatIds: string[];
      if (wasSelected) {
        selectedSeatIds = s.selectedSeatIds.filter((x) => x !== id);
      } else {
        if (s.selectedSeatIds.length >= MAX_SEATS) return {};
        selectedSeatIds = [...s.selectedSeatIds, id];
      }
      const focusedSeatId = wasSelected
        ? // Deselecting: stay on the seat if it is still yours, otherwise fall
          // back to the last one still selected.
          selectedSeatIds.includes(s.focusedSeatId ?? "")
            ? s.focusedSeatId
            : selectedSeatIds[selectedSeatIds.length - 1] ?? null
        : // Selecting: the seat you just clicked is the one you preview — any
          // seat, every time, not the first one you picked earlier.
          id;
      return {
        selectedSeatIds,
        // Recorded so the embed can post an explicit deselection to the host.
        deselectedSeatIds: wasSelected
          ? Array.from(new Set([...s.deselectedSeatIds, id]))
          : s.deselectedSeatIds.filter((x) => x !== id),
        toggleHistory: [...s.toggleHistory, id].slice(-40),
        focusedSeatId,
        // Selecting a seat is the only thing that enters Seat View.
        cameraMode:
          selectedSeatIds.length > 0 ? "firstPerson" : "aerial",
        recommendation: null,
      };
    }),

  deselectSeat: (id) =>
    set((s) => {
      if (!s.selectedSeatIds.includes(id)) return {};
      const selectedSeatIds = s.selectedSeatIds.filter((x) => x !== id);
      return {
        selectedSeatIds,
        deselectedSeatIds: Array.from(new Set([...s.deselectedSeatIds, id])),
        toggleHistory: [...s.toggleHistory, id].slice(-40),
        focusedSeatId:
          selectedSeatIds.length > 0
            ? selectedSeatIds[selectedSeatIds.length - 1]
            : null,
        cameraMode: selectedSeatIds.length > 0 ? s.cameraMode : "aerial",
        recommendation: null,
      };
    }),

  /**
   * Undo the last toggle.
   *
   * Reverses the recorded operation rather than re-running `toggleSeat`, so it
   * stays correct even if that seat has since been taken by someone else.
   */
  undoLast: () =>
    set((s) => {
      const history = s.toggleHistory;
      if (history.length === 0) return {};
      const last = history[history.length - 1];
      const wasSelected = s.selectedSeatIds.includes(last);
      const seat = s.screening?.seats.find((x) => x.id === last);

      let selectedSeatIds = s.selectedSeatIds;
      if (wasSelected) {
        // It is currently selected, so undo removes it.
        selectedSeatIds = s.selectedSeatIds.filter((x) => x !== last);
      } else if (seat && seat.status === "available") {
        if (s.selectedSeatIds.length >= MAX_SEATS) return {};
        selectedSeatIds = [...s.selectedSeatIds, last];
      }

      return {
        selectedSeatIds,
        deselectedSeatIds: wasSelected
          ? Array.from(new Set([...s.deselectedSeatIds, last]))
          : s.deselectedSeatIds.filter((x) => x !== last),
        toggleHistory: history.slice(0, -1),
        focusedSeatId:
          selectedSeatIds.length > 0
            ? selectedSeatIds[selectedSeatIds.length - 1]
            : null,
        cameraMode: selectedSeatIds.length > 0 ? "firstPerson" : "aerial",
        recommendation: null,
      };
    }),

  clearSelection: () =>
    set((s) => ({
      selectedSeatIds: [],
      deselectedSeatIds: Array.from(
        new Set([...s.deselectedSeatIds, ...s.selectedSeatIds])
      ),
      toggleHistory: [],
      focusedSeatId: null,
      cameraMode: "aerial",
      recommendation: null,
    })),

  setFocusedSeat: (id) => set({ focusedSeatId: id }),
  setCameraMode: (mode) => set({ cameraMode: mode }),

  /**
   * Enter Seat View without depending on a click having landed: the HUD's
   * Seat View button must never do nothing. Focus the seat the user already
   * has selected (the one they are about to sit in), and with no selection
   * fall back to the seat nearest the centre of the house — a real place to
   * preview from instead of an empty mode switch.
   */
  enterSeatView: () =>
    set((s) => {
      if (!s.screening) return {};
      const seats = s.screening.seats;
      const selected =
        (s.focusedSeatId && s.selectedSeatIds.includes(s.focusedSeatId)
          ? s.focusedSeatId
          : s.selectedSeatIds[0]) ?? null;
      let id = selected;
      if (!id) {
        let cx = 0;
        let cz = 0;
        for (const seat of seats) {
          cx += seat.x;
          cz += seat.z;
        }
        const n = Math.max(1, seats.length);
        cx /= n;
        cz /= n;
        let bestDist = Infinity;
        for (const seat of seats) {
          if (seat.status !== "available") continue;
          const d = (seat.x - cx) ** 2 + (seat.z - cz) ** 2;
          if (d < bestDist) {
            bestDist = d;
            id = seat.id;
          }
        }
        if (!id && seats.length > 0) id = seats[0].id;
      }
      if (!id) return {};
      return { focusedSeatId: id, cameraMode: "firstPerson" };
    }),

  setScreenScale: (scale) =>
    set((s) => {
      const next = Math.max(0.8, Math.min(1.3, scale));
      if (next === s.screenScale) return {};
      if (!s.screening) return { screenScale: next };
      // Rescore against the resized screen so the quality numbers the HUD
      // shows follow the slider while it moves.
      const preset = scaleScreenPreset(s.screening.preset, next);
      const scored = scoreAllSeats(s.screening.seats, preset);
      const best = findBestAvailable(scored);
      const bestId = best?.id ?? null;
      const seats = scored.map((x) => ({ ...x, best: x.id === bestId }));
      return {
        screenScale: next,
        screening: {
          ...s.screening,
          preset,
          seats,
          bestSeatId: bestId,
          layout: withSeats(s.screening.layout, seats),
        },
      };
    }),

  setRecommendMode: (mode) => set({ recommendMode: mode }),

  recommend: () => {
    const { screening, recommendMode } = get();
    if (!screening) return;
    const rec = recommendSeats(
      screening.seats,
      screening.preset,
      recommendMode
    );
    if (!rec) return;
    set({
      selectedSeatIds: rec.ids,
      focusedSeatId: rec.primaryId,
      cameraMode: "firstPerson",
      recommendation: { ids: rec.ids, reason: rec.reason },
    });
  },

  setHovered: (id) => set({ hoveredSeatId: id }),
  toggleTrailerPlay: () => set((s) => ({ trailerPlaying: !s.trailerPlaying })),
  toggleTrailerMute: () => set((s) => ({ trailerMuted: !s.trailerMuted })),

  /**
   * Resolve the trailer that matches the movie now on screen.
   *
   * Keyed by `title + sourceUrl + override`, so inventory polls and
   * same-movie refreshes are no-ops: one network call (and one set of API
   * quotas) per movie, not per refresh. A pasted YouTube override applies
   * instantly without touching the network; any failure falls back to the
   * built-in reel so the screen never goes blank.
   */
  syncTrailer: () => {
    const s = get();
    const screening = s.screening;
    if (!screening) return;
    const movie = getMovie(screening.showtime.movieId);
    const rawTitle =
      screening.embed?.movieTitle || movie?.title || screening.showtime.screenName || "";
    const sourceUrl = screening.embed?.sourceUrl;
    const key = `${rawTitle}\u0000${sourceUrl ?? ""}\u0000${s.trailerOverride}`;
    if (key === s.trailerQueryKey) return;
    set({ trailerQueryKey: key });

    // Manual override: an instantly applied YouTube preview, no network.
    if (s.trailerOverride) {
      const id = extractYouTubeId(s.trailerOverride);
      if (id) {
        set({
          trailer: { kind: "youtube", videoId: id, title: rawTitle, source: "youtube" },
          trailerLabel: "Trailer · Custom",
        });
        return;
      }
      // Unparseable paste — fall through to the normal lookup.
    }

    const applyFallback = () => {
      if (get().trailerQueryKey !== key) return;
      set({
        trailer: {
          kind: "mp4",
          url: movie?.trailerUrl || DEFAULT_TRAILER_URL,
          title: rawTitle,
          source: "fallback",
        },
        trailerLabel: "Default Reel",
      });
    };

    fetch(
      `/api/trailer?title=${encodeURIComponent(rawTitle)}&url=${encodeURIComponent(sourceUrl ?? "")}`
    )
      .then((r) => r.json())
      .then((t: TrailerResult) => {
        if (get().trailerQueryKey !== key) return;
        if (t.kind === "mp4") {
          // The API's plain fallback is the local default reel; the built-in
          // catalogue has a per-movie sample, which is the better default.
          const url = t.source === "fallback" && movie?.trailerUrl ? movie.trailerUrl : t.url;
          set({
            trailer: { ...t, url },
            trailerLabel: t.source === "registry" ? "Trailer · Pinned" : "Default Reel",
          });
        } else {
          set({
            trailer: t,
            trailerLabel: t.source === "tmdb" ? "Trailer · TMDB" : "Trailer · YouTube",
          });
        }
      })
      .catch(applyFallback);
  },

  setTrailerOverride: (value) => {
    set({ trailerOverride: value });
    get().syncTrailer();
  },
  toggleCompare: () => set((s) => ({ compareOpen: !s.compareOpen })),

  openBooking: async () => {
    const { selectedSeatIds, showtimeId } = get();
    if (selectedSeatIds.length === 0 || !showtimeId) return;
    set({ booking: { phase: "locking", ticket: null } });
    const statuses = await postSeats("lock", showtimeId, selectedSeatIds);
    set((s) =>
      s.screening
        ? {
            screening: {
              ...s.screening,
              seats: s.screening.seats.map((seat) =>
                statuses[seat.id] ? { ...seat, status: statuses[seat.id] } : seat
              ),
            },
            booking: { phase: "modal", ticket: null },
          }
        : { booking: { phase: "modal", ticket: null } }
    );
  },

  cancelBooking: async () => {
    const { selectedSeatIds, showtimeId } = get();
    if (selectedSeatIds.length > 0 && showtimeId) {
      const statuses = await postSeats("unlock", showtimeId, selectedSeatIds);
      set((s) =>
        s.screening
          ? {
              screening: {
                ...s.screening,
                seats: s.screening.seats.map((seat) =>
                  statuses[seat.id] ? { ...seat, status: statuses[seat.id] } : seat
                ),
              },
            }
          : {}
      );
    }
    set({ booking: { phase: "idle", ticket: null } });
  },

  confirmBooking: async () => {
    const { selectedSeatIds, screening, showtimeId } = get();
    if (selectedSeatIds.length === 0 || !screening || !showtimeId) {
      set({ booking: { phase: "idle", ticket: null } });
      return;
    }
    const statuses = await postSeats("book", showtimeId, selectedSeatIds);
    const sel = screening.seats.filter((s) => selectedSeatIds.includes(s.id));
    const subtotal = sel.reduce((sum, s) => sum + s.price, 0);
    const movie = getMovie(screening.showtime.movieId);
    const theatre = getTheatre(screening.showtime.theatreId);

    const ticket: TicketData = {
      id: `CV-${Date.now().toString(36).toUpperCase()}`,
      movie: movie?.title ?? "CineView",
      theatre: theatre?.name ?? "CineView",
      screen: screening.showtime.screenName,
      format: screening.showtime.format,
      showtime: screening.showtime.time,
      date: screening.showtime.dateKey,
      seats: [...selectedSeatIds].sort(),
      tiers: Array.from(new Set(sel.map((s) => s.tierLabel))),
      subtotal,
      currency: CURRENCY,
      issuedAt: Date.now(),
    };

    set((s) =>
      s.screening
        ? {
            screening: {
              ...s.screening,
              seats: s.screening.seats.map((seat) =>
                statuses[seat.id] ? { ...seat, status: statuses[seat.id] } : seat
              ),
            },
            selectedSeatIds: [],
            focusedSeatId: null,
            recommendation: null,
            booking: { phase: "confirmed", ticket },
          }
        : { booking: { phase: "confirmed", ticket } }
    );
  },

  getSeat: (id) =>
    id ? get().screening?.seats.find((s) => s.id === id) ?? null : null,

  dismissBooking: () => set({ booking: { phase: "idle", ticket: null } }),
}));

/* ------------------------------------------------------------------ */
/* Derived selectors                                                   */
/* ------------------------------------------------------------------ */

/** Blend the server status with local selection into a display status. */
export function displayStatus(
  seat: Seat,
  selectedIds: string[]
): DisplayStatus {
  if (selectedIds.includes(seat.id)) return "selected";
  return seat.status;
}

/** Live subtotal + average Seat Quality Score for the current selection. */
export function selectionSummary(seats: Seat[], selectedIds: string[]) {
  const sel = seats.filter((s) => selectedIds.includes(s.id));
  const subtotal = sel.reduce((sum, s) => sum + s.price, 0);
  const avg =
    sel.length > 0
      ? Math.round(sel.reduce((a, s) => a + s.score, 0) / sel.length)
      : 0;
  return { count: sel.length, subtotal, avg, seats: sel };
}

/** Occupancy maths used by the showtime pills. */
export function occupancyOf(seats: Seat[]) {
  if (seats.length === 0) return { booked: 0, total: 0, ratio: 0 };
  const booked = seats.filter((s) => s.status === "booked").length;
  return { booked, total: seats.length, ratio: booked / seats.length };
}

/** Deterministic availability of a screening without materialising it. */
export function previewOccupancy(showtimeId: string): number {
  const showtime = getShowtime(showtimeId);
  if (!showtime) return 0;
  const grid = getGrid(showtime.screenId);
  if (!grid) return 0;
  const layout = buildGridLayout(grid);
  let booked = 0;
  const centre =
    layout.seats.reduce((a, s) => a + s.gridCol, 0) / Math.max(1, layout.seats.length);
  for (const s of layout.seats) {
    if (
      occupancyFor(showtimeId, s.row, s.gridCol, showtime.occupancy, centre, 1) ===
      "booked"
    ) {
      booked++;
    }
  }
  return booked / Math.max(1, layout.seats.length);
}
