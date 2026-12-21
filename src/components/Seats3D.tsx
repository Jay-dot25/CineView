"use client";

import { isLookDrag } from "@/utils/seatLook";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { ThreeEvent } from "@react-three/fiber";
import { SEAT_GEOMETRY } from "@/config/theatreConfig";
import { limb, loftGeometry, merge, slab } from "@/utils/proceduralGeometry";
import { acousticView } from "@/engine/intelligence/viewModels";
import { useBookingStore } from "@/store/useBookingStore";
import type { Seat, SeatCategory } from "@/types";

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: sculpted auditorium furniture & audience
 * ---------------------------------------------------------------------------
 * Both the chairs and the people are generated as small sets of *merged,
 * bevelled* geometries and drawn with one `InstancedMesh` per part, so a
 * 378-seat IMAX house still renders in a handful of draw calls.
 *
 * Realism principles used throughout:
 *   • never a raw BoxGeometry, every hard edge is bevelled or lofted,
 *   • materials carry the colour/sheen (fabric vs stitched leather vs velvet),
 *     so instance colour is reserved for *lighting* highlights, never tint,
 *   • people are individually varied (skin, hair, attire, height, head yaw)
 *     via instance matrices + `setColorAt`,
 *   • geometry is authored in "riser space": y = 0 is the row's floor level,
 *     -Z faces the screen, so a seat's own x/y/z is a pure translation.
 * ---------------------------------------------------------------------------
 */

/** Stable empty list so zustand selectors never re-run on `undefined`. */
const EMPTY_SEATS: Seat[] = [];

const dummy = new THREE.Object3D();

/** Build a deterministic RNG so the same seat always gets the same person. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ */
/* Chair definition                                                    */
/* ------------------------------------------------------------------ */

type SeatFinish = "fabric" | "leather" | "velvet";

export interface ChairSpec {
  tier: SeatCategory;
  width: number;
  depth: number;
  finish: SeatFinish;
  /** Backrest recline in radians (positive tilts the head rearwards). */
  recline: number;
  /** Padded calf-rest + warm under-glow (recliners). */
  luxe: boolean;
  /** Seat pan height above the riser. */
  panY: number;
}

export const CHAIR_SPECS: Record<SeatCategory, ChairSpec> = {
  // Woven crimson cinema fabric, classic straight-back.
  Normal: {
    tier: "Normal",
    width: 0.52,
    depth: 0.6,
    finish: "fabric",
    recline: 0.15,
    luxe: false,
    panY: SEAT_GEOMETRY.seatHeight,
  },
  Executive: {
    tier: "Executive",
    width: 0.53,
    depth: 0.62,
    finish: "fabric",
    recline: 0.17,
    luxe: false,
    panY: SEAT_GEOMETRY.seatHeight,
  },
  // Dark charcoal stitched leather, slightly deeper and more relaxed.
  Premium: {
    tier: "Premium",
    width: 0.53,
    depth: 0.66,
    finish: "leather",
    recline: 0.2,
    luxe: false,
    panY: SEAT_GEOMETRY.seatHeight - 0.01,
  },
  // Wide plush espresso leather armchair with calf-rest.
  Recliner: {
    tier: "Recliner",
    width: 0.74,
    depth: 0.94,
    finish: "velvet",
    recline: 0.34,
    luxe: true,
    panY: SEAT_GEOMETRY.seatHeight - 0.02,
  },
};

/** Seat-pan top height above the riser for a chair. */
export function chairPanTop(spec: ChairSpec): number {
  return spec.panY + 0.02;
}

/**
 * Backrest height above the seat pan (mirrors `chairParts`).
 *
 * These are tuned so the *top of the headrest in the row in front stays below
 * a seated eye*, the classic cinema sightline rule. With a 0.24 m rake in
 * Screen 3 that is tight, so recliner backs stop just under the crown rather
 * than towering over it.
 */
export function backHeight(spec: ChairSpec): number {
  return spec.finish === "velvet" ? 0.66 : spec.finish === "leather" ? 0.72 : 0.7;
}

/** Oversized pillow pad added above the backrest (recliners only). */
export function headrestPillow(spec: ChairSpec): number {
  return spec.finish === "velvet" ? 0.18 : 0.06;
}

/** Top of the headrest above the riser (used to float seat tags). */
export function headrestTop(spec: ChairSpec): number {
  return chairPanTop(spec) + backHeight(spec) + headrestPillow(spec);
}

/**
 * The parts a chair is made of. Each entry becomes one InstancedMesh, so all
 * cushioning shares one material and all metalwork shares another. Colours are
 * fixed per finish, *never* the neon 2D map palette.
 */
export type ChairPart = {
  name: string;
  geom: THREE.BufferGeometry;
  material: "fabric" | "fabricDeep" | "leather" | "velvet" | "metal" | "chrome" | "glow";
};

