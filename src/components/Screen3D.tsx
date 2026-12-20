"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { useBookingStore } from "@/store/useBookingStore";
import { scaledScreen } from "@/config/theatreGeometry";

const PUBLIC_SAMPLE =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4";

/** YouTube IFrame API commands travel to this exact origin. */
const YT_ORIGIN = "https://www.youtube.com";

/**
 * A YouTube trailer drawn on the 3D screen: a perspective-aligned iframe
 * sized to the exact W × H picture, transformed into the screen plane
 * (z = 0, y = Zc) and depth-occluded so seats in front still block it.
 * `pointer-events: none` keeps orbit drag, Seat View look-around and seat
 * clicks on the canvas itself; playback/mute reach the player through
 * IFrame API `postMessage` commands — no reload, no controls.
 */
function YoutubeScreen({
  videoId,
  width,
  height,
  centerY,
  muted,
  playing,
}: {
  videoId: string;
  width: number;
  height: number;
  centerY: number;
  muted: boolean;
  playing: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // Design size in CSS pixels; `scale` maps it onto the world-space width,
  // so a screenScale change re-scales the whole plane smoothly.
  const PX = 1024;
  const py = Math.max(1, Math.round((PX * height) / width));
  const scale = width / PX;
  const src =
    `https://www.youtube.com/embed/${videoId}` +
    `?autoplay=1&mute=1&loop=1&playlist=${videoId}` +
    `&controls=0&modestbranding=1&rel=0&playsinline=1&enablejsapi=1`;

  const command = (func: string) => {
    iframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args: [], id: 1 }),
      YT_ORIGIN
    );
  };

  useEffect(() => {
    command(muted ? "mute" : "unMute");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [muted, videoId]);

  useEffect(() => {
    command(playing ? "playVideo" : "pauseVideo");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, videoId]);

  return (
    <Html
      transform
      occlude="blending"
      position={[0, 0, 0.012]}
      scale={scale}
      center
      style={{ pointerEvents: "none" }}
    >
      <iframe
        key={videoId}
        ref={iframeRef}
        title="Trailer"
        src={src}
        width={PX}
        height={py}
        allow="autoplay; encrypted-media; fullscreen"
        tabIndex={-1}
        style={{
          border: 0,
          display: "block",
          background: "#000",
          pointerEvents: "none",
        }}
      />
    </Html>
  );
}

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
  const trailer = useBookingStore((s) => s.trailer);
  const youtubeId = trailer?.kind === "youtube" ? trailer.videoId : null;
  // The picture source: the resolved mp4 (registry / fallback / the
  // catalogue's per-movie sample) or the built-in default reel while the
  // lookup is still in flight — the screen is never blank.
  const mp4Url =
    trailer?.kind === "mp4" ? trailer.url : "/trailer.mp4";

  const video = useMemo(() => {
    if (typeof document === "undefined") return null;
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.src = mp4Url;
    v.load();
    return v;
  }, [mp4Url]);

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

  // A new source means a new element: forget the previous element's state
  // before its listeners attach, or a stale "ready" would show a black plane.
  useEffect(() => {
    setUseVideo(false);
    setVideoReady(false);
  }, [video]);

  const layout = useBookingStore((s) => s.screening?.layout ?? null);
  const screenScale = useBookingStore((s) => s.screenScale);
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
  // While a YouTube trailer owns the screen the mp4 stays parked — no
  // wasted bandwidth, no competing audio path.
  useEffect(() => {
    if (!video || youtubeId) return;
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
  }, [video, youtubeId]);

  // Apply HUD play/pause + mute to the video element.
  useEffect(() => {
    if (!video || youtubeId || !useVideo || !videoReady) return;
    if (playing) video.play().catch(() => {});
    else video.pause();
  }, [playing, useVideo, videoReady, video, youtubeId]);

  useEffect(() => {
    if (video) video.muted = muted;
  }, [muted, video]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (lightRef.current) {
      // The screen bounce breathes with the picture: a little lower and
      // calmer behind a YouTube embed, which carries its own glow.
      const base = youtubeId ? 12 : 22;
      const amp = youtubeId ? 3 : 4;
      lightRef.current.intensity = base + Math.sin(t * 2.5) * amp;
    }
    if (!youtubeId && !(useVideo && videoReady)) {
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

      {/* The screen itself. With a YouTube trailer the plane goes matte
          black — the perspective-aligned iframe above is the picture. */}
      {youtubeId ? (
        <mesh>
          <planeGeometry args={[SCREEN.width, SCREEN.height]} />
          <meshBasicMaterial color="#000000" toneMapped={false} />
        </mesh>
      ) : (
        <mesh>
          <planeGeometry args={[SCREEN.width, SCREEN.height]} />
          <meshBasicMaterial map={map} toneMapped={false} />
        </mesh>
      )}

      {youtubeId && (
        <YoutubeScreen
          videoId={youtubeId}
          width={SCREEN.width}
          height={SCREEN.height}
          centerY={0}
          muted={muted}
          playing={playing}
        />
      )}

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
