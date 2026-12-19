"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import HUD from "@/components/HUD";
import ViewerShell from "@/components/viewer/ViewerShell";
import { Canvas3DSkeleton, EmbedSkeleton } from "@/components/ui/skeletons";
import { RefreshIcon } from "@/components/ui/icons";
import { useBookingStore } from "@/store/useBookingStore";
import { screeningFromPayload } from "@/embed/embedScreening";
import {
  isLoadLayoutMessage,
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
export default function EmbedApp() {
  const [payload, setPayload] = useState<EmbedLayoutPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  const apply = useCallback(
    (
      next: EmbedLayoutPayload,
      opts: { rescan?: boolean; cached?: boolean } = {}
    ) => {
      try {
        const built = screeningFromPayload(next);
        if (built.seats.length === 0) {
          setError("That seat map had no seats in it.");
          return;
        }
        setError(null);
        setPayload(next);
        setFromCache(opts.cached === true);
        setRescanned(opts.rescan === true);
        // A fresh layout clears the selection; a re-scan of the same screen
        // keeps whatever the user already picked and only refreshes statuses.
        loadScreeningObject(built, {
          preserveSelection: opts.rescan === true || opts.cached === true,
        });
      } catch (e) {
        setError(
          e instanceof Error
            ? `Could not read the seat map: ${e.message}`
            : "Could not read the seat map."
        );
      }
    },
    [loadScreeningObject]
  );

  /* ---------------- message channel ---------------- */
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data;
      if (!data || typeof data !== "object") return;
      const type = (data as { type?: unknown }).type;

      if (isLoadLayoutMessage(data)) {
        // The content script sets `rescan: true` when it re-parses the same
        // screen because the page's statuses changed but the geometry did not.
        const meta = data as { rescan?: boolean; layoutSource?: string };
        apply(data.payload, {
          rescan: meta.rescan === true,
          cached: meta.layoutSource === "cached",
        });
        /* Acknowledge, so the host stops its retry loop and can clear its
           loading state on evidence rather than on a timer. */
        const ack = { type: MSG_ACK };
        window.parent?.postMessage(ack, "*");
        if (window.top && window.top !== window.parent) {
          window.top.postMessage(ack, "*");
        }
        return;
      }

      if (type === MSG_TOGGLE_SEAT) {
        const id = (data as { seatId?: unknown }).seatId;
        if (typeof id === "string") toggleSeat(id);
        return;
      }

      // The host asking "are you there?" so it can (re)send the map.
      if (type === "CINEVIEW_PING") {
        window.parent?.postMessage({ type: MSG_READY }, "*");
      }
    };
    window.addEventListener("message", onMessage);

    // Announce readiness to the parent and the top window: the extension may
    // mount this iframe inside a shadow root or a nested frame.
    const announce = () => {
      const msg = { type: MSG_READY };
      window.parent?.postMessage(msg, "*");
      if (window.top && window.top !== window.parent) {
        window.top.postMessage(msg, "*");
      }
    };
    announce();
    const retry = setTimeout(announce, 400);
    const retry2 = setTimeout(announce, 1200);

    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(retry);
      clearTimeout(retry2);
    };
  }, [apply, toggleSeat]);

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
      const msg: SeatToggledMessage = {
        type: MSG_SEAT_TOGGLED,
        seatId,
        domKey,
        selected,
      };
      window.parent?.postMessage(msg, "*");
      if (window.top && window.top !== window.parent) {
        window.top.postMessage(msg, "*");
      }
    };

    for (const id of now) if (!prev.has(id)) post(id, true);
    for (const id of prev) if (!now.has(id)) post(id, false);

    lastSent.current = now;
  }, [selectedIds, screening]);

  /* ---------------- dev fallback ---------------- */
  useEffect(() => {
    if (payload) return;
    const t = setTimeout(() => {
      if (payload) return;
      // Only auto-load the sample when nobody is driving us from a host page.
      if (window.parent === window) apply(DEMO_LAYOUT);
    }, 1500);
    return () => clearTimeout(t);
  }, [apply, payload]);

  /** Ask the content script to re-parse; it replies with a `rescan` layout. */
  const rescan = useCallback(() => {
    window.parent?.postMessage({ type: "CINEVIEW_RESCAN" }, "*");
    if (window.top && window.top !== window.parent) {
      window.top.postMessage({ type: "CINEVIEW_RESCAN" }, "*");
    }
  }, []);

  const layout = screening?.layout ?? null;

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
        title={payload?.movieTitle ?? "Live seat map"}
        subtitle={payload?.theatreInfo}
        meta={meta}
        layout={layout}
        selectedIds={selectedIds}
        onToggleSeat={toggleSeat}
        screenLabel="Screen this way"
        actions={
          <>
            {fromCache && !rescanned && (
              <span
                className="hidden border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-slate-400 sm:inline"
                title="Geometry loaded from the saved layout cache. Seat status is live."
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
              <span className="hidden max-w-[140px] truncate font-mono text-[9px] uppercase tracking-[0.1em] text-slate-500 lg:inline">
                {payload.screenName}
              </span>
            )}
          </>
        }
      >
        <div className="absolute inset-0">
          <SceneCanvas />
        </div>
        <HUD />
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
    movieTitle: "Live seat map (sample)",
    theatreInfo: "Capital Cinemas, Vijayawada · Sample screen",
    screenPosition: "bottom",
    screenName: "Demo screen",
    tiers: [
      { name: "Prime", price: 300, rowLabels: rowDefs.slice(7) },
      { name: "Classic", price: 200, rowLabels: rowDefs.slice(0, 7) },
    ],
    rows,
  };
})();
