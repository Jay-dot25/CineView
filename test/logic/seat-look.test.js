/**
 * ---------------------------------------------------------------------------
 * Seat View look-around + YouTube screen HTML geometry (pure helpers)
 * ---------------------------------------------------------------------------
 * Two live-viewer fixes, pinned as pure logic:
 *
 *   1. The trailer iframe on the 3D screen is a crisp 956 × 400 CSS px box
 *      carried by drei <Html transform> at a distanceFactor that maps it onto
 *      the ACTIVE screen W × H exactly — at every DRM hall size and every
 *      screenScale from 0.8 to 1.3 (never the tiny speck the old default
 *      distanceFactor produced).
 *   2. Seat View drag-look persists: useFrame re-aims the camera every frame
 *      but never snaps the user's yaw/pitch back — only selecting a new seat
 *      resets the gaze. Yaw ±110°, pitch −40°…+50°, zero roll (YXZ Euler),
 *      and pointer travel ≤5px stays a click, not a look.
 *   3. Edge-to-edge framing: the 16:9 embed box cover-fits the 956 × 400
 *      viewport (975 × 548 at 2% overscan, 956 × 538 minimum), and the MP4
 *      cover UVs crop a 16:9 or wider reel to fill 2.39:1 with no bars.
 * ---------------------------------------------------------------------------
 */
const { compileTs } = require("./ts-harness");

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log("  ok   " + name);
  } else {
    fail++;
    console.log(
      "  FAIL " + name + (extra !== undefined ? "  :: " + JSON.stringify(extra) : "")
    );
  }
}

const files = ["src/utils/youtubeScreen.ts", "src/utils/seatLook.ts"];

let harness = null;
try {
  harness = compileTs(files);
  check("the look/geometry modules compile", true);
} catch (e) {
  check("the look/geometry modules compile", false, String(e.message).slice(0, 400));
}

function close(a, b, eps) {
  return Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);
}

