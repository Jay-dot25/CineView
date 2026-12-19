/**
 * ---------------------------------------------------------------------------
 * Dynamic screen & auditorium geometry
 * ---------------------------------------------------------------------------
 * The seat maps streamed from BookMyShow carry no geometry at all: real halls
 * were being drawn from a fixed 20 m screen and 0.95 m row spacing, so a
 * 355-seat room could look wider than its screen is tall. `buildGridLayout`
 * now sizes the hall from the grid itself. These checks pin the bands the
 * design promises, across three hall sizes (~104 / ~280 / ~360 seats), plus
 * the HUD multiplier's response:
 *
 *   - screen spans ~0.85-0.92 of the hall width, aspect 1.85 (narrow) or
 *     2.15-2.35 (wide), throw 0.75-0.88 x screen width
 *   - row 0 neck ~22-30 deg, row 0 horizontal field 55-65 deg
 *   - back-row horizontal field 26-34 deg (a far smaller slice of the hall)
 *   - row pitch clamped to 1.08-1.15 m, rake monotonic and steeper behind
 *   - scaledScreen / scaleScreenPreset answer the 80-130% multiplier
 *     proportionally, and a wider screen widens every measured FOV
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

const files = [
  "src/types/index.ts",
  "src/config/theatreGeometry.ts",
  "src/config/theatreConfig.ts",
  "src/utils/seatScoring.ts",
];

let harness = null;
try {
  harness = compileTs(files);
  check("the geometry modules compile", true);
} catch (e) {
  check("the geometry modules compile", false, String(e.message).slice(0, 400));
}

if (harness) {
  try {
    const {
      buildGridLayout,
      effectiveRowPitch,
      scaledScreen,
      presetFromLayout,
    } = harness.load("config/theatreGeometry.js");
    const { scaleScreenPreset, scoreSeat } = harness.load("utils/seatScoring.js");
    const { EYE_ABOVE_FLOOR } = harness.load("config/theatreConfig.js");

    const DEG = 180 / Math.PI;

    /* A room with no stream geometry — rows authored back to front, exactly
       like a real BMS map, with a stale authored screen that the layout must
       override from the grid. */
    function hall({ id, rows, cols, seatPitch, rowSpacing, riser, aisleAfter, ceiling }) {
      const labels = Array.from(
        { length: rows },
        (_, i) => String.fromCharCode(65 + rows - 1 - i) // rows[0] = back
      );
      const entries = labels.map((label) => ({
        kind: "row",
        label,
        cells: Array.from({ length: cols }, (_, c) => ({
          kind: "seat",
          number: c + 1,
          tier: "t1",
        })),
      }));
      if (aisleAfter != null) {
        entries.splice(aisleAfter, 0, { kind: "aisle", label: "Cross-aisle" });
      }
      return {
        rowOrder: "backToFront",
        id,
        screenName: "SCREEN 1",
        format: "2D",
        gridCols: cols,
        rows: entries,
        tiers: [
          { id: "t1", label: "STANDARD", price: 200, category: "Normal", color: "#4b7b52" },
        ],
        seatPitch,
        rowSpacing,
        aisleRowDepth: 1.25,
        riserHeight: riser,
        startZ: -6.4,
        // Authored values a stale cache might carry — the layout must not
        // believe them; the screen comes from the grid.
        screenWidth: 6,
        screenHeight: 2.7,
        ceilingHeight: ceiling,
        sideMargin: 1.5,
      };
    }

    const small = hall({ // ~104 seats
      id: "small", rows: 8, cols: 13, seatPitch: 0.58,
      rowSpacing: 1.1, riser: 0.3, aisleAfter: 3, ceiling: 8.6,
    });
    const medium = hall({ // ~280 seats
      id: "medium", rows: 14, cols: 20, seatPitch: 0.6,
      rowSpacing: 1.1, riser: 0.3, aisleAfter: 5, ceiling: 9.4,
    });
    const large = hall({ // ~360 seats
      id: "large", rows: 15, cols: 24, seatPitch: 0.6,
      rowSpacing: 1.12, riser: 0.32, aisleAfter: 5, ceiling: 11.5,
    });

    for (const g of [small, medium, large]) {
      const layout = buildGridLayout(g);
      const sw = layout.screenWidth;
      const sh = layout.screenHeight;
      const ratio = sw / layout.width;

      console.log(`\n${g.id}: ${layout.seats.length} seats, hall ${layout.width.toFixed(2)} m, screen ${sw.toFixed(2)} x ${sh.toFixed(2)} m`);

      check(
        `${g.id}: the authored screen was overridden by the grid`,
        Math.abs(sw - 6) > 0.5,
        sw
      );
      check(
        `${g.id}: screen spans 0.85-0.92 of the hall`,
        ratio >= 0.85 && ratio <= 0.92,
        ratio.toFixed(4)
      );

      const aspect = sw / sh;
      if (sw < 11) {
        check(
          `${g.id}: narrow hall gets the 1.85 screen`,
          Math.abs(aspect - 1.85) < 0.01,
          aspect.toFixed(3)
        );
      } else {
        check(
          `${g.id}: wide hall gets a 2.15-2.35 screen`,
          aspect >= 2.15 && aspect <= 2.35,
          aspect.toFixed(3)
        );
      }

      const throwDist = g.startZ - layout.screenZ;
      check(
        `${g.id}: front-row throw is 0.75-0.88 x screen width`,
        throwDist >= 0.75 * sw && throwDist <= 0.88 * sw,
        (throwDist / sw).toFixed(3)
      );

      const seats = layout.seats;
      const front = seats.reduce((m, s) => (s.z < m.z ? s : m));
      const back = seats.reduce((m, s) => (s.z > m.z ? s : m));
      const center = layout.screenCenter;

      const neck =
        Math.atan2(center.y - (front.y + EYE_ABOVE_FLOOR), front.z - layout.screenZ) * DEG;
      check(
        `${g.id}: row 0 neck angle is 22-30 deg`,
        neck >= 22 && neck <= 30,
        neck.toFixed(1)
      );

      const frontFov =
        2 * Math.atan(sw / 2 / (front.z - layout.screenZ)) * DEG;
      check(
        `${g.id}: row 0 horizontal field is 55-65 deg`,
        frontFov >= 55 && frontFov <= 65,
        frontFov.toFixed(1)
      );

      const backFov = 2 * Math.atan(sw / 2 / (back.z - layout.screenZ)) * DEG;
      check(
        `${g.id}: back-row horizontal field is 26-34 deg`,
        backFov >= 26 && backFov <= 34,
        backFov.toFixed(1)
      );
      check(
        `${g.id}: the back row sees a smaller slice than row 0`,
        backFov < frontFov - 20,
        [frontFov.toFixed(1), backFov.toFixed(1)]
      );

      const pitch = effectiveRowPitch(g);
      check(
        `${g.id}: row pitch clamps to 1.08-1.15 m`,
        pitch >= 1.08 && pitch <= 1.15,
        pitch
      );

      /* Progressive stadium rake: monotonic rise, steeper at the back. */
      const rowSeats = [...new Set(seats.map((s) => s.row))]
        .map((r) => seats.find((s) => s.row === r))
        .sort((a, b) => a.z - b.z);
      const steps = [];
      for (let i = 1; i < rowSeats.length; i++) {
        steps.push(rowSeats[i].y - rowSeats[i - 1].y);
      }
      check(
        `${g.id}: rake rises monotonically row to row`,
        steps.every((d) => d > 0.05),
        steps.map((d) => +d.toFixed(3))
      );
      check(
        `${g.id}: rake is steeper at the back than the front`,
        steps[steps.length - 1] > steps[0] + 0.02,
        [steps[0].toFixed(3), steps[steps.length - 1].toFixed(3)]
      );

      /* The HUD multiplier, applied to the live layout. */
      for (const k of [0.8, 1.15, 1.3]) {
        const s = scaledScreen(layout, k);
        check(
          `${g.id}: x${k} scales width, height and centre together`,
          Math.abs(s.width - sw * k) < 1e-9 &&
            Math.abs(s.height - sh * k) < 1e-9 &&
            Math.abs(s.bottom - layout.screenBottom) < 1e-9 &&
            Math.abs(s.center.y - (layout.screenBottom + (sh * k) / 2)) < 1e-9,
          [s.width, s.height, s.center.y]
        );
      }
    }

    /* Seats answer the multiplier: a wider screen widens what a seat sees. */
    const layout = buildGridLayout(medium);
    const preset = presetFromLayout(layout);
    const seat =
      layout.seats.find((s) => s.id === "B-10") ?? layout.seats[0];
    const base = scoreSeat(seat, layout.seats, preset);
    const scaledPreset = scaleScreenPreset(preset, 1.3);
    const scaled = scoreSeat(seat, layout.seats, scaledPreset);
    console.log("");
    check(
      "scaleScreenPreset resizes the screen for the scorer",
      Math.abs(scaledPreset.screen.width - preset.screen.width * 1.3) < 1e-9,
      scaledPreset.screen.width
    );
    check(
      "scaleScreenPreset gives the scaled map its own reference id",
      scaledPreset.id !== preset.id &&
        scaledPreset.id.includes(String(1.3)),
      scaledPreset.id
    );
    check(
      "a 130% screen widens the measured FOV of a seat",
      scaled.fov > base.fov,
      [base.fov, scaled.fov]
    );
  } finally {
    harness.cleanup();
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
