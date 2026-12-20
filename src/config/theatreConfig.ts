import type { SeatCategory } from "@/types";

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: shared geometry & palette
 * ---------------------------------------------------------------------------
 * Auditorium *layouts* no longer live here: every hall is an explicit seat
 * matrix in `src/data/vijayawadaData.ts`, turned into world coordinates by
 * `src/config/theatreGeometry.ts`. This module keeps only the constants that
 * must agree between the 2D map, the 3D scene and the scoring maths.
 *
 * Coordinate system (metres):
 *   +X = house right, -X = house left
 *   +Y = up (the front row's tread is y = 0)
 *   -Z = toward the screen, +Z = toward the rear
 * ---------------------------------------------------------------------------
 */

/**
 * Seat / human geometry constants (metres), identical in every auditorium.
 *
 * The human numbers describe an average seated adult of 1.74 m standing height
 * (Anthro4D / ANSUR style anthropometry) compressed by a cinema recline:
 *   seat pan       0.43 m above the riser
 *   seated eye     1.13 m above the riser  to 1.11–1.22 m across the population
 *   head top       1.25 m above the riser  to skull 0.19 × 0.23 m
 *   shoulder span  0.44 m                  to head is ~1/3 of shoulder width
 */
export const SEAT_GEOMETRY = {
  /** Cushion-top height above the floor for a seat base. */
  seatHeight: 0.43,
  /** Eye height above the cushion (used for first-person & scoring). */
  eyeAboveCushion: 0.7,
  /** Eye height above the floor riser (1.13 m). */
  eyeAboveFloor: 1.13,
  /** Top of a seated person's head above the floor riser (skull + hair). */
  headTopAboveFloor: 1.25,
  /** Horizontal width of a single seat. */
  width: 0.5,
  /** Depth of a single seat (pan + back). */
  depth: 0.55,
} as const;

/** Eye position above the floor for a seated person (1.13 m). */
export const EYE_ABOVE_FLOOR = SEAT_GEOMETRY.eyeAboveFloor;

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
