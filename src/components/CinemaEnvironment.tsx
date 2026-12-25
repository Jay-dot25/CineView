"use client";

import { useMemo } from "react";
import { treadsFromLayout, walkwaysFromLayout } from "@/utils/gridScene";
import { scaledScreen } from "@/config/theatreGeometry";
import { UNIC } from "@/config/theatreConfig";
import { useBookingStore } from "@/store/useBookingStore";
import SpecEnvironment from "./SpecEnvironment";
import Proscenium from "./Proscenium";
import { isConstrainedRenderer, useSurfaceMaps } from "@/components/viewer/surfaceMaps";
import { useThree } from "@react-three/fiber";

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: auditorium shell built from the explicit seat matrix
 * ---------------------------------------------------------------------------
 * Nothing here is a generic hall. Every tread is derived from the grid:
 *
 *   • one carpeted platform per *seat row*, sized to that row's occupied span
 *     (so an asymmetric wing leaves real walkway, not phantom floor seats);
 *   • each cross-aisle becomes its own wider, darker landing at the correct
 *     height and Z, the step users actually walk down;
 *   • each void column run becomes a lit centre/side aisle.
 *
 * Lighting is the four-source rig from the realism pass: screen bounce
 * (RectAreaLight), warm aisle pools, recessed wall sconces and cool ceiling
 * downlights, with fixtures kept emissive so the light count stays small.
 * ---------------------------------------------------------------------------
 */
export default function CinemaEnvironment() {
  const screening = useBookingStore((s) => s.screening);
  const mode = useBookingStore((s) => s.cameraMode);
  const screenScale = useBookingStore((s) => s.screenScale);

  if (!screening) return null;
  if (screening.spec) return <SpecEnvironment spec={screening.spec} mode={mode} />;
  return <CinemaEnvironmentScene screening={screening} mode={mode} screenScale={screenScale} />;
}

