"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ViewerShell from "@/components/viewer/ViewerShell";
import { Canvas3DSkeleton, EmbedSkeleton } from "@/components/ui/skeletons";
import { RefreshIcon } from "@/components/ui/icons";
import { useBookingStore } from "@/store/useBookingStore";
import { trustedParentOrigin } from "@/embed/security";
import { screeningFromPayload, screenIdentity } from "@/embed/embedScreening";
import {
  isLoadLayoutMessage,
  embedLayoutError,
  isEmbedLayoutPayload,
  MSG_ACK,
  MSG_READY,
  MSG_SEAT_TOGGLED,
  MSG_TOGGLE_SEAT,
  type EmbedLayoutPayload,
  type SeatToggledMessage,
} from "@/embed/bridge";

const SceneCanvas = dynamic(() => import("@/components/SceneCanvas"), {
  ssr: false,
  loading: () => <Canvas3DSkeleton />,
});

/**
 * ---------------------------------------------------------------------------
 * /embed: the surface the Chrome extension drops into the page
 * ---------------------------------------------------------------------------
 * Deliberately minimal: no site navbar, no movie catalogue, no routing. It
 * receives one seat map over `postMessage` and renders that hall in 3D.
 *
 * Handshake
 *   1. the iframe announces `CINEVIEW_EMBED_READY` (and repeats it on request,
 *      because the content script may attach after this frame loads);
 *   2. the host posts `CINEVIEW_LOAD_LAYOUT`;
 *   3. every selection change is mirrored back as `CINEVIEW_SEATS_CHANGED` so
 *      the page's real seat buttons can be clicked or released;
 *   4. the host may post `CINEVIEW_TOGGLE_SEAT` when the user clicks a seat on
 *      the page's own 2D map, keeping both directions in sync.
 *
 * Selection starts as the page left it. Seats the user already picked on
 * BookMyShow arrive as `selected` and are hydrated into the store, so the 2D
 * map, the 3D hall and the bottom bar agree with the page from the first
 * frame, and the camera opens in Seat View on the first of them. Zero seats on
 * the page still means zero seats here: nothing is invented.
 * ---------------------------------------------------------------------------
 */
