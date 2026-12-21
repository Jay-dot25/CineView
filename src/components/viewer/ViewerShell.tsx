"use client";

import {
  useEffect,
  useRef,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useLowGraphics, setLowGraphics } from "@/hooks/useGraphicsMode";
import { useBookingStore } from "@/store/useBookingStore";
import { acousticView } from "@/engine/intelligence/viewModels";
import ExperienceIntelligence from "@/components/viewer/ExperienceIntelligence";
import ViewingControls from "@/components/viewer/ViewingControls";
import SeatMatrix, { ScreenBar } from "@/components/booking/SeatMatrix";
import type { GridLayout } from "@/types";
import type { AuditoriumSpec } from "@/engine/auditorium/schema";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  GridIcon,
  CubeIcon,
} from "@/components/ui/icons";

/**
 * ---------------------------------------------------------------------------
 * ViewerShell: the frame shared by the in-app 3D overlay and `/embed`
 * ---------------------------------------------------------------------------
 * Layout, top to bottom:
 *
 *   [ opaque header: title, counts, actions ]        <- in normal flow, so it
 *                                                       never covers the screen
 *   [ 2D panel | 3D canvas .......... ]              <- desktop: fixed left
 *   [ 2D panel | HUD ................ ]                 panel beside the canvas
 *   [ 2D Map / 3D View tabs ]                        <- mobile only
 *
 * The 2D matrix is a real, interactive twin of the hall: clicking a seat there
 * toggles the same seat in 3D, so neither view is a picture of the other.
 */

/* The draggable 2D/3D split: default ~300px, drag from 220px to 55vw,
   double-click (or Home) to reset, width remembered across sessions. */
const PANEL_WIDTH_KEY = "cineview.viewer.panelWidth";
const PANEL_MIN = 220;
const PANEL_DEFAULT = 300;

interface Props {
  title: string;
  subtitle?: string;
  /** Small mono line under the title, e.g. seat counts or showtime. */
  meta?: ReactNode;
  /** Right-hand header actions (close button, re-scan, etc). */
  actions?: ReactNode;
  layout: GridLayout | null;
  spec?: AuditoriumSpec;
  selectedIds: string[];
  onToggleSeat: (id: string) => void;
  onHoverSeat?: (id: string | null) => void;
  screenLabel: string;
  /** Canvas + HUD. */
  children: ReactNode;
}

