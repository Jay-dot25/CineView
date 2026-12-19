import type {
  AuditoriumGrid,
  GridLayout,
  GridRowEntry,
  GridRowSlot,
  Seat,
  SeatStatus,
  ScreenPreset,
  SeatCategory,
} from "@/types";

export type { GridLayout, GridRowSlot };

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: explicit 2D grid to 3D geometry engine
 * ---------------------------------------------------------------------------
 * The auditorium is authored as a literal seat matrix (`AuditoriumGrid`). This
 * module is the *only* place that turns that matrix into world coordinates, so
 * the 2D map and the 3D hall can never disagree:
 *
 *   2D map
 *          +-- buildGridLayout(grid): identical (col,row) to (x,z), risers,
 *   3D hall                                     aisles, tiers, seat numbering
 *
 * Rules, all derived from the matrix rather than assumed:
 *   • a `null` cell is void, no chair, no floor marker, just walkway;
 *   • a `{ kind: "aisle" }` row is a full-width cross-aisle with its own
 *     tread (so it also pushes every row behind it further back);
 *   • the house is centred on the *occupied* columns, so an asymmetric left
 *     wing sits to one side of the screen axis exactly as it does in 2D.
 *
 * Coordinate system (metres):
 *   +X = house right, -X = house left
 *   +Y = up (the front row's tread is y = 0)
 *   -Z = toward the screen, +Z = toward the rear
 * ---------------------------------------------------------------------------
 */

/* ------------------------------------------------------------------ */
/* Occupancy                                                           */
/* ------------------------------------------------------------------ */

/** Deterministic RNG (mulberry32) so 2D, 3D and the API always agree. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic occupancy for a showtime.
 *
 * A single global ratio looks nothing like a real hall, where the middle fills
 * first and the front corners stay empty. We therefore blend a radial
 * "popularity" field with per-seat noise, which produces believable clusters.
 */
export function occupancyFor(
  showtimeId: string,
  row: string,
  col: number,
  occupancy: number,
  centreCol: number,
  totalRows: number
): SeatStatus {
  const rng = mulberry32(hashString(`${showtimeId}:${row}:${col}`));
  // Centrality: seats near the middle of the house are in demand; the front
  // corners and side wings stay empty longest.
  const dx = Math.abs(col - centreCol) / Math.max(4, centreCol);
  const centrality = Math.max(0, 1 - dx * 0.8);
  // Probability is calibrated so the *mean* over the house reproduces the
  // requested occupancy, the pills in the listing then tell the truth.
  const p = Math.min(0.97, occupancy * (0.56 + 0.66 * centrality));
  void totalRows;
  return rng() < p ? "booked" : "available";
}

/* ------------------------------------------------------------------ */
/* Layout builder                                                      */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const clamp01 = (v: number) => clamp(v, 0, 1);

/**
 * The calibrated row pitch: authored spacing is pulled into the 1.08–1.15 m
 * band real cinemas use, so a scraped map authored at 0.95 m and a built-in
 * hall at 1.05 m both rake like a cinema rather than a corridor.
 */
export function effectiveRowPitch(grid: AuditoriumGrid): number {
  return clamp(grid.rowSpacing, 1.08, 1.15);
}

/**
 * The screen as the user currently has it sized: the HUD multiplier scales
 * width and height together, growing upward from the fixed stage line.
 * Consumers (screen mesh, bounce light, camera aim, scoring) all read this
 * so there is exactly one definition of "the screen right now".
 */
export function scaledScreen(
  layout: GridLayout,
  scale: number
): { width: number; height: number; bottom: number; center: { x: number; y: number; z: number } } {
  const width = layout.screenWidth * scale;
  const height = layout.screenHeight * scale;
  return {
    width,
    height,
    bottom: layout.screenBottom,
    center: { x: 0, y: layout.screenBottom + height / 2, z: layout.screenZ },
  };
}

export function buildGridLayout(
  grid: AuditoriumGrid,
  showtimeId?: string,
  occupancy = 0.3
): GridLayout {
  const {
    gridCols,
    seatPitch,
    aisleRowDepth,
    riserHeight,
    startZ,
  } = grid;
  const rowSpacing = effectiveRowPitch(grid);

  // --- 1. which columns actually hold seats? -------------------------
  const occupiedCols: number[] = [];
  for (let c = 0; c < gridCols; c++) {
    const used = grid.rows.some((r) => r.kind === "row" && r.cells[c] != null);
    if (used) occupiedCols.push(c);
  }
  const firstCol = occupiedCols[0] ?? 0;
  const lastCol = occupiedCols[occupiedCols.length - 1] ?? gridCols - 1;

  // Centre the *occupied* block on x = 0; void columns keep their pitch so an
  // asymmetric wing lands off-axis, just like the printed layout.
  const centreCol = (firstCol + lastCol) / 2;
  const colX: number[] = [];
  for (let c = 0; c < gridCols; c++) colX.push((c - centreCol) * seatPitch);
  const width = (lastCol - firstCol + 1) * seatPitch + grid.sideMargin * 2;

  // --- 2. physical order ---------------------------------------------
  // Grids are authored the way a booking page prints them: index 0 is the
  // BACK row. The rake therefore has to be built the other way round, from the
  // screen backwards, otherwise Row Z (the gold back row) would end up in
  // front of Row AA.
  const seatRowEntries = grid.rows
    .map((entry, index) => ({ entry, index }))
    .filter((x) => x.entry.kind === "row");
  const totalSeatRows = seatRowEntries.length;

  /** Physical index 0 = front row (lowest, nearest the screen). */
  const physicalIndex = (listIndex: number): number => {
    const k = seatRowEntries.findIndex((x) => x.index === listIndex);
    if (k < 0) return 0;
    return grid.rowOrder === "frontToBack" ? k : totalSeatRows - 1 - k;
  };

  /**
   * The aisle's position on the rake: it sits just in front of the next seat
   * row in printed order (or one above the last row when it ends the list).
   */
  const aisleAnchor = (listIndex: number): number => {
    const backToFront = grid.rowOrder !== "frontToBack";
    void backToFront;
    for (let i = listIndex + 1; i < grid.rows.length; i++) {
      if (grid.rows[i].kind === "row") return physicalIndex(i);
    }
    // Trailing aisle (behind the last printed row): anchor one step further.
    for (let i = listIndex - 1; i >= 0; i--) {
      if (grid.rows[i].kind === "row") return physicalIndex(i) + 1;
    }
    return 0;
  };

  // Walk the house front to back so the rake and Z advance monotonically.
  // Seat rows sort by physical index; an aisle is emitted immediately *before*
  // the seat row that follows it in the grid, which keeps the printed order for
  // grids authored back-to-front (an aisle between F and E lands between them).
  // Sort key: seat rows use their physical index; an aisle uses the index of
  // the row in front of it plus 0.5, which places it exactly between the two
  // rows it separates.
  const sortKey = (i: number) =>
    grid.rows[i].kind === "row" ? physicalIndex(i) : aisleAnchor(i) + 0.5;

  const order = [...grid.rows.keys()].sort((a, b) => {
    const pa = sortKey(a);
    const pb = sortKey(b);
    if (pa !== pb) return pa - pb;
    return a - b;
  });

  const seats: Seat[] = [];
  const slots: GridRowSlot[] = new Array(grid.rows.length);
  const aisleSlots: GridRowSlot[] = [];
  const verticalAisles: { x: number; z: number; width: number }[] = [];
  const tierById = new Map(grid.tiers.map((t) => [t.id, t]));

  /* Progressive stadium rake: the front rows climb gently (a front-row
     viewer should not feel perched on a shelf) and each step grows through
     the middle and back, so the rear rake looks down over the heads in
     front toward the screen. Cumulative, so the floor stays monotonic. */
  const riserStep = (physicalRow: number): number => {
    const t =
      totalSeatRows > 1 ? physicalRow / (totalSeatRows - 1) : 0;
    return riserHeight * (0.72 + 0.56 * clamp01(t));
  };
  const rowTreadY = (physicalRow: number): number => {
    let y = 0;
    for (let k = 1; k <= physicalRow; k++) y += riserStep(k - 1);
    return y;
  };

  let cursorZ = startZ;
  let prevTopY = 0;

  for (const listIndex of order) {
    const entry = grid.rows[listIndex];

    if (entry.kind === "aisle") {
      // Solid landing at the level of the row in front: you walk along it, then
      // step up into the row behind.
      // The landing sits at the level of the row in front of it; the row behind
      // then steps up one riser off the landing.
      const anchor = Math.ceil(aisleAnchor(listIndex));
      const landingY = rowTreadY(Math.max(0, anchor));
      const slot: GridRowSlot = {
        index: listIndex,
        entry,
        seatRowIndex: anchor,
        y: landingY,
        z: cursorZ,
        depth: aisleRowDepth,
      };
      slots[listIndex] = slot;
      aisleSlots.push(slot);
      cursorZ += aisleRowDepth;
      continue;
    }

    const p = physicalIndex(listIndex);
    const y = rowTreadY(p);
    const slot: GridRowSlot = {
      index: listIndex,
      entry,
      seatRowIndex: p,
      y,
      z: cursorZ,
      depth: rowSpacing,
    };
    slots[listIndex] = slot;

    // Interior void runs in this row (seats on both sides) become walkways.
    {
      let runStart: number | null = null;
      for (let c = 0; c <= gridCols; c++) {
        const isVoid = c < gridCols ? entry.cells[c] == null : true;
        if (isVoid && runStart === null) runStart = c;
        if (!isVoid && runStart !== null) {
          const runEnd = c - 1;
          if (runStart > 0 && runEnd < gridCols - 1) {
            verticalAisles.push({
              x: (colX[runStart - 1] + colX[c]) / 2,
              z: cursorZ,
              width: (runEnd - runStart + 1) * seatPitch,
            });
          }
          runStart = null;
        }
      }
    }

    // Printed seat labels can repeat within a row when a hall numbers its
    // blocks independently; ids must still be unique per screen. The label,
    // never the column, is what the id is built from: Cinepolis prints 20 on
    // the leftmost seat of a row and 1 on the rightmost.
    const labelCounts = new Map<string, number>();
    entry.cells.forEach((cell) => {
      if (!cell) return;
      const label = cell.label ?? String(cell.number);
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    });
    const duplicateLabels = new Set<string>();
    labelCounts.forEach((n, label) => {
      if (n > 1) duplicateLabels.add(label);
    });

    entry.cells.forEach((cell, c) => {
      if (!cell) return;
      const tier = tierById.get(cell.tier);
      const category: SeatCategory = tier?.category ?? "Executive";
      const status: SeatStatus = showtimeId
        ? occupancyFor(showtimeId, entry.label, c, occupancy, centreCol, totalSeatRows)
        : "available";
      const label = cell.label ?? String(cell.number);
      const idSuffix = duplicateLabels.has(label) ? `${label}c${c + 1}` : label;
      seats.push({
        id: `${entry.label}-${idSuffix}`,
        row: entry.label,
        number: cell.number,
        label,
        category,
        tier: cell.tier,
        tierLabel: tier?.label ?? cell.tier,
        price: tier?.price ?? 0,
        gridCol: c,
        gridRow: listIndex,
        x: colX[c],
        y,
        z: cursorZ,
        status,
        score: 0,
        best: false,
      });
    });

    prevTopY = y;
    cursorZ += rowSpacing;
  }

  const seatSlots = slots.filter((s) => s.entry.kind === "row");
  const backZ = seatSlots.reduce((m, s) => Math.max(m, s.z), startZ);
  const backY = seatSlots.reduce((m, s) => Math.max(m, s.y), 0);

  // Deduplicate per-row walkway runs into one span per aisle line.
  const aisleKey = new Set<string>();
  const dedupedAisles: { x: number; z: number; width: number }[] = [];
  for (const a of verticalAisles) {
    const key = `${a.x.toFixed(2)}:${a.width.toFixed(2)}`;
    if (aisleKey.has(key)) continue;
    aisleKey.add(key);
    dedupedAisles.push(a);
  }

  // --- 3. screen, shell, bounds -------------------------------------
  /* SMPTE/THX-inspired dynamic screen, sized from the *seating* width:
     a 355-seat Laser hall gets the wall-to-wall picture it was built for,
     a small single screen does not get a giant one. Wide houses run a
     wider aspect (up to 2.35:1), narrow houses the classic 1.85:1. */
  const screenRatio = 0.85 + 0.07 * clamp01((width - 10) / 8);
  const screenWidth = clamp(width * screenRatio, 4, width * 0.92);
  const aspect =
    screenWidth >= 11 ? 2.15 + 0.2 * clamp01((screenWidth - 11) / 6) : 1.85;
  const screenHeight = screenWidth / aspect;

  /* Front-row throw scales with the picture (~0.8 × screen width): row 0
     lands at a believable 22–30° upward gaze on the screen centre and a
     ~64° horizontal field, instead of sitting flat against the wall or
     floating too far back to read the edges. */
  const throwDist = clamp(screenWidth * 0.8, 3.2, 16);
  const screenZ = startZ - throwDist;

  /* Large screens are mounted high, PLF-style: raising the stage line with
     the picture keeps row 0's neck angle inside the comfortable band even
     when the screen spans the hall. */
  const screenBottom = 1.55 + Math.max(0, screenWidth - 8.5) * 0.2;
  const screenCenter = {
    x: 0,
    y: screenBottom + screenHeight / 2,
    z: screenZ,
  };

  const zMin = screenZ - 1.6;
  const zMax = backZ + Math.max(2.6, rowSpacing * 1.8);
  const depth = zMax - zMin;

  return {
    grid,
    seats,
    slots,
    aisleSlots,
    colX,
    verticalAisles: dedupedAisles,
    width,
    ceilingHeight: grid.ceilingHeight,
    zMin,
    zMax,
    depth,
    centerZ: (zMin + zMax) / 2,
    screenZ,
    screenWidth,
    screenHeight,
    screenBottom,
    screenCenter,
    backY,
  };
}

/* ------------------------------------------------------------------ */
/* Adapter for the scoring / camera modules                            */
/* ------------------------------------------------------------------ */

/**
 * Project a grid into the row-table shape that `seatScoring`, `CameraRig` and
 * `CinemaEnvironment` understand. Seat *positions* always come from
 * `buildGridLayout`; this table only carries row ordering + extents.
 */
export function presetFromLayout(layout: GridLayout): ScreenPreset {
  const { grid } = layout;
  const seatRows = layout.slots.filter(
    (s) => s.entry.kind === "row"
  ) as GridRowSlot[];

  const rows = seatRows.map((slot) => {
    const entry = slot.entry as Extract<GridRowEntry, { kind: "row" }>;
    const counts = new Map<string, number>();
    entry.cells.forEach((c) => {
      if (c) counts.set(c.tier, (counts.get(c.tier) ?? 0) + 1);
    });
    // Dominant tier decides the row's nominal category.
    let bestTier = "";
    let bestCount = -1;
    counts.forEach((n, id) => {
      if (n > bestCount) {
        bestCount = n;
        bestTier = id;
      }
    });
    const tier = grid.tiers.find((t) => t.id === bestTier);
    return {
      label: entry.label,
      category: tier?.category ?? ("Executive" as SeatCategory),
      seats: entry.cells.filter(Boolean).length,
    };
  });

  const pricing: Record<SeatCategory, number> = {
    Normal: 0,
    Executive: 0,
    Premium: 0,
    Recliner: 0,
  };
  for (const t of grid.tiers) {
    if (!pricing[t.category] || t.price > pricing[t.category]) {
      pricing[t.category] = t.price;
    }
  }

  return {
    id: grid.id,
    name: grid.screenName,
    label: grid.format,
    badge: grid.format,
    format: `${grid.screenName} · ${grid.format}`,
    auditorium: { width: layout.width, ceilingHeight: layout.ceilingHeight },
    screen: {
      width: layout.screenWidth,
      height: layout.screenHeight,
      bottomElevation: layout.screenBottom,
      z: layout.screenZ,
    },
    rows,
    layout: {
      startZ: grid.startZ,
      rowSpacing: effectiveRowPitch(grid),
      riserHeight: grid.riserHeight,
      seatPitch: grid.seatPitch,
      centerAisleGap: grid.seatPitch,
      sideAisleGap: grid.sideMargin,
    },
    pricing,
    bookedRatio: 0.3,
    scoring: {
      // Design row ≈ two thirds back, measured on seat rows only.
      designRowFraction: 0.66,
    },
  };
}

/* ------------------------------------------------------------------ */
/* 2D helpers                                                          */
/* ------------------------------------------------------------------ */

/** Seats grouped by row label, preserving matrix order. */
export function seatsByRow(layout: GridLayout): Map<string, Seat[]> {
  const map = new Map<string, Seat[]>();
  for (const s of layout.seats) {
    if (!map.has(s.row)) map.set(s.row, []);
    map.get(s.row)!.push(s);
  }
  return map;
}
