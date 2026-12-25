"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";

export function isConstrainedRenderer(gl: THREE.WebGLRenderer) {
  const context = gl.getContext();
  const extension = context.getExtension("WEBGL_debug_renderer_info");
  const renderer = extension ? String(context.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : "";
  return /swiftshader|llvmpipe|software/i.test(renderer) || /Android|iPhone|iPad/i.test(navigator.userAgent);
}

/** Small deterministic, tileable material-detail maps. No external assets. */
function makeMaps(kind: "fabric" | "carpet" | "acoustic") {
  const size = 256;
  const normal = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const height = (x: number, y: number) => {
    const u = ((x + size) % size) / size * Math.PI * 2;
    const v = ((y + size) % size) / size * Math.PI * 2;
    if (kind === "fabric") return Math.sin(u * 32) * 0.5 + Math.sin(v * 40) * 0.5 + Math.sin(u * 7 + v * 9) * 0.08;
    if (kind === "carpet") return Math.sin(u * 31 + Math.sin(v * 5)) * Math.sin(v * 27) * 0.5 + Math.sin(u * 9 + v * 13) * 0.15;
    return Math.sin(u * 19) * Math.sin(v * 23) * 0.24 + Math.sin(u * 7 + v * 5) * 0.12;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const dx = (height(x + 1, y) - height(x - 1, y)) * 0.13;
    const dy = (height(x, y + 1) - height(x, y - 1)) * 0.13;
    const n = new THREE.Vector3(-dx, -dy, 1).normalize();
    normal[i] = Math.round((n.x * 0.5 + 0.5) * 255);
    normal[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
    normal[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
    normal[i + 3] = 255;
    const r = Math.round(235 + height(x, y) * 7);
    roughness[i] = roughness[i + 1] = roughness[i + 2] = THREE.MathUtils.clamp(r, 0, 255);
    roughness[i + 3] = 255;
  }
  const texture = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(kind === "fabric" ? 3 : 5, kind === "fabric" ? 3 : 5);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 2;
    t.needsUpdate = true;
    return t;
  };
  return { normalMap: texture(normal), roughnessMap: texture(roughness), normalScale: new THREE.Vector2(0.16, 0.16) };
}

export function useSurfaceMaps(kind: "fabric" | "carpet" | "acoustic") {
  const gl = useThree((state) => state.gl);
  const maps = useMemo(() => isConstrainedRenderer(gl)
    ? { normalMap: null, roughnessMap: null, normalScale: new THREE.Vector2(0.16, 0.16) }
    : makeMaps(kind), [kind, gl]);
  useEffect(() => () => { maps.normalMap?.dispose(); maps.roughnessMap?.dispose(); }, [maps]);
  return maps;
}
