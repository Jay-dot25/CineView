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
  /** Hide the screen bar / tier column when the host supplies its own header. */
  showChrome?: boolean;
  className?: string;
}

/* Seat fill tokens. The bright palette stays 2D-only; 3D chairs keep their
   realistic materials. Light stone paper, crimson for "yours", warm grey for
   occupied, muted amber for a transient hold. */
const STATE = {
  available:
    "border-paper-400 bg-paper-100 text-slate-700 hover:border-crimson-500 hover:bg-crimson-50",
  selected: "border-crimson-600 bg-crimson-500 text-paper-50",
  locked: "border-warn bg-warn/15 text-warn cursor-not-allowed",
  booked: "border-paper-400/60 bg-paper-300 text-paper-500 cursor-not-allowed",
} as const;

export default function SeatMatrix({
  layout,
  selectedIds,
  onToggle,
  onHover,
  compact = false,
  showChrome = true,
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
  const cell = compact ? 18 : 26;
  const height = compact ? 16 : 22;
  const gap = compact ? 2 : 2;
  const labelW = compact ? 20 : 28;

  return (
    <div
      className={`w-full overflow-x-auto scrollbar-thin ${className ?? ""}`}
      aria-label="Seat map"
    >
      <div
        className="mx-auto flex min-w-max flex-col items-center py-1"
        style={{ gap: gap + 1 }}
      >
        {grid.rows.map((entry, entryIndex) => {
          if (entry.kind === "aisle") {
            return (
              <div
                key={`aisle-${entryIndex}`}
                className="flex w-full items-center gap-2 px-2 py-1"
              >
                <span className="h-px flex-1 bg-paper-400" />
                {!compact && (
                  <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-slate-500">
                    Walkway
                  </span>
                )}
                <span className="h-px flex-1 bg-paper-400" />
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
                className="shrink-0 text-right font-mono text-[10px] font-medium text-slate-500"
                style={{ width: labelW }}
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
                      className={`flex items-center justify-center rounded-sm border font-mono font-medium transition-colors duration-100 ${
                        STATE[state]
                      } ${compact ? "text-[8px]" : "text-[9px]"}`}
                      style={{ width: cell, height }}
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
