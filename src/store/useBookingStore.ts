import { create } from "zustand";
import { reconciliationTrace as trace } from "@/lib/reconciliationTrace";
// The isolated browser compilation tests intentionally omit Node ambient types.
declare const process: {env: {NEXT_PUBLIC_CINEVIEW_TEST_TRACE?: string}};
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
import { buildGridLayout, presetFromLayout, occupancyFor, SYNTHETIC_STAGE } from "@/config/theatreGeometry";
import { CURRENCY, getGrid, getMovie, getShowtime, getTheatre } from "@/data/vijayawadaData";
import {
  findBestAvailable,
  recommendSeats,
  scaleScreenPreset,
  scoreAllSeats,
} from "@/utils/seatScoring";
import { postSeats, SeatApiError, orderSnapshot, getSnapshotOrder, getSnapshotEpoch, type SeatSnapshot } from "@/lib/seatApi";
import { useAuthStore } from "@/store/useAuthStore";
import { currentAuthEpoch } from '@/lib/authEpoch';
import { VIEWER_PROFILES, type ViewerProfile } from "@/engine/viewing/optics";
import { recommend as rankViewing, PROFILE_WEIGHTS, type RankedSeat, type RecommendationProfile, type Weights } from "@/engine/viewing/recommender";
import { viewingContext } from "@/engine/viewing/context";
import { simulateAudience, AUDIENCE_HEIGHT_PRESETS, type AudienceMode } from "@/engine/occupancy/simulator";
import { optimizeAdjacentGroup, type GroupCandidate } from "@/engine/grouping/optimizer";
import {
  DEFAULT_TRAILER_URL,
  extractYouTubeId,
  type TrailerResult,
} from "@/utils/trailerResolver";

export const MAX_SEATS = 8;

/** Everything the auditorium view needs for one showtime. */
export interface Screening {
  spec?: import("@/engine/auditorium/schema").AuditoriumSpec;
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
    sourceIds?: Map<string, string>;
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
    sourceIds?: Map<string, string>;
    /** Seat ids the host page already had selected, in page order. */
    preselected?: string[];
    embed?: { movieTitle: string; theatreInfo: string; sourceUrl?: string };
  }
): Screening {
  const { showtime } = opts;
  const rawLayout = buildGridLayout(
    grid,
    showtime.id,
    opts.occupancy ?? 0,
    { estimatedRiser: opts.embed ? grid.riserHeight : undefined,
      firstRowSetback: opts.embed ? SYNTHETIC_STAGE.firstRowSetback : undefined,
      screenBottom: opts.embed ? SYNTHETIC_STAGE.screenBottom : undefined }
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
          sourceIds: opts.sourceIds,
          preselected: opts.preselected ?? [],
        }
      : undefined,
  };
}


type BookingPhase = "idle" | "auth" | "locking" | "modal" | "processing" | "error" | "confirmed";

