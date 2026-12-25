"use client";

import { Fragment, memo, useMemo } from "react";
import type { AuditoriumSpec } from "@/engine/auditorium/schema";
import { obstacleNearSeat } from "@/engine/auditorium/map";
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
  spec?: AuditoriumSpec;
  selectedIds: string[];
  groupPreviewIds?: string[];
  acousticColors?: Record<string,string>;
  onToggle: (id: string) => void;
  onHover?: (id: string | null) => void;
  /** Smaller cells for the in-3D side panel. */
  compact?: boolean;
  /** Scraped layouts use zero when the booking page did not expose a price. */
  embed?: boolean;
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
    // A crisp emerald hairline matches how BookMyShow marks a free seat.
    available:
      "border-emerald-600 bg-paper-50 text-slate-800 hover:border-crimson-500 hover:bg-crimson-50",
    selected: "border-crimson-600 bg-crimson-500 text-paper-50",
    locked: "border-warn bg-warn/20 text-warn cursor-not-allowed",
    booked:
      "border-paper-400/70 bg-paper-300 text-paper-500/80 cursor-not-allowed",
  },
  dark: {
    available:
      "border-emerald-600/80 bg-ink-700 text-paper-100 hover:border-emerald-500 hover:bg-ink-600",
    // Bright coral-red, unmistakable against both the free and taken tiles.
    selected: "border-crimson-400 bg-crimson-500 text-paper-50",
    locked: "border-warn/70 bg-warn/25 text-warn cursor-not-allowed",
    // Clearly muted: darker fill than an available seat, dimmed glyph.
    booked:
      "border-ink-800 bg-ink-950 text-slate-700 cursor-not-allowed",
  },
} as const;

function SeatMatrix({
  layout,
  spec,
  selectedIds,
  groupPreviewIds = [],
  acousticColors,
  onToggle,
  onHover,
  compact = false,
  embed = false,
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

  /* The screen sits at the front-row end of the house, so the front row
     renders at the top of the panel, directly under the screen bar — the
     same orientation BookMyShow prints. Grids are authored the way a
     booking page lists them (back row first), so reverse on the way out
     unless the grid declares itself front-to-back. */
  const displayRows = useMemo(
    () =>
      grid.rowOrder === "frontToBack" ? grid.rows : [...grid.rows].reverse(),
    [grid]
  );

  const cols = Math.max(1, usedCols.max - usedCols.min + 1);
  /* The two-digit clip: with `overflow-hidden` on a 21px tile the tens digit of
     "20" was cut off and the cell read as "0". The floor is now 26px wide and
     nothing truncates: the digits are `tabular-nums` at 10px with a hair of
     side padding, so "10" through "25" always render whole. */
  const cell = compact ? 26 : 28;
  const height = compact ? 24 : 26;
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
        {displayRows.map((entry, entryIndex) => {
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

          const zone = spec?.zones.find(z=>z.id===spec.rows.find(r=>r.label===entry.label)?.zoneId);
          const previous=displayRows[entryIndex-1];
          const previousZone=previous?.kind==='row' ? spec?.rows.find(r=>r.label===previous.label)?.zoneId : undefined;
          return (
            <Fragment key={entry.label}>
            {zone && zone.id!==previousZone && <div className="mt-2 px-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{zone.kind==='balcony'?'Balcony':'Main Floor'}</div>}
            <div className="flex items-center gap-2">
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
                      aria-label={`Seat ${seat.id}, ${embed ? "" : `${seat.category}, `}${seat.tierLabel}, ${embed && seat.price <= 0 ? "price unavailable" : `₹${seat.price}`}, ${seat.accessibility === "wheelchair" ? "wheelchair bay, " : seat.accessibility === "companion" ? "companion seat, " : ""}${spec && obstacleNearSeat(spec,seat) ? "near obstacle, " : ""}${embed && seat.status === "booked" ? "unavailable or unconfirmed" : seat.status}${seat.best ? ", recommended best" : ""}`}
                      title={`Row ${seat.row} · Seat ${seat.label || seat.number} · ${seat.tierLabel} · ${embed && seat.price <= 0 ? "Price unavailable" : `₹${seat.price}`}${
                        seat.status === "booked"
                          ? embed ? " · Unavailable or unconfirmed" : " · Occupied"
                          : seat.status === "locked"
                          ? " · On hold"
                          : ""
                      }`}
                      className={`flex min-w-[26px] shrink-0 items-center justify-center whitespace-nowrap rounded-sm border px-0.5 font-mono font-medium leading-none tabular-nums transition-colors duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                        palette[state]
                      } ${groupPreviewIds.includes(seat.id) ? 'ring-2 ring-sky-400' : seat.best && !selected ? 'ring-2 ring-amber-400' : ''}`}
                      style={{
                        width: cell,
                        height,
                        fontSize: 10,
                        letterSpacing: "-0.02em",
                        backgroundColor: !selected && acousticColors?.[seat.id] ? acousticColors[seat.id] : undefined,
                      }}
                    >
                      {/* The printed label, so a right-to-left hall shows its
                          own numbering and a wheelchair space shows `W1`. */}
                      {seat.status === "booked" ? "×" : seat.accessibility === "wheelchair" ? "♿" : seat.accessibility === "companion" ? `C${seat.label}` : spec && obstacleNearSeat(spec,seat) ? `•${seat.label}` : seat.label || seat.number}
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
            </Fragment>
          );
        })}
      </div>
      {spec && <p className="mt-2 px-2 text-[10px] text-slate-400">♿ Wheelchair bay · C Companion · • Near obstacle</p>}
    </div>
  );
}

/**
 * Screen bar.
 *
 * A flat trapezoid in two tones with a mono caption. No gradient mesh, no
 * glow: the shape alone reads as a cinema screen.
 */
export default memo(SeatMatrix);

export function ScreenBar({
  label,
  tone = "light",
  curved = false,
}: {
  label: string;
  tone?: "light" | "dark";
  curved?: boolean;
}) {
  return (
    <div className="mx-auto w-full max-w-md px-4">
      <svg viewBox="0 0 400 26" className="w-full" aria-hidden>
        <path d={curved ? "M10 22 Q 200 2 390 22 L 390 16 Q 200 -4 10 16 Z" : "M10 20 L390 20 L390 14 L10 14 Z"} fill="#C8C4B8" />
        <path d={curved ? "M10 16 Q 200 -4 390 16" : "M10 14 L390 14"} stroke="#AE4B45" strokeWidth="1.5" fill="none" />
      </svg>
      <p
        className={`mt-1 text-center font-mono text-[9px] font-medium uppercase tracking-[0.3em] ${
          tone === "dark" ? "text-slate-300" : "text-slate-500"
        }`}
      >
        {label}
      </p>
    </div>
  );
}
