import type { Seat, SeatScore, ScreenPreset } from "@/types";
import { EYE_ABOVE_FLOOR, SEAT_GEOMETRY } from "@/config/theatreConfig";

/** Row index of a preset's row table (cross-aisles are already excluded). */
function rowFloorY(preset: ScreenPreset, rowIndex: number): number {
  return rowIndex * preset.layout.riserHeight;
}

function screenCenter(preset: ScreenPreset) {
  return {
    x: 0,
    y: preset.screen.bottomElevation + preset.screen.height / 2,
    z: preset.screen.z,
  };
}

function screenBottom(preset: ScreenPreset) {
  return { x: 0, y: preset.screen.bottomElevation, z: preset.screen.z };
}

type Preset = ScreenPreset;

const DEG = 180 / Math.PI;
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

/** Eye position (metres) of a person seated in `seat`. */
export function eyePosition(seat: Seat) {
  return {
    x: seat.x,
    y: seat.y + EYE_ABOVE_FLOOR,
    z: seat.z,
  };
}

/* ----------------------- sub-score functions ----------------------- */

/* --------------------- parametric reference frame ------------------- */

/**
 * Derive the room's design reference (the "THX sweet spot" of this hall).
 *
 * A fixed 40° reference angle cannot describe a modern premium-large-format
 * auditorium: a 22 m IMAX screen subtends >90° in the middle of the rake, so a
 * fixed-angle bell would always elect the back wall. Instead each auditorium
 * declares a *design row*, the row the room is optically tuned around, and
 * we take the FOV and eye-to-screen distance measured there as the reference.
 * The scoring then rewards the seats that reproduce those reference values.
 *
 * Overridable via `preset.scoring` for hand-tuned venues.
 */
export interface ScoringReference {
  /** Reference horizontal FOV in degrees. */
  fov: number;
  /** Reference eye-to-screen-centre distance in metres. */
  distance: number;
  /** Row fraction used as the design row (0 front … 1 back). */
  rowFraction: number;
}

const refCache = new Map<string, ScoringReference>();

/**
 * A copy of `preset` with the screen resized by the HUD's Screen Size
 * multiplier. The id is suffixed with the scale so `scoringReference` caches
 * one design row per size instead of serving the reference of the base screen
 * to every zoom level — the whole point of the control is that the scores
 * move when the screen does.
 */
export function scaleScreenPreset(preset: Preset, scale: number): Preset {
  if (scale === 1) return preset;
  const k = Math.round(scale * 1000) / 1000;
  return {
    ...preset,
    id: `${preset.id}@${k}`,
    screen: {
      ...preset.screen,
      width: preset.screen.width * k,
      height: preset.screen.height * k,
    },
  };
}

export function scoringReference(preset: Preset): ScoringReference {
  const cached = refCache.get(preset.id);
  if (cached) return cached;

  const rowFraction = preset.scoring?.designRowFraction ?? 0.68;
  const rowIdx = Math.min(
    preset.rows.length - 1,
    Math.max(0, Math.round(rowFraction * (preset.rows.length - 1)))
  );
  const row = preset.rows[rowIdx];
  const y = rowFloorY({ ...preset, rows: preset.rows } as Preset, rowIdx) + EYE_ABOVE_FLOOR;
  const z = preset.layout.startZ + rowIdx * preset.layout.rowSpacing;
  const center = screenCenter(preset);
  const dz = Math.abs(z - preset.screen.z);

  // FOV of the centre-line seat of the design row.
  const halfW = preset.screen.width / 2;
  const fov =
    2 * Math.atan(halfW / Math.hypot(dz, center.y - y)) * DEG;
  const distance = Math.hypot(center.x - 0, center.y - y, center.z - z);

  const ref: ScoringReference = {
    fov: preset.scoring?.referenceFov ?? Math.round(fov * 10) / 10,
    distance:
      preset.scoring?.referenceDistance ?? Math.round(distance * 10) / 10,
    rowFraction,
  };
  refCache.set(preset.id, ref);
  return ref;
}