export interface OccupancyScenario {mode:'live'|AudienceMode;heightPreset:keyof typeof AUDIENCE_HEIGHT_PRESETS;seed:number;partialRatio:number}
export interface GroupQuery {groupSize:number;requireAdjacent:true;allowMultiRow:boolean;preferAisleSeat:boolean;preferCenter:boolean;maxTotalPrice:number|null;requireWheelchairWithCompanion:boolean}
type GroupResult=ReturnType<typeof optimizeAdjacentGroup>;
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
  viewerProfile: ViewerProfile;
  recommendationProfileId: RecommendationProfile;
  customWeights: Partial<Weights>;
  comparedSeatIds: string[];
  viewingEnabled: boolean;
  viewingStatus: "idle" | "loading" | "ready" | "error";
  viewingRanked: RankedSeat[];
  viewingEstimated: boolean;
  occupancyScenario: OccupancyScenario;
  audienceSimulation: ReturnType<typeof simulateAudience>|null;
  groupQuery: GroupQuery;
  groupResult: GroupResult|null;
  groupPreviewIds: string[];
  groupError:string|null;
  activeOverlay:'none'|'accessibility'|'acoustics';
  accessibilityStandard:'ADA 2010';
  ownLockedSeatIds: string[];
  ownHoldIds: Record<string,string>;
  lockExpiresAt: number | null;
  syncStatus: "connecting" | "connected" | "reconnecting";
  snapshotVersions: Record<string, { revision: string; serverTime: number; snapshotTime?: string; order?: bigint }>;
  booking: { phase: BookingPhase; ticket: TicketData | null; ids?: string[]; holdIds?: string[]; showtimeId?: string; expiresAtClient?: number; error?: string; uncertain?: boolean; key?: string; payment?: "approved" | "declined" };

  /* --- actions --------------------------------------------------------- */
  loadScreening: (showtimeId: string) => void;
  /** Install an externally built screening (extension / embed route). */
  loadScreeningObject: (
    screening: Screening,
    options?: { preserveSelection?: boolean }
  ) => void;
  setSeatsStatus: (statuses: Record<string, SeatStatus>) => void;
  applySnapshot: (snapshot: SeatSnapshot) => void;
  resumeCheckout: () => void;
  setSyncStatus: (status: "connecting" | "connected" | "reconnecting") => void;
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
  setViewingEnabled: (enabled:boolean)=>void;
  setViewerProfile: (profile:ViewerProfile)=>void;
  setRecommendationProfileId: (id:RecommendationProfile)=>void;
  setCustomWeight: (key:keyof Weights,value:number)=>void;
  resetCustomWeights: ()=>void;
  toggleComparedSeat: (id:string)=>void;
  previewComparedSeat: (id:string)=>void;
  recommendBest: ()=>void;
  setOccupancyScenario: (patch:Partial<OccupancyScenario>)=>void;
  setGroupQuery:(patch:Partial<GroupQuery>)=>void;
  runGroupFinder:()=>void;
  previewGroup:(group:GroupCandidate)=>void;
  applyGroup:()=>void;
  setActiveOverlay:(mode:'none'|'accessibility'|'acoustics')=>void;

  openBooking: () => Promise<void>;
  cancelBooking: () => Promise<void>;
  confirmBooking: (payment?: "approved" | "declined") => Promise<void>;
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
  viewerProfile: VIEWER_PROFILES.averageAdult,
  recommendationProfileId: "best-overall",
  customWeights: {},
  comparedSeatIds: [],
  viewingEnabled: false,
  viewingStatus: "idle",
  viewingRanked: [],
  viewingEstimated: false,
  occupancyScenario:{mode:'live',heightPreset:'mixed-adult',seed:1,partialRatio:0.55},
  audienceSimulation:null,
  groupQuery:{groupSize:2,requireAdjacent:true,allowMultiRow:false,preferAisleSeat:false,preferCenter:true,maxTotalPrice:null,requireWheelchairWithCompanion:false},
  groupResult:null,
  groupPreviewIds:[],
  groupError:null,
  activeOverlay:'none',
  accessibilityStandard:'ADA 2010',
  ownLockedSeatIds: [],
  ownHoldIds: {},
  lockExpiresAt: null,
  syncStatus: "connecting",
  snapshotVersions: {},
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
      comparedSeatIds: [],
      groupResult:null, groupPreviewIds:[], groupError:null, activeOverlay:'none', audienceSimulation:null,
      deselectedSeatIds: [],
      toggleHistory: [],
      focusedSeatId: null,
      hoveredSeatId: null,
      cameraMode: "aerial",
      screenScale: 1,
      recommendation: null,
      ownLockedSeatIds: [], ownHoldIds: {}, lockExpiresAt: null,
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
      comparedSeatIds: keep ? current.comparedSeatIds.filter(id=>screening.seats.some(seat=>seat.id===id)) : [],
      groupResult:keep?current.groupResult:null,groupPreviewIds:keep?current.groupPreviewIds:[],groupError:null,activeOverlay:keep?current.activeOverlay:'none',audienceSimulation:keep?current.audienceSimulation:null,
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
      ownLockedSeatIds: keep ? current.ownLockedSeatIds : [],
      ownHoldIds: keep ? current.ownHoldIds : {},
      lockExpiresAt: keep ? current.lockExpiresAt : null,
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

      // While our request is in flight, polling may observe the lock before
      // the response. The frozen intent belongs to this tab until resolved.
      const protectedIds = [...s.ownLockedSeatIds, ...(["locking", "modal", "processing"].includes(s.booking.phase)
        ? s.booking.ids ?? [] : [])];
      const selectedSeatIds = s.selectedSeatIds.filter((id) => {
        const st = statuses[id];
        return st === undefined || st === "available" ||
          (st === "locked" && protectedIds.includes(id));
      });
      const focusedSeatId = selectedSeatIds.includes(s.focusedSeatId ?? "")
        ? s.focusedSeatId : selectedSeatIds[selectedSeatIds.length - 1] ?? null;
      // Occupancy affects obstruction, and a released seat may be the best.
      const scored = scoreAllSeats(seats, screening.preset);
      const bestId = findBestAvailable(scored)?.id ?? null;
      const flagged = scored.map((x) => ({ ...x, best: x.id === bestId }));
      return {
        screening: { ...screening, seats: flagged,
          layout: withSeats(screening.layout, flagged), bestSeatId: bestId },
        selectedSeatIds, focusedSeatId, groupResult:null, groupPreviewIds:[], groupError:null,
        cameraMode: selectedSeatIds.length > 0 ? s.cameraMode : "aerial",
      };
    }),

  applySnapshot: (snapshot) => {
    const current = get();
    if (current.showtimeId !== snapshot.showtimeId) {trace('store.reject_showtime',{showtimeId:snapshot.showtimeId,revision:snapshot.revision});return;}
    const epoch=getSnapshotEpoch(snapshot);if(epoch!==undefined && epoch!==currentAuthEpoch()){trace('store.reject_epoch',{showtimeId:snapshot.showtimeId,revision:snapshot.revision,epoch,currentEpoch:currentAuthEpoch()});return;}
    const prior = Object.prototype.hasOwnProperty.call(current.snapshotVersions, snapshot.showtimeId)
      ? current.snapshotVersions[snapshot.showtimeId] : undefined;
    trace('store.before',{showtimeId:snapshot.showtimeId,revision:snapshot.revision,prior:prior?.revision});
    if (snapshot.revision !== undefined) {
      if (!/^(0|[1-9][0-9]*)$/.test(snapshot.revision) || snapshot.revision.length > 19) {trace('store.reject_invalid_revision',{showtimeId:snapshot.showtimeId});return;}
      if (snapshot.snapshotTime !== undefined && !/^(0|[1-9][0-9]{0,18})$/.test(snapshot.snapshotTime)) {trace('store.reject_invalid_time',{showtimeId:snapshot.showtimeId,revision:snapshot.revision});return;}
      // Network snapshots are ordered only after their serialized GET completes.
      // Unmarked local callers are treated as immediately observed snapshots.
      const order = getSnapshotOrder(snapshot) ?? getSnapshotOrder(orderSnapshot(snapshot))!;
      if (prior && (BigInt(snapshot.revision) < BigInt(prior.revision) ||
        (snapshot.revision === prior.revision && prior.order !== undefined && order < prior.order))) {trace('store.reject_stale',{showtimeId:snapshot.showtimeId,revision:snapshot.revision,prior:prior.revision});return;}
      set({ snapshotVersions: { ...current.snapshotVersions, [snapshot.showtimeId]: { revision: snapshot.revision, serverTime: snapshot.serverTime, snapshotTime: snapshot.snapshotTime, order } } });
    } else if (prior) {trace('store.reject_unversioned',{showtimeId:snapshot.showtimeId,prior:prior.revision});return;} // Never let an unversioned response overwrite versioned state.
    const ids = snapshot.ownLocks.map(x => x.seatId);
    const expiresAt = ids.length ? Date.now() + Math.max(0, Math.min(...snapshot.ownLocks.map(x => x.expiresAt)) - snapshot.serverTime) : null;
    set({ ownLockedSeatIds: ids, ownHoldIds: Object.fromEntries(snapshot.ownLocks.filter(x=>!!x.holdId).map(x=>[x.seatId,x.holdId!])), lockExpiresAt: expiresAt });
    get().setSeatsStatus(snapshot.seats);
    if (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_CINEVIEW_TEST_TRACE === '1') trace('store.applied',{showtimeId:snapshot.showtimeId,revision:get().snapshotVersions[snapshot.showtimeId]?.revision,available:Object.values(snapshot.seats).filter(s=>s==='available').length,locked:Object.values(snapshot.seats).filter(s=>s==='locked').length,booked:Object.values(snapshot.seats).filter(s=>s==='booked').length});
    // Build-time opt-in for the isolated browser timing fixture only. The normal
    // build leaves it disabled; diagnostics must never affect reconciliation.
    if (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_CINEVIEW_TEST_TRACE === '1' && typeof window !== 'undefined') {
      try { (window as typeof window & {__cineviewTestSnapshotApplied?: (showtime:string, revision:string | undefined) => void}).__cineviewTestSnapshotApplied?.(snapshot.showtimeId, snapshot.revision); } catch { /* test observer is non-authoritative */ }
    }
    // Ownership can change even when the seat status did not. Reconcile the
    // selection against the new ownership instead of relying on status diffs.
    const next = get();
    const pendingIds = ["locking", "modal", "processing"].includes(next.booking.phase) ? next.booking.ids ?? [] : [];
    const valid = next.selectedSeatIds.filter(id => {
      const seat = next.screening?.seats.find(x => x.id === id);
      return seat?.status === "available" || (seat?.status === "locked" && (ids.includes(id) || pendingIds.includes(id)));
    });
    if (valid.length !== next.selectedSeatIds.length) set({selectedSeatIds: valid, focusedSeatId: valid.includes(next.focusedSeatId ?? "") ? next.focusedSeatId : valid[valid.length - 1] ?? null, cameraMode: valid.length ? next.cameraMode : "aerial"});
    // Rehydrate existing holds when opening a screening, without taking the user
    // into a modal automatically. A banner offers an explicit resume action.
    if (ids.length && get().booking.phase === "idle") set({ selectedSeatIds: ids, focusedSeatId: ids[0] });
  },
  resumeCheckout: () => {
    const s = get();
    if (!s.showtimeId || !s.ownLockedSeatIds.length || !s.lockExpiresAt || s.lockExpiresAt <= Date.now()) return;
    set({ selectedSeatIds: [...s.ownLockedSeatIds], booking: { phase: "modal", ticket: null, ids: [...s.ownLockedSeatIds], holdIds: s.ownLockedSeatIds.map(id=>s.ownHoldIds[id]), showtimeId: s.showtimeId, expiresAtClient: s.lockExpiresAt, key: crypto.randomUUID() } });
  },
  setSyncStatus: (syncStatus) => set({syncStatus}),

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
      const preset = scaleScreenPreset(presetFromLayout(s.screening.layout), next);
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
    if (!rec || rec.ids.some((id) => !screening.seats.some((seat) => seat.id === id && seat.status === "available"))) return;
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
  setViewingEnabled: enabled => set({viewingEnabled:enabled}),
  setViewerProfile: profile => { if(Number.isFinite(profile.seatedEyeHeightM) && profile.seatedEyeHeightM>=0.75 && profile.seatedEyeHeightM<=1.45) set({viewerProfile:{...profile}}); },
  setRecommendationProfileId: id => {if(Object.prototype.hasOwnProperty.call(PROFILE_WEIGHTS,id)) set({recommendationProfileId:id,customWeights:{}});},
  setCustomWeight: (key,value) => set(s=>{
    if(!Object.prototype.hasOwnProperty.call(PROFILE_WEIGHTS[s.recommendationProfileId],key) || !Number.isFinite(value) || value<0 || value>20) return {};
    const weights={...s.customWeights,[key]:value};
    if(!Object.values({...PROFILE_WEIGHTS[s.recommendationProfileId],...weights}).some(v=>v>0)) return {};
    return {customWeights:weights};
  }),
  resetCustomWeights: ()=>set({customWeights:{}}),
  toggleComparedSeat: id=>set(s=>{
    if(!s.screening?.seats.some(seat=>seat.id===id)) return {};
    if(s.comparedSeatIds.includes(id)) return {comparedSeatIds:s.comparedSeatIds.filter(x=>x!==id)};
    if(s.comparedSeatIds.length>=4) return {};
    return {comparedSeatIds:[...s.comparedSeatIds,id]};
  }),
  previewComparedSeat: id=>set(s=>s.screening?.seats.some(seat=>seat.id===id)?{focusedSeatId:id,cameraMode:'firstPerson'}:{}),
  setOccupancyScenario: patch=>set(s=>{
    const next={...s.occupancyScenario,...patch};
    if(!['live','empty','partial','full','randomized','worst-case'].includes(next.mode)||!Object.prototype.hasOwnProperty.call(AUDIENCE_HEIGHT_PRESETS,next.heightPreset)||!Number.isSafeInteger(next.seed)||!Number.isFinite(next.partialRatio)||next.partialRatio<0||next.partialRatio>1)return {};
    return {occupancyScenario:next,groupResult:null,groupPreviewIds:[],audienceSimulation:null};
  }),
  setGroupQuery:patch=>set(s=>{
    const q={...s.groupQuery,...patch};if(q.requireAdjacent!==true||!Number.isInteger(q.groupSize)||q.groupSize<1||q.groupSize>8||(q.maxTotalPrice!==null&&(!Number.isFinite(q.maxTotalPrice)||q.maxTotalPrice<0)))return {};
    return {groupQuery:q,groupResult:null,groupPreviewIds:[],groupError:null};
  }),
  runGroupFinder:()=>{
    const state=get();if(!state.screening)return;
    try{const {context}=viewingContext(state.screening,state.viewerProfile,state.screenScale);
      if(state.audienceSimulation){context.opticalOccupancy=state.audienceSimulation.occupancy;context.occupantHeadTopM=state.audienceSimulation.headTopM;}
      const result=optimizeAdjacentGroup(context,{...state.groupQuery,maxTotalPrice:state.groupQuery.maxTotalPrice??undefined,profile:state.recommendationProfileId});
      set({groupResult:result,groupPreviewIds:result.best?.seats.map(x=>x.id)??[],groupError:null});
    }catch(error){set({groupError:error instanceof Error?error.message:'Group search failed',groupResult:null,groupPreviewIds:[]});}
  },
  previewGroup:group=>set(s=>{
    const options=[s.groupResult?.best,...(s.groupResult?.nearMatches??[])];
    if(!options.includes(group)||group.seats.some(x=>!s.screening?.seats.some(seat=>seat.id===x.id&&seat.status==='available')))return {};
    return {groupPreviewIds:group.seats.map(x=>x.id)};
  }),
  applyGroup:()=>set(s=>{
    const ids=s.groupPreviewIds;
    if(!['idle','confirmed'].includes(s.booking.phase)||s.ownLockedSeatIds.length||!ids.length||ids.length>MAX_SEATS||!s.screening||ids.some(id=>!s.screening!.seats.some(seat=>seat.id===id&&seat.status==='available')))return {groupError:'Group is no longer available or exceeds the booking cap.'};
    return {selectedSeatIds:[...ids],focusedSeatId:ids[0],cameraMode:'firstPerson',deselectedSeatIds:s.selectedSeatIds.filter(id=>!ids.includes(id)),toggleHistory:[...s.toggleHistory,...ids].slice(-40),groupError:null};
  }),
  setActiveOverlay:mode=>set({activeOverlay:mode}),
  recommendBest: ()=>set(s=>{
    const top=s.viewingStatus==='ready'?s.viewingRanked[0]:undefined;
    if(!top || !s.screening?.seats.some(seat=>seat.id===top.seatId && seat.status==='available')) return {};
    return {selectedSeatIds:[top.seatId],focusedSeatId:top.seatId,cameraMode:'firstPerson',recommendation:{ids:[top.seatId],reason:top.explanation.summary}};
  }),

  openBooking: async () => {
    const state = get();
    if (!state.showtimeId || !state.selectedSeatIds.length || !["idle", "error"].includes(state.booking.phase)) return;
    if (!useAuthStore.getState().checked) await useAuthStore.getState().refresh();
    if (!useAuthStore.getState().user) { set({booking:{phase:"auth",ticket:null}}); return; }
    const { showtimeId, selectedSeatIds } = get();
    if (!showtimeId || !selectedSeatIds.length) return;
    if (get().ownLockedSeatIds.length) { get().resumeCheckout(); return; }
    const ids = [...selectedSeatIds];
    const authEpoch=currentAuthEpoch();
    const pending = { phase:"locking" as const, ticket:null, ids, showtimeId, key:crypto.randomUUID() };
    set({booking:pending});
    try {
      const started = Date.now();
      const snapshot = await postSeats('lock', showtimeId, ids);
      if (authEpoch!==currentAuthEpoch() || get().booking !== pending || get().showtimeId !== showtimeId) return;
      get().applySnapshot(snapshot);
      const expiresAtClient = started + Math.max(0, Math.min(...snapshot.ownLocks.filter(x=>ids.includes(x.seatId)).map(x=>x.expiresAt)) - snapshot.serverTime);
      if (!Number.isFinite(expiresAtClient)) throw new Error('Missing hold expiry');
      const holdIds=ids.map(id=>snapshot.ownLocks.find(x=>x.seatId===id)?.holdId);
      if (holdIds.some(id=>!id)) throw new Error('Missing hold identity');
      set({booking:{...pending,phase:'modal',expiresAtClient,holdIds:holdIds as string[]}});
    } catch(error) {
      if (get().booking !== pending) return;
      set({booking:{...pending,phase:'error',error:error instanceof Error ? error.message : 'Unable to hold seats', uncertain:!(error instanceof SeatApiError) || error.uncertain}});
    }
  },
  cancelBooking: async () => {
    const current = get().booking;
    if (current.phase !== 'modal' || !current.ids || !current.showtimeId) return;
    const authEpoch=currentAuthEpoch();const pending = {...current,phase:'processing' as const}; set({booking:pending});
    try {
      const snapshot = await postSeats('unlock',current.showtimeId,current.ids,undefined,'approved',current.holdIds);
      if (authEpoch!==currentAuthEpoch() || get().booking !== pending || get().showtimeId !== current.showtimeId) return;
      get().applySnapshot(snapshot); set({booking:{phase:'idle',ticket:null}});
    } catch(error) { if(get().booking===pending) set({booking:{...pending,phase:'error',error:error instanceof Error ? error.message : 'Unable to release hold',uncertain:true}}); }
  },
  confirmBooking: async (payment = 'approved') => {
    const {screening,booking} = get();
    if (!['modal','error'].includes(booking.phase) || !booking.ids?.length || !screening || !booking.showtimeId || !booking.key || !booking.expiresAtClient || Date.now()>=booking.expiresAtClient) return;
    const authEpoch=currentAuthEpoch();const ids = booking.ids; const pending = {...booking,payment,phase:'processing' as const}; set({booking:pending});
    try {
      const snapshot = await postSeats('book', booking.showtimeId, ids, booking.key, payment);
      if (authEpoch!==currentAuthEpoch() || get().booking !== pending || get().showtimeId !== booking.showtimeId) return;
      get().applySnapshot(snapshot);
      const sel = screening.seats.filter(s=>ids.includes(s.id)); const movie=getMovie(screening.showtime.movieId); const theatre=getTheatre(screening.showtime.theatreId);
      const ticket: TicketData={id:snapshot.bookingId!,movie:movie?.title ?? 'CineView',theatre:theatre?.name ?? 'CineView',screen:screening.showtime.screenName,format:screening.showtime.format,showtime:screening.showtime.time,date:screening.showtime.dateKey,seats:[...ids].sort(),tiers:Array.from(new Set(sel.map(s=>s.tierLabel))),subtotal:sel.reduce((sum,s)=>sum+s.price,0),currency:CURRENCY,issuedAt:Date.now()};
      set({selectedSeatIds:[],focusedSeatId:null,cameraMode:'aerial',recommendation:null,booking:{phase:'confirmed',ticket}});
      void useAuthStore.getState().loadReservations();
    } catch(error) {
      if(get().booking!==pending) return;
      const declined=error instanceof SeatApiError && error.status===402;
      set({booking:{...pending,phase:declined ? 'modal' : 'error',error:error instanceof Error ? error.message : 'Unable to confirm',uncertain:!(error instanceof SeatApiError) || error.uncertain}});
    }
  },

  getSeat: (id) =>
    id ? get().screening?.seats.find((s) => s.id === id) ?? null : null,

  dismissBooking: () => set({ booking: { phase: "idle", ticket: null } }),
}));

