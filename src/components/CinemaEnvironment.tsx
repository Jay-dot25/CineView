"use client";

import { useMemo } from "react";
import { treadsFromLayout, walkwaysFromLayout } from "@/utils/gridScene";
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

  const layout = screening?.layout;
  const grid = screening?.grid;

  const treads = useMemo(
    () => (layout ? treadsFromLayout(layout) : []),
    [layout]
  );
  const walkways = useMemo(
    () => (layout ? walkwaysFromLayout(layout) : []),
    [layout]
  );

  if (!layout || !grid) return null;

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
      {/* Global fill                                                     */}
      {/* ---------------------------------------------------------------- */}
      <ambientLight
        intensity={surveyMode ? 0.34 : 0.2}
        color={surveyMode ? "#a3b4c9" : "#8fa6c8"}
      />
      <hemisphereLight
        intensity={surveyMode ? 0.3 : 0.18}
        color="#b9cdf0"
        groundColor={surveyMode ? "#16181d" : "#0a0c11"}
      />

      {/* Warm architectural fill. Two broad, low-intensity sources over the
          house floor: enough to separate a charcoal chair from the charcoal
          tread it stands on, not enough to read as house lights up. */}
      {surveyMode && (
        <>
          <pointLight
            position={[0, ceiling * 0.82, layout.zMin + layout.depth * 0.32]}
            color="#ffd9ab"
            intensity={2.4}
            distance={layout.depth * 1.1}
            decay={2}
          />
          <pointLight
            position={[0, ceiling * 0.82, layout.zMin + layout.depth * 0.72]}
            color="#ffd2a0"
            intensity={2.1}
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
              intensity={1.6}
              distance={layout.depth * 0.8}
              decay={2}
            />
          ))}
        </>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Screen bounce, dominant light source                            */}
      {/* ---------------------------------------------------------------- */}
      <rectAreaLight
        position={[0, layout.screenCenter.y, layout.screenZ + 0.45]}
        width={layout.screenWidth}
        height={layout.screenHeight}
        intensity={4.4}
        color="#cfe6ff"
      />
      <pointLight
        position={[0, layout.screenCenter.y + 0.5, layout.screenZ + 4.5]}
        intensity={9}
        distance={layout.width * 1.5}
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
        <meshStandardMaterial color="#101319" roughness={1} />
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

      {/* Aisle step lights: a small emissive disc at the front edge of every
          walkway strip, and only a handful of real point lights. */}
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
              color="#f6c177"
              emissive="#f3a94c"
              emissiveIntensity={1.8}
              roughness={0.4}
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
          intensity={1.4}
          distance={6}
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
              <meshStandardMaterial color="#0d0f14" roughness={0.94} />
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
                      color="#ffd8a3"
                      emissive="#ffbe6b"
                      emissiveIntensity={surveyMode ? 2.5 : 2.0}
                      toneMapped={false}
                    />
                  </mesh>
                  {i % 2 === 0 && (
                    <pointLight
                      position={[side * -0.3, -0.05, 0]}
                      color="#ffc07a"
                      intensity={surveyMode ? 2.0 : 1.4}
                      distance={surveyMode ? 6.4 : 4.8}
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
        <meshStandardMaterial color="#0c0e13" roughness={0.95} />
      </mesh>
      <mesh position={[0, ceiling * 0.84, layout.zMax - 0.3]}>
        <planeGeometry args={[layout.width * 0.78, 0.1]} />
        <meshStandardMaterial
          color="#f4b96e"
          emissive="#e8a45a"
          emissiveIntensity={0.85}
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
            <meshStandardMaterial color="#0a0c10" roughness={0.7} side={2} />
          </mesh>
          <pointLight
            position={[0, ceiling - 0.6, layout.zMin + layout.depth * 0.3]}
            color="#c8dcff"
            intensity={1.3}
            distance={15}
            decay={2}
          />
          <pointLight
            position={[0, ceiling - 0.6, layout.zMin + layout.depth * 0.75]}
            color="#c8dcff"
            intensity={1.0}
            distance={15}
            decay={2}
          />
        </>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Screen wall + proscenium                                         */}
      {/* ---------------------------------------------------------------- */}
      <mesh position={[0, ceiling / 2, layout.screenZ - 1.1]} receiveShadow>
        <boxGeometry args={[layout.width + 1.6, ceiling, 0.5]} />
        <meshStandardMaterial color="#080a0f" roughness={0.96} />
      </mesh>
      <mesh
        position={[0, layout.screenBottom - 0.3, layout.screenZ + 0.1]}
      >
        <boxGeometry args={[layout.screenWidth + 2, 0.1, 0.45]} />
        <meshStandardMaterial
          color="#e7a765"
          emissive="#f0b070"
          emissiveIntensity={1.05}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
