/**
 * ---------------------------------------------------------------------------
 * Seat View head-turn state (pure)
 * ---------------------------------------------------------------------------
 * In Seat View the camera is anchored at the viewer's eye and the user
 * looks around by dragging: yaw ±110°, pitch −40°…+50°, applied on top of
 * the base aim at the screen centre. The offsets are *persistent state* —
 * `useFrame` re-computes the base aim every frame but never touches them,
 * so the gaze only returns to the screen when a new seat is selected
 * (reset) — and the YXZ Euler keeps the horizon level (zero roll).
 * ---------------------------------------------------------------------------
 */

/** Yaw clamp: ±110° around the base aim. */
export const SEAT_YAW_LIMIT = (110 * Math.PI) / 180;

/** Pitch clamp: −40° down … +50° up. */
export const SEAT_PITCH_MIN = (-40 * Math.PI) / 180;
export const SEAT_PITCH_MAX = (50 * Math.PI) / 180;

/** Pointer travel (px) before a press becomes a look-drag, not a click. */
export const SEAT_DRAG_THRESHOLD_PX = 5;

/** Seated lens: the natural human FOV held constant in Seat View. */
export const SEAT_VIEW_FOV = 52;

/** Radians of head-turn per pixel of drag. */
export const SEAT_LOOK_SENSITIVITY = { yaw: 0.005, pitch: 0.004 } as const;

export interface SeatLook {
  yaw: number;
  pitch: number;
}

/** Fresh gaze: aimed straight at the screen (no offset). */
export function createSeatLook(): SeatLook {
  return { yaw: 0, pitch: 0 };
}

/** Reset used when the user selects a different seat. */
export function resetSeatLook(): SeatLook {
  return { yaw: 0, pitch: 0 };
}

/** Clamp into the head-turn envelope. */
export function clampSeatLook(look: SeatLook): SeatLook {
  return {
    yaw: Math.max(-SEAT_YAW_LIMIT, Math.min(SEAT_YAW_LIMIT, look.yaw)),
    pitch: Math.max(SEAT_PITCH_MIN, Math.min(SEAT_PITCH_MAX, look.pitch)),
  };
}

/** Apply one pointer delta (px) to the gaze, clamped. */
export function dragSeatLook(look: SeatLook, dx: number, dy: number): SeatLook {
  return clampSeatLook({
    yaw: look.yaw - dx * SEAT_LOOK_SENSITIVITY.yaw,
    pitch: look.pitch - dy * SEAT_LOOK_SENSITIVITY.pitch,
  });
}

/**
 * Euler for the look vector: `YXZ` order with zero roll, so yawning left/
 * right never tilts the horizon.
 */
export function seatGazeEuler(look: SeatLook): {
  x: number;
  y: number;
  z: number;
  order: "YXZ";
} {
  return { x: look.pitch, y: look.yaw, z: 0, order: "YXZ" };
}

/** True once pointer travel exceeds the click/drag threshold. */
export function isLookDrag(travelPx: number): boolean {
  return travelPx > SEAT_DRAG_THRESHOLD_PX;
}
