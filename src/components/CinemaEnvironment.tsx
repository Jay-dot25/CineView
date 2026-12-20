"use client";

import { useMemo } from "react";
import { treadsFromLayout, walkwaysFromLayout } from "@/utils/gridScene";
import { scaledScreen } from "@/config/theatreGeometry";
import { useBookingStore } from "@/store/useBookingStore";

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

  const layout = screening?.layout;
  const grid = screening?.grid;
  // The screen as the user has it sized: bounce light and masking follow it.
  const screen = layout ? scaledScreen(layout, screenScale) : null;

  const treads = useMemo(
    () => (layout ? treadsFromLayout(layout) : []),
    [layout]
  );
  const walkways = useMemo(
    () => (layout ? walkwaysFromLayout(layout) : []),
    [layout]
  );

  if (!layout || !grid || !screen) return null;

  const halfW = layout.width / 2;
  const ceiling = layout.ceilingHeight;
  const showCeiling = mode !== "aerial";
  // Aerial and Side are the two "look at the room" cameras: they need the rows,
  // the risers and the empty wing walkways to be readable. Seat View is the
  // opposite, where the darkness around the screen is the point, so the extra
  // fill is only added there when the room would otherwise be unreadable.
  const surveyMode = mode !== "firstPerson";
  const showNearWall = mode !== "side";
  const aisleRows = layout.aisleSlots;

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
      {/* House lights are *down*: near-black, dark-blue tinted, and never
          above 0.06. The screen is the light in this room. */}
      <ambientLight
        intensity={surveyMode ? 0.06 : 0.04}
        color={surveyMode ? "#0e1522" : "#0a101a"}
      />
      <hemisphereLight
        intensity={surveyMode ? 0.06 : 0.04}
        color="#121a2a"
        groundColor="#07080b"
      />

      {/* Warm architectural fill. Two broad, low-intensity sources over the
          house floor: enough to separate a charcoal chair from the charcoal
          tread it stands on, not enough to read as house lights up. */}
      {surveyMode && (
        <>
          <pointLight
            position={[0, ceiling * 0.82, layout.zMin + layout.depth * 0.32]}
            color="#ffd9ab"
            intensity={0.45}
            distance={layout.depth * 1.1}
            decay={2}
          />
          <pointLight
            position={[0, ceiling * 0.82, layout.zMin + layout.depth * 0.72]}
            color="#ffd2a0"
            intensity={0.4}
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
        <meshStandardMaterial color="#101319" roughness={1} envMapIntensity={0.08} />
      </mesh>

      {/* ---------------------------------------------------------------- */}
      {/* Carpeted tier platforms, one per matrix row                      */}
      {/* ---------------------------------------------------------------- */}
      {treads.map((t) => (
        <group key={t.key}>
          <mesh position={[t.centerX, t.centerY, t.z]} receiveShadow castShadow>
            <boxGeometry args={[Math.max(0.4, t.width), t.height, t.depth]} />
            <meshStandardMaterial color={t.color} roughness={0.98} />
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
            <meshStandardMaterial color="#252a33" roughness={0.85} />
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
            color="#101319"
            roughness={1}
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
              <meshStandardMaterial color="#0d0f14" roughness={0.94} envMapIntensity={0.08} />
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
                    color={i % 2 === 0 ? "#1b1e26" : "#191c23"}
                    roughness={0.82}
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
      {/* Back wall                                                        */}
      {/* ---------------------------------------------------------------- */}
      <mesh position={[0, ceiling / 2, layout.zMax]} receiveShadow>
        <boxGeometry args={[layout.width + 1.6, ceiling, 0.5]} />
        <meshStandardMaterial color="#0c0e13" roughness={0.95} envMapIntensity={0.08} />
      </mesh>
      <mesh position={[0, ceiling * 0.84, layout.zMax - 0.3]}>
        <planeGeometry args={[layout.width * 0.78, 0.1]} />
        <meshStandardMaterial
          color="#5e4a33"
          emissive="#8a6a44"
          emissiveIntensity={0.3}
          roughness={0.9}
          toneMapped={false}
        />
      </mesh>

      {/* ---------------------------------------------------------------- */}
      {/* Ceiling + downlights                                             */}
      {/* ---------------------------------------------------------------- */}
      {showCeiling && (
        <>
          <mesh
            rotation={[Math.PI / 2, 0, 0]}
            position={[0, ceiling, layout.centerZ]}
          >
            <planeGeometry args={[layout.width + 1.6, layout.depth]} />
            <meshStandardMaterial color="#0a0c10" roughness={0.7} side={2} envMapIntensity={0.08} />
          </mesh>
          <pointLight
            position={[0, ceiling - 0.6, layout.zMin + layout.depth * 0.3]}
            color="#c8dcff"
            intensity={0.3}
            distance={13}
            decay={2}
          />
          <pointLight
            position={[0, ceiling - 0.6, layout.zMin + layout.depth * 0.75]}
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
      <mesh position={[0, ceiling / 2, layout.screenZ - 1.1]} receiveShadow>
        <boxGeometry args={[layout.width + 1.6, ceiling, 0.5]} />
        <meshStandardMaterial color="#080a0f" roughness={0.96} envMapIntensity={0.08} />
      </mesh>
      {/* Stage masking: dark matte acoustic velvet under the screen — the
          old glowing yellow bar is gone. Only a whisper of the picture's
          light catches the top edge of the stage. */}
      <mesh
        position={[0, layout.screenBottom - 0.3, layout.screenZ + 0.1]}
      >
        <boxGeometry args={[screen.width + 2, 0.1, 0.45]} />
        <meshStandardMaterial color="#0b0c10" roughness={0.98} metalness={0} />
      </mesh>
      <mesh
        position={[0, layout.screenBottom - 0.245, layout.screenZ + 0.12]}
      >
        <boxGeometry args={[screen.width + 1.7, 0.014, 0.4]} />
        <meshStandardMaterial
          color="#16202c"
          emissive="#8fb7e8"
          emissiveIntensity={0.12}
          roughness={0.92}
        />
      </mesh>
    </group>
  );
}
