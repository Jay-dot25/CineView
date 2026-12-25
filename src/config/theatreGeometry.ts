import type {
  AuditoriumGrid,
  GridLayout,
  GridRowEntry,
  GridRowSlot,
  Seat,
  SeatStatus,
  ScreenPreset,
  SeatCategory,
  SeatMetrics,
  ComfortClass,
} from "@/types";
import { UNIC } from "@/config/theatreConfig";
import { legacyPlanarProjection } from "@/engine/viewing/optics";

export type { GridLayout, GridRowSlot };

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: explicit 2D grid → UNIC / IS 4878 / SMPTE EG 18 geometry
 * ---------------------------------------------------------------------------
 * The auditorium is authored as a literal seat matrix (`AuditoriumGrid`).
 * This module is the *only* place that turns that matrix into world
 * coordinates, so the 2D map and the 3D hall can never disagree:
 *
 *   2D map
 *          +-- buildGridLayout(grid): identical (col,row) to (x,z), risers,
 *   3D hall                                     aisles, tiers, seat numbering
 *
 * Rules, all derived from the matrix rather than assumed:
 *   • a `null` cell is void, no chair, no floor marker, just walkway;
 *   • a `{ kind: "aisle" }` row is a full-width cross-aisle with a 1.00 m
 *     landing (so it also pushes every row behind it further back);
 *   • the house is centred on the *occupied* columns, so an asymmetric left
 *     wing sits to one side of the screen axis exactly as it does in 2D;
 *   • seat pitch, row pitch, screen size and every platform height come from
 *     the UNIC parametric solver for this hall's seat count — the authored
 *     rowSpacing / startZ / screenWidth are reference data, not the rake.
 *
 * Coordinate system (metres, spec → Three.js mapping):
 *   +X = house right, -X = house left        (spec X → X)
 *   +Y = up (front row's platform is y = 0)  (spec Z → Y)
 *   z  = depth from the screen plane: the screen sits at z = 0 and the
 *        audience extends toward +Z          (spec Y → Z)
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
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

const clamp01 = (v: number) => clamp(v, 0, 1);

const DEG = 180 / Math.PI;

/** Round to millimetres — the geometry speaks in 1 mm resolution. */
export function r3(v: number): number {
  return Math.round(v * 1e3) / 1e3;
}

/**
 * Round a platform height UP to the next 10 mm step (spec `ROUND = 0.010`,
 * −1e-9 guards against binary noise pushing an exact multiple over the edge).
 */
export function roundUp(v: number, step = UNIC.ROUND): number {
  return Math.round(Math.ceil(v / step - 1e-9) * step * 1000) / 1000;
}

/** Count every real seat cell in the grid. */
export function countSeats(grid: AuditoriumGrid): number {
  let n = 0;
  for (const row of grid.rows) {
    if (row.kind !== "row") continue;
    for (const cell of row.cells) {
      if (cell) n += 1;
    }
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* UNIC / IS 4878 parametric solver                                    */
/* ------------------------------------------------------------------ */

/**
 * Piecewise-linear ergonomic parameters driven by seat count, anchored at
 * the three DRM reference counts (98 / 216 / 392) exactly as specified:
 *
 *   ≤216  t = clamp((sc − 98) / 118, 0, 1)
 *         seatPitch 0.55 · rowPitch 1.00→1.10 · screenBottomZ 0.90→1.00
 *         rearClear 1.20
 *   >216  t = clamp((sc − 216) / 176, 0, 1)
 *         seatPitch 0.55→0.60 · rowPitch 1.10→1.20 · screenBottomZ 1.00→1.10
 *         rearClear 1.20→1.50
 */
export interface ParametricParams {
  seatPitch: number;
  rowPitch: number;
  screenBottomZ: number;
  rearClear: number;
}

export function ergoParams(seatCount: number): ParametricParams {
  if (seatCount <= UNIC.DRM.M) {
    const t = clamp01((seatCount - UNIC.DRM.S) / (UNIC.DRM.M - UNIC.DRM.S));
    return {
      seatPitch: 0.55,
      rowPitch: 1.0 + 0.1 * t,
      screenBottomZ: 0.9 + 0.1 * t,
      rearClear: 1.2,
    };
  }
  const t = clamp01((seatCount - UNIC.DRM.M) / (UNIC.DRM.L - UNIC.DRM.M));
  return {
    seatPitch: 0.55 + 0.05 * t,
    rowPitch: 1.1 + 0.1 * t,
    screenBottomZ: 1.0 + 0.1 * t,
    rearClear: 1.2 + 0.3 * t,
  };
}

/** Row pitch of a grid's seats — the parametric pitch for its seat count. */
export function effectiveRowPitch(grid: AuditoriumGrid): number {
  return ergoParams(countSeats(grid)).rowPitch;
}

/* ------------------------------------------------------------------ */
/* Exact UNIC viewing metrics                                          */
/* ------------------------------------------------------------------ */

const CLASS_RANK: Record<ComfortClass, number> = {
  Good: 0,
  Acceptable: 1,
  Poor: 2,
  Unacceptable: 3,
};

function worstClass(a: ComfortClass, b: ComfortClass): ComfortClass {
  return CLASS_RANK[a] >= CLASS_RANK[b] ? a : b;
}

/**
 * Worst-of-four comfort classification (IS 4878 §9.6): every seat takes the
 * class of its weakest check across C-value, off-axis angle, vertical top
 * angle and horizontal field of view. Row 1 has no row in front, so the
 * C check does not apply there.
 */
export function classifyComfort(m: {
  hfov: number;
  vertTop: number;
  offAxis: number;
  cValueMm: number | null;
}): ComfortClass {
  let cls: ComfortClass = "Good";
  if (m.cValueMm !== null) {
    const c = m.cValueMm;
    cls = worstClass(
      cls,
      c >= 150 ? "Good" : c >= 120 ? "Acceptable" : c >= 90 ? "Poor" : "Unacceptable",
    );
  }
  const o = Math.abs(m.offAxis);
  cls = worstClass(
    cls,
    o <= 15 ? "Good" : o <= 25 ? "Acceptable" : o <= 35 ? "Poor" : "Unacceptable",
  );
  cls = worstClass(
    cls,
    m.vertTop <= 30
      ? "Good"
      : m.vertTop <= 35
        ? "Acceptable"
        : m.vertTop <= 45
          ? "Poor"
          : "Unacceptable",
  );
  const f = m.hfov;
  cls = worstClass(
    cls,
    f >= 40 && f <= 55
      ? "Good"
      : f >= 30 && f <= 65
        ? "Acceptable"
        : f >= 25 && f <= 80
          ? "Poor"
          : "Unacceptable",
  );
  return cls;
}

/**
 * Exact per-seat viewing geometry (UNIC / IS 4878 / SMPTE EG 18 §9):
 *
 *   hfov       = atan2(W/2 − X, Y) − atan2(−W/2 − X, Y)
 *   vertCenter = atan2(Zc − Ze, √(X² + Y²))      (αc)
 *   vertTop    = atan2(Zt − Ze, √(X² + Y²))      (αt)
 *   offAxis    = atan(|X| / Y)
 *   distortion = 1 / cos α
 *   C          = Zb + (Ze − Zb)·(Y_prev / Y) − Ze_prev   (mm)
 *   dist3D     = √(X² + Y² + (Zc − Ze)²)
 *
 * `pos` is the seat's world point: x lateral, y platform height, z distance
 * from the screen plane. `screen` carries the ACTIVE screen (scale applied):
 * width, bottom elevation and plane z. `prevRow` is the platform + distance
 * of the row in front (null on row 1).
 */
export function seatMetrics(
  pos: { x: number; y: number; z: number },
  screen: { width: number; height?: number; bottom: number; z: number },
  prevRow: { y: number; z: number } | null
): SeatMetrics {
  const metrics = legacyPlanarProjection(pos, screen, prevRow, UNIC.EYE_H);
  return { ...metrics, comfortClass: classifyComfort(metrics) };
}

/* ------------------------------------------------------------------ */
/* Layout builder — the full UNIC solver                               */
/* ------------------------------------------------------------------ */

/**
 * Build the complete auditorium layout: the seat span and room envelope
 * first, the screen from the UNIC width equations, then the exact C-value
 * rake recursion — every platform height is the smallest 10 mm step that
 * keeps ≥150 mm of sightline clearance over the eyes of the row in front.
 * Unsurveyed embed maps can instead opt into an estimated fixed stadium rise.
 *
 * Physical order (0 = front) drives the recursion regardless of how the
 * source grid lists its rows (BMS/District deliver back-to-front).
 */
/** Unsurveyed external maps use explicit architectural estimates. */
export const SYNTHETIC_STAGE = { firstRowSetback: 4.8, screenBottom: 1.65 } as const;

export function buildGridLayout(
  grid: AuditoriumGrid,
  showtimeId?: string,
  occupancy = 0.3,
  options: { estimatedRiser?: number; firstRowSetback?: number; screenBottom?: number } = {}
): GridLayout {
  const { gridCols } = grid;
  const P = ergoParams(countSeats(grid));
  const seatPitch = P.seatPitch;
  const rowPitch = P.rowPitch;

  // --- 1. which columns actually hold seats? -------------------------
  const colHasSeat: boolean[] = [];
  const occupiedCols: number[] = [];
  for (let c = 0; c < gridCols; c++) {
    const used = grid.rows.some((r) => r.kind === "row" && r.cells[c] != null);
    colHasSeat[c] = used;
    if (used) occupiedCols.push(c);
  }
  const firstCol = occupiedCols[0] ?? 0;
  const lastCol = occupiedCols[occupiedCols.length - 1] ?? gridCols - 1;
  const centreCol = (firstCol + lastCol) / 2;

  // Interior columns with no seat cell in ANY row are full-height aisles.
  const colIsAisle: boolean[] = [];
  for (let c = 0; c < gridCols; c++) {
    colIsAisle[c] = !colHasSeat[c] && c > firstCol && c < lastCol;
  }

  // Sequential placement: seat columns advance by the parametric pitch, an
  // interior aisle run collapses to one 1.20 m walkway, then the occupied
  // span is centred on X = 0 (edge padding stays outside the span).
  const colX: number[] = new Array(gridCols).fill(0);
  {
    let cursor = 0;
    let c = 0;
    while (c < gridCols) {
      if (colIsAisle[c]) {
        const start = c;
        while (c < gridCols && colIsAisle[c]) c += 1;
        const k = c - start;
        for (let i = 0; i < k; i++) {
          colX[start + i] = cursor + (UNIC.AISLE_W * (i + 0.5)) / k;
        }
        cursor += UNIC.AISLE_W;
      } else {
        colX[c] = cursor + seatPitch / 2;
        cursor += seatPitch;
        c += 1;
      }
    }
    const leftEdge = colX[firstCol] - seatPitch / 2;
    const rightEdge = colX[lastCol] + seatPitch / 2;
    const mid = (leftEdge + rightEdge) / 2;
    for (let i = 0; i < gridCols; i++) colX[i] -= mid;
  }

  const seatCols = occupiedCols.length;
  const aisleCols = colIsAisle.filter(Boolean).length;
  const spanWidth = seatCols * seatPitch + aisleCols * UNIC.AISLE_W;

  // Wall-side aisles keep a 1.20 m walkway on each flank (a1.5 m authored
  // side margin = 1.20 aisle + clearances); the room adds 0.10 m structure.
  const wallSideAisles = grid.sideMargin >= UNIC.AISLE_W - 1e-9;
  const seatingSpan =
    spanWidth + (wallSideAisles ? 2 * (UNIC.AISLE_W + 2 * UNIC.WALL_GAP) : 0);
  const width = r3(seatingSpan + 2 * UNIC.WALL_GAP);

  let seatHalfSpan = 0;
  for (let c = 0; c < gridCols; c++) {
    if (colHasSeat[c]) {
      seatHalfSpan = Math.max(seatHalfSpan, Math.abs(colX[c]) + seatPitch / 2);
    }
  }

  // --- 2. physical order ---------------------------------------------
  // Grids are authored the way a booking page prints them: index 0 is the
  // BACK row. The rake therefore has to be built the other way round, from
  // the screen backwards, otherwise Row Z (the gold back row) would end up
  // in front of Row AA.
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
  const sortKey = (i: number) =>
    grid.rows[i].kind === "row" ? physicalIndex(i) : aisleAnchor(i) + 0.5;

  const order = [...grid.rows.keys()].sort((a, b) => {
    const pa = sortKey(a);
    const pb = sortKey(b);
    if (pa !== pb) return pa - pb;
    return a - b;
  });

  // --- 3. screen base (UNIC width equations) --------------------------
  // Cross-aisles counted for depth are the ones that fall strictly between
  // two seat rows in the walk (a leading/trailing landing adds no depth).
  const walkSeatPos = order
    .map((i, k) => ({ k, seat: grid.rows[i].kind === "row" }))
    .filter((x) => x.seat);
  const firstSeatK = walkSeatPos[0]?.k ?? 0;
  const lastSeatK = walkSeatPos[walkSeatPos.length - 1]?.k ?? 0;
  const crossCount = order.reduce((n, i, k) => {
    return grid.rows[i].kind === "aisle" && k > firstSeatK && k <= lastSeatK
      ? n + 1
      : n;
  }, 0);

  const seatingDepth = (totalSeatRows - 1) * rowPitch + crossCount * UNIC.CROSS_AISLE;
  const wFromDepth = (0.6306 * seatingDepth) / (1 - 0.6306 * 0.6);
  const sc = countSeats(grid);
  const wT = clamp01((sc - UNIC.DRM.S) / (UNIC.DRM.L - UNIC.DRM.S));
  const wFromWidth = width * (0.63 + 0.09 * wT);
  const baseScreenW = clamp(
    Math.min(Math.max(wFromWidth, 0.85 * wFromDepth), width - UNIC.AISLE_W),
    5.5,
    18.0
  );
  const D1 = options.firstRowSetback !== undefined && Number.isFinite(options.firstRowSetback) && options.firstRowSetback > 0
    ? options.firstRowSetback : Math.max(0.6 * baseScreenW, 3.8);
  const screenBottom = options.screenBottom !== undefined && Number.isFinite(options.screenBottom) && options.screenBottom >= 0
    ? options.screenBottom : P.screenBottomZ;
  const screenHeight = baseScreenW / UNIC.ASPECT;
  const screenTop = screenBottom + screenHeight;

  // --- 4. walk: C-value rake recursion + seats ------------------------
  const seats: Seat[] = [];
  const slots: GridRowSlot[] = new Array(grid.rows.length);
  const aisleSlots: GridRowSlot[] = [];
  const verticalAisles: { x: number; z: number; width: number }[] = [];
  const tierById = new Map(grid.tiers.map((t) => [t.id, t]));

  /** Y (depth) and platform height per physical row index. */
  const rowY: number[] = new Array(totalSeatRows).fill(0);
  const plat: number[] = new Array(totalSeatRows).fill(0);

  let lastP = -1;
  let lastY = 0;
  let lastPlat = 0;
  let pendingCross = false;
  let started = false;
  let maxLandingEnd = -Infinity;

  for (const listIndex of order) {
    const entry = grid.rows[listIndex];

    if (entry.kind === "aisle") {
      // Solid 1.00 m landing between the row in front and the row behind:
      // you walk along it, then step up into the row behind.
      const z = started
        ? lastY + rowPitch / 2 + UNIC.CROSS_AISLE / 2
        : D1 - rowPitch / 2 - UNIC.CROSS_AISLE / 2;
      maxLandingEnd = Math.max(maxLandingEnd, z + UNIC.CROSS_AISLE / 2);
      const slot: GridRowSlot = {
        index: listIndex,
        entry,
        seatRowIndex: aisleAnchor(listIndex),
        y: started ? lastPlat : 0,
        z,
        depth: UNIC.CROSS_AISLE,
        riser: 0,
        cValue: null,
      };
      slots[listIndex] = slot;
      aisleSlots.push(slot);
      pendingCross = true;
      continue;
    }

    const p = physicalIndex(listIndex);

    if (!started) {
      // Row 1 sits at the first-row throw; no cross-aisle may move it.
      rowY[p] = D1;
      plat[p] = 0;
      pendingCross = false;
    } else {
      rowY[p] = lastY + rowPitch + (pendingCross ? UNIC.CROSS_AISLE : 0);
      pendingCross = false;
      // Exact C-value recursion: the smallest 10 mm platform step that keeps
      // HEAD_C = 150 mm of clearance over the previous row's eyes.
      const eyePrev = lastPlat + UNIC.EYE_H;
      const need =
        screenBottom +
        ((eyePrev + UNIC.HEAD_C - screenBottom) * rowY[p]) / lastY -
        UNIC.EYE_H;
      // Synthetic embed maps have no measured elevations: use the explicitly
      // estimated stadium step, not the catalogue's C-value design solver.
      const rise = options.estimatedRiser;
      plat[p] = rise !== undefined && Number.isFinite(rise) && rise >= 0
        ? roundUp(lastPlat + rise)
        : roundUp(Math.max(need, lastPlat));
    }

    const riser = p > 0 ? r3(plat[p] - plat[lastP]) : 0;
    const steps = riser > 0 ? Math.ceil(riser / UNIC.STEP_RISE - 1e-9) : 0;
    const tread = steps > 0 ? rowPitch / steps : rowPitch;
    const cValue =
      p > 0
        ? screenBottom +
          ((plat[p] + UNIC.EYE_H - screenBottom) * rowY[lastP]) / rowY[p] -
          (lastPlat + UNIC.EYE_H)
        : null;

    const y = plat[p];
    const slot: GridRowSlot = {
      index: listIndex,
      entry,
      seatRowIndex: p,
      y,
      z: rowY[p],
      depth: rowPitch,
      riser,
      cValue,
      aisleSteps: steps,
      tread,
    };
    slots[listIndex] = slot;

    // Interior void runs in this row (seats on both sides) become walkways.
    // With the sequential column placement the flanking seat centres give
    // the exact world width: 1.20 m for an aisle run, seat-pitch multiples
    // for a per-row notch.
    {
      let runStart: number | null = null;
      for (let c = 0; c <= gridCols; c++) {
        const isVoid = c < gridCols ? entry.cells[c] == null : true;
        if (isVoid && runStart === null) runStart = c;
        if (!isVoid && runStart !== null) {
          const runEnd = c - 1;
          if (runStart > 0 && runEnd < gridCols - 1) {
            const left = runStart - 1;
            const right = c;
            verticalAisles.push({
              x: r3((colX[left] + colX[right]) / 2),
              z: rowY[p],
              width: r3(colX[right] - colX[left] - seatPitch),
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
        z: rowY[p],
        status,
        score: 0,
        best: false,
      });
    });

    lastY = rowY[p];
    lastPlat = plat[p];
    lastP = p;
    started = true;
  }

  const seatSlots = slots.filter((s) => s && s.entry.kind === "row");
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

  // --- 5. shell: rear wall, room, sloped ceiling, projection port ------
  const rearWallY = r3(
    Math.max(lastY + P.rearClear, maxLandingEnd + 0.3)
  );
  const roomLength = r3(rearWallY + UNIC.SCREEN_BACK);
  // Leave room for masking at the largest supported screen scale in the
  // estimated embed; the historical catalogue solver remains unchanged.
  const ceilFront = r3(options.screenBottom !== undefined ? screenBottom + screenHeight * 1.3 + 0.35 : screenTop + 0.1);
  const ceilRear = r3(backY + 3.0);
  const lensY =
    Math.ceil(
      ((screenBottom +
        (backY + UNIC.REAR_PROJ_LIFT - screenBottom) * (rearWallY / Math.max(lastY, 1e-6))) /
        0.05) *
        (1 - 1e-9)
    ) * 0.05;

  return {
    grid,
    seats,
    slots,
    aisleSlots,
    colX: colX.map(r3),
    aisleCols: colIsAisle,
    verticalAisles: dedupedAisles,
    width,
    seatPitch,
    ceilingHeight: Math.max(grid.ceilingHeight, ceilFront, ceilRear),
    zMin: -UNIC.SCREEN_BACK,
    zMax: rearWallY,
    depth: roomLength,
    centerZ: r3((-UNIC.SCREEN_BACK + rearWallY) / 2),
    backY,
    rearWallY,
    roomLength,
    ceilFront,
    ceilRear,
    lensY: r3(lensY),
    wallSideAisles,
    seatHalfSpan: r3(seatHalfSpan),
    screenZ: 0,
    screenWidth: baseScreenW,
    screenHeight,
    screenBottom,
    screenCenter: {
      x: 0,
      y: screenBottom + screenHeight / 2,
      z: 0,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Active screen (scale applied)                                       */
/* ------------------------------------------------------------------ */

/**
 * The screen as the user currently has it sized: the HUD multiplier scales
 * the picture, hard-capped 0.60 m short of the side walls so it can never
 * run into the wall-side aisles. Consumers (screen mesh, bounce light,
 * camera aim, scoring) all read this so there is exactly one definition of
 * "the screen right now". Chair positions never move with the scale.
 */
export function scaledScreen(
  layout: GridLayout,
  scale: number
): { width: number; height: number; bottom: number; center: { x: number; y: number; z: number } } {
  const width = Math.min(layout.screenWidth * scale, layout.width - 0.6);
  const height = width / UNIC.ASPECT;
  return {
    width,
    height,
    bottom: layout.screenBottom,
    center: { x: 0, y: layout.screenBottom + height / 2, z: layout.screenZ },
  };
}

/* ------------------------------------------------------------------ */
/* Adapter for the scoring / camera modules                            */
/* ------------------------------------------------------------------ */

/**
 * Project a grid into the row-table shape that `seatScoring`, `CameraRig`
 * and `CinemaEnvironment` understand. Seat *positions* always come from
 * `buildGridLayout`; this table carries row ordering + the exact solved
 * platform (y) and screen distance (z) of every row, so the C-value
 * recursion and the seat-view eye height follow the parabolic rake.
 */
export function presetFromLayout(layout: GridLayout): ScreenPreset {
  const { grid } = layout;
  const P = ergoParams(countSeats(grid));
  const seatRows = layout.slots.filter(
    (s) => s && s.entry.kind === "row"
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
      pitch: P.seatPitch,
      y: slot.y,
      z: slot.z,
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
      startZ: 0,
      rowSpacing: P.rowPitch,
      riserHeight: grid.riserHeight,
      seatPitch: P.seatPitch,
      centerAisleGap: P.seatPitch,
      sideAisleGap: UNIC.AISLE_W,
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

/** Center of the rendered screen, including the active size multiplier. */
export function activeScreenCenter(layout: GridLayout, scale: number, spec?: {width:number;height:number;bottomElevation:number;z:number}) {
  if (!spec) return scaledScreen(layout, scale).center;
  const width = Math.min(spec.width * scale, layout.width - 0.6);
  return { x: 0, y: spec.bottomElevation + width * spec.height / spec.width / 2, z: spec.z };
}
