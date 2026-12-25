import * as THREE from "three";

/**
 * Small procedural geometry toolkit for the auditorium furniture and audience.
 *
 * Everything here returns a `BufferGeometry` authored in "riser space" (y = 0
 * is the row floor, -Z faces the screen), built from lofted, bevelled or
 * tapered primitives so no part of a chair is a raw box.
 */

const upVec = new THREE.Vector3(0, 1, 0);

/**
 * Loft a smooth surface across a chain of (z, width, yBottom, yTop) sections.
 *
 * Used for cushions and backrests: the width follows a smooth profile so the
 * pan is narrower at the knee break than at the hips, and the resulting normals
 * are computed for shading, never flat cardboard.
 */
export function loftGeometry(opts: {
  sections: { z: number; halfWidth: number; y0: number; y1: number }[];
  cornerRadius?: number;
  closeEnds?: boolean;
}): THREE.BufferGeometry {
  const { sections, cornerRadius = 0.05, closeEnds = true } = opts;
  const n = sections.length;
  const k = 12; // stations around the rounded cross-section
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // One rounded-rectangle ring per section, in the XY plane at z = section.z.
  const ringBase: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = sections[i];
    const r = Math.min(cornerRadius, s.halfWidth * 0.85, (s.y1 - s.y0) * 0.45);
    const hw = s.halfWidth;
    const hy = Math.max(0.004, (s.y1 - s.y0) / 2);
    const cy = (s.y1 + s.y0) / 2;
    ringBase[i] = positions.length / 3;
    for (let j = 0; j < k; j++) {
      const t = (j / k) * Math.PI * 2;
      const sx = Math.cos(t);
      const sy = Math.sin(t);
      // Squircle mapping pushes samples toward the rectangle corners so the
      // cross-section reads as a padded slab rather than an ellipse.
      const px = Math.sign(sx) * Math.pow(Math.abs(sx), 0.6);
      const py = Math.sign(sy) * Math.pow(Math.abs(sy), 0.6);
      const x = (hw - r) * px + r * sx;
      const y = cy + (hy - r) * py + r * sy;
      positions.push(x, y, s.z);
      uvs.push(j / k, i / Math.max(1, n - 1));
    }
  }

  // Side wall: quad strip between consecutive rings.
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < k; j++) {
      const a = ringBase[i] + j;
      const b = ringBase[i] + ((j + 1) % k);
      const c = ringBase[i + 1] + ((j + 1) % k);
      const d = ringBase[i + 1] + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  if (closeEnds) {
    // Cap the first and last rings with a triangle fan around their centre.
    const s0 = sections[0];
    const s1 = sections[n - 1];
    const c0 = positions.length / 3;
    positions.push(0, (s0.y0 + s0.y1) / 2, s0.z);
    uvs.push(0.5, 0);
    const c1 = positions.length / 3;
    positions.push(0, (s1.y0 + s1.y1) / 2, s1.z);
    uvs.push(0.5, 1);
    for (let j = 0; j < k; j++) {
      indices.push(ringBase[0] + j, c0, ringBase[0] + ((j + 1) % k));
      const last = ringBase[n - 1];
      indices.push(last + ((j + 1) % k), c1, last + j);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/** A rounded, bevelled slab, the workhorse for cushions, pads and panels. */
export function slab(
  w: number,
  h: number,
  d: number,
  radius = 0.04,
  curve = 0
): THREE.BufferGeometry {
  // Build a rounded-rectangle profile and extrude along Z, then bevel the caps.
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.min(radius, hw * 0.9, hh * 0.9, d * 0.45);
  const shape = new THREE.Shape();
  const k = 8;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hh - r);
  shape.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hh);
  shape.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hh + r);
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);

  // Keep the tessellation lean: these slabs are instanced hundreds of times.
  const bevel = Math.min(0.016, r * 0.5);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.005, d - bevel * 2),
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 3,
  });
  geom.translate(0, 0, -(d - bevel * 2) / 2);
  if (curve) {
    // Barrel the slab outward for a plush, over-stuffed look.
    const pos = geom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = x / (hw || 1);
      const ny = y / (hh || 1);
      const bow = (1 - Math.min(1, nx * nx)) * curve;
      pos.setZ(i, z + bow * (1 - Math.min(1, ny * ny) * 0.4));
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }
  return geom;
}

/** Tapered cylinder between two points, necks, arms, legs, stanchions. */
export function limb(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rTop: number,
  rBottom: number,
  seg = 10,
  radial = 10
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geom = new THREE.CylinderGeometry(rTop, rBottom, len, radial, seg, false);
  geom.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(upVec, dir.clone().normalize());
  geom.applyQuaternion(q);
  geom.translate(a.x, a.y, a.z);
  return geom;
}

/** Merge geometry inputs and dispose the consumed temporary geometries. */
export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = list.map((g) => {
    const copy = g.index ? g.toNonIndexed() : g;
    if (!copy.getAttribute("uv")) {
      const count = copy.getAttribute("position").count;
      copy.setAttribute(
        "uv",
        new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2)
      );
    }
    if (!copy.getAttribute("normal")) copy.computeVertexNormals();
    for (const key of Object.keys(copy.attributes)) {
      if (!["position", "normal", "uv"].includes(key)) copy.deleteAttribute(key);
    }
    return copy;
  });
  const total = prepared.reduce(
    (n, g) => n + g.getAttribute("position").count,
    0
  );
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of prepared) {
    const p = g.getAttribute("position");
    const nn = g.getAttribute("normal");
    const u = g.getAttribute("uv");
    pos.set(p.array as Float32Array, o * 3);
    nor.set(nn.array as Float32Array, o * 3);
    uv.set(u.array as Float32Array, o * 2);
    o += p.count;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geom.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geom.computeBoundingSphere();
  // Inputs are temporary and this function takes ownership of them.
  new Set([...list, ...prepared]).forEach(g => g.dispose());
  return geom;
}