function CinemaEnvironmentScene({ screening, mode, screenScale }: {
  screening: NonNullable<ReturnType<typeof useBookingStore.getState>["screening"]>;
  mode: ReturnType<typeof useBookingStore.getState>["cameraMode"];
  screenScale: number;
}) {
  const constrained = isConstrainedRenderer(useThree((state) => state.gl));
  const carpet = useSurfaceMaps("carpet");
  const acoustic = useSurfaceMaps("acoustic");
  const layout = screening.layout;
  const grid = screening.grid;
  const screen = scaledScreen(layout, screenScale);
  const treads = useMemo(() => treadsFromLayout(layout), [layout]);
  const walkways = useMemo(() => walkwaysFromLayout(layout), [layout]);

  const halfW = layout.width / 2;
  const ceiling = layout.ceilingHeight;
  const showCeiling = mode !== "aerial";

  /* The acoustic ceiling is a single sloped plane: Zt + 0.10 at the front
     baffle wall, platform + 3.00 m at the rear wall (UNIC envelope). */
  const ceilFront = layout.ceilFront;
  const ceilRear = layout.ceilRear;
  const ceilSpan = Math.max(0.001, layout.zMax - layout.zMin);
  const ceilSlope = (ceilRear - ceilFront) / ceilSpan;
  const ceilAt = (z: number) => ceilFront + ceilSlope * (z - layout.zMin);

  /* Floor height at a depth z: the highest platform tread that covers it
     (treads are contiguous, landings inherit the row in front's level). */
  const seatSlotsAll = layout.slots.filter((s) => s.entry.kind === "row");
  const localFloor = (z: number): number => {
    let y = 0;
    for (const s of seatSlotsAll) {
      if (z >= s.z - s.depth / 2 - 1e-6) y = Math.max(y, s.y);
    }
    return y;
  };

  /* Walkway windows where aisle stairs are cut: every interior vertical
     aisle, plus the 1.20 m wall-side aisles when the hall keeps them. */
  const stairWindows = useMemo(() => {
    const out: { x: number; width: number }[] = layout.verticalAisles.map((a) => ({
      x: a.x,
      width: a.width,
    }));
    if (layout.wallSideAisles) {
      const edge = layout.seatHalfSpan + UNIC.AISLE_W / 2;
      out.push({ x: -edge, width: UNIC.AISLE_W });
      out.push({ x: edge, width: UNIC.AISLE_W });
    }
    return out;
  }, [layout]);
  // Aerial and Side are the two "look at the room" cameras: they need the rows,
  // the risers and the empty wing walkways to be readable. Seat View is the
  // opposite, where the darkness around the screen is the point, so the extra
  // fill is only added there when the room would otherwise be unreadable.
  const surveyMode = mode !== "firstPerson";
  const showNearWall = mode !== "side";
  const aisleRows = layout.aisleSlots;

  /** Surround speaker placements: both walls, 2.0 m grid, 1.0 m insets. */
  const surrounds = useMemo(() => {
    const out: { x: number; y: number; z: number }[] = [];
    for (let z = layout.zMin + 1.0; z <= layout.rearWallY - 1.0 + 1e-6; z += 2.0) {
      const floor = localFloor(z);
      const y = Math.min(floor + 2.75, ceilAt(z) - 0.4);
      for (const side of [-1, 1]) {
        out.push({ x: side * (halfW - 0.35), y, z: Math.round(z * 100) / 100 });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  /** Side-wall sconces: two rows of warm slots down the length of the house. */
  const sconces = useMemo(() => {
    const out: { z: number; side: number }[] = [];
    const spacing = 3.4;
    const count = Math.max(3, Math.floor(layout.depth / spacing));
    for (let i = 0; i < count; i++) {
      const z = layout.zMin + 2.2 + i * spacing;
      for (const side of [-1, 1]) out.push({ z, side });
    }
    return out;
  }, [layout]);

  /** Acoustic fabric panels between the sconces. */
  const panels = useMemo(() => {
    const out: { z: number; side: number }[] = [];
    const spacing = 3.4;
    const count = Math.max(3, Math.floor(layout.depth / spacing));
    for (let i = 0; i < count; i++) {
      const z = layout.zMin + 1.1 + i * spacing;
      for (const side of [-1, 1]) out.push({ z, side });
    }
    return out;
  }, [layout]);

  return (
    <group>
      {/* ---------------------------------------------------------------- */}
      {/* Global fill — dark-cinema levels                                 */}
      {/* ---------------------------------------------------------------- */}
      {/* Low architectural fill keeps upholstery readable without changing the scene geometry. */}
      <ambientLight
        intensity={surveyMode ? 0.85 : 0.4}
        color="#9cabbf"
      />
      <hemisphereLight
        intensity={surveyMode ? 0.55 : 0.34}
        color="#aab9cc"
        groundColor="#30241f"
      />

      {/* Warm architectural fill. Two broad, low-intensity sources over the
          house floor: enough to separate a charcoal chair from the charcoal
          tread it stands on, not enough to read as house lights up. */}
      {surveyMode && (
        <>
          <pointLight
            position={[0, ceiling * 0.82, layout.zMin + layout.depth * 0.32]}
            color="#ffd9ab"
            intensity={16}
            distance={layout.depth * 1.1}
            decay={2}
          />
          <pointLight
            position={[0, ceiling * 0.82, layout.zMin + layout.depth * 0.72]}
            color="#ffd2a0"
            intensity={12}
            distance={layout.depth * 1.1}
            decay={2}
          />
          {/* Grazing side wash so the wing walkways and the riser nosings pick
              up an edge instead of flattening into the floor. */}
          {[-1, 1].map((side) => (
            <pointLight
              key={`wash-${side}`}
              position={[side * (halfW - 0.6), ceiling * 0.5, layout.centerZ]}
              color="#e9c49a"
              intensity={0.35}
              distance={layout.depth * 0.8}
              decay={2}
            />
          ))}
        </>
      )}

      {/* One bounded shadow source; no geometry or camera changes. */}
      {!constrained && <directionalLight position={[-layout.width * 0.25, ceiling, layout.centerZ + layout.depth * 0.3]} intensity={0.32} color="#f4dfc8" castShadow shadow-mapSize={[512, 512]} shadow-camera-left={-layout.width * 0.65} shadow-camera-right={layout.width * 0.65} shadow-camera-top={layout.depth * 0.65} shadow-camera-bottom={-layout.depth * 0.65} shadow-camera-far={layout.depth * 3} shadow-bias={-0.0002} shadow-normalBias={0.025} shadow-radius={2} />}
      {/* A soft graze keeps the acoustic side panels legible in Seat View. */}
      {[-1,1].map(side=><pointLight key={`side-fill-${side}`} position={[side*(halfW-0.8),ceiling*0.55,layout.centerZ]} intensity={8} distance={Math.max(8,layout.depth*0.75)} decay={2} color="#d2b3a2"/>)}

      {/* ---------------------------------------------------------------- */}
      {/* Screen bounce — the primary light source                         */}
      {/* ---------------------------------------------------------------- */}
      {/* Distance-attenuated spill from the picture itself: it reaches the
          front rows and the ceiling gently and falls off naturally, which
          is what makes a dark hall feel lit by the film. */}
      <rectAreaLight
        position={[0, screen.center.y, layout.screenZ + 0.45]}
        width={screen.width}
        height={screen.height}
        intensity={4.0}
        color="#cfe6ff"
      />
      <pointLight
        position={[0, screen.center.y + 0.5, layout.screenZ + 4.5]}
        intensity={6.5}
        distance={layout.width * 1.6}
        decay={2}
        color="#9ec5ee"
      />

      {/* ---------------------------------------------------------------- */}
      {/* Floor: the front row sits directly on it (its tread is y = 0).   */}
      {/* ---------------------------------------------------------------- */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.002, layout.centerZ]}
        receiveShadow
      >
        <planeGeometry args={[layout.width + 1.2, layout.depth + 1.2]} />
        <meshStandardMaterial color="#1a1b20" roughness={1} envMapIntensity={0.08} {...carpet} />
      </mesh>

      {/* ---------------------------------------------------------------- */}
      {/* Carpeted tier platforms, one per matrix row                      */}
      {/* ---------------------------------------------------------------- */}
      {treads.map((t) => (
        <group key={t.key}>
          <mesh position={[t.centerX, t.centerY, t.z]} receiveShadow castShadow>
            <boxGeometry args={[Math.max(0.4, t.width), t.height, t.depth]} />
            <meshStandardMaterial color={t.color === "#0e1116" ? "#202025" : "#2c272a"} roughness={0.98} {...carpet} />
          </mesh>
          {/* nosing trim on the step edge */}
          <mesh
            position={[
              t.centerX,
              t.topY - 0.012,
              t.z - t.depth / 2 + 0.03,
            ]}
            receiveShadow
          >
            <boxGeometry args={[Math.max(0.4, t.width), 0.024, 0.05]} />
            <meshStandardMaterial color="#303139" roughness={0.85} />
          </mesh>
        </group>
      ))}

      {/* Walkway strips: the void columns of each row plus every cross-aisle.
          These lie on the tread they belong to, so they step with the rake. */}
      {walkways.map((w) => (
        <mesh
          key={w.key}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[w.x, w.y, w.z]}
          receiveShadow
        >
          <planeGeometry args={[w.width, w.depth]} />
          <meshStandardMaterial
            color="#201f24"
            roughness={1}
            {...carpet}
            polygonOffset
            polygonOffsetFactor={-2}
          />
        </mesh>
      ))}

      {/* Aisle step lights: a small warm recessed disc at the front edge of
          every walkway strip — a whisper of amber, never a runway light. */}
      {walkways
        .filter((w) => w.width > 0.5)
        .map((w) => (
          <mesh
            key={`sl-${w.key}`}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[w.x, w.y + 0.006, w.z - w.depth / 2 + 0.06]}
          >
            <circleGeometry args={[0.045, 10]} />
            <meshStandardMaterial
              color="#8a6a44"
              emissive="#c98f4a"
              emissiveIntensity={0.5}
              roughness={0.7}
              toneMapped={false}
            />
          </mesh>
        ))}
      {/* ---------------------------------------------------------------- */}
      {/* Aisle stairs — every riser subdivided into crisp ≤150 mm steps    */}
      {/* inside the walkway windows, each nosing carrying a whisper of     */}
      {/* recessed amber. Cross-aisle landings sit at the level of the row  */}
      {/* in front, so the same geometry climbs off the landing too.        */}
      {/* ---------------------------------------------------------------- */}
      {stairWindows.length > 0 &&
        seatSlotsAll.map((slot) => {
          const riser = slot.riser ?? 0;
          const steps = slot.aisleSteps ?? 0;
          if (riser <= 0 || steps < 2) return null;
          const d = slot.tread ?? slot.depth / steps;
          const delta = riser / steps;
          const prevPlat = slot.y - riser;
          const zFront = slot.z - slot.depth / 2;
          return stairWindows.map((win, wi) => (
            <group key={`st-${slot.index}-${wi}`}>
              {Array.from({ length: steps }, (_, i) => {
                const top = prevPlat + (i + 1) * delta;
                const zc = zFront - (steps - i - 0.5) * d;
                return (
                  <group key={i}>
                    <mesh position={[win.x, prevPlat + (i + 1) * delta * 0.5, zc]} castShadow>
                      <boxGeometry args={[win.width, (i + 1) * delta, d]} />
                      <meshStandardMaterial color="#222328" roughness={0.96} />
                    </mesh>
                    <mesh position={[win.x, top - 0.007, zc - d / 2 + 0.014]}>
                      <boxGeometry args={[win.width - 0.1, 0.012, 0.02]} />
                      <meshStandardMaterial
                        color="#7a5c38"
                        emissive="#c98f4a"
                        emissiveIntensity={0.4}
                        roughness={0.8}
                        toneMapped={false}
                      />
                    </mesh>
                  </group>
                );
              })}
            </group>
          ));
        })}

      {/* A single real light per walkway, placed at its front end. */}
      {layout.verticalAisles.map((a, i) => (
        <pointLight
          key={`pl-${i}`}
          position={[a.x, 0.5, a.z]}
          color="#f0a95a"
          intensity={0.4}
          distance={5}
          decay={2}
        />
      ))}

      {/* ---------------------------------------------------------------- */}
      {/* Side walls + acoustic panels + sconces                            */}
      {/* ---------------------------------------------------------------- */}
      {[-1, 1].map((side) =>
        side === 1 && !showNearWall ? null : (
          <group key={side}>
            <mesh
              position={[side * halfW, ceiling / 2, layout.centerZ]}
              receiveShadow
            >
              <boxGeometry args={[0.5, ceiling, layout.depth]} />
              <meshStandardMaterial color="#24232b" roughness={0.94} envMapIntensity={0.08} />
            </mesh>

            {panels
              .filter((p) => p.side === side)
              .map((p, i) => (
                <mesh
                  key={`p-${i}`}
                  position={[side * (halfW - 0.28), ceiling * 0.46, p.z]}
                  receiveShadow
                >
                  <boxGeometry args={[0.06, ceiling * 0.72, 1.9]} />
                  <meshStandardMaterial
                    color={i % 2 === 0 ? "#3b383d" : "#323139"}
                    roughness={0.95} {...acoustic}
                  />
                </mesh>
              ))}

            {sconces
              .filter((p) => p.side === side)
              .map((p, i) => (
                <group
                  key={`sc-${i}`}
                  position={[side * (halfW - 0.3), ceiling * 0.6, p.z]}
                >
                  <mesh rotation={[0, (side * Math.PI) / 2, 0]}>
                    <planeGeometry args={[0.32, 0.46]} />
                    <meshStandardMaterial color="#0a0b0f" roughness={0.9} />
                  </mesh>
                  <mesh
                    position={[side * -0.02, 0, 0]}
                    rotation={[0, (side * Math.PI) / 2, 0]}
                  >
                    <planeGeometry args={[0.055, 0.34]} />
                    <meshStandardMaterial
                      color="#c9a074"
                      emissive="#e8a860"
                      emissiveIntensity={surveyMode ? 0.7 : 0.5}
                      roughness={0.8}
                      toneMapped={false}
                    />
                  </mesh>
                  {i % 2 === 0 && (
                    <pointLight
                      position={[side * -0.3, -0.05, 0]}
                      color="#ffc07a"
                      intensity={surveyMode ? 0.5 : 0.35}
                      distance={surveyMode ? 5.4 : 4.2}
                      decay={2}
                    />
                  )}
                </group>
              ))}
          </group>
        )
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Surround speakers: matte dark boxes 2.75 m above the local floor, */}
      {/* every 2.0 m starting 1.0 m from each corner.                     */}
      {/* ---------------------------------------------------------------- */}
      {surrounds.map((sp, i) => (
        <mesh key={`sp-${i}`} position={[sp.x, sp.y, sp.z]} castShadow>
          <boxGeometry args={[0.18, 0.5, 0.34]} />
          <meshStandardMaterial color="#101216" roughness={0.92} envMapIntensity={0.06} />
        </mesh>
      ))}

      {/* ---------------------------------------------------------------- */}
      {/* Back wall                                                        */}
      {/* ---------------------------------------------------------------- */}
      <mesh position={[0, ceiling / 2, layout.zMax]} receiveShadow>
        <boxGeometry args={[layout.width + 1.6, ceiling, 0.5]} />
        <meshStandardMaterial color="#0c0e13" roughness={0.95} envMapIntensity={0.08} />
      </mesh>
      {/* Recessed dark rear-projection port: the lens sits on the parabola
          through the rear-row eye (rounded up to 50 mm), a blacked-out
          window in the rear wall — never a bright rectangle. */}
      <group position={[0, layout.lensY, layout.zMax - 0.24]}>
        <mesh>
          <planeGeometry args={[1.7, 1.0]} />
          <meshStandardMaterial color="#05070b" roughness={0.55} metalness={0.2} />
        </mesh>
        <mesh position={[0, 0, 0.02]}>
          <planeGeometry args={[1.3, 0.62]} />
          <meshStandardMaterial
            color="#04060a"
            roughness={0.3}
            metalness={0.35}
            envMapIntensity={0.05}
          />
        </mesh>
        <mesh position={[0, 0.55, 0.03]}>
          <boxGeometry args={[1.9, 0.08, 0.06]} />
          <meshStandardMaterial color="#0b0d12" roughness={0.9} />
        </mesh>
      </group>

      {/* ---------------------------------------------------------------- */}
      {/* Ceiling + downlights                                             */}
      {/* ---------------------------------------------------------------- */}
      {showCeiling && (
        <>
          {[-1,1].map(side=><mesh key={`cove-${side}`} position={[side*(halfW-0.45),ceilAt(layout.centerZ)-0.12,layout.centerZ]} rotation={[-Math.atan(ceilSlope),0,0]}>
            <boxGeometry args={[0.035,0.025,layout.depth-1]}/><meshStandardMaterial color="#82634e" emissive="#b18466" emissiveIntensity={0.28} toneMapped={false}/>
          </mesh>)}
          {/* Sloped acoustic ceiling: ceilFront at the screen wall rising to
              ceilRear over the back of the house — the UNIC envelope plane. */}
          <mesh
            rotation={[-Math.atan2(ceilRear - ceilFront, ceilSpan) + Math.PI / 2, 0, 0]}
            position={[0, (ceilFront + ceilRear) / 2, layout.centerZ]}
          >
            <planeGeometry args={[layout.width + 1.6, layout.depth + 1.2]} />
            <meshStandardMaterial color="#0a0c10" roughness={0.95} {...acoustic} side={2} envMapIntensity={0.08} />
          </mesh>
          <pointLight
            position={[
              0,
              ceilAt(layout.zMin + layout.depth * 0.3) - 0.6,
              layout.zMin + layout.depth * 0.3,
            ]}
            color="#c8dcff"
            intensity={0.3}
            distance={13}
            decay={2}
          />
          <pointLight
            position={[
              0,
              ceilAt(layout.zMin + layout.depth * 0.75) - 0.6,
              layout.zMin + layout.depth * 0.75,
            ]}
            color="#c8dcff"
            intensity={0.24}
            distance={13}
            decay={2}
          />
        </>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Screen wall + proscenium                                         */}
      {/* ---------------------------------------------------------------- */}
      {/* Structural front wall: its face sits exactly SCREEN_BACK = 1.20 m
          behind the picture plane (screen at z = 0, wall face at zMin). */}
      <mesh position={[0, ceiling / 2, layout.zMin - 0.25]} receiveShadow>
        <boxGeometry args={[layout.width + 1.6, ceiling, 0.5]} />
        <meshStandardMaterial color="#080a0f" roughness={0.96} envMapIntensity={0.08} />
      </mesh>
      <Proscenium width={layout.width} height={ceiling} screenWidth={screen.width} screenBottom={screen.bottom} screenZ={layout.screenZ} firstRowFrontZ={Math.min(...seatSlotsAll.map(slot=>slot.z-slot.depth/2))}/>
    </group>
  );
}