/**
 * Horizontal FOV score relative to the room's reference angle.
 *
 * Seats reproduces the design angle almost exactly at full marks; the curve is
 * asymmetric, an over-wide angle quickly becomes head-turning, while drifting
 * narrow slowly loses immersion. Both tails are Gaussian so the "sweet band"
 * spans a whole cluster of rows rather than a single row.
 */
export function fovScore(fov: number, reference: number): number {
  const sigma = fov > reference ? 13 : 18;
  return clamp(
    100 * Math.exp(-(((fov - reference) / sigma) ** 2)),
    0,
    100
  );
}

/**
 * Screen-distance score relative to the room's reference distance.
 * THX places the reference seat near 1.8× screen height from the screen face.
 */
export function distanceScore(distance: number, reference: number): number {
  return clamp(100 - Math.abs(distance - reference) * 6, 0, 100);
}

/**
 * Vertical neck tilt score. Looking up more than ~15° strains the neck over a
 * feature-length runtime; looking down at a screen placed too low is nearly as
 * uncomfortable.
 */
export function neckScore(tilt: number): number {
  if (tilt > 15) return clamp(100 - (tilt - 15) * 3, 0, 100);
  if (tilt < -20) return clamp(100 - (-tilt - 20) * 2.5, 0, 100);
  return 100;
}

/** Off-axis horizontal alignment: penalise extreme side seats. */
export function centerScore(offAxis: number): number {
  return clamp(100 - offAxis * 3, 0, 100);
}

/* ------------------------- geometry helpers ------------------------ */

/** True if the seat row behind `seat` has a booked seat blocking its sightline. */
function findObstruction(seat: Seat, allSeats: Seat[], preset: Preset): boolean {
  const idx = preset.rows.findIndex((r) => r.label === seat.row);
  if (idx <= 0) return false; // front row has nothing in front
  const prevLabel = preset.rows[idx - 1].label;
  const curRow = preset.rows[idx];
  const tolerance =
    (curRow.pitch ?? preset.layout.seatPitch) * 0.9;

  let front: Seat | null = null;
  let bestDx = Infinity;
  for (const s of allSeats) {
    if (s.row !== prevLabel) continue;
    // Prefer the same column (a real seat directly in front); only fall back
    // to the nearest seat when the matrix has a void above this column.
    const dc = Math.abs(s.gridCol - seat.gridCol);
    const dx = dc === 0 ? 0 : Math.abs(s.x - seat.x) + preset.layout.seatPitch;
    if (dx < tolerance && dx < bestDx) {
      bestDx = dx;
      front = s;
    }
  }
  if (!front || front.status !== "booked") return false;

  const eye = eyePosition(seat);
  const dzToScreen = Math.abs(eye.z - preset.screen.z);
  const dzFront = eye.z - front.z; // positive: front seat is closer to screen

  // Sightline to the top of the head in front vs. to the screen bottom.
  const headTopY = front.y + SEAT_GEOMETRY.headTopAboveFloor;
  const angleHead = Math.atan2(headTopY - eye.y, dzFront) * DEG;
  const angleScreenBottom =
    Math.atan2(
      screenBottom(preset).y - eye.y,
      dzToScreen
    ) * DEG;

  return angleHead >= angleScreenBottom;
}

/* ----------------------------- main ------------------------------ */

/**
 * Score a single seat against an auditorium preset.
 *
 * The composite blends four geometric measurements:
 *   - horizontal FOV subtended by the screen (SMPTE/THX sweet spot),
 *   - vertical neck tilt to screen centre,
 *   - horizontal off-axis alignment,
 *   - a hard sightline obstruction penalty.
 */
