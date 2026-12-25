"use client";

import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLowGraphics, shouldMountWebGL } from "@/hooks/useGraphicsMode";
import SeatMatrix, { ScreenBar } from "@/components/booking/SeatMatrix";
import { Canvas, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { RectAreaLightUniformsLib, RoomEnvironment } from "three-stdlib";
import CinemaEnvironment from "./CinemaEnvironment";
import { isConstrainedRenderer } from "@/components/viewer/surfaceMaps";
import Screen3D from "./Screen3D";
import Seats3D from "./Seats3D";
import Intelligence3D from "./Intelligence3D";
import CameraRig from "./CameraRig";
import ImportedModel, { type ModelState } from "./ImportedModel";
import ImportModelPanel from "./ImportModelPanel";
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
    // Restrained environment reflections give fabric a soft highlight without
    // changing the screen or adding another tone-mapping pass.
    scene.environmentIntensity = 0.20;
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

/** Avoid a second full scene render for shadows on software/mobile GPUs. */
function ShadowQuality() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.shadowMap.enabled = !isConstrainedRenderer(gl);
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    return () => { gl.shadowMap.enabled = false; };
  }, [gl]);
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
function TouchGuard({ onContextLost }: { onContextLost: () => void }) {
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const el = gl.domElement;
    const lost = (e: Event) => { e.preventDefault(); onContextLost(); };
    el.addEventListener("webglcontextlost", lost);
    const prev = el.style.touchAction;
    el.style.touchAction = "none";
    // Two-finger gestures must not zoom the viewport either.
    const stop = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => {
      el.removeEventListener("webglcontextlost", lost);
      el.style.touchAction = prev;
      el.removeEventListener("touchmove", stop);
    };
  }, [gl, onContextLost]);

  return null;
}

function MapFallback({low=false}:{low?:boolean}) {
  const layout = useBookingStore((s) => s.screening?.layout ?? null);
  const spec = useBookingStore((s) => s.screening?.spec);
  const selected = useBookingStore((s) => s.selectedSeatIds);
  const toggle = useBookingStore((s) => s.toggleSeat);
  return <div role="status" className="absolute inset-0 z-0 overflow-auto bg-paper-100 p-4 text-slate-800">
    <p className="mb-3">{low?"2D-only mode is active.":"3D is unavailable. Use the 2D seat map below."}</p>
    <ScreenBar label="Screen this way" curved={spec?.screen.kind === "curved"} />
    {layout ? <SeatMatrix layout={layout} spec={spec} selectedIds={selected} onToggle={toggle} /> : <p>Seat map unavailable.</p>}
  </div>;
}

class WebGLBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <MapFallback /> : this.props.children; }
}

export default function SceneCanvas() {
  const [lost, setLost] = useState(false);
  const low = useLowGraphics();
  const handleContextLost = useCallback(() => setLost(true), []);
  return <div className="relative h-full">{shouldMountWebGL(low,lost)?<WebGLBoundary><Scene onContextLost={handleContextLost} /></WebGLBoundary>:<MapFallback low={low} />}</div>;
}

function Scene({ onContextLost }: { onContextLost: () => void }) {
  const [model, setModel] = useState<ModelState | null>(null);
  const [importTarget, setImportTarget] = useState<HTMLElement | null>(null);
  useEffect(()=>{setImportTarget(document.getElementById("viewer-model-controls"));},[]);
  const layout = useBookingStore(s=>s.screening?.layout);
  const showtimeId = useBookingStore(s=>s.showtimeId);
  useEffect(()=>{setModel(null);},[showtimeId]);
  return (
    // Own stacking layer (z-0 + isolate): drei's transformed <Html> screen
    // lives inside this subtree, so its zIndexRange [1, 5] can only order it
    // against the canvas itself — the HUD (z-30, a sibling above) always wins
    // and the floating bar can never be buried under the screen's DOM again.
    <div className="relative isolate z-0 h-full overflow-hidden">
      <Canvas
        fallback={<MapFallback />}
        shadows
        dpr={[1, 1.5]}
        gl={{
          antialias: true,
          powerPreference: "low-power",
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        camera={{ position: [0, 16, 30], fov: 45, near: 0.1, far: 200 }}
      >
        <color attach="background" args={["#0e0f11"]} />
        <RoomAtmosphere />
        <StudioEnvironment />
        <ShadowQuality />

        <CinemaEnvironment />
        {model && <ImportedModel model={model} />}
        <Screen3D />
        <Seats3D />
        <Intelligence3D />
        <CameraRig />
        <TouchGuard onContextLost={onContextLost} />
      </Canvas>
      {importTarget && createPortal(<ImportModelPanel showtimeId={showtimeId} model={model} setModel={setModel} room={{width:layout?.width ?? 20,depth:layout?.depth ?? 30,height:layout?.ceilingHeight ?? 12}} />, importTarget)}
    </div>
  );
}