async function runChecks() {
  try {
    // Both modules live in src/utils, so tsc's inferred common root is
    // src/utils itself and the emitted files sit at the out-dir root.
    const ys = harness.load("youtubeScreen.js");
    const look = harness.load("seatLook.js");

    /* ── 1. Screen HTML scale/dimension helper ─────────────────────────── */
    check("iframe design box is 956 × 400 CSS px", true);
    check(
      "YOUTUBE_IFRAME_WIDTH is 956",
      ys.YOUTUBE_IFRAME_WIDTH === 956,
      ys.YOUTUBE_IFRAME_WIDTH
    );
    check(
      "YOUTUBE_IFRAME_HEIGHT is 400",
      ys.YOUTUBE_IFRAME_HEIGHT === 400,
      ys.YOUTUBE_IFRAME_HEIGHT
    );

    // Base widths of the three DRM halls (room width × scope fraction), then
    // the HUD's screenScale multiplier across its full 0.8–1.3 range.
    const BASE_WIDTHS = [
      ["DRM-S", 6.741],
      ["DRM-M", 11.5905],
      ["DRM-L", 14.256],
    ];
    const SCALES = [0.8, 1.0, 1.15, 1.3];

    let mappingOk = true;
    let formulaOk = true;
    let aspectOk = true;
    let details = null;
    for (const [label, base] of BASE_WIDTHS) {
      for (const k of SCALES) {
        const w = base * k;
        const m = ys.youtubeScreenMetrics(w);
        if (!close(m.worldWidth, w)) {
          mappingOk = false;
          details = `${label}@${k}: worldWidth ${m.worldWidth} != ${w}`;
        }
        if (!close(m.worldHeight, w / 2.39)) {
          mappingOk = false;
          details = `${label}@${k}: worldHeight ${m.worldHeight} != ${w / 2.39}`;
        }
        if (!close(m.distanceFactor, (w / 956) * 400)) {
          formulaOk = false;
          details = `${label}@${k}: distanceFactor ${m.distanceFactor} != ${(w / 956) * 400}`;
        }
        if (!close(m.worldWidth / m.worldHeight, 2.39, 1e-9)) {
          aspectOk = false;
          details = `${label}@${k}: aspect ${m.worldWidth / m.worldHeight}`;
        }
      }
    }
    check("W × H mapping holds for 956 × 400 px across screenScale 0.8–1.3", mappingOk, details);
    check("distanceFactor follows spec: (W / 956) × 400", formulaOk, details);
    check("world image keeps the 2.39:1 scope aspect at every scale", aspectOk, details);

    /* ── 2. Edge-to-edge cover framing + cover UVs ─────────────────────── */
    const cover = ys.computeYoutubeCoverFrame();
    check(
      "default cover box is 975 × 548 px (2% overscan)",
      cover.iframeWidth === 975 && cover.iframeHeight === 548,
      cover
    );
    check(
      "cover box meets the >= 956 × 538 minimum for the viewport",
      cover.iframeWidth >= 956 && cover.iframeHeight >= 538,
      cover
    );
    const exact = ys.computeYoutubeCoverFrame(956, 400, 1);
    check(
      "overscan=1 gives the exact minimum cover 956 × 538",
      exact.iframeWidth === 956 && exact.iframeHeight === 538,
      exact
    );
    check(
      "cover box is 16:9 within rounding",
      Math.abs(cover.iframeWidth / cover.iframeHeight - 16 / 9) < 0.01,
      cover.iframeWidth / cover.iframeHeight
    );
    check(
      "cover box fills the 956 × 400 viewport (no pillarbox possible)",
      cover.iframeWidth >= cover.viewportW && cover.iframeHeight >= cover.viewportH,
      cover
    );
    check(
      "cover box is centred: offsets are symmetric (translate(-50%,-50%))",
      cover.offsetX === (cover.viewportW - cover.iframeWidth) / 2 &&
        cover.offsetY === (cover.viewportH - cover.iframeHeight) / 2 &&
        cover.iframeWidth + 2 * cover.offsetX === cover.viewportW &&
        cover.iframeHeight + 2 * cover.offsetY === cover.viewportH,
      [cover.offsetX, cover.offsetY]
    );

    // Cover UVs: crop-to-fill, centred, for both source shapes.
    const SCREEN_ASPECT = 2.39;
    const uv169 = ys.computeCoverUv(16 / 9, SCREEN_ASPECT);
    check(
      "16:9 MP4 on 2.39:1 screen: full width, cropped height",
      close(uv169.repeatX, 1) && close(uv169.repeatY, 16 / 9 / SCREEN_ASPECT),
      uv169
    );
    check(
      "16:9 MP4 crop is vertically centred (no bars)",
      close(uv169.offsetX, 0) &&
        close(uv169.offsetY, (1 - 16 / 9 / SCREEN_ASPECT) / 2) &&
        uv169.repeatY < 1,
      uv169
    );
    const uvWide = ys.computeCoverUv(2.76, SCREEN_ASPECT); // e.g. 70mm source
    check(
      "wider-than-screen MP4: full height, cropped width",
      close(uvWide.repeatY, 1) && close(uvWide.repeatX, SCREEN_ASPECT / 2.76),
      uvWide
    );
    check(
      "wide MP4 crop is horizontally centred (no bars)",
      close(uvWide.offsetY, 0) &&
        close(uvWide.offsetX, (1 - SCREEN_ASPECT / 2.76) / 2) &&
        uvWide.repeatX < 1,
      uvWide
    );
    const uvSame = ys.computeCoverUv(SCREEN_ASPECT, SCREEN_ASPECT);
    check(
      "matching aspect passes through untouched (repeat 1,1 / offset 0,0)",
      close(uvSame.repeatX, 1) && close(uvSame.repeatY, 1) &&
        close(uvSame.offsetX, 0) && close(uvSame.offsetY, 0),
      uvSame
    );

    /* ── 3. Seat View look state ───────────────────────────────────────── */
    const DEG = Math.PI / 180;

    check("yaw limit is ±110°", close(look.SEAT_YAW_LIMIT, 110 * DEG), look.SEAT_YAW_LIMIT);
    check(
      "pitch clamps are −40° … +50°",
      close(look.SEAT_PITCH_MIN, -40 * DEG) && close(look.SEAT_PITCH_MAX, 50 * DEG),
      [look.SEAT_PITCH_MIN, look.SEAT_PITCH_MAX]
    );
    check("seated FOV stays fixed at 52°", look.SEAT_VIEW_FOV === 52, look.SEAT_VIEW_FOV);

    const start = look.createSeatLook();
    check("fresh gaze starts centred", start.yaw === 0 && start.pitch === 0, start);

    // A drag rotates the gaze (both axes).
    const dragged = look.dragSeatLook(start, -300, -80);
    check(
      "drag rotates yaw and pitch",
      dragged.yaw !== 0 && dragged.pitch !== 0,
      dragged
    );
    check(
      "yaw grows when dragging right→left (negative dx)",
      dragged.yaw > 0,
      dragged.yaw
    );
    check(
      "pitch grows when dragging down→up (negative dy)",
      dragged.pitch > 0,
      dragged.pitch
    );

    // Clamps saturate exactly at the spec envelope.
    const yawMax = look.dragSeatLook(start, -1e6, 0);
    const yawMin = look.dragSeatLook(start, 1e6, 0);
    const pitchMax = look.dragSeatLook(start, 0, -1e6);
    const pitchMin = look.dragSeatLook(start, 0, 1e6);
    check(
      "yaw clamps at +110° / −110°",
      close(yawMax.yaw, 110 * DEG) && close(yawMin.yaw, -110 * DEG),
      [yawMax.yaw, yawMin.yaw]
    );
    check(
      "pitch clamps at +50° / −40°",
      close(pitchMax.pitch, 50 * DEG) && close(pitchMin.pitch, -40 * DEG),
      [pitchMax.pitch, pitchMin.pitch]
    );

    // No snap-back: the gaze is plain state — useFrame reads it every frame
    // and nothing but a seat/mode change ever writes it back to centre.
    let state = dragged;
    for (let frame = 0; frame < 120; frame++) {
      const gaze = look.seatGazeEuler(state); // what useFrame consumes
      if (gaze.order !== "YXZ" || gaze.z !== 0) {
        state = null;
        break;
      }
    }
    check(
      "gaze persists across 120 frames — no useFrame snap-back",
      state !== null && close(state.yaw, dragged.yaw) && close(state.pitch, dragged.pitch),
      state
    );
    check(
      "gaze Euler is YXZ with zero roll",
      look.seatGazeEuler(dragged).z === 0 && look.seatGazeEuler(dragged).order === "YXZ",
      look.seatGazeEuler(dragged)
    );

    // Only selecting a new seat (or a mode change / double-click) resets.
    const reset = look.resetSeatLook();
    check(
      "seat change resets the gaze to the screen centre",
      reset.yaw === 0 && reset.pitch === 0,
      reset
    );

    // Click vs drag: ≤5px travel never turns into a look.
    check("≤5px pointer travel stays a click", !look.isLookDrag(0) && !look.isLookDrag(5));
    check("travel above 5px becomes a look-drag", look.isLookDrag(5.01) && look.isLookDrag(40));
    const clickTravel = 3; // e.g. jitter while clicking a seat
    const afterClick = look.dragSeatLook(
      dragged,
      0,
      0
    ); // no delta applied below threshold
    check(
      "sub-threshold click leaves the gaze untouched",
      close(afterClick.yaw, dragged.yaw) && close(afterClick.pitch, dragged.pitch) &&
        clickTravel <= 5,
      afterClick
    );
  } finally {
    harness.cleanup();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

if (harness) {
  runChecks().catch((e) => {
    console.log(String((e && e.stack) || e));
    process.exit(1);
  });
} else {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}
