/**
 * ---------------------------------------------------------------------------
 * YouTube-on-the-3D-screen geometry (pure)
 * ---------------------------------------------------------------------------
 * Drei's `<Html transform>` maps CSS pixels into world units as
 *
 *     worldSize = cssPx × distanceFactor / 400
 *
 * (confirmed by drei's own occlusion-mesh sizing: `ratio = distanceFactor /
 * 400`). The iframe therefore gets a crisp fixed pixel box with the screen's
 * 2.39:1 aspect, and `distanceFactor` is chosen so that box lands on the
 * exact W × H of the cinema screen — at every hall size and every
 * `screenScale` from 80 % to 130 %.
 * ---------------------------------------------------------------------------
 */

/** Fixed design width of the YouTube iframe box (CSS px). */
export const YOUTUBE_IFRAME_WIDTH = 956;

/** Fixed design height: 956 / 2.39 = 400 exactly (the scope image ratio). */
export const YOUTUBE_IFRAME_HEIGHT = 400;

/** Drei `<Html transform>` pixel-to-unit calibration constant. */
export const HTML_PX_PER_UNIT = 400;

export interface YoutubeScreenMetrics {
  /** CSS pixel width of the iframe box. */
  iframeWidth: number;
  /** CSS pixel height of the iframe box (2.39:1). */
  iframeHeight: number;
  /** `distanceFactor` prop that maps the box onto `screenWidth` world units. */
  distanceFactor: number;
  /** Resulting world width — must equal `screenWidth`. */
  worldWidth: number;
  /** Resulting world height — must equal `screenWidth / 2.39`. */
  worldHeight: number;
}

/**
 * Metrics for drawing a YouTube iframe on a screen `screenWidth` metres wide
 * (the ACTIVE width, i.e. after the HUD's screenScale multiplier and the
 * room-width cap): the fixed 956 × 400 CSS px box plus the `distanceFactor`
 * that makes it span exactly W × H world units.
 */
export function youtubeScreenMetrics(screenWidth: number): YoutubeScreenMetrics {
  const distanceFactor = (screenWidth / YOUTUBE_IFRAME_WIDTH) * HTML_PX_PER_UNIT;
  return {
    iframeWidth: YOUTUBE_IFRAME_WIDTH,
    iframeHeight: YOUTUBE_IFRAME_HEIGHT,
    distanceFactor,
    worldWidth: (YOUTUBE_IFRAME_WIDTH * distanceFactor) / HTML_PX_PER_UNIT,
    worldHeight: (YOUTUBE_IFRAME_HEIGHT * distanceFactor) / HTML_PX_PER_UNIT,
  };
}

export interface YoutubeCoverFrame {
  /** Viewport (the screen opening) the cover box must fill. */
  viewportW: number;
  viewportH: number;
  /** 16:9 iframe box that covers the viewport (cropped by `overflow: hidden`). */
  iframeWidth: number;
  iframeHeight: number;
  /** Centering offsets (negative = box overflows each edge symmetrically). */
  offsetX: number;
  offsetY: number;
}

/**
 * Inner 16:9 iframe that COVERs the 2.39:1 viewport edge-to-edge — a real
 * theater projection crops the picture, it never pillarboxes. The viewport
 * clips the overflow, so with `overscan = 1.02` (default) the embed is
 * 975 × 548 px inside the 956 × 400 opening: full width, no side bars, no
 * baked-in 2.39:1 letterbox baked by a smaller box. At `overscan = 1` the
 * minimum exact cover is 956 × 538.
 */
export function computeYoutubeCoverFrame(
  viewportW = YOUTUBE_IFRAME_WIDTH,
  viewportH = YOUTUBE_IFRAME_HEIGHT,
  overscan = 1.02
): YoutubeCoverFrame {
  const iframeWidth = Math.round(viewportW * overscan);
  const iframeHeight = Math.round(iframeWidth / (16 / 9));
  return {
    viewportW,
    viewportH,
    iframeWidth,
    iframeHeight,
    offsetX: (viewportW - iframeWidth) / 2,
    offsetY: (viewportH - iframeHeight) / 2,
  };
}

export interface CoverUv {
  repeatX: number;
  repeatY: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Cover-fit UVs for a video texture on the screen plane: the picture is
 * cropped (never stretched, never letterboxed/pillarboxed) to fill W × H.
 * A 16:9 MP4 on the 2.39:1 screen trims top/bottom (`repeatY < 1`); a
 * wider-than-screen source trims the sides (`repeatX < 1`). Offsets keep
 * the crop centred, and ClampToEdgeWrapping makes the sampling exact.
 */
export function computeCoverUv(videoAspect: number, screenAspect: number): CoverUv {
  if (videoAspect < screenAspect) {
    const r = videoAspect / screenAspect;
    return { repeatX: 1, repeatY: r, offsetX: 0, offsetY: (1 - r) / 2 };
  }
  const r = screenAspect / videoAspect;
  return { repeatX: r, repeatY: 1, offsetX: (1 - r) / 2, offsetY: 0 };
}
