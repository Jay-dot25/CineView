import type { SeatCategory } from "@/types";
import { SEAT_PAN_HEIGHT } from "@/engine/viewing/chairGeometry";
import { AUDITORIUM_PRESETS } from "@/engine/auditorium/presets";
import { generateSeatsFromSpec } from "@/engine/auditorium/generator";

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: shared geometry & palette
 * ---------------------------------------------------------------------------
 * Auditorium *layouts* no longer live here: every hall is an explicit seat
 * matrix in `src/data/vijayawadaData.ts`, turned into world coordinates by
 * `src/config/theatreGeometry.ts`. This module keeps only the constants that
 * must agree between the 2D map, the 3D scene and the scoring maths.
 *
 * Coordinate system (metres, UNIC mapping):
 *   +X = house right, -X = house left
 *   +Y = up (the front row's platform is y = 0)
 *   z  = depth from the screen plane: the screen sits at z = 0 and the
 *        audience extends toward +Z (spec Y), rear wall at rearWallY
 * ---------------------------------------------------------------------------
 */

/**
 * Seat / human geometry constants (metres), identical in every auditorium.
 *
 * The human numbers follow the UNIC / IS 4878 design reference: a seated
 * adult's eye sits exactly EYE_H = 1.200 m above the seat platform, and the
 * sightline standard keeps HEAD_C = 150 mm of clearance over the eyes of the
 * row in front. Head top = eye + the same 150 mm, which is what the
 * obstruction test and the C-value recursion both measure against.
 */
export const SEAT_GEOMETRY = {
  /** Cushion-top height above the floor for a seat base. */
  seatHeight: SEAT_PAN_HEIGHT,
  /** Eye height above the cushion (1.200 − 0.43). */
  eyeAboveCushion: 0.77,
  /** Seated eye height above the seat platform — UNIC EYE_H (1.200 m). */
  eyeAboveFloor: 1.2,
  /** Top of a seated person's head above the platform (eye + HEAD_C). */
  headTopAboveFloor: 1.35,
  /** Horizontal width of a single seat. */
  width: 0.5,
  /** Depth of a single seat (pan + back). */
  depth: 0.55,
} as const;

/** Eye position above the floor for a seated person (UNIC EYE_H = 1.200 m). */
export const EYE_ABOVE_FLOOR = SEAT_GEOMETRY.eyeAboveFloor;

/**
 * ---------------------------------------------------------------------------
 * UNIC / IS 4878 / SMPTE EG 18 engineering model
 * ---------------------------------------------------------------------------
 * The exact constants of the parametric auditorium solver. Everything the
 * geometry engine, the scorer and the tests compute derives from these.
 *
 * Coordinate mapping (spec → Three.js):
 *   spec X (lateral, + right)  →  Three X
 *   spec Y (depth, 0 at screen) →  Three Z   (screen plane sits at z = 0)
 *   spec Z (elevation)         →  Three Y   (Y-up)
 */
export const UNIC = {
  /** Seated eye height above the seat platform (m). */
  EYE_H: 1.2,
  /** Sightline clearance target over the previous row's eyes (m). */
  HEAD_C: 0.15,
  /** Scope screen aspect ratio (2.39:1). */
  ASPECT: 2.39,
  /** Walkway width of every vertical / wall-side aisle (m). */
  AISLE_W: 1.2,
  /** Structural depth behind the screen plane (m) — screen sits 1.20 in front of the wall. */
  SCREEN_BACK: 1.2,
  /** Clear gap between structure and seating (m). */
  WALL_GAP: 0.1,
  /** Platform rounding increment — every riser rounds UP to 10 mm. */
  ROUND: 0.01,
  /** Depth of a horizontal cross-aisle landing (m). */
  CROSS_AISLE: 1.0,
  /** Maximum rise of one aisle step (m). */
  STEP_RISE: 0.15,
  /** Eye height of a standing viewer at the rear row, for the projection port (m). */
  REAR_PROJ_LIFT: 1.7,
  /** Design Reference Model seat counts: DRM-S, DRM-M, DRM-L. */
  DRM: { S: 98, M: 216, L: 392 },
} as const;

/**
 * Comfort thresholds — the worst-of-four rule of IS 4878 §9.6: a seat takes
 * the class of its worst check across C-value, off-axis, vertical top angle
 * and horizontal field of view.
 */
export const COMFORT = {
  /** C-value bands in mm: ≥150 Good, ≥120 Acceptable, ≥90 Poor. */
  C: { good: 150, accept: 120, poor: 90 },
  /** Off-axis bands in degrees. */
  OFF_AXIS: { good: 15, accept: 25, poor: 35 },
  /** Vertical-top bands in degrees. */
  VERT_TOP: { good: 30, accept: 35, poor: 45 },
  /** Horizontal FOV: sweet spot 40–55°, acceptable 30–65°, tolerable 25–80°. */
  HFOV: {
    sweetMin: 40,
    sweetMax: 55,
    acceptMin: 30,
    acceptMax: 65,
    poorMin: 25,
    poorMax: 80,
  },
} as const;

/**
 * Seat-quality palette. The 2D map is light-mode and uses colour to encode
 * **quality/category**; the 3D hall deliberately does not, its chairs keep
 * realistic upholstery materials so the room reads as a real cinema.
 */
export const SEAT_COLORS: Record<string, string> = {
  Normal: "#4b7b52",
  Executive: "#3f7fbf",
  Premium: "#c99a2e",
  Recliner: "#8b5cf6",
};

export const CURRENCY = "₹";

/** Compatibility export for the flagship twin. Existing grid-based viewers
 * continue using buildGridLayout; this adapter never changes their geometry. */
export function buildSeats(): import('@/types').Seat[] {
  return generateSeatsFromSpec(AUDITORIUM_PRESETS['imax-flagship']).map(s => ({
    id:s.id, row:s.row, number:s.number, label:s.label,
    category:s.category as import('@/types').SeatCategory, tier:s.tier,
    tierLabel:s.tierLabel, price:s.price, gridCol:s.gridCol, gridRow:s.gridRow,
    x:s.x, y:s.y, z:s.z, status:'available', score:0, best:false,
  }));
}
