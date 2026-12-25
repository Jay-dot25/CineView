"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useBookingStore } from "@/store/useBookingStore";
import {
  SEAT_VIEW_FOV,
  dragSeatLook,
  isLookDrag,
  resetSeatLook,
} from "@/utils/seatLook";
import { viewerEyePosition } from "@/engine/viewing/optics";
import { activeScreenCenter } from "@/config/theatreGeometry";
import type { GridLayout } from "@/types";
import type { AuditoriumSpec } from "@/engine/auditorium/schema";
import { auditoriumFrame } from "@/engine/auditorium/renderGeometry";

const DEG = 180 / Math.PI;
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

const AERIAL = { theta: 0, phi: 0.9 };
const SIDE = { theta: Math.PI / 2, phi: 1.05 };

interface Framing {
  look: THREE.Vector3;
  aerialRadius: number;
  sideRadius: number;
  fitPoints: THREE.Vector3[];
}

/**
 * Framing derived from the resolved grid. The house is centred on its
 * *occupied* columns, so an asymmetric auditorium still gets a balanced
 * establishing shot; the radii are clamped inside the shell.
 */
function frameFor(layout: GridLayout): Framing {
  const seatSlots = layout.slots.filter((s) => s.entry.kind === "row");
  const first = seatSlots[0];
  const last = seatSlots[seatSlots.length - 1];
  const firstZ = first?.z ?? layout.zMin;
  const lastZ = last?.z ?? layout.zMax;
  const lastY = last?.y ?? 0;
  const midZ = (firstZ + lastZ) / 2;
  const look = new THREE.Vector3(0, Math.max(1.4, lastY * 0.42), midZ);

  const maxUp = layout.ceilingHeight - 1.0 - look.y;
  const maxBack = layout.zMax - 1.0 - midZ;
  const aerialRadius = clamp(
    Math.min(
      maxUp / Math.max(0.2, Math.cos(AERIAL.phi)),
      maxBack / Math.max(0.2, Math.sin(AERIAL.phi))
    ),
    6,
    20
  );

  const sideRadius = clamp(Math.max(10, layout.width * 0.82), 10, 24);

  const halfW = layout.width / 2 - 0.8;
  const fitPoints = [
    new THREE.Vector3(-halfW, 0, firstZ),
    new THREE.Vector3(halfW, 0, firstZ),
    new THREE.Vector3(-halfW, lastY + 1.4, lastZ),
    new THREE.Vector3(halfW, lastY + 1.4, lastZ),
  ];

  return { look, aerialRadius, sideRadius, fitPoints };
}

function frameForSpec(spec:AuditoriumSpec):Framing {
  const f=auditoriumFrame(spec), r=spec.room, near=r.frontZ, far=near+r.depth, half=r.width/2;
  return {look:new THREE.Vector3(f.target.x,f.target.y,f.target.z),aerialRadius:f.aerialRadius,sideRadius:f.sideRadius,fitPoints:[new THREE.Vector3(-half,0,near),new THREE.Vector3(half,0,near),new THREE.Vector3(-half,r.ceilingHeight,far),new THREE.Vector3(half,r.ceilingHeight,far)]};
}

/** Smallest vertical FOV that keeps every fit point inside the frame. */
const fitView = new THREE.Matrix4();
const fitInverse = new THREE.Matrix4();
const fitUp = new THREE.Vector3(0, 1, 0);
const fitPoint = new THREE.Vector3();

function fitFov(
  camera: THREE.Camera,
  pos: THREE.Vector3,
  target: THREE.Vector3,
  points: THREE.Vector3[]
): number {
  const inv = fitInverse.copy(fitView.lookAt(pos, target, fitUp)).invert();
  const aspect =
    camera instanceof THREE.PerspectiveCamera ? camera.aspect || 1.6 : 1.6;
  let tanHalf = 0;
  const p = fitPoint;
  for (const pt of points) {
    p.copy(pt).sub(pos).applyMatrix4(inv);
    const depth = -p.z;
    if (depth <= 0.001) continue;
    tanHalf = Math.max(
      tanHalf,
      Math.abs(p.y) / depth,
      Math.abs(p.x) / depth / aspect
    );
  }
  return clamp(2 * Math.atan(tanHalf * 1.12) * DEG, 34, 74);
}

