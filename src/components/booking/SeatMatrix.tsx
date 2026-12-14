"use client";

import { useMemo } from "react";
import type { GridLayout, Seat } from "@/types";

/**
 * ---------------------------------------------------------------------------
 * The 2D booking map: the seat matrix rendered literally
 * ---------------------------------------------------------------------------
 * Rows are the `AuditoriumGrid` rows in order. A `null` cell renders as an
 * empty gap (walkway), so a house with wings and a cross-aisle shows them
 * exactly as printed.
 *
 * Clicking a cell toggles that precise seat, which is the same object the 3D
 * hall renders: one id, one status, two views. The same component is used
 * standalone on the booking page and as the left-hand panel inside the 3D view,
 * so a click there means the same thing everywhere.
 */

interface Props {
  layout: GridLayout;
  selectedIds: string[];
  onToggle: (id: string) => void;
  onHover?: (id: string | null) => void;
  /** Smaller cells for the in-3D side panel. */
  compact?: boolean;
  /**
   * Surface the matrix is drawn on. `light` is the booking page's paper; `dark`
   * is the in-3D panel, where a solid white tile is a flashlight in a dark
   * room and every seat has to be legible against charcoal.
   */
  tone?: "light" | "dark";
  /** Hide the screen bar / tier column when the host supplies its own header. */
  showChrome?: boolean;
  className?: string;
}

/* Seat fill tokens, per surface. The bright palette stays 2D-only; 3D chairs
   keep their realistic materials.

   light: paper tile, stone border, slate number.
   dark:  charcoal tile with a stone hairline, so an on-sale seat reads as a
          seat rather than as a hole in the panel; an occupied seat drops to a
          dimmer surface with a faint cross; a selected seat is crimson. */
const STATE = {
  light: {
    available:
      "border-paper-400 bg-paper-50 text-slate-800 hover:border-crimson-500 hover:bg-crimson-50",
    selected: "border-crimson-600 bg-crimson-500 text-paper-50",
    locked: "border-warn bg-warn/20 text-warn cursor-not-allowed",
    booked:
      "border-paper-400/70 bg-paper-300 text-paper-500/80 cursor-not-allowed",
  },
  dark: {
    available:
      "border-ink-500 bg-ink-700 text-paper-100 hover:border-crimson-400 hover:bg-ink-600",
    selected: "border-crimson-400 bg-crimson-600 text-paper-50",
    locked: "border-warn/70 bg-warn/25 text-warn cursor-not-allowed",
    booked:
      "border-ink-700 bg-ink-900 text-slate-600 cursor-not-allowed",
  },
} as const;