/** Debounce expensive model calculations; ignore superseded results. */
let viewingTimer:ReturnType<typeof setTimeout>|undefined, viewingRevision=0;
function viewingKey(state:BookingState):string {
 const s=state.screening;
 if(!s || (!state.viewingEnabled && state.occupancyScenario.mode==='live')) return '';
 return JSON.stringify([s.showtime.id,s.spec??'estimated',s.preset.screen,state.screenScale,state.viewerProfile,state.recommendationProfileId,state.customWeights,state.occupancyScenario,s.seats.map(seat=>[seat.id,seat.status,seat.x,seat.y,seat.z,seat.yaw,seat.price])]);
}
useBookingStore.subscribe((state,previous)=>{
 const key=viewingKey(state);if(key===viewingKey(previous)) return;
 const revision=++viewingRevision;if(viewingTimer) clearTimeout(viewingTimer);
 if(!key || !state.screening){useBookingStore.setState(current=>{
  if(!current.screening)return {viewingStatus:'idle',viewingRanked:[],audienceSimulation:null};
  const scored=scoreAllSeats(current.screening.seats,current.screening.preset),bestId=findBestAvailable(scored)?.id??null;
  const seats=scored.map(seat=>({...seat,best:seat.id===bestId}));
  return {viewingStatus:'idle',viewingRanked:[],audienceSimulation:null,screening:{...current.screening,seats,layout:withSeats(current.screening.layout,seats),bestSeatId:bestId}};
 });return;}
 useBookingStore.setState(current=>{
  if(!current.screening) return {viewingStatus:'loading',viewingRanked:[]};
  const seats=current.screening.seats.map(seat=>seat.best?{...seat,best:false}:seat);
  return {viewingStatus:'loading',viewingRanked:[],audienceSimulation:null,screening:{...current.screening,bestSeatId:null,seats,layout:withSeats(current.screening.layout,seats)}};
 });
 const captured=state;
 viewingTimer=setTimeout(()=>{
  try {
   const {context,estimated}=viewingContext(captured.screening!,captured.viewerProfile,captured.screenScale);
   const scenario=captured.occupancyScenario;
   const simulation=scenario.mode==='live'?null:simulateAudience(context.spec,{mode:scenario.mode,seed:scenario.seed,occupancyRatio:scenario.partialRatio,heightDistribution:AUDIENCE_HEIGHT_PRESETS[scenario.heightPreset],viewer:captured.viewerProfile});
   if(simulation){context.opticalOccupancy=simulation.occupancy;context.occupantHeadTopM=simulation.headTopM;}
   const ranked=rankViewing(context,captured.recommendationProfileId,captured.customWeights);
   if(revision!==viewingRevision || viewingKey(useBookingStore.getState())!==key) return;
   useBookingStore.setState(current=>{
    if(!current.screening) return {};
    const bestId=ranked[0]?.seatId??null;
    const seats=current.screening.seats.map(seat=>({...seat,best:seat.id===bestId}));
    return {audienceSimulation:simulation,viewingRanked:ranked,viewingStatus:'ready',viewingEstimated:estimated,screening:{...current.screening,seats,layout:withSeats(current.screening.layout,seats),bestSeatId:bestId}};
   });
  } catch(error) {console.error('Viewing analysis failed',error);if(revision===viewingRevision)useBookingStore.setState({viewingStatus:'error',viewingRanked:[]});}
 },120);
});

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

// Remove account-scoped local state as soon as an auth transition starts.
let observedAuthGeneration = useAuthStore.getState().generation;
useAuthStore.subscribe(state => {
  if (state.generation === observedAuthGeneration) return;
  observedAuthGeneration = state.generation;
  // A guest's unauthenticated seat selection and sign-in dialog are not owned
  // by a previous account; preserve them so sign-in can continue checkout.
  const booking = useBookingStore.getState().booking;
  const guestSignIn = !state.user && booking.phase === 'auth';
  useBookingStore.setState({ownLockedSeatIds:[],ownHoldIds:{},lockExpiresAt:null,...(guestSignIn ? {} : {selectedSeatIds:[],focusedSeatId:null,booking:{phase:'idle' as const,ticket:null}})});
});
