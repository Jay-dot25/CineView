"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useBookingStore } from "@/store/useBookingStore";
import { getMovie } from "@/data/vijayawadaData";
import { scaledScreen } from "@/config/theatreGeometry";

const PUBLIC_SAMPLE =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4";

/** Draw a self-contained animated "trailer" so the screen is never blank. */
function drawCanvas(canvas: HTMLCanvasElement, t: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  const g = ctx.createLinearGradient(0, 0, w, h);
  const hue = (t * 24) % 360;
  g.addColorStop(0, `hsl(${hue}, 70%, 12%)`);
  g.addColorStop(0.5, `hsl(${(hue + 60) % 360}, 70%, 8%)`);
  g.addColorStop(1, `hsl(${(hue + 140) % 360}, 70%, 14%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // drifting light streaks
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 6; i++) {
    const x = ((t * (40 + i * 18) + i * 160) % (w + 200)) - 100;
    const rg = ctx.createRadialGradient(x, h / 2, 0, x, h / 2, 220);
    rg.addColorStop(0, `hsla(${(hue + i * 40) % 360}, 90%, 60%, 0.25)`);
    rg.addColorStop(1, "transparent");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.globalCompositeOperation = "source-over";

  // title
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = "bold 84px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("CINEVIEW 3D", w / 2, h / 2 - 10);
  ctx.font = "28px system-ui, sans-serif";
  ctx.fillStyle = "rgba(180,220,255,0.8)";
  ctx.fillText("NOW SHOWING · TRAILER", w / 2, h / 2 + 50);

  // progress bar
  const p = (t % 12) / 12;
  ctx.fillStyle = "rgba(255,255,255,0.15)";
  ctx.fillRect(w * 0.2, h - 70, w * 0.6, 8);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(w * 0.2, h - 70, w * 0.6 * p, 8);
}

export default function Screen3D() {
  const video = useMemo(() => {
    if (typeof document === "undefined") return null;
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.src = "/trailer.mp4";
    v.load();
    return v;
  }, []);

  const canvas = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 512;
    return c;
  }, []);

  const videoTex = useMemo(() => {
    if (!video) return null;
    const t = new THREE.VideoTexture(video);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [video]);

  const canvasTex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [canvas]);

  const [useVideo, setUseVideo] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const layout = useBookingStore((s) => s.screening?.layout ?? null);
  const screenScale = useBookingStore((s) => s.screenScale);
  const movieId = useBookingStore((s) => s.screening?.showtime.movieId);
  // One definition of "the screen right now": the scale multiplier with the
  // room-width cap applied, height always following the 2.39:1 image.
  const active = layout ? scaledScreen(layout, screenScale) : null;
  const SCREEN = layout && active
    ? {
        width: active.width,
        height: active.height,
        z: layout.screenZ,
      }
    : null;
  // The screen grows upward from the fixed stage line as it is resized.
  const SCREEN_CENTER = {
    y: active ? active.center.y : 4,
  };
  const playing = useBookingStore((s) => s.trailerPlaying);
  const muted = useBookingStore((s) => s.trailerMuted);
  const lightRef = useRef<THREE.PointLight>(null);

  // Attempt local trailer, then a public sample, else fall back to canvas.
  useEffect(() => {
    if (!video) return;
    let triedPublic = false;
    const onCanPlay = () => {
      setVideoReady(true);
      setUseVideo(true);
    };
    const onError = () => {
      if (!triedPublic) {
        triedPublic = true;
        video.src = PUBLIC_SAMPLE;
        video.load();
        video.play().catch(() => {});
      } else {
        setUseVideo(false);
      }
    };
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("error", onError);
    video.play().catch(() => {});
    return () => {
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("error", onError);
    };
  }, [video]);

  // Apply HUD play/pause + mute to the video element.
  useEffect(() => {
    if (!video || !useVideo || !videoReady) return;
    if (playing) video.play().catch(() => {});
    else video.pause();
  }, [playing, useVideo, videoReady, video]);

  useEffect(() => {
    if (video) video.muted = muted;
  }, [muted, video]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (lightRef.current) {
      lightRef.current.intensity = 22 + Math.sin(t * 2.5) * 4;
    }
    if (!(useVideo && videoReady)) {
      drawCanvas(canvas, t);
      canvasTex.needsUpdate = true;
    }
  });

  const map = useVideo && videoReady && videoTex ? videoTex : canvasTex;

  return (
    SCREEN && (
    <group position={[0, SCREEN_CENTER.y, SCREEN.z]}>
      {/* Dark frame around the screen */}
      <mesh position={[0, 0, -0.06]}>
        <planeGeometry args={[SCREEN.width + 1.2, SCREEN.height + 1.2]} />
        <meshStandardMaterial color="#04060c" roughness={1} side={2} />
      </mesh>

      {/* The screen itself */}
      <mesh>
        <planeGeometry args={[SCREEN.width, SCREEN.height]} />
        <meshBasicMaterial map={map} toneMapped={false} />
      </mesh>

      {/* Screen glow spilling into the hall */}
      <pointLight
        ref={lightRef}
        position={[0, 0, 1.2]}
        color="#bfe9ff"
        intensity={22}
        distance={40}
        decay={2}
      />
    </group>
    )
  );
}
