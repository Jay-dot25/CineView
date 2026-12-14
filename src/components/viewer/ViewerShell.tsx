"use client";

import { useState, type ReactNode } from "react";
import SeatMatrix, { ScreenBar } from "@/components/booking/SeatMatrix";
import type { GridLayout } from "@/types";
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

interface Props {
  title: string;
  subtitle?: string;
  /** Small mono line under the title, e.g. seat counts or showtime. */
  meta?: ReactNode;
  /** Right-hand header actions (close button, re-scan, etc). */
  actions?: ReactNode;
  layout: GridLayout | null;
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
  selectedIds,
  onToggleSeat,
  onHoverSeat,
  screenLabel,
  children,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobilePane, setMobilePane] = useState<"map" | "view">("view");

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

      {/* -------------------------------- body -------------------------------- */}
      <div className="relative flex min-h-0 flex-1">
        {/* Desktop 2D panel */}
        {hasMap && (
          <aside
            className={`hidden shrink-0 flex-col border-r border-ink-700 bg-ink-900 transition-[width] duration-150 md:flex ${
              collapsed ? "w-11" : "w-[320px]"
            }`}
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

                <div className="min-h-0 flex-1 overflow-auto px-1 py-3 scrollbar-thin">
                  <SeatMatrix
                    layout={layout}
                    selectedIds={selectedIds}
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

        {/* 3D canvas + HUD */}
        <div
          className={`relative min-w-0 flex-1 ${
            effectiveMobile === "map" ? "max-md:hidden" : ""
          }`}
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
              <ScreenBar label={screenLabel} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-2 py-3 scrollbar-thin">
              <SeatMatrix
                layout={layout}
                selectedIds={selectedIds}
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
          { label: "Available", cls: "border-ink-500 bg-ink-700" },
          { label: "Selected", cls: "border-crimson-400 bg-crimson-600" },
          { label: "Occupied", cls: "border-ink-700 bg-ink-900" },
        ]
      : [
          { label: "Available", cls: "border-paper-400 bg-paper-50" },
          { label: "Selected", cls: "border-crimson-600 bg-crimson-500" },
          { label: "Occupied", cls: "border-paper-400/70 bg-paper-300" },
        ];
  return (
    <ul className="flex items-center justify-between gap-2">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className={`h-3 w-3 rounded-sm border ${it.cls}`} />
          <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-slate-500">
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