export function chairParts(spec: ChairSpec): ChairPart[] {
  const W = spec.width;
  const D = spec.depth;
  const panY = spec.panY;
  const parts: ChairPart[] = [];

  // ---- pedestal + floor plate ------------------------------------------
  parts.push({
    name: "base",
    geom: merge([
      (() => {
        const g = new THREE.CylinderGeometry(0.13, 0.15, 0.035, 24);
        g.translate(0, 0.018, 0.04);
        return g;
      })(),
      limb(new THREE.Vector3(0, 0.03, 0.06), new THREE.Vector3(0, panY - 0.1, 0.06), 0.045, 0.055, 4, 16),
    ]),
    material: "metal",
  });

  // ---- seat pan: waterfall front, side bolsters -------------------------
  // Sections march from the knee break (front, -Z) to the back of the pan.
  const panFrontZ = -D * 0.34;
  const panBackZ = D * 0.16;
  const panSections = [
    { z: panFrontZ - 0.02, halfWidth: W * 0.34, y0: panY - 0.085, y1: panY - 0.005 },
    { z: panFrontZ + 0.04, halfWidth: W * 0.4, y0: panY - 0.1, y1: panY + 0.005 },
    { z: panFrontZ + 0.12, halfWidth: W * 0.44, y0: panY - 0.11, y1: panY + 0.012 },
    { z: 0, halfWidth: W * 0.45, y0: panY - 0.115, y1: panY + 0.015 },
    { z: panBackZ * 0.6, halfWidth: W * 0.45, y0: panY - 0.11, y1: panY + 0.02 },
    { z: panBackZ, halfWidth: W * 0.43, y0: panY - 0.1, y1: panY + 0.03 },
  ];
  // Normal rows use the lighter crimson weave; Executive/Premium get the
  // deeper burgundy / charcoal finishes so the tiers read as a hierarchy.
  const upholstery =
    spec.finish === "fabric" && spec.tier === "Normal"
      ? ("fabric" as const)
      : spec.finish === "fabric"
      ? ("fabricDeep" as const)
      : spec.finish;
  parts.push({
    name: "cushion",
    geom: loftGeometry({ sections: panSections, cornerRadius: 0.055 }),
    material: upholstery,
  });

  // Bolsters hug the hips and keep the cushion reading as "over-stuffed".
  const bolsterGeo = (side: -1 | 1) => {
    const g = loftGeometry({
      sections: [
        { z: panFrontZ + 0.05, halfWidth: 0.022, y0: panY - 0.1, y1: panY + 0.01 },
        { z: 0, halfWidth: 0.028, y0: panY - 0.11, y1: panY + 0.05 },
        { z: panBackZ, halfWidth: 0.026, y0: panY - 0.1, y1: panY + 0.06 },
      ],
      cornerRadius: 0.022,
    });
    // tucked just inside the pan edge so neighbours never touch
    g.translate(side * (W * 0.45 + 0.006), 0, 0);
    return g;
  };
  parts.push({
    name: "bolsters",
    geom: merge([bolsterGeo(-1), bolsterGeo(1)]),
    material: upholstery,
  });

  // ---- backrest: ergonomic S-curve, lumbar, headrest pillow -------------
  // Built around a recline pivot at the top of the pan so a deeper recline
  // extends the crown *backwards* (z+) rather than lifting it above a seated
  // head, otherwise a recliner's pillow would hide the person sitting in it.
  const backZ = D * 0.22;
  const tilt = spec.recline;
  const backH = backHeight(spec);
  const pillow = headrestPillow(spec);
  const pivotY = panY + 0.03;
  const crownY = pivotY + backH * 0.88;
  const bottomY = pivotY - 0.05;

  const backSections: { z: number; halfWidth: number; y0: number; y1: number }[] = [];
  const steps = 9;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps; // 0 = seat junction, 1 = crown
    const y = bottomY + (crownY + 0.02 - bottomY) * f;
    // Rearward travel measured from the pivot, plus a lumbar swell low down.
    const lean = Math.max(0, y - pivotY) * Math.tan(tilt);
    const lumbar = Math.sin(Math.min(1, f * 1.25) * Math.PI) * 0.04;
    const z = backZ + lean - lumbar;
    const halfWidth =
      W * 0.45 * (1 - 0.14 * Math.pow(f, 2.5)) * (1 + 0.02 * Math.sin(f * Math.PI));
    backSections.push({ z, halfWidth, y0: y - 0.15, y1: y + 0.02 });
  }
  // Headrest pillow: a fatter, softer cap. Standard chairs stop level with the
  // crown; recliners carry an oversized pillow that rises slightly above it.
  backSections.push({
    z: backZ + (crownY - pivotY) * Math.tan(tilt) + (spec.luxe ? 0.05 : 0.0),
    halfWidth: W * 0.33 * (spec.luxe ? 1.08 : 1),
    y0: crownY - 0.03,
    y1: crownY + pillow,
  });

  parts.push({
    name: "backrest",
    geom: merge([
      loftGeometry({ sections: backSections, cornerRadius: 0.055 }),
      // sculpted headrest cheeks flanking the pillow
      ...[-1, 1].map((side) => {
        const g = slab(W * 0.16, pillow * 0.82, 0.12, 0.055, 0.025);
        g.rotateX(-tilt * 0.7);
        g.translate(
          side * W * 0.2,
          crownY + pillow * 0.42,
          backZ + (crownY - pivotY) * Math.tan(tilt) * 0.9
        );
        return g;
      }),
    ]),
    material: upholstery,
  });

  // ---- armrests with recessed cup holders ------------------------------
  const armY = panY + 0.19;
  const armLen = spec.luxe ? D * 0.72 : D * 0.56;
  // Armrests are inset *under* the cushion's outer edge, not bolted onto the
  // side. Two neighbouring chairs therefore never interpenetrate, which at a
  // 0.55 m pitch is what makes a row read as one continuous padded rail.
  const armPadW = spec.luxe ? 0.095 : 0.046;
  const armInset = spec.luxe ? 0.048 : 0.05;
  const armX = (side: -1 | 1) => side * (W * 0.5 - armInset);
  const armGeo = (side: -1 | 1) => {
    const x = armX(side);
    const pad = slab(armPadW, 0.075, armLen, 0.03, 0.018);
    pad.translate(x, armY, 0);
    const arm = slab(0.04, 0.13, armLen, 0.018);
    arm.translate(x, armY - 0.09, 0);
    const strut = limb(
      new THREE.Vector3(x, armY - 0.14, panFrontZ + 0.1),
      new THREE.Vector3(x, panY + 0.03, panFrontZ + 0.1),
      0.02,
      0.025,
      3,
      8
    );
    return merge([pad, arm, strut]);
  };
  parts.push({
    name: "armrests",
    geom: merge([armGeo(-1), armGeo(1)]),
    material: upholstery,
  });

  // Recessed cup holders sunk into both armrest tops: a dark well with a
  // bright metal rim so they catch the sconce light instead of vanishing.
  const cupGeo = (side: -1 | 1) => {
    const x = armX(side);
    const r = spec.luxe ? 0.026 : 0.019;
    const well = new THREE.CylinderGeometry(r, r * 0.82, 0.045, 12, 1, true);
    well.translate(x, armY + 0.006, armLen * 0.15);
    const rim = new THREE.TorusGeometry(r + 0.002, 0.0035, 6, 16);
    rim.rotateX(Math.PI / 2);
    rim.translate(x, armY + 0.026, armLen * 0.15);
    return merge([well, rim]);
  };
  parts.push({
    name: "cups",
    geom: merge([cupGeo(-1), cupGeo(1)]),
    material: "chrome",
  });

  if (spec.luxe) {
    // ---- recliner calf-rest: angled padded footrest --------------------
    const calf = slab(W * 0.82, 0.1, 0.46, 0.05, 0.02);
    calf.rotateX(-0.5);
    calf.translate(0, panY - 0.24, panFrontZ - 0.24);
    const calfUpper = slab(W * 0.78, 0.09, 0.3, 0.045, 0.02);
    calfUpper.rotateX(-1.0);
    calfUpper.translate(0, panY - 0.06, panFrontZ - 0.12);
    parts.push({
      name: "calfrest",
      geom: merge([calf, calfUpper]),
      material: "velvet",
    });

    // Wide centre console between the two armrests' outer edge.
    const console = slab(0.24, 0.14, armLen * 0.9, 0.03);
    console.translate(0, armY - 0.02, 0.04);
    parts.push({
      name: "console",
      geom: console,
      material: "velvet",
    });

    // ---- warm amber under-glow strip -----------------------------------
    const glow = new THREE.BoxGeometry(W * 0.72, 0.012, 0.02);
    glow.translate(0, panY - 0.135, panBackZ + 0.01);
    parts.push({ name: "glow", geom: glow, material: "glow" });
  }

  return parts;
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