export default function SeatMatrix({
  layout,
  selectedIds,
  onToggle,
  onHover,
  compact = false,
  showChrome = true,
  tone = "light",
  className,
}: Props) {
  const { grid } = layout;

  // Column indices that are used anywhere, so trailing voids don't balloon gap.
  const usedCols = useMemo(() => {
    let min = grid.gridCols;
    let max = -1;
    for (const r of grid.rows) {
      if (r.kind !== "row") continue;
      r.cells.forEach((c, i) => {
        if (!c) return;
        min = Math.min(min, i);
        max = Math.max(max, i);
      });
    }
    return { min, max };
  }, [grid]);

  const byRow = useMemo(() => {
    const m = new Map<string, Map<number, Seat>>();
    for (const s of layout.seats) {
      if (!m.has(s.row)) m.set(s.row, new Map());
      m.get(s.row)!.set(s.gridCol, s);
    }
    return m;
  }, [layout.seats]);

  const cols = Math.max(1, usedCols.max - usedCols.min + 1);
  /* Cell sizing has to hold two digits at the panel's font size.
     At 18px wide with 8px mono type, "25" is about 9.6px of glyphs in a 16px
     content box, and any rounding or a device pixel ratio above 1 takes the
     leading digit with it. The cell is wider, the gutter padding is gone, and
     the type is set below the computed width so the digits always fit. */
  const cell = compact ? 21 : 28;
  const height = compact ? 19 : 24;
  const gap = 2;
  // Wide enough for "AA", plus a gutter so a label is never clipped by the
  // panel edge when the matrix is scrolled to its left edge.
  const labelW = compact ? 26 : 32;

  const palette = STATE[tone];
  const gutterText =
    tone === "dark"
      ? "text-slate-400"
      : "text-slate-600";
  const aisleLine = tone === "dark" ? "bg-ink-600" : "bg-paper-400";
  const aisleText = tone === "dark" ? "text-slate-500" : "text-slate-500";

  return (
    <div
      className={`w-full overflow-x-auto scrollbar-thin ${className ?? ""}`}
      aria-label="Seat map"
    >
      <div
        className="mx-auto flex min-w-max flex-col items-stretch py-1"
        style={{ gap: gap + 1 }}
      >
        {grid.rows.map((entry, entryIndex) => {
          if (entry.kind === "aisle") {
            return (
              <div
                key={`aisle-${entryIndex}`}
                className="flex w-full items-center gap-2 px-2 py-1"
              >
                <span className={`h-px flex-1 ${aisleLine}`} />
                {!compact && (
                  <span
                    className={`font-mono text-[9px] uppercase tracking-[0.2em] ${aisleText}`}
                  >
                    Walkway
                  </span>
                )}
                <span className={`h-px flex-1 ${aisleLine}`} />
              </div>
            );
          }

          const rowSeats = byRow.get(entry.label) ?? new Map<number, Seat>();
          const seatsInRow = entry.cells.filter(Boolean);
          const firstTier = seatsInRow[0]?.tier;
          const tier = grid.tiers.find((t) => t.id === firstTier);

          return (
            <div key={entry.label} className="flex items-center gap-2">
              <span
                className={`shrink-0 pl-2 pr-1.5 text-right font-mono font-medium ${gutterText} ${
                  compact ? "text-[9px]" : "text-[10px]"
                }`}
                style={{ width: labelW + 8 }}
              >
                {entry.label}
              </span>

              <div className="flex" style={{ gap }}>
                {Array.from({ length: cols }, (_, i) => {
                  const col = usedCols.min + i;
                  const seat = rowSeats.get(col);
                  if (!seat) {
                    // Empty floor / walkway. A spacer keeps every column true.
                    return (
                      <span
                        key={`void-${col}`}
                        aria-hidden
                        className="block"
                        style={{ width: cell, height }}
                      />
                    );
                  }
                  const selected = selectedIds.includes(seat.id);
                  const state = selected ? "selected" : seat.status;

                  return (
                    <button
                      key={seat.id}
                      type="button"
                      disabled={seat.status === "booked" || seat.status === "locked"}
                      onClick={() => onToggle(seat.id)}
                      onMouseEnter={() => onHover?.(seat.id)}
                      onMouseLeave={() => onHover?.(null)}
                      onFocus={() => onHover?.(seat.id)}
                      aria-pressed={selected}
                      aria-label={`Row ${seat.row} seat ${seat.number}, ${seat.tierLabel}, ${seat.status}`}
                      title={`Row ${seat.row} · Seat ${seat.number} · ${seat.tierLabel} ₹${seat.price}${
                        seat.status === "booked"
                          ? " · Occupied"
                          : seat.status === "locked"
                          ? " · On hold"
                          : ""
                      }`}
                      className={`flex items-center justify-center overflow-hidden rounded-sm border px-0 font-mono font-medium leading-none tabular-nums transition-colors duration-100 ${
                        palette[state]
                      }`}
                      style={{
                        width: cell,
                        height,
                        // Bind the type to the cell: 8px on a 21px tile leaves
                        // room for two digits plus their side bearings.
                        fontSize: compact ? 9 : 10,
                        letterSpacing: "-0.02em",
                      }}
                    >
                      {seat.status === "booked" ? "×" : seat.number}
                    </button>
                  );
                })}
              </div>

              {!compact && (
                <span className="w-16 shrink-0 truncate pl-1 text-[9px] font-medium uppercase tracking-wide text-slate-500">
                  {showChrome ? tier?.label : ""}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Screen bar.
 *
 * A flat trapezoid in two tones with a mono caption. No gradient mesh, no
 * glow: the shape alone reads as a cinema screen.
 */
export function ScreenBar({ label }: { label: string }) {
  return (
    <div className="mx-auto w-full max-w-md px-4">
      <svg viewBox="0 0 400 26" className="w-full" aria-hidden>
        <path d="M10 22 Q 200 2 390 22 L 390 16 Q 200 -4 10 16 Z" fill="#C8C4B8" />
        <path d="M10 16 Q 200 -4 390 16" stroke="#AE4B45" strokeWidth="1.5" fill="none" />
      </svg>
      <p className="mt-1 text-center font-mono text-[9px] font-medium uppercase tracking-[0.3em] text-slate-500">
        {label}
      </p>
    </div>
  );
}