export default function ViewerShell({
  title,
  subtitle,
  meta,
  actions,
  layout,
  spec,
  selectedIds,
  onToggleSeat,
  onHoverSeat,
  screenLabel,
  children,
}: Props) {
  const lowGraphics=useLowGraphics();
  const groupPreviewIds=useBookingStore(s=>s.groupPreviewIds);
  const activeOverlay=useBookingStore(s=>s.activeOverlay);
  const viewerProfile=useBookingStore(s=>s.viewerProfile);
  const acoustic=useMemo(()=>activeOverlay==='acoustics'?acousticView(spec,viewerProfile):null,[activeOverlay,spec,viewerProfile]);
  const [collapsed, setCollapsed] = useState(false);
  const [mobilePane, setMobilePane] = useState<"map" | "view">("view");

  /* ---------------- split-pane width ---------------- */
  const [panelWidth, setPanelWidth] = useState(PANEL_DEFAULT);
  const [dragging, setDragging] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);

  const clampWidth = (v: number) => {
    const max =
      typeof window !== "undefined"
        ? Math.max(PANEL_MIN, Math.round(window.innerWidth * 0.55))
        : 9999;
    return Math.max(PANEL_MIN, Math.min(max, Math.round(v)));
  };

  const updateWidth = (v: number) => {
    const w = clampWidth(v);
    setPanelWidth(w);
    try {
      localStorage.setItem(PANEL_WIDTH_KEY, String(w));
    } catch {
      /* private mode: the width still applies for this session */
    }
  };

  // Rehydrate the remembered width after mount (localStorage is client-only).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PANEL_WIDTH_KEY);
      if (raw == null) return;
      const v = Number(raw);
      if (Number.isFinite(v)) setPanelWidth(clampWidth(v));
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onDividerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
  };

  const onDividerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging || !rowRef.current) return;
    const left = rowRef.current.getBoundingClientRect().left;
    updateWidth(e.clientX - left);
  };

  const onDividerUp = () => {
    if (!dragging) return;
    setDragging(false);
  };

  const onDividerKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      updateWidth(panelWidth - step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      updateWidth(panelWidth + step);
    } else if (e.key === "Home" || e.key === "Enter") {
      e.preventDefault();
      updateWidth(PANEL_DEFAULT);
      setCollapsed(false);
    }
  };

  // The 2D tab is meaningless before a layout exists.
  const hasMap = !!layout && layout.seats.length > 0;
  const effectiveMobile = hasMap ? mobilePane : "view";

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-ink-950 text-paper-50">
      {/* ------------------------------- header ------------------------------- */}
      <header className="z-20 flex shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-900 px-3 py-2 md:px-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className="truncate text-[13px] font-semibold leading-tight text-paper-50">
              {title}
            </p>
            <span className="hidden shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 sm:inline">
              3D
            </span>
          </div>
          {(subtitle || meta) && (
            <div className="mt-0.5 flex min-w-0 items-center gap-2">
              {subtitle && (
                <p className="truncate text-[11px] text-slate-400">{subtitle}</p>
              )}
              {meta}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
      </header>

      {/* Dedicated in-flow toolbar: never overlays the canvas or booking HUD. */}
      <div className="flex shrink-0 justify-end border-b border-ink-700 bg-ink-900 px-3 py-1">
        <button type="button" aria-pressed={lowGraphics} onClick={()=>setLowGraphics(!lowGraphics)} className="rounded border border-slate-500 bg-slate-900 px-3 py-1.5 text-xs text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">{lowGraphics?'Enable 3D':'2D Only / Low-Graphics Mode'}</button>
      </div>

      {/* -------------------------------- body -------------------------------- */}
      <div ref={rowRef} className="relative flex min-h-0 flex-1">
        {/* Desktop 2D panel */}
        {hasMap && (
          <aside
            style={collapsed ? undefined : { width: panelWidth }}
            className={`hidden shrink-0 flex-col border-r border-ink-700 bg-ink-900 transition-[width] duration-150 md:flex ${
              collapsed ? "w-11" : ""
            } ${dragging ? "duration-0" : ""}`}
          >
            {collapsed ? (
              <button
                type="button"
                onClick={() => setCollapsed(false)}
                title="Show the 2D seat map"
                aria-label="Show the 2D seat map"
                className="flex h-11 w-full items-center justify-center border-b border-ink-700 text-slate-400 transition-colors hover:bg-ink-800 hover:text-paper-50"
              >
                <ChevronRightIcon size={16} />
              </button>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-ink-700 px-3 py-2">
                  <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400">
                    <GridIcon size={12} />
                    2D seat map
                  </span>
                  <button
                    type="button"
                    onClick={() => setCollapsed(true)}
                    title="Collapse the 2D seat map"
                    aria-label="Collapse the 2D seat map"
                    className="grid h-7 w-7 place-items-center text-slate-400 transition-colors hover:text-paper-50"
                  >
                    <ChevronLeftIcon size={15} />
                  </button>
                </div>

                <div className="shrink-0 border-b border-ink-700 px-2 py-2">
                  <ScreenBar label={screenLabel} tone="dark" curved={spec?.screen.kind === "curved"} />
                </div>

                <div className="min-h-0 flex-1 overflow-auto px-1 py-3 scrollbar-thin">
                  <SeatMatrix
                    layout={layout}
                    spec={spec}
                    selectedIds={selectedIds}
                    groupPreviewIds={groupPreviewIds}
                    acousticColors={acoustic?.colors}
                    onToggle={onToggleSeat}
                    onHover={onHoverSeat}
                    compact
                    tone="dark"
                  />
                </div>

                <div className="shrink-0 border-t border-ink-700 px-3 py-2">
                  <Legend tone="dark" />
                </div>
              </>
            )}
          </aside>
        )}

        {/* Desktop split-pane divider: drag, double-click to reset, arrow
            keys to nudge. Hidden while the panel is collapsed (there is no
            width to adjust) and below md (the panel is a sheet there). */}
        {hasMap && !collapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the 2D seat map"
            aria-valuemin={PANEL_MIN}
            aria-valuemax={
              typeof window !== "undefined"
                ? Math.max(PANEL_MIN, Math.round(window.innerWidth * 0.55))
                : 9999
            }
            aria-valuenow={panelWidth}
            tabIndex={0}
            onPointerDown={onDividerDown}
            onPointerMove={onDividerMove}
            onPointerUp={onDividerUp}
            onPointerCancel={onDividerUp}
            onDoubleClick={() => {
              updateWidth(PANEL_DEFAULT);
              setCollapsed(false);
            }}
            onKeyDown={onDividerKey}
            title="Drag to resize · double-click to reset"
            className={`hidden w-1.5 shrink-0 cursor-col-resize transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-crimson-400 md:block ${
              dragging
                ? "bg-crimson-500 duration-0"
                : "bg-ink-700 hover:bg-crimson-500"
            }`}
          />
        )}

        {/* 3D canvas + HUD. While the divider is being dragged the wrapper
            stands down so the WebGL canvas cannot swallow the pointer. */}
        <div
          className={`relative min-w-0 flex-1 ${
            effectiveMobile === "map" ? "max-md:hidden" : ""
          } ${dragging ? "pointer-events-none" : ""}`}
        >
          {/* On a phone the HUD floats over the canvas. A spacer keeps the top
              of the auditorium clear of it without moving the canvas, so the
              screen and the rows below it stay unobstructed. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[52px] md:hidden"
          />
          {children}
        </div>

        {/* Mobile 2D sheet */}
        {hasMap && effectiveMobile === "map" && (
          <div className="flex min-h-0 flex-1 flex-col bg-paper-100 text-slate-800 md:hidden">
            <div className="shrink-0 border-b border-paper-400 px-3 py-2">
              <ScreenBar label={screenLabel} curved={spec?.screen.kind === "curved"} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-2 py-3 scrollbar-thin">
              <SeatMatrix
                layout={layout}
                spec={spec}
                selectedIds={selectedIds}
                    groupPreviewIds={groupPreviewIds}
                    acousticColors={acoustic?.colors}
                onToggle={onToggleSeat}
                onHover={onHoverSeat}
              />
            </div>
            <div className="shrink-0 border-t border-paper-400 bg-paper-50 px-3 py-2">
              <Legend tone="light" />
            </div>
          </div>
        )}
      </div>

      {/* Keep expanded analysis sections from consuming the viewer and forcing
          its bottom-anchored booking HUD up into the graphics toolbar. */}
      <div className="max-h-[40%] shrink-0 overflow-y-auto">
        <ExperienceIntelligence />
        <ViewingControls />
      </div>
      {/* ------------------------- mobile pane switcher ------------------------ */}
      {hasMap && (
        <div className="z-20 flex shrink-0 border-t border-ink-700 bg-ink-900 md:hidden">
          <PaneButton
            active={effectiveMobile === "view"}
            onClick={() => setMobilePane("view")}
            icon={<CubeIcon size={15} />}
            label="3D View"
          />
          <PaneButton
            active={effectiveMobile === "map"}
            onClick={() => setMobilePane("map")}
            icon={<GridIcon size={15} />}
            label="2D Map"
            trailing={
              selectedIds.length > 0 ? (
                <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-sm bg-crimson-600 px-1 font-mono text-[9px] font-semibold text-paper-50">
                  {selectedIds.length}
                </span>
              ) : null
            }
          />
        </div>
      )}
    </div>
  );
}