function chairMaterial(kind: ChairPart["material"]) {
  switch (kind) {
    case "fabric":
      // Deep crimson-burgundy woven cinema fabric.
      return new THREE.MeshStandardMaterial({
        color: "#6b1420",
        roughness: 0.86,
        metalness: 0.0,
        envMapIntensity: 0.08,
      });
    case "fabricDeep":
      // Executive rows: deeper burgundy weave.
      return new THREE.MeshStandardMaterial({
        color: "#521019",
        roughness: 0.88,
        metalness: 0.0,
        envMapIntensity: 0.08,
      });
    case "leather":
      // Dark charcoal stitched leather with a soft sheen.
      return new THREE.MeshStandardMaterial({
        color: "#23262e",
        roughness: 0.45,
        metalness: 0.04,
        envMapIntensity: 0.08,
      });
    case "velvet":
      // Plush dark-espresso / obsidian leather.
      return new THREE.MeshStandardMaterial({
        color: "#1c1917",
        roughness: 0.38,
        metalness: 0.03,
        envMapIntensity: 0.08,
      });
    case "metal":
      return new THREE.MeshStandardMaterial({
        color: "#14161b",
        roughness: 0.55,
        metalness: 0.75,
        envMapIntensity: 0.08,
      });
    case "chrome":
      return new THREE.MeshStandardMaterial({
        color: "#0a0b0e",
        roughness: 0.3,
        metalness: 0.9,
        envMapIntensity: 0.08,
      });
    case "glow":
      return new THREE.MeshStandardMaterial({
        color: "#f59e0b",
        emissive: "#f59e0b",
        emissiveIntensity: 1.5,
        toneMapped: false,
      });
  }
}

