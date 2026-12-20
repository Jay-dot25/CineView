import type { GridLayout, GridRowSlot, GridSeatRow } from "@/types";

/**
 * ---------------------------------------------------------------------------
 * Grid to 3D scene adapters
 * ---------------------------------------------------------------------------
 * The auditorium shell must reflect the *printed* layout, not an idealised
 * one. These helpers turn the resolved matrix into the pieces the scene draws:
 *
 *   • one carpeted tread per seat row, spanning only the columns that row
 *     actually uses (an asymmetric wing leaves genuine walkway beside it),
 *   • one wider landing per cross-aisle,
 *   • one floor strip per void-column run (the vertical aisles).
 * ---------------------------------------------------------------------------
 */

export interface Tread {
  key: string;
  /** World centre X of the tread (not necessarily 0, asymmetric houses). */
  centerX: number;
  /** Centre Y of the box. */
  centerY: number;
  /** Height of the box (top surface minus the ground). */
  height: number;
  /** Top surface Y. */
  topY: number;
  z: number;
  width: number;
  depth: number;
  color: string;
}

/** A walkway strip lying on one row's tread (the void columns of that row). */
export interface Walkway {
  key: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  /** Row the strip belongs to, for the per-row step light. */
  rowIndex: number;
}

/** Inclusive column range used by a row, or null when the row is empty. */
export function rowSpan(row: GridSeatRow): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = -1;
  row.cells.forEach((c, i) => {
    if (!c) return;
    min = Math.min(min, i);
    max = Math.max(max, i);
  });
  return max < 0 ? null : { min, max };
}

/**
 * Void-column runs inside one row, in world space.
 *
 * A run is *interior* when it is bounded by a seat on both sides (a centre
 * aisle) or when it is a genuine cutout beside the seats (the left notch of
 * SC 3). Outer padding with no seats on either side is not a walkway.
 */
export function rowWalkwayRuns(
  layout: GridLayout,
  row: GridSeatRow
): { x: number; width: number; cols: number[] }[] {
  const { grid, colX } = layout;
  const pitch = layout.seatPitch;
  const out: { x: number; width: number; cols: number[] }[] = [];
  let start: number | null = null;

  const push = (from: number, to: number) => {
    const cols: number[] = [];
    for (let c = from; c <= to; c++) cols.push(c);
    // Interior runs take their exact world width from the flanking seat
    // centres (1.20 m for a parametric aisle, seat-pitch multiples for a
    // per-row notch); outer padding keeps the authored column count.
    if (from > 0 && to + 1 < grid.gridCols) {
      out.push({
        x: (colX[from - 1] + colX[to + 1]) / 2,
        width: colX[to + 1] - colX[from - 1] - pitch,
        cols,
      });
      return;
    }
    out.push({
      x: (colX[from] + colX[to]) / 2,
      width: cols.length * pitch,
      cols,
    });
  };

  for (let c = 0; c <= grid.gridCols; c++) {
    const isVoid = c < grid.gridCols ? row.cells[c] == null : true;
    if (isVoid && start === null) start = c;
    if (!isVoid && start !== null) {
      push(start, c - 1);
      start = null;
    }
  }
  return out;
}

/**
 * Treads for every row, ordered front to back.
 *
 * Each tread is a solid terrace from the ground up to that row's seat height , 
 * exactly how a real raked auditorium is built. That means there is never a
 * floating slab, a seam between rows, or a hole under a cross-aisle landing.
 *
 * The footprint spans the row's occupied columns, so the asymmetric wing of
 * SC 3 produces a genuinely narrower front-of-house and a wider back-of-house.
 */
export function treadsFromLayout(layout: GridLayout): Tread[] {
  const { colX } = layout;
  const pitch = layout.seatPitch;
  const lip = pitch * 0.18;
  const out: Tread[] = [];

  layout.slots.forEach((slot) => {
    if (slot.entry.kind === "aisle") {
      // Cross-aisle: a full-width solid landing at its own level.
      const height = Math.max(0.18, slot.y);
      out.push({
        key: `aisle-${slot.index}`,
        centerX: 0,
        centerY: slot.y - height / 2,
        height,
        topY: slot.y,
        z: slot.z,
        width: layout.width,
        depth: slot.depth,
        color: "#0e1116",
      });
      return;
    }

    // The front row (y = 0) *is* the floor, the hall's floor plane is its
    // tread, so emitting a slab there would dip below ground level.
    if (slot.y <= 1e-6) return;

    const span = rowSpan(slot.entry);
    if (!span) return;
    const left = colX[span.min] - pitch / 2 - lip;
    const right = colX[span.max] + pitch / 2 + lip;
    const height = slot.y;
    out.push({
      key: `row-${slot.index}`,
      centerX: (left + right) / 2,
      centerY: slot.y - height / 2,
      height,
      topY: slot.y,
      z: slot.z,
      width: right - left,
      depth: slot.depth,
      color: "#171a20",
    });
  });

  // Render order should follow the house, front to back.
  out.sort((a, b) => a.z - b.z);
  return out;
}

/**
 * Walkway strips painted on each stepped tread: the void columns of every row
 * plus the full width of each cross-aisle. Because they are per-row, they step
 * with the rake instead of floating above it.
 */
export function walkwaysFromLayout(layout: GridLayout): Walkway[] {
  const out: Walkway[] = [];

  layout.slots.forEach((slot) => {
    if (slot.entry.kind === "aisle") {
      out.push({
        key: `wa-aisle-${slot.index}`,
        x: 0,
        y: slot.y + 0.008,
        z: slot.z,
        width: layout.width - 0.5,
        depth: slot.depth * 0.94,
        rowIndex: slot.index,
      });
      return;
    }
    const runs = rowWalkwayRuns(layout, slot.entry);
    const span = rowSpan(slot.entry);
    runs.forEach((run, i) => {
      // Ignore padding outside the row's seat span unless it is a real notch
      // (i.e. it touches seats on at least one side).
      const touchesSeats =
        span !== null &&
        (run.cols[run.cols.length - 1] + 1 === span.min ||
          run.cols[0] - 1 === span.max ||
          (run.cols[0] >= span.min && run.cols[run.cols.length - 1] <= span.max));
      if (!touchesSeats) return;
      out.push({
        key: `wa-${slot.index}-${i}`,
        x: run.x,
        y: slot.y + 0.008,
        z: slot.z,
        width: Math.max(0.3, run.width - 0.02),
        depth: slot.depth * 0.9,
        rowIndex: slot.index,
      });
    });
  });

  return out;
}

/** Row slots that carry seats, resolved. Used by the visual audit script. */
export function seatRowSlots(layout: GridLayout): GridRowSlot[] {
  return layout.slots.filter((s) => s.entry.kind === "row");
}