export function scoreSeat(
  seat: Seat,
  allSeats: Seat[],
  preset: Preset
): SeatScore {
  const eye = eyePosition(seat);
  const center = screenCenter(preset);
  const dzToScreen = Math.abs(eye.z - preset.screen.z);

  // Horizontal FOV subtended by the screen edges about the eye.
  const halfW = preset.screen.width / 2;
  const vL = {
    x: -halfW - eye.x,
    y: center.y - eye.y,
    z: preset.screen.z - eye.z,
  };
  const vR = {
    x: halfW - eye.x,
    y: center.y - eye.y,
    z: preset.screen.z - eye.z,
  };
  const lenL = Math.hypot(vL.x, vL.y, vL.z);
  const lenR = Math.hypot(vR.x, vR.y, vR.z);
  const cos = clamp(
    (vL.x * vR.x + vL.y * vR.y + vL.z * vR.z) / (lenL * lenR),
    -1,
    1
  );
  const fov = Math.acos(cos) * DEG;

  const neckTilt = Math.atan2(center.y - eye.y, dzToScreen) * DEG;
  const offAxis = Math.atan2(Math.abs(eye.x), dzToScreen) * DEG;
  const distance = Math.hypot(center.x - eye.x, center.y - eye.y, center.z - eye.z);
  const obstructed = findObstruction(seat, allSeats, preset);

  const ref = scoringReference(preset);
  const sFov = fovScore(fov, ref.fov);
  const sNeck = neckScore(neckTilt);
  const sCenter = centerScore(offAxis);
  const sDistance = distanceScore(distance, ref.distance);
  const sObstruction = obstructed ? 35 : 100;

  const score = Math.round(
    sFov * 0.34 +
      sNeck * 0.24 +
      sCenter * 0.16 +
      sDistance * 0.13 +
      sObstruction * 0.13
  );

  return {
    score: clamp(score, 0, 100),
    fov: Math.round(fov * 10) / 10,
    neckTilt: Math.round(neckTilt * 10) / 10,
    offAxis: Math.round(offAxis * 10) / 10,
    distance: Math.round(distance * 10) / 10,
    obstructed,
  };
}

/** Score every seat, stamping `score` onto the seat list. */
export function scoreAllSeats(seats: Seat[], preset: Preset): Seat[] {
  return seats.map((s) => {
    const sc = scoreSeat(s, seats, preset);
    return { ...s, score: sc.score };
  });
}

/** The single highest-scoring still-available seat. */
export function findBestAvailable(seats: Seat[]): Seat | null {
  let best: Seat | null = null;
  for (const s of seats) {
    if (s.status !== "available") continue;
    if (!best || s.score > best.score) best = s;
  }
  return best;
}

/* ------------------- walkway / adjacency helpers ------------------- */

/**
 * X positions of the walkways in a preset. Block boundaries whose gap is
 * noticeably wider than the seat pitch count as aisles.
 */
export function aisleX(preset: Preset, rowSeats: Seat[]): number[] {
  const sorted = [...rowSeats].sort((a, b) => a.x - b.x);
  const pitch =
    preset.rows.find((r) => r.label === sorted[0]?.row)?.pitch ??
    preset.layout.seatPitch;
  const out: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].x - sorted[i - 1].x > pitch * 1.25) {
      out.push((sorted[i - 1].x + sorted[i].x) / 2);
    }
  }
  return out;
}

/**
 * True if `seat` sits immediately next to an aisle or the room wall.
 *
 * Derived from the matrix: a seat is an aisle seat when the neighbouring
 * *column* is void (walkway / asymmetric cutout) or when it ends the row.
 */
export function isAisleSeat(seat: Seat, rowSeats: Seat[]): boolean {
  const cols = new Set(rowSeats.map((s) => s.gridCol));
  const min = Math.min(...cols);
  const max = Math.max(...cols);
  if (seat.gridCol === min || seat.gridCol === max) return true;
  return !cols.has(seat.gridCol - 1) || !cols.has(seat.gridCol + 1);
}

/**
 * Both seats are in the same row and directly side-by-side with **no gap
 * between them** in the 2D matrix. Using grid columns rather than world-space
 * gaps means an explicit `null` column (a walkway or an asymmetric cutout)
 * always breaks a pair, exactly as it does on the printed map.
 */
export function isContiguousPair(a: Seat, b: Seat): boolean {
  return (
    a.row === b.row &&
    a.id !== b.id &&
    Math.abs(a.gridCol - b.gridCol) === 1
  );
}

/* ------------------------- recommendation -------------------------- */

export interface Recommendation {
  /** Winning seat that the camera will fly to. */
  primaryId: string;
  /** All seat ids the recommendation selects (1 or 2). */
  ids: string[];
  /** Short human-readable explanation shown in the HUD. */
  reason: string;
}