export default function EmbedApp({allowedOrigins}:{allowedOrigins:string[]}) {
  const parentOrigin = useRef<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [hostSelected, setHostSelected] = useState<string[]>([]);
  const [payload, setPayload] = useState<EmbedLayoutPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const buildError = useRef<string | null>(null);
  /** True when the geometry came from the saved layout cache. */
  const [fromCache, setFromCache] = useState(false);
  /** Set after a Re-scan, so the badge can say the geometry is fresh. */
  const [rescanned, setRescanned] = useState(false);

  const loadScreeningObject = useBookingStore((s) => s.loadScreeningObject);
  const toggleSeat = useBookingStore((s) => s.toggleSeat);
  const selectedIds = useBookingStore((s) => s.selectedSeatIds);
  const screening = useBookingStore((s) => s.screening);

  // Seats we last told the host about, so we can diff into add/remove events.
  const lastSent = useRef<Set<string>>(new Set());
  /** Identity of the screen currently loaded (null until the first layout). */
  const screenKeyRef = useRef<string | null>(null);
  /**
   * The seat we most recently asked the host to select. When the click-back
   * re-read comes back and that seat is *not* selected there, BookMyShow did
   * not confirm (rate limit, ticket cap, a failed click under the overlay):
   * the user keeps their Seat View and gets a quiet nudge instead of the
   * camera yanking back to Aerial.
   */
  const pendingConfirmRef = useRef<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // The nudge is non-blocking and brief; it must not become furniture.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5200);
    return () => clearTimeout(t);
  }, [toast]);

  const apply = useCallback(
    (
      next: EmbedLayoutPayload,
      opts: { rescan?: boolean; cached?: boolean } = {}
    ) => {
      try {
        const built = screeningFromPayload(next);
        if (built.seats.length === 0) {
          buildError.current = "That seat map had no seats in it.";
          setError(buildError.current);
          return false;
        }
        buildError.current = null;
        setError(null);
        setPayload(next);
        setFromCache(opts.cached === true);
        setRescanned(opts.rescan === true);

        /* Same screen as what is already loaded ⇒ this message is a status
           refresh (the click-back re-read, a Re-scan, a cached resend), and a
           refresh preserves the selection, focus and camera. Only a genuinely
           different hall starts over. */
        const key = screenIdentity(next);
        const sameScreen = screenKeyRef.current === key;
        const firstLoad = screenKeyRef.current === null;
        const sourceToGrid = new Map(Array.from(built.embed?.sourceIds ?? []).map(([gridId,sourceId])=>[sourceId,gridId]));
        const hostSelection = next.rows.flatMap(row => row.seats.filter(seat => seat.status === "selected").map(seat => sourceToGrid.get(seat.id)).filter((id):id is string=>!!id));
        lastSent.current = new Set(hostSelection);
        setHostSelected(hostSelection);
        screenKeyRef.current = key;
        loadScreeningObject(built, {
          preserveSelection:
            opts.rescan === true || opts.cached === true || sameScreen,
        });
        // On a live re-scan the booking page, not our preview, is authoritative.
        if (!firstLoad && sameScreen) {
          const available = new Set(built.seats.filter(seat => seat.status === "available").map(seat => seat.id));
          const selected = hostSelection.filter(id => available.has(id)).slice(0, 8);
          const current = useBookingStore.getState();
          useBookingStore.setState({selectedSeatIds:selected, focusedSeatId:built.seats.some(seat=>seat.id===current.focusedSeatId) ? current.focusedSeatId : selected[0] ?? null});
        }

        // Did BookMyShow confirm the seat we asked it to select?
        if (!firstLoad && sameScreen && pendingConfirmRef.current) {
          const pending = pendingConfirmRef.current;
          let confirmed = false;
          for (const row of next.rows) {
            for (const s of row.seats) {
              if (s.id === pending && s.status === "selected") {
                confirmed = true;
                break;
              }
            }
            if (confirmed) break;
          }
          pendingConfirmRef.current = null;
          if (!confirmed) {
            setToast("Previewing in 3D — verify your selection on the booking site");
          }
        }
        return true;
      } catch (e) {
        buildError.current = e instanceof Error ? `Could not read the seat map: ${e.message}` : "Could not read the seat map.";
        setError(buildError.current);
        return false;
      }
    },
    [loadScreeningObject]
  );

  /* ---------------- message channel ---------------- */
  useEffect(() => {
    const candidate = new URLSearchParams(window.location.search).get("parentOrigin");
    parentOrigin.current = trustedParentOrigin(candidate, window.location.origin, allowedOrigins);
    setConnected(!!parentOrigin.current && window.parent !== window);
    const onMessage = (e: MessageEvent) => {
      if (!parentOrigin.current || e.source !== window.parent || e.origin !== parentOrigin.current) return;
      const data = e.data;
      if (!data || typeof data !== "object") return;
      const type = (data as { type?: unknown }).type;

      if (isLoadLayoutMessage(data)) {
        // The content script sets `rescan: true` when it re-parses the same
        // screen because the page's statuses changed but the geometry did not.
        const meta = data as { rescan?: boolean; layoutSource?: string };
        if (!apply(data.payload, {
          rescan: meta.rescan === true,
          cached: meta.layoutSource === "cached",
        })) {
          window.parent.postMessage({type:"CINEVIEW_ERROR",error:buildError.current ?? "Unable to build this seat map."},parentOrigin.current);
          return;
        }
        /* Acknowledge, so the host stops its retry loop and can clear its
           loading state on evidence rather than on a timer. */
        const ack = { type: MSG_ACK };
        window.parent.postMessage(ack, parentOrigin.current);
        return;
      }

      if (type === "CINEVIEW_LOAD_LAYOUT") {
        const reason = embedLayoutError((data as {payload?:unknown}).payload) ?? "Invalid or unsupported seat-map layout.";
        setError(reason);
        window.parent.postMessage({type:"CINEVIEW_ERROR",error:reason},parentOrigin.current);
        return;
      }

      if (type === MSG_TOGGLE_SEAT) {
        const id = (data as { seatId?: unknown }).seatId;
        if (typeof id === "string") {
          const ids = useBookingStore.getState().screening?.embed?.sourceIds;
          const gridId = ids ? Array.from(ids).find(([, sourceId])=>sourceId===id)?.[0] : id;
          if (gridId) {
            toggleSeat(gridId);
            // The host already made this change; never echo it back as a click.
            const selected = useBookingStore.getState().selectedSeatIds;
            lastSent.current = new Set(selected);
            setHostSelected(selected);
          }
        }
        return;
      }

      // The host asking "are you there?" so it can (re)send the map.
      if (type === "CINEVIEW_PING") {
        window.parent.postMessage({ type: MSG_READY }, parentOrigin.current);
      }
    };
    window.addEventListener("message", onMessage);

    // Announce readiness to the parent and the top window: the extension may
    // mount this iframe inside a shadow root or a nested frame.
    const announce = () => {
      const msg = { type: MSG_READY };
      if (parentOrigin.current && window.parent !== window) window.parent.postMessage(msg, parentOrigin.current);
    };
    announce();
    const retry = setTimeout(announce, 400);
    const retry2 = setTimeout(announce, 1200);

    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(retry);
      clearTimeout(retry2);
    };
  }, [allowedOrigins, apply, toggleSeat]);

  /* ---------------- mirror selection back ---------------- */
  /**
   * Diff the selection and post one toggle per changed seat.
   *
   * A seat added by the user is posted as selected, a seat removed (chip x,
   * Undo, Clear, or a second click) as deselected. Sending the intent rather
   * than "click this element" lets the content script skip a redundant click
   * when the page already agrees.
   */
  useEffect(() => {
    const domKeys = screening?.embed?.domKeys;
    if (!domKeys) return;
    const now = new Set(selectedIds);
    const prev = lastSent.current;
    if (now.size === prev.size && Array.from(now).every((id) => prev.has(id))) {
      return;
    }

    const post = (seatId: string, selected: boolean) => {
      const domKey = domKeys.get(seatId);
      if (!domKey) return;
      const sourceId = screening?.embed?.sourceIds?.get(seatId) ?? seatId;
      const msg: SeatToggledMessage = {
        type: MSG_SEAT_TOGGLED,
        seatId:sourceId,
        domKey,
        selected,
      };
      if (parentOrigin.current && window.parent !== window) window.parent.postMessage(msg, parentOrigin.current);
      // Remember what we asked for, so the next refresh can tell whether
      // BookMyShow actually confirmed it.
      if (selected) pendingConfirmRef.current = sourceId;
      else if (pendingConfirmRef.current === sourceId) {
        pendingConfirmRef.current = null;
      }
    };

    for (const id of now) if (!prev.has(id)) post(id, true);
    for (const id of prev) if (!now.has(id)) post(id, false);

    lastSent.current = now;
  }, [selectedIds, screening]);

  /* ---------------- dev fallback ---------------- */
  useEffect(() => {
    if (payload) return;
    if (window.parent === window && window.location.hash.startsWith("#layout=")) {
      try {
        const raw = window.location.hash.slice(8);
        if (raw.length > 300000) throw new Error("Snapshot is too large");
        const parsed: unknown = JSON.parse(decodeURIComponent(raw));
        if (!isEmbedLayoutPayload(parsed)) throw new Error(embedLayoutError(parsed) ?? "Invalid layout snapshot");
        apply(parsed);
      } catch (e) { setError(e instanceof Error ? e.message : "Invalid layout snapshot"); }
      return;
    }
    const t = setTimeout(() => {
      if (payload) return;
      // Only auto-load the sample when nobody is driving us from a host page.
      if (window.parent === window) apply(DEMO_LAYOUT);
    }, 1500);
    return () => clearTimeout(t);
  }, [apply, payload]);

  /** Ask the content script to re-parse; it replies with a `rescan` layout. */
  const rescan = useCallback(() => {
    if (parentOrigin.current && window.parent !== window) window.parent.postMessage({ type: "CINEVIEW_RESCAN" }, parentOrigin.current);
  }, []);

  const layout = screening?.layout ?? null;
  const embedCanApply = !error && connected && selectedIds.length === hostSelected.length && selectedIds.every(id=>hostSelected.includes(id));

  /* The BMS theatre line arrives as `Venue | Date | Time`. The venue is the
     subtitle; the schedule suffix belongs to the header, not glued onto the
     name. */
  const subtitle = useMemo(() => {
    const info = payload?.theatreInfo ?? "";
    if (!info) return undefined;
    const cut = info.indexOf("|");
    return (cut >= 0 ? info.slice(0, cut) : info).trim() || undefined;
  }, [payload?.theatreInfo]);

  const meta = useMemo(() => {
    if (!screening) return null;
    return (
      <span className="shrink-0 border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-slate-400">
        {screening.seats.length} seats
      </span>
    );
  }, [screening]);

  if (!screening) {
    return (
      <div className="h-screen w-screen bg-ink-950 text-paper-50">
        {error ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <p className="text-[13px] font-semibold text-alert">{error}</p>
              <p className="mt-1 text-[11px] text-slate-400">
                Waiting for a new seat map.
              </p>
            </div>
          </div>
        ) : (
          <EmbedSkeleton />
        )}
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden">
      <ViewerShell
        embed
        embedCanApply={embedCanApply}
        onApply={()=>{ if (embedCanApply && parentOrigin.current && window.parent !== window) window.parent.postMessage({type:'CINEVIEW_APPLY'},parentOrigin.current); }}
        title={payload?.movieTitle ?? "Live seat map"}
        subtitle={subtitle}
        meta={meta}
        layout={layout}
        selectedIds={selectedIds}
        onToggleSeat={toggleSeat}
        screenLabel="Screen this way"
        actions={
          <>
            {error && <span role="alert" className="text-xs text-red-300">{error}</span>}
            {fromCache && !rescanned && (
              <span
                className="hidden border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-slate-400 sm:inline"
                title="Geometry loaded from the saved layout cache. Verify seat status on the booking site."
              >
                Saved layout
              </span>
            )}
            <button
              type="button"
              onClick={rescan}
              title="Re-read the seat grid from the page"
              className="flex h-8 items-center gap-1.5 border border-ink-600 px-2 text-[11px] font-medium text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
            >
              <RefreshIcon size={12} />
              <span className="hidden sm:inline">Re-scan</span>
            </button>
            {payload?.screenName && (
              <span
                className="hidden max-w-[140px] truncate border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-slate-300 lg:inline"
                title={`Screen: ${payload.screenName}`}
              >
                {payload.screenName}
              </span>
            )}
          </>
        }
      >
        <div className="absolute inset-0">
          <SceneCanvas />
        </div>
        {/* Non-blocking nudge when the page did not confirm the pick: the
            preview stays, the camera stays, only the expectation shifts. */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-x-0 top-14 z-30 flex justify-center px-3"
          >
            <span className="rounded-sm border border-ink-600 bg-ink-900/95 px-3 py-1.5 text-[11px] font-medium text-slate-200 shadow-overlay">
              {toast}
            </span>
          </div>
        )}
      </ViewerShell>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Development sample                                                */