export default function CameraRig() {
  const { camera, gl } = useThree();

  const aerial = useRef({ ...AERIAL });
  const side = useRef({ ...SIDE });
  const fp = useRef({ yaw: 0, pitch: 0 });
  const seatFov = useRef(SEAT_VIEW_FOV);
  const lookAt = useRef(new THREE.Vector3(0, 3, 0));

  const mode = useBookingStore((s) => s.cameraMode);
  // Primitive id only: comparing seat *objects* would fire on every poll, since
  // an inventory update re-creates the seat carrying the focused id.
  const focusedSeatId = useBookingStore((s) => s.focusedSeatId);
  const showtimeId = useBookingStore((s) => s.showtimeId);
  const screenId = useBookingStore((s) => s.screening?.showtime.screenId ?? null);
  const layout = useBookingStore((s) => s.screening?.layout ?? null);

  const frame = useRef<Framing | null>(layout ? frameFor(layout) : null);

  /**
   * Reframe only when the *hall* changes, a different showtime or screen , 
   * never when the seat inventory refreshes. Keyed on those primitives, not on
   * the `layout` object, because a poll replaces that object's identity while
   * the room itself is unchanged.
   */
  useEffect(() => {
    const current = useBookingStore.getState().screening?.layout ?? null;
    if (!current) return;
    const hall = current;
    const spec = useBookingStore.getState().screening?.spec;
    frame.current = spec ? frameForSpec(spec) : frameFor(hall);
    // Clean reset: snap straight into the new hall's establishing shot rather
    // than gliding through the walls of the previous one.
    aerial.current = { ...AERIAL };
    side.current = { ...SIDE };
    fp.current = { yaw: 0, pitch: 0 };
    const f = frame.current;
    const pos = new THREE.Vector3(
      f.look.x + f.aerialRadius * Math.sin(AERIAL.phi) * Math.sin(AERIAL.theta),
      f.look.y + f.aerialRadius * Math.cos(AERIAL.phi),
      f.look.z + f.aerialRadius * Math.sin(AERIAL.phi) * Math.cos(AERIAL.theta)
    );
    camera.position.copy(pos);
    lookAt.current.copy(f.look);
    camera.lookAt(lookAt.current);
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = fitFov(camera, pos, f.look, f.fitPoints);
      camera.updateProjectionMatrix();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showtimeId, screenId]);

  /**
   * Reset look-around offsets only when the *mode* changes or the user focuses
   * a *different* seat. Compared against the previous primitive id, so a poll
   * (or any re-render) can never re-centre the view mid-glance.
   */
  const lastFocus = useRef<string | null>(focusedSeatId);
  useEffect(() => {
    if (lastFocus.current === focusedSeatId) return;
    lastFocus.current = focusedSeatId;
    // Selecting a different seat re-aims at the screen — the ONLY event that
    // clears a user's drag offsets (nothing in useFrame ever snaps them back).
    const reset = resetSeatLook();
    fp.current.yaw = reset.yaw;
    fp.current.pitch = reset.pitch;
  }, [focusedSeatId]);

  const lastMode = useRef(mode);
  useEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    const reset = resetSeatLook();
    fp.current.yaw = reset.yaw;
    fp.current.pitch = reset.pitch;
  }, [mode]);

  /**
   * Arrow-key seat stepping in Seat View: Left/Right walk the row, Up/Down
   * (toward and away from the screen) hop rows, always landing on the seat
   * closest to the one you left. Without a focus, the first press enters
   * Seat View rather than doing nothing.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const state = useBookingStore.getState();
      if (state.cameraMode !== "firstPerson" || !state.screening) return;
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.isContentEditable)
      ) {
        return;
      }
      const step: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const d = step[e.key];
      if (!d) return;
      e.preventDefault();

      const seats = state.screening.seats;
      const cur =
        seats.find((s) => s.id === state.focusedSeatId) ??
        seats.find((s) => state.selectedSeatIds.includes(s.id)) ??
        null;
      if (!cur) {
        state.enterSeatView();
        return;
      }

      const rowZ = new Map<string, number>();
      for (const s of seats) {
        rowZ.set(s.row, Math.min(rowZ.get(s.row) ?? Infinity, s.z));
      }
      const rowLabels = Array.from(rowZ.keys()).sort(
        (a, b) => (rowZ.get(a) as number) - (rowZ.get(b) as number)
      );

      let nextId: string | null = null;
      if (d[0] !== 0) {
        const inRow = seats
          .filter((s) => s.row === cur.row)
          .sort((a, b) => a.x - b.x);
        const i = inRow.findIndex((s) => s.id === cur.id);
        nextId = inRow[i + d[0]]?.id ?? null;
      } else {
        const ri = rowLabels.indexOf(cur.row);
        const ti = ri + d[1];
        if (ti >= 0 && ti < rowLabels.length) {
          let best = Infinity;
          for (const s of seats) {
            if (s.row !== rowLabels[ti]) continue;
            const dist = Math.abs(s.x - cur.x);
            if (dist < best) {
              best = dist;
              nextId = s.id;
            }
          }
        }
      }
      if (nextId) useBookingStore.getState().setFocusedSeat(nextId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Pointer drag to orbit (aerial/side) or look-around (first person).
  useEffect(() => {
    const el = gl.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    let travel = 0; // pointer travel since pointerdown (px)
    const touches = new Map<number, {x:number;y:number}>();
    let pinchDistance: number | null = null;
    const distance = () => {
      const points = Array.from(touches.values());
      return points.length === 2 ? Math.hypot(points[0].x-points[1].x, points[0].y-points[1].y) : null;
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        touches.set(e.pointerId, {x:e.clientX,y:e.clientY});
        if (touches.size >= 2) { dragging = false; pinchDistance = distance(); return; }
      }
      dragging = true;
      travel = 0;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      pinchDistance = null;
      dragging = false;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch" && touches.has(e.pointerId)) {
        touches.set(e.pointerId, {x:e.clientX,y:e.clientY});
        if (touches.size >= 2) {
          const next = distance();
          if (next !== null && pinchDistance !== null && useBookingStore.getState().cameraMode === "firstPerson")
            seatFov.current = clamp(seatFov.current - (next-pinchDistance)*0.08, 42, 62);
          pinchDistance = next;
          return;
        }
      }
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      travel += Math.hypot(dx, dy);
      // Sub-threshold pointer travel is a click, not a look: selecting
      // another 3D seat must never nudge the camera.
      if (!isLookDrag(travel)) return;
      const m = useBookingStore.getState().cameraMode;
      if (m === "firstPerson") {
        // Drag rotates the gaze around the viewer's own eye: ±110° yaw,
        // −40°…+50° pitch (clamped in the seat-look module). Offsets persist
        // across frames — only a new seat selection or a double-click resets.
        const next = dragSeatLook(fp.current, dx, dy);
        fp.current.yaw = next.yaw;
        fp.current.pitch = next.pitch;
      } else if (m === "side") {
        const o = side.current;
        o.theta = clamp(o.theta - dx * 0.005, Math.PI / 2 - 0.5, Math.PI / 2 + 0.5);
        o.phi = clamp(o.phi - dy * 0.004, 1.0, 1.25);
      } else {
        const o = aerial.current;
        o.theta = clamp(o.theta - dx * 0.005, -1.1, 1.1);
        o.phi = clamp(o.phi - dy * 0.004, 0.78, 1.02);
      }
    };

    // Double-click snaps the gaze straight back at the screen.
    const dbl = () => {
      const reset = resetSeatLook();
      fp.current.yaw = reset.yaw;
      fp.current.pitch = reset.pitch;
    };
    const wheel = (e: WheelEvent) => {
      if (useBookingStore.getState().cameraMode !== "firstPerson") return;
      e.preventDefault();
      seatFov.current = clamp(seatFov.current + e.deltaY * 0.015, 42, 62);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("pointermove", move);
    window.addEventListener("dblclick", dbl);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("dblclick", dbl);
    };
  }, [gl]);

  const forward = useRef(new THREE.Vector3());
  const gazeEuler = useRef(new THREE.Euler());
  const targetPos = useRef(new THREE.Vector3(0, 10, 8));
  const targetLook = useRef(new THREE.Vector3(0, 3, 0));

  useFrame((_, delta) => {
    const state = useBookingStore.getState();
    const screening = state.screening;
    const f = frame.current;
    if (!screening || !f) return;

    const seats = screening.seats;
    const m = state.cameraMode;
    const seat =
      seats.find((s) => s.id === state.focusedSeatId) ??
      seats.find((s) => state.selectedSeatIds.includes(s.id)) ??
      null;

    let targetFov = 45;

    if (m === "firstPerson" && seat) {
      // Shared with optics: row-floor eye height plus a 0.22 m anatomical
      // forward offset in the chair's screen-facing local direction.
      const eye = viewerEyePosition(seat, state.viewerProfile);
      targetPos.current.set(eye.x, eye.y, eye.z);
      const center = activeScreenCenter(screening.layout, state.screenScale, screening.spec?.screen);
      const fwd = forward.current.set(center.x-eye.x, center.y-eye.y, center.z-eye.z).normalize();
      fwd.applyEuler(gazeEuler.current.set(fp.current.pitch, fp.current.yaw, 0, "YXZ"));
      targetLook.current.copy(targetPos.current).add(fwd);
      // A natural seated lens (~52°), not the wide establishing lens: the
      // screen should read at a human scale from the chair.
      targetFov = seatFov.current;
    } else if (m === "center") {
      const row = screening.layout.slots.filter(slot => slot.entry.kind === "row").reduce((best,slot) => !best || Math.abs(slot.z-f.look.z)<Math.abs(best.z-f.look.z) ? slot : best, null as typeof screening.layout.slots[number] | null);
      const center = activeScreenCenter(screening.layout, state.screenScale, screening.spec?.screen);
      targetPos.current.set(0, (row?.y ?? 0) + state.viewerProfile.seatedEyeHeightM, row?.z ?? f.look.z);
      targetLook.current.set(center.x, center.y, center.z);
      targetFov = 55;
    } else if (m === "side") {
      targetPos.current.set(
        f.look.x +
          f.sideRadius * Math.sin(side.current.phi) * Math.sin(side.current.theta),
        Math.min(
          screening.layout.ceilingHeight - 0.9,
          f.look.y + f.sideRadius * Math.cos(side.current.phi)
        ),
        f.look.z +
          f.sideRadius * Math.sin(side.current.phi) * Math.cos(side.current.theta)
      );
      targetLook.current.copy(f.look);
      targetFov = fitFov(camera, targetPos.current, f.look, f.fitPoints);
    } else {
      targetPos.current.set(
        f.look.x +
          f.aerialRadius * Math.sin(aerial.current.phi) * Math.sin(aerial.current.theta),
        f.look.y + f.aerialRadius * Math.cos(aerial.current.phi),
        f.look.z +
          f.aerialRadius * Math.sin(aerial.current.phi) * Math.cos(aerial.current.theta)
      );
      targetLook.current.copy(f.look);
      targetFov = fitFov(camera, targetPos.current, f.look, f.fitPoints);
    }

    const kPos = Math.min(1, delta * 4.2);
    const kLook = Math.min(1, delta * 8);
    const kFov = Math.min(1, delta * 4.2);

    camera.position.lerp(targetPos.current, kPos);
    lookAt.current.lerp(targetLook.current, kLook);
    camera.lookAt(lookAt.current);

    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov += (targetFov - camera.fov) * kFov;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}