/* ------------------------------------------------------------------ */
/* Chair rendering                                                     */
/* ------------------------------------------------------------------ */

interface ChairSetProps {
  seats: Seat[];
  category: SeatCategory;
  acousticColors?: Record<string,string>;
}

function ChairSet({ seats, category, acousticColors }: ChairSetProps) {
  const spec = useMemo(() => CHAIR_SPECS[category], [category]);

  const parts = useMemo(() => chairParts(spec), [spec]);
  // One material *instance* per part, created once, recreating these inside
  // render would leak GPU programmes and detach them from their meshes.
  const materials = useMemo(
    () => parts.map((p) => chairMaterial(p.material)),
    [parts]
  );
  const refs = useRef<Record<string, THREE.InstancedMesh | null>>({});
  const baseColors=useMemo(()=>materials.map(m=>m.color.clone()),[materials]);

  // `InstancedMesh` disposes its instances but never its geometry/material,
  // so on a screen switch (which rebuilds these) we have to release them or
  // the GPU copies of ~3 k triangles per part leak.
  useLayoutEffect(
    () => () => {
      parts.forEach((p) => p.geom.dispose());
      materials.forEach((m) => m.dispose());
    },
    [parts, materials]
  );

  const toggleSeat = useBookingStore((s) => s.toggleSeat);
  const setHovered = useBookingStore((s) => s.setHovered);
  const hoveredId = useBookingStore((s) => s.hoveredSeatId);
  const seatedId = useBookingStore((s) => s.cameraMode === "firstPerson" ? s.focusedSeatId : null);

  // Place every part instance at its seat (plus a whisper of per-seat jitter so
  // a row never looks machine-perfect), then lift the hovered chair slightly.
  useLayoutEffect(() => {
    const hoveredIdx = hoveredId
      ? seats.findIndex((s) => s.id === hoveredId)
      : -1;
    seats.forEach((s, i) => {
      const jitter = ((hashString(s.id) % 1000) / 1000 - 0.5) * 0.012;
      const lift = i === hoveredIdx ? 1.006 : 1;
      dummy.position.set(s.x, s.y, s.z + jitter);
      dummy.rotation.set(0, s.yaw ?? 0, 0);
      dummy.scale.set(lift, lift, lift);
      dummy.updateMatrix();
      parts.forEach((p) => {
        if (s.id === seatedId && p.name === "backrest") {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          refs.current[p.name]?.setMatrixAt(i, dummy.matrix);
          dummy.scale.set(lift, lift, lift);
          dummy.updateMatrix();
        } else refs.current[p.name]?.setMatrixAt(i, dummy.matrix);
      });
    });
    Object.values(refs.current).forEach((m) => {
      if (m) m.instanceMatrix.needsUpdate = true;
    });
  }, [seats, parts, hoveredId, seatedId]);

  useLayoutEffect(()=>{
    const color=new THREE.Color();
    parts.forEach((part,index)=>{
      if(!['cushion','backrest','bolsters'].includes(part.name))return;
      const mesh=refs.current[part.name];if(!mesh)return;
      materials[index].color.copy(acousticColors?color.set('#ffffff'):baseColors[index]);
      seats.forEach((seat,i)=>{color.set(acousticColors?.[seat.id]??'#ffffff');mesh.setColorAt(i,color);});
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
      materials[index].needsUpdate=true;
    });
  },[parts,materials,baseColors,seats,acousticColors]);

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.instanceId == null || isLookDrag(e.delta)) return;
    const s = seats[e.instanceId];
    if (s) toggleSeat(s.id);
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (e.instanceId == null) return;
    const s = seats[e.instanceId];
    if (s) setHovered(s.id);
  };
  const onOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(null);
  };

  return (
    <group>
      {parts.map((p, idx) => (
        <instancedMesh
          key={p.name}
          ref={(el) => {
            refs.current[p.name] = el;
          }}
          args={[p.geom, materials[idx], seats.length]}
          castShadow={p.material !== "glow"}
          receiveShadow={p.material !== "glow"}
          onClick={onClick}
          onPointerMove={onMove}
          onPointerOut={onOut}
        />
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Audience                                                            */
/* ------------------------------------------------------------------ */

/* Dark-cinema silhouettes: in a hall lit by the screen, faces and clothes
   read as muted charcoal, slate and deep-brown shapes — never bright skin
   tones catching an imaginary lightbulb. */
const PALETTES = {
  skin: ["#3a2f29", "#342922", "#2e2521", "#40332b", "#332a25", "#2a2320", "#3c312a"],
  hair: ["#17161a", "#1a1714", "#141312", "#1e1b21", "#211e19", "#191820", "#151517", "#1c1b1e"],
  attire: ["#1d1f24", "#1b2129", "#1f241d", "#241a1d", "#1c2228", "#202026", "#23201b", "#181d22"],
};

/**
 * Every booked seat gets one person, drawn from eight merged parts:
 * head, hair, neck, torso, upper arms, forearms, thighs, lower legs.
 */
export interface PersonPart {
  name: string;
  geom: THREE.BufferGeometry;
  /** Which palette drives instance colour, if any. */
  tint: "skin" | "hair" | "attire" | null;
  roughness: number;
  metalness?: number;
}

export function personParts(): PersonPart[] {
  // riser-space: eye line lands on 1.13 m, skull top on 1.25 m (matching
  // SEAT_GEOMETRY so the geometric obstruction test stays honest)
  const headCenter = 1.12;
  const parts: PersonPart[] = [];

  // ---- cranium + jaw taper + ears (one merged skin mesh) ----------------
  const cranium = new THREE.SphereGeometry(0.095, 20, 16);
  // Squash into a 0.19 (w) × 0.23 (h) × 0.21 (d) egg.
  cranium.scale(1.0, 1.15, 1.02);
  cranium.translate(0, headCenter + 0.03, 0);

  const jaw = new THREE.SphereGeometry(0.072, 16, 12);
  jaw.scale(0.92, 0.86, 0.98);
  jaw.translate(0, headCenter - 0.028, 0.012);
  // Chin taper: pull the front-bottom of the jaw inward.
  {
    const pos = jaw.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) - (headCenter - 0.028);
      const z = pos.getZ(i);
      if (y < 0 && z < 0) {
        const k = 1 + y * 1.1;
        pos.setX(i, pos.getX(i) * Math.max(0.62, k));
      }
    }
    jaw.computeVertexNormals();
  }

  const ears = [-1, 1].map((side) => {
    const ear = new THREE.SphereGeometry(0.024, 10, 8);
    ear.scale(0.5, 1.15, 0.85);
    ear.translate(side * 0.093, headCenter + 0.005, 0.004);
    return ear;
  });

  // Nose bridge: a small pyramid gives a believable profile in silhouette.
  const nose = new THREE.ConeGeometry(0.017, 0.05, 8);
  nose.rotateX(Math.PI * 0.46);
  nose.translate(0, headCenter + 0.012, -0.092);

  parts.push({
    name: "head",
    geom: merge([cranium, jaw, ...ears, nose]),
    tint: "skin",
    roughness: 0.98,
  });

  // ---- hair volume ------------------------------------------------------
  // A cap that sits over the cranium, cut away at the face.
  const hair = new THREE.SphereGeometry(0.103, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62);
  hair.scale(1.0, 1.03, 1.04);
  hair.translate(0, headCenter + 0.012, 0.004);
  const fringe = new THREE.SphereGeometry(0.1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.3);
  fringe.scale(1, 0.5, 1.02);
  fringe.translate(0, headCenter + 0.072, -0.006);
  parts.push({
    name: "hair",
    geom: merge([hair, fringe]),
    tint: "hair",
    roughness: 0.97,
  });

  // ---- neck -------------------------------------------------------------
  parts.push({
    name: "neck",
    geom: limb(
      new THREE.Vector3(0, 0.98, 0.012),
      new THREE.Vector3(0, headCenter - 0.04, 0.006),
      0.052,
      0.058,
      4,
      12
    ),
    tint: "skin",
    roughness: 0.98,
  });

  // ---- torso: contoured chest tapering to the waist ---------------------
  const torso = loftGeometry({
    sections: [
      { z: 0.0, halfWidth: 0.2, y0: 0.62, y1: 0.8 },
      { z: 0.02, halfWidth: 0.222, y0: 0.6, y1: 0.88 },
      { z: 0.06, halfWidth: 0.224, y0: 0.58, y1: 0.96 },
      { z: 0.11, halfWidth: 0.205, y0: 0.56, y1: 1.0 },
      { z: 0.16, halfWidth: 0.17, y0: 0.56, y1: 0.99 },
    ],
    cornerRadius: 0.075,
  });
  // Armscye: carve a shallow saddle so the shoulders slope.
  {
    const pos = torso.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      if (y > 0.93) {
        const t = (y - 0.93) / 0.07;
        pos.setY(i, y - t * Math.min(0.07, Math.abs(x) * 0.35));
      }
    }
    pos.needsUpdate = true;
    torso.computeVertexNormals();
  }
  parts.push({
    name: "torso",
    geom: torso,
    tint: "attire",
    roughness: 0.97,
  });

  // ---- shoulders: sloped 0.44 m span ------------------------------------
  const shoulder = new THREE.SphereGeometry(0.075, 14, 10);
  shoulder.scale(2.9, 1.0, 1.35);
  shoulder.translate(0, 0.93, 0.075);
  parts.push({
    name: "shoulders",
    geom: shoulder,
    tint: "attire",
    roughness: 0.97,
  });

  // ---- arms: upper arm down/forward, forearm resting on the armrest ------
  const arms = [-1, 1].map((side) => {
    const shoulderPt = new THREE.Vector3(side * 0.21, 0.92, 0.05);
    const elbowPt = new THREE.Vector3(side * 0.245, 0.72, -0.02);
    const wristPt = new THREE.Vector3(side * 0.245, 0.6, -0.16);
    return merge([
      limb(shoulderPt, elbowPt, 0.05, 0.042, 3, 10),
      limb(elbowPt, wristPt, 0.042, 0.032, 3, 10),
    ]);
  });
  parts.push({
    name: "arms",
    geom: merge(arms),
    tint: "attire",
    roughness: 0.97,
  });

  // Hands: small skin-tone knobs on the armrests.
  const hands = [-1, 1].map((side) => {
    const g = new THREE.SphereGeometry(0.038, 10, 8);
    g.scale(1.15, 0.7, 1.3);
    g.translate(side * 0.245, 0.585, -0.19);
    return g;
  });
  parts.push({
    name: "hands",
    geom: merge(hands),
    tint: "skin",
    roughness: 0.98,
  });

  // ---- seated lower body: thighs forward, knees, shins ------------------
  const legs: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Vector3(side * 0.11, 0.5, 0.02);
    const knee = new THREE.Vector3(side * 0.12, 0.48, -0.3);
    const ankle = new THREE.Vector3(side * 0.12, 0.11, -0.24);
    legs.push(limb(hip, knee, 0.085, 0.072, 3, 10));
    legs.push(limb(knee, ankle, 0.062, 0.05, 3, 10));
    const foot = new THREE.SphereGeometry(0.05, 10, 8);
    foot.scale(1.0, 0.6, 1.9);
    foot.translate(side * 0.12, 0.06, -0.28);
    legs.push(foot);
  }
  parts.push({
    name: "legs",
    geom: merge(legs),
    tint: "attire",
    roughness: 0.97,
  });


  return parts;
}