/* ------------------------------------------------------------------ */

/**
 * A hand-built map used only when the route is opened standalone. It mirrors the
 * shape a content script sends (asymmetric wings + cross-aisle) so the contract
 * is exercised without needing the extension installed.
 */
const DEMO_LAYOUT: EmbedLayoutPayload = (() => {
  const rows: EmbedLayoutPayload["rows"] = [];
  const rowDefs = ["AA", "A", "B", "C", "D", "E", "F", "G", "H", "J"];
  rowDefs.forEach((label, i) => {
    const isBack = i >= 7;
    const seats = [];
    const wing = isBack ? 6 : 3;
    const wingStart = isBack ? 0 : 3;
    for (let c = 0; c < wing; c++) {
      seats.push({
        id: `${label}-${c + 1}`,
        label: String(c + 1),
        colIndex: wingStart + c,
        status: (i * 7 + c) % 3 === 0 ? ("booked" as const) : ("available" as const),
        domKey: `demo-${label}-${c + 1}`,
      });
    }
    for (let c = 0; c < 10; c++) {
      seats.push({
        id: `${label}-${wing + c + 1}`,
        label: String(wing + c + 1),
        colIndex: 9 + c,
        status: (i * 5 + c) % 4 === 0 ? ("booked" as const) : ("available" as const),
        domKey: `demo-${label}-${wing + c + 1}`,
      });
    }
    rows.push({
      rowLabel: label,
      rowIndex: i,
      hasCrossAisleBefore: label === "E",
      tierName: isBack ? "Prime" : "Classic",
      price: isBack ? 300 : 200,
      seats,
    });
  });
  return {
    movieTitle: "Illustrative sample · not live",
    theatreInfo: "Example auditorium · synthetic seat states and prices",
    screenPosition: "bottom",
    screenName: "Demo screen",
    tiers: [
      { name: "Prime", price: 300, rowLabels: rowDefs.slice(7) },
      { name: "Classic", price: 200, rowLabels: rowDefs.slice(0, 7) },
    ],
    rows,
  };
})();