export type RecommendMode =
  | "bestOverall"
  | "adjacentPair"
  | "immersion"
  | "aisleAccess";

/**
 * Pick the best seat(s) for a given preference preset.
 *
 * - bestOverall   to highest composite Seat Quality Score.
 * - adjacentPair  to highest combined score for two contiguous seats in one row
 *                   without an aisle splitting them.
 * - immersion     to widest acceptable FOV with no severe neck strain and a
 *                   clear sightline.
 * - aisleAccess   to highest score among seats directly on a walkway.
 */
export function recommendSeats(
  seats: Seat[],
  preset: Preset,
  mode: RecommendMode
): Recommendation | null {
  const available = seats.filter((s) => s.status === "available");
  if (available.length === 0) return null;

  // Pre-compute per-row groupings for adjacency / aisle checks.
  const byRow = new Map<string, Seat[]>();
  for (const s of seats) {
    if (!byRow.has(s.row)) byRow.set(s.row, []);
    byRow.get(s.row)!.push(s);
  }

  const scoreOf = (id: string) =>
    available.find((s) => s.id === id)?.score ?? 0;

  if (mode === "adjacentPair") {
    let best: { a: Seat; b: Seat; total: number } | null = null;
    for (const s of available) {
      const row = byRow.get(s.row) ?? [];
      for (const o of row) {
        if (o.id <= s.id) continue; // avoid duplicate pairs
        if (o.status !== "available") continue;
        if (!isContiguousPair(s, o)) continue;
        const total = s.score + o.score;
        if (!best || total > best.total) best = { a: s, b: o, total };
      }
    }
    if (best) {
      return {
        primaryId: best.a.score >= best.b.score ? best.a.id : best.b.id,
        ids: [best.a.id, best.b.id],
        reason: `Contiguous pair ${[best.a, best.b]
          .sort((x, y) => x.gridCol - y.gridCol)
          .map((x) => x.id)
          .join(" + ")} · combined ${best.total}`,
      };
    }
    // Fall back to the single best seat when no contiguous pair exists.
  }

  if (mode === "immersion") {
    let best: Seat | null = null;
    let bestRank = -Infinity;
    for (const s of available) {
      const sc = scoreSeat(s, seats, preset);
      if (sc.obstructed) continue;
      if (sc.neckTilt > 26) continue; // avoid severe neck strain
      // Rank by FOV, tie-break by composite quality.
      const rank = sc.fov * 10 + sc.score;
      if (rank > bestRank) {
        bestRank = rank;
        best = s;
      }
    }
    if (best) {
      const sc = scoreSeat(best, seats, preset);
      return {
        primaryId: best.id,
        ids: [best.id],
        reason: `Max immersion · ${sc.fov}° FOV, ${sc.neckTilt}° neck tilt`,
      };
    }
    // Fall through to best overall if every seat strains the neck.
  }

  if (mode === "aisleAccess") {
    let best: Seat | null = null;
    for (const s of available) {
      const row = byRow.get(s.row) ?? [];
      if (!isAisleSeat(s, row)) continue;
      if (!best || s.score > best.score) best = s;
    }
    if (best) {
      return {
        primaryId: best.id,
        ids: [best.id],
        reason: `Walkway seat ${best.id} · quality ${best.score}`,
      };
    }
    // Fall through when no aisle seat is free.
  }

  // bestOverall (and the safe fallback for every other mode).
  let best: Seat | null = null;
  for (const s of available) {
    const sc = scoreOf(s.id); // same as s.score
    if (!best || sc > best.score) best = s;
  }
  if (!best) return null;
  return {
    primaryId: best.id,
    ids: [best.id],
    reason:
      mode === "bestOverall"
        ? `THX sweet spot · quality ${best.score}`
        : `Best available fallback · quality ${best.score}`,
  };
}

/** Eye height above the floor for a row index in a given auditorium. */
export function presetEyeY(preset: Preset, rowIndex: number): number {
  return rowFloorY(preset, rowIndex) + EYE_ABOVE_FLOOR;
}