function PaneButton({
  active,
  onClick,
  icon,
  label,
  trailing,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex h-12 flex-1 items-center justify-center gap-1.5 border-t-2 text-[12px] font-medium transition-colors duration-100 ${
        active
          ? "border-crimson-500 text-paper-50"
          : "border-transparent text-slate-400"
      }`}
    >
      {icon}
      {label}
      {trailing}
    </button>
  );
}

/**
 * Legend.
 *
 * Each swatch is the real tile style from `SeatMatrix`, not an approximation,
 * so the legend cannot drift away from the map it explains.
 */
function Legend({ tone }: { tone: "light" | "dark" }) {
  const items =
    tone === "dark"
      ? [
          { label: "Available", cls: "border-emerald-600 bg-ink-700" },
          { label: "Selected", cls: "border-crimson-400 bg-crimson-500" },
          { label: "Occupied", cls: "border-ink-800 bg-ink-950" },
        ]
      : [
          { label: "Available", cls: "border-emerald-600 bg-paper-50" },
          { label: "Selected", cls: "border-crimson-600 bg-crimson-500" },
          { label: "Occupied", cls: "border-paper-400/70 bg-paper-300" },
        ];
  return (
    <ul className="flex items-center justify-between gap-2">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className={`h-3 w-3 rounded-sm border ${it.cls}`} />
          <span
            className={`font-mono text-[9px] uppercase tracking-[0.1em] ${
              tone === "dark" ? "text-slate-300" : "text-slate-700"
            }`}
          >
            {it.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Shared header close button, so both viewers look identical. */
export function CloseButton({
  onClick,
  label,
}: {
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 items-center gap-1.5 border border-ink-600 px-2.5 text-[11px] font-medium text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
      aria-label={label}
    >
      <CloseIcon size={13} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