interface PersonInstance {
  seat: Seat;
  /** Small vertical variation, metres. */
  height: number;
  /** Head yaw/pitch toward the screen, radians. */
  yaw: number;
  lean: number;
  skin: THREE.Color;
  hair: THREE.Color;
  attire: THREE.Color;
  scale: number;
}

function buildPeople(seats: Seat[]): PersonInstance[] {
  return seats.map((seat) => {
    const rnd = seeded(hashString(seat.id) ^ (seat.row.charCodeAt(0) << 8));
    const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
    return {
      seat,
      height: (rnd() - 0.5) * 0.08, // ±4 cm
      yaw: (rnd() - 0.5) * 0.14, // ±4°
      lean: (rnd() - 0.5) * 0.06,
      skin: new THREE.Color(pick(PALETTES.skin)),
      hair: new THREE.Color(pick(PALETTES.hair)),
      attire: new THREE.Color(pick(PALETTES.attire)),
      // Uniform stature multiplier: 0.97–1.03 keeps the eye line between
      // 1.10 m and 1.16 m above the riser while preserving body proportions.
      scale: 0.97 + rnd() * 0.06,
    };
  });
}

function Audience({ seats }: { seats: Seat[] }) {
  const people = useMemo(() => buildPeople(seats), [seats]);
  const parts = useMemo(() => personParts(), []);
  const refs = useRef<Record<string, THREE.InstancedMesh | null>>({});

  const materials = useMemo(() => {
    // Keyed by part name so the lookup in JSX can never return `undefined`.
    // `color` stays a neutral multiplier because instance colours multiply it,
    // which keeps every chair's own upholstery colour intact.
    return Object.fromEntries(
      parts.map((part) => [
        part.name,
        new THREE.MeshStandardMaterial({
          color: "#f5f3ee",
          roughness: part.roughness,
          metalness: part.metalness ?? 0,
          envMapIntensity: 0.05,
        }),
      ])
    ) as Record<string, THREE.MeshStandardMaterial>;
  }, [parts]);

  useLayoutEffect(
    () => () => {
      parts.forEach((p) => p.geom.dispose());
      Object.values(materials).forEach((m) => m.dispose());
    },
    [parts, materials]
  );

  // Pose + tint every person independently.
  useLayoutEffect(() => {
    people.forEach((p, i) => {
      const s = p.seat;
      parts.forEach((part) => {
        const mesh = refs.current[part.name];
        if (!mesh) return;

        // The torso rotates a little toward the screen and leans back into the
        // chair; the lower body is planted, so legs/feet keep a neutral pose.
        const bodyYaw = part.name === "legs" ? 0 : p.yaw;
        const lean = part.name === "legs" ? 0 : p.lean;

        dummy.position.set(
          s.x + Math.sin(bodyYaw) * 0.02,
          s.y + p.height * 0.55,
          s.z + lean * 0.12
        );
        dummy.rotation.set(lean * 0.5, bodyYaw, 0);
        // One *uniform* scale for stature: proportional bodies, and because the
        // model is authored with the hips near the origin the seated eye line
        // stays inside 1.10–1.16 m above the riser.
        const stature = p.scale * (1 + p.height);
        dummy.scale.set(stature, stature, stature);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        if (part.tint === "skin") mesh.setColorAt(i, p.skin);
        else if (part.tint === "hair") mesh.setColorAt(i, p.hair);
        else if (part.tint === "attire") mesh.setColorAt(i, p.attire);
      });
    });

    Object.values(refs.current).forEach((m) => {
      if (!m) return;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }, [people, parts]);

  if (people.length === 0) return null;

  return (
    <group>
      {parts.map((p) => (
        <instancedMesh
          key={p.name}
          ref={(el) => {
            refs.current[p.name] = el;
          }}
          args={[p.geom, materials[p.name], people.length]}
          castShadow
          receiveShadow
        />
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Selection chrome                                                    */
/* ------------------------------------------------------------------ */

/**
 * Selection is communicated with light, not paint: a floating cyan rim on the
 * seat pan of the focused seat, a soft vertical glow behind the headrest and a
 * small floating seat tag. The upholstery is never recoloured.
 */
function SelectionOverlays() {
  const seats = useBookingStore((s) => s.screening?.seats ?? EMPTY_SEATS);
  const selectedIds = useBookingStore((s) => s.selectedSeatIds);
  const focusedId = useBookingStore((s) => s.focusedSeatId);
  const hoveredId = useBookingStore((s) => s.hoveredSeatId);
  const selected = seats.filter((s) => selectedIds.includes(s.id));
  const hovered = seats.find((s) => s.id === hoveredId) ?? null;

  return (
    <group>
      {selected.map((s) => {
        const focused = s.id === focusedId;
        const chair = CHAIR_SPECS[s.category];
        const halfW = chair.width / 2;
        const top = headrestTop(chair);
        return (
          <group key={s.id} position={[s.x, s.y, s.z]}>
            {/* Illuminated seat-frame outline sitting just inside the pan. */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.038, 0.02]}>
              <ringGeometry
                args={[halfW - 0.03, halfW + 0.012, 44]}
              />
              <meshBasicMaterial
                color="#38e8ff"
                transparent
                opacity={focused ? 0.9 : 0.4}
                toneMapped={false}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>

            {/* a faint cyan wash floating just behind the chair reads as a
                light halo, it never tints the upholstery itself */}
            <mesh position={[0, 0.5, chair.depth * 0.32]}>
              <planeGeometry args={[chair.width * 0.92, 0.9]} />
              <meshBasicMaterial
                color="#22d3ee"
                transparent
                opacity={focused ? 0.09 : 0.05}
                toneMapped={false}
                depthWrite={false}
                side={THREE.DoubleSide}
              />
            </mesh>

            {/* floating seat tag, clear of the headrest */}
            <SeatTag id={s.id} focused={focused} y={top + 0.1} />
          </group>
        );
      })}

      {/* hover: a thin frame matched to that chair's own footprint */}
      {hovered && !selectedIds.includes(hovered.id) && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[hovered.x, hovered.y + 0.042, hovered.z + 0.02]}
        >
          <ringGeometry
            args={[
              CHAIR_SPECS[hovered.category].width / 2 - 0.025,
              CHAIR_SPECS[hovered.category].width / 2 + 0.005,
              40,
            ]}
          />
          <meshBasicMaterial
            color="#e2e8f0"
            transparent
            opacity={0.5}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
}

/** A camera-facing text plate, e.g. "G-10", floating above a headrest. */
function SeatTag({
  id,
  focused,
  y,
}: {
  id: string;
  focused: boolean;
  y: number;
}) {
  const texture = useMemo(() => makeTagTexture(id, focused), [id, focused]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh position={[0, y, 0.3]} renderOrder={10}>
      <planeGeometry args={[0.26, 0.11]} />
      <meshBasicMaterial
        map={texture}
        transparent
        toneMapped={false}
        depthWrite={false}
      />
    </mesh>
  );
}

function makeTagTexture(id: string, focused: boolean): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 108;
  const ctx = c.getContext("2d")!;
  // rounded pill
  const r = 26;
  ctx.fillStyle = focused ? "rgba(34,211,238,0.92)" : "rgba(15,23,42,0.82)";
  ctx.beginPath();
  ctx.moveTo(r, 6);
  ctx.arcTo(250, 6, 250, 102, r);
  ctx.arcTo(250, 102, 6, 102, r);
  ctx.arcTo(6, 102, 6, 6, r);
  ctx.arcTo(6, 6, 250, 6, r);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = focused ? "rgba(255,255,255,0.95)" : "rgba(34,211,238,0.8)";
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = focused ? "#04121a" : "#e6fbff";
  ctx.font = "bold 62px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(id, 128, 56);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Which seat the user should look at: a gentle gold pool of light. */
function BestSeatGuide() {
  const seats = useBookingStore((s) => s.screening?.seats ?? EMPTY_SEATS);
  const bestId = useBookingStore((s) => s.screening?.bestSeatId ?? null);
  const selectedIds = useBookingStore((s) => s.selectedSeatIds);
  const best = seats.find((s) => s.id === bestId) ?? null;
  if (!best || selectedIds.includes(best.id)) return null;
  return (
    <group position={[best.x, best.y, best.z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.041, 0.02]}>
        <ringGeometry args={[0.3, 0.325, 40]} />
        <meshBasicMaterial
          color="#fbbf24"
          transparent
          opacity={0.55}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <pointLight
        position={[0, 0.12, 0.02]}
        color="#fbbf24"
        intensity={0.5}
        distance={1.1}
        decay={2}
      />
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Root                                                                */
/* ------------------------------------------------------------------ */

export default function Seats3D() {
  const seats = useBookingStore((s) => s.screening?.seats ?? EMPTY_SEATS);
  const showtimeId = useBookingStore((s) => s.showtimeId);
  const toggleSeat = useBookingStore((s) => s.toggleSeat);
  const activeOverlay=useBookingStore(s=>s.activeOverlay);
  const hallSpec=useBookingStore(s=>s.screening?.spec);
  const viewer=useBookingStore(s=>s.viewerProfile);
  const scenarioMode=useBookingStore(s=>s.occupancyScenario.mode);
  const colors=useMemo(()=>activeOverlay==='acoustics'?acousticView(hallSpec,viewer)?.colors:undefined,[activeOverlay,hallSpec,viewer]);
  
  const byCategory = useMemo(() => {
    const groups: Record<SeatCategory, Seat[]> = {
      Normal: [],
      Executive: [],
      Premium: [],
      Recliner: [],
    };
    for (const s of seats) if (s.accessibility !== "wheelchair") groups[s.category].push(s);
    return groups;
  }, [seats]);

  const focusedId = useBookingStore((s) => s.focusedSeatId);
  // The focused seat is where the Seat View camera sits: never put an
  // avatar there, or the lens clips inside a head.
  const booked = useMemo(
    () => seats.filter((s) => s.status === "booked" && s.id !== focusedId && s.accessibility !== "wheelchair"),
    [seats, focusedId]
  );

  return (
    <group>
      {(["Normal", "Executive", "Premium", "Recliner"] as SeatCategory[]).map(
        (cat) => (
          <ChairSet
            key={`${showtimeId}:${cat}:${byCategory[cat].length}`}
            seats={byCategory[cat]}
            category={cat}
            acousticColors={colors}
          />
        )
      )}
      {seats.filter(s=>s.accessibility==='wheelchair' || s.accessibility==='companion').map(s=><group key={`access-${s.id}`} position={[s.x,s.y+0.03,s.z]} onClick={e=>{e.stopPropagation();if(!isLookDrag(e.delta))toggleSeat(s.id);}}>
        <mesh rotation={[-Math.PI/2,0,0]}><ringGeometry args={[s.accessibility==='wheelchair'?0.35:0.22,s.accessibility==='wheelchair'?0.42:0.27,24]}/><meshBasicMaterial color={s.accessibility==='wheelchair'?'#5db9f4':'#ead17a'} side={THREE.DoubleSide}/></mesh>
        {s.accessibility==='wheelchair' && <mesh position={[0,0.22,0]} rotation={[0,0,Math.PI/2]}><torusGeometry args={[0.19,0.025,8,24]}/><meshBasicMaterial color="#b9e6ff"/></mesh>}
      </group>)}
      {scenarioMode==='live' && <Audience key={`${showtimeId}:${booked.length}`} seats={booked} />}
      <BestSeatGuide />
      <SelectionOverlays />
    </group>
  );
}
