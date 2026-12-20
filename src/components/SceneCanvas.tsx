"use client";

import { useEffect } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { RectAreaLightUniformsLib, RoomEnvironment } from "three-stdlib";
import CinemaEnvironment from "./CinemaEnvironment";
import Screen3D from "./Screen3D";
import Seats3D from "./Seats3D";
import CameraRig from "./CameraRig";
import { useBookingStore } from "@/store/useBookingStore";

/**
 * Procedural IBL. Without an environment map, `MeshStandardMaterial` has no
 * specular information and leather/metal read as flat matte cardboard, which
 * is exactly the "cartoonish" look we are replacing. A PMREM-filtered room
 * gives every chair subtle highlights for free, with no downloaded HDRI.
 */
function StudioEnvironment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    // RectAreaLight (the screen bounce) needs its LTC lookup tables uploaded
    // once, otherwise it contributes nothing at all and renders pure black.
    RectAreaLightUniformsLib.init();

    const pmrem = new THREE.PMREMGenerator(gl);
    /* Blur is in radians, and PMREMGen warns and clips above what its sample
       budget can represent: at 0.06 three.module.js logs
       "sigmaRadians, 0.06, is too large and will clip". 0.04 is below that
       ceiling and still soft enough to remove the hard room edges. */
    const env = pmrem.fromScene(RoomEnvironment(), 0.04);
    scene.environment = env.texture;
    // Dark cinema: the whole hall's reflections stay at or below 0.08 so the
    // screen, not the room, is what glows.
    scene.environmentIntensity = 0.08;
    return () => {
      env.dispose();
      pmrem.dispose();
      scene.environment = null;
    };
  }, [gl, scene]);

  /* `preset` loads from the CDN and is not needed: the PMREM room above is the
     environment. The drei <Environment> here only contributes a second,
     unblurred map, so it is left out and the room stands on its own. */
  return null;
}

/** Fog tuned to the active room so far walls fade like a real black box. */
function RoomAtmosphere() {
  const layout = useBookingStore((s) => s.screening?.layout ?? null);
  // Fog tuned to the active room so far walls fade like a real black box.
  const far = layout
    ? Math.max(30, layout.width * 1.3 + layout.depth * 1.5)
    : 60;
  return <fog attach="fog" args={["#0e0f11", far * 0.7, far]} />;
}

/**
 * Touch handling for the canvas.
 *
 * Drag-to-look and pinch-to-zoom must not scroll the page underneath, so the
 * canvas declares `touch-action: none` and cancels the gesture itself. Without
 * this, a one-finger drag on a phone scrolls the booking page and the camera
 * never moves.
 */
function TouchGuard() {
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const el = gl.domElement;
    const prev = el.style.touchAction;
    el.style.touchAction = "none";
    // Two-finger gestures must not zoom the viewport either.
    const stop = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => {
      el.style.touchAction = prev;
      el.removeEventListener("touchmove", stop);
    };
  }, [gl]);

  return null;
}

export default function SceneCanvas() {
  return (
    // Own stacking layer (z-0 + isolate): drei's transformed <Html> screen
    // lives inside this subtree, so its zIndexRange [1, 5] can only order it
    // against the canvas itself — the HUD (z-30, a sibling above) always wins
    // and the floating bar can never be buried under the screen's DOM again.
    <div className="relative isolate z-0 h-full overflow-hidden">
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{
          antialias: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        camera={{ position: [0, 16, 30], fov: 45, near: 0.1, far: 200 }}
      >
        <color attach="background" args={["#0e0f11"]} />
        <RoomAtmosphere />
        <StudioEnvironment />

        <CinemaEnvironment />
        <Screen3D />
        <Seats3D />
        <CameraRig />
        <TouchGuard />
      </Canvas>
    </div>
  );
}
