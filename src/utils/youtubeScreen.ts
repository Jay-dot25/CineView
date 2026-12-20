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
