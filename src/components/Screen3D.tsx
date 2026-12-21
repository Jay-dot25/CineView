"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import {
  computeCoverUv,
  computeYoutubeCoverFrame,
  youtubeScreenMetrics,
} from "../utils/youtubeScreen";
import * as THREE from "three";
import { useBookingStore } from "@/store/useBookingStore";
import { scaledScreen } from "@/config/theatreGeometry";
import { createScreenGeometry } from "@/engine/auditorium/renderGeometry";
import { SCREEN_ASSEMBLY } from "@/engine/auditorium/screenStage";

const PUBLIC_SAMPLE =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4";

/** YouTube IFrame API commands travel to this exact origin. */
const YT_ORIGIN = "https://www.youtube.com";

/**
 * A YouTube trailer drawn on the 3D screen: a perspective-aligned iframe
 * sized to the exact W × H picture and transformed onto the screen plane
 * (z = 0, y = Zc). No WebGL occlusion (the canvas has no alpha backdrop), so
 * the HUD's layers are ordered explicitly above it via `zIndexRange`.
 * `pointer-events: none` keeps orbit drag, Seat View look-around and seat
 * clicks on the canvas itself; playback/mute reach the player through
 * IFrame API `postMessage` commands — no reload, no controls.
 */
function YoutubeScreen({
  videoId,
  width,
  centerY,
  muted,
  playing,
}: {
  videoId: string;
  width: number;
  centerY: number;
  muted: boolean;
  playing: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // Crisp fixed-pixel box (956 × 400 CSS px = the scope's 2.39:1 image)
  // carried by <Html transform> at the distanceFactor that makes it span the
  // ACTIVE screen W × H exactly — at every hall size and every screenScale
  // (0.8–1.3), never a tiny speck. Occlusion is intentionally NOT requested:
  // with no alpha backdrop behind the canvas, `occlude="blending"` punches a
  // black screen-cut hole through the image (and its side effect disables
  // pointer events on the whole canvas, killing Seat View drags), so the
  // trailer simply layers above the WebGL view instead.
  // The viewport is the exact 2.39:1 screen opening (956 × 400 px,
  // distanceFactor maps it onto W × H world units — flush with the bezel,
  // zero padding/border). Inside it a slightly larger 16:9 box COVERS the
  // opening so the picture runs edge-to-edge like a real projection: the
  // viewport's overflow:hidden crops the overscan instead of letting YouTube
  // pillarbox a 16:9 video into a 2.39:1 hole.
  const { iframeWidth: viewportW, iframeHeight: viewportH, distanceFactor } =
    youtubeScreenMetrics(width);
  const cover = computeYoutubeCoverFrame(viewportW, viewportH);
  const src = `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&loop=1&playlist=${videoId}&controls=0&modestbranding=1&rel=0&playsinline=1&enablejsapi=1&iv_load_policy=3&cc_load_policy=0&fs=0&disablekb=1`;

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
    <>
      <Html
        transform
        /* drei's default zIndexRange tops out at 16 777 214 — far above the
           HUD's layers — which buried the floating bar under the screen's
           DOM. Keep the screen just above the canvas, well under the HUD. */
        zIndexRange={[1, 5]}
        distanceFactor={distanceFactor}
        position={[0, centerY, SCREEN_ASSEMBLY.iframeZ]}
        pointerEvents="none"
        wrapperClass="pointer-events-none"
        style={{
          width: viewportW,
          height: viewportH,
          position: "relative",
          background: "#000",
          padding: 0,
          border: 0,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <iframe
          key={videoId}
          ref={iframeRef}
          title="Trailer"
          src={src}
          allow="autoplay; encrypted-media; fullscreen"
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            width: `${cover.iframeWidth}px`,
            height: `${cover.iframeHeight}px`,
            transform: "translate(-50%, -50%)",
            border: 0,
            pointerEvents: "none",
          }}
        />
      </Html>
      {/** Soft glow so the trailer lights the hall in every mode. */}
      <pointLight
        position={[0, centerY, 1.5]}
        color="#a8c7ff"
        intensity={3}
        distance={24}
        decay={2}
      />
    </>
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
  const specScreen = useBookingStore((s) => s.screening?.spec?.screen);
  const screenScale = useBookingStore((s) => s.screenScale);
  // One definition of "the screen right now": the scale multiplier with the
  // room-width cap applied, height always following the 2.39:1 image.
  const legacy = layout ? scaledScreen(layout, screenScale) : null;
  const width=layout && specScreen ? Math.min(specScreen.width*screenScale,layout.width-0.6) : 0;
  const active = specScreen && layout ? {width,height:width*specScreen.height/specScreen.width,bottom:specScreen.bottomElevation,center:{x:0,y:specScreen.bottomElevation+width*specScreen.height/specScreen.width/2,z:specScreen.z}} : legacy;
  const arc = useMemo(()=>specScreen?.kind==='curved' && width>0 ? createScreenGeometry({...specScreen,width,height:width*specScreen.height/specScreen.width,curvatureRadius:specScreen.curvatureRadius! * width/specScreen.width}) : null,[specScreen,width]);
  const maskBand = useMemo(()=>specScreen?.kind==='curved' && width>0 ? createScreenGeometry({...specScreen,width,height:SCREEN_ASSEMBLY.maskWidth,curvatureRadius:specScreen.curvatureRadius! * width/specScreen.width}) : null,[specScreen,width]);
  const edgeDepth=specScreen?.kind==='curved' && width>0 ? (()=>{const r=specScreen.curvatureRadius! * width/specScreen.width;return r-Math.sqrt(Math.max(0,r*r-width*width/4));})() : 0;
  useEffect(()=>()=>arc?.dispose(),[arc]);
  useEffect(()=>()=>maskBand?.dispose(),[maskBand]);
  useEffect(()=>()=>{videoTex?.dispose();if(video){video.pause();video.removeAttribute('src');video.load();}},[videoTex,video]);
  useEffect(()=>()=>canvasTex.dispose(),[canvasTex]);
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

  // Cover-fit the mp4 into the screen: once the intrinsic size is known,
  // crop (never stretch, never bars) via UV repeat/offset so a 16:9 reel
  // fills the 2.39:1 plane edge-to-edge. Re-runs when the source changes
  // (new element + new texture) or screenScale resizes the plane, and
  // `loadedmetadata` covers metadata arriving after the effect mounts.
  const screenW = SCREEN ? SCREEN.width : 0;
  const screenH = SCREEN ? SCREEN.height : 0;
  useEffect(() => {
    if (!video || !videoTex || !screenW || !screenH) return;
    const applyCover = () => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return;
      const uv = computeCoverUv(vw / vh, screenW / screenH);
      videoTex.wrapS = THREE.ClampToEdgeWrapping;
      videoTex.wrapT = THREE.ClampToEdgeWrapping;
      videoTex.repeat.set(uv.repeatX, uv.repeatY);
      videoTex.offset.set(uv.offsetX, uv.offsetY);
      videoTex.needsUpdate = true;
    };
    applyCover();
    video.addEventListener("loadedmetadata", applyCover);
    return () => video.removeEventListener("loadedmetadata", applyCover);
  }, [video, videoTex, screenW, screenH]);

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
      {/* The backing tracks the same surface, 4 mm behind the picture. */}
      <mesh position={[0,0,SCREEN_ASSEMBLY.backingZ]} geometry={arc ?? undefined}>
        {!arc && <planeGeometry args={[SCREEN.width,SCREEN.height]} />}
        <meshStandardMaterial color="#08080a" roughness={1} side={2} />
      </mesh>
      {/* Matte velvet masking: the front edge is only 12 mm forward of the picture. */}
      {[-1,1].map(side=><group key={side}>
        <mesh position={[side*(SCREEN.width/2+SCREEN_ASSEMBLY.maskWidth/2),0,edgeDepth+SCREEN_ASSEMBLY.maskFrontZ-0.015]}>
          <boxGeometry args={[SCREEN_ASSEMBLY.maskWidth,SCREEN.height+2*SCREEN_ASSEMBLY.maskWidth,0.03]}/><meshStandardMaterial color="#0c0a0d" roughness={1}/>
        </mesh>
        <mesh position={[0,side*(SCREEN.height/2+SCREEN_ASSEMBLY.maskWidth/2),SCREEN_ASSEMBLY.maskFrontZ]} geometry={maskBand ?? undefined}>
          {!maskBand && <planeGeometry args={[SCREEN.width,SCREEN_ASSEMBLY.maskWidth]}/>}
          <meshStandardMaterial color="#0c0a0d" roughness={1} side={2}/>
        </mesh>
      </group>)}

      {/* The screen itself. With a YouTube trailer the plane goes matte
          black — the perspective-aligned iframe above is the picture. */}
      {youtubeId ? (
        <mesh geometry={arc ?? undefined}>
          {!arc && <planeGeometry args={[SCREEN.width, SCREEN.height]} />}
          <meshBasicMaterial color="#000000" toneMapped={false} />
        </mesh>
      ) : (
        <mesh geometry={arc ?? undefined}>
          {!arc && <planeGeometry args={[SCREEN.width, SCREEN.height]} />}
          <meshBasicMaterial map={map} toneMapped={false} />
        </mesh>
      )}

      {youtubeId && (
        <YoutubeScreen
          videoId={youtubeId}
          width={SCREEN.width}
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
