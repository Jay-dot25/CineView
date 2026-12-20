/**
 * ---------------------------------------------------------------------------
 * UNIC / IS 4878 / SMPTE EG 18 parametric auditorium — parity & live halls
 * ---------------------------------------------------------------------------
 * The solver replaces every heuristic screen/rake number with the engineering
 * model: piecewise ergonomic parameters anchored at the DRM reference counts
 * (98 / 216 / 392), the exact C-value rake recursion (every platform the
 * smallest 10 mm step keeping ≥150 mm of sightline clearance), and the spec
 * viewing metrics per seat. These checks pin:
 *
 *   (a) DRM parity — DRM-S 7×14=98, DRM-M 9×24=216, DRM-L 14×28=392:
 *       rear platform 1.99 / 2.28 / 3.57 m, C ≥ 150 mm on every row from
 *       R02 back, and hfov / vertTop / offAxis matching the spec formulas
 *       to within 0.1°;
 *   (b) non-standard halls — 138 seats / 10 rows, 274 / 12 + cross-aisle,
 *       355 / 15 + cross-aisle: front hfov < 80°, front vertTop ≤ 35°,
 *       back-row centre hfov ≥ 30°, C ≥ 150 mm everywhere it applies, the
 *       room width contains every seat plus its aisles, and the screen
 *       scale control (0.8–1.3) moves the picture — never the chairs;
 *   (c) the solver overrides stale authored screen data.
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
    const { buildGridLayout, scaledScreen, presetFromLayout } = harness.load(
      "config/theatreGeometry.js"
    );
    const { scaleScreenPreset, scoreSeat } = harness.load("utils/seatScoring.js");
    const { EYE_ABOVE_FLOOR, UNIC } = harness.load("config/theatreConfig.js");

    const DEG = 180 / Math.PI;
    const ASPECT = UNIC.ASPECT;
    const AISLE_W = UNIC.AISLE_W;

    /**
     * A hall authored front-to-back (list index = physical index), with a
     * 1.5 m side margin (the wall-side-aisle convention) and a stale
     * authored screen the solver must override from the grid.
     */
    function hall({
      id,
      rows,
      cols,
      voidCells = [], // [row, col] pairs nulled out
      crossBeforeRow = null, // physical row index that gets a cross-aisle in front of it
      ceiling = 9,
      sideMargin = 1.5,
    }) {
      const entries = [];
      for (let r = 0; r < rows; r++) {
        if (crossBeforeRow != null && r === crossBeforeRow) {
          entries.push({ kind: "aisle", label: "Cross-aisle" });
        }
        entries.push({
          kind: "row",
          label: `R${String(r + 1).padStart(2, "0")}`,
          cells: Array.from({ length: cols }, (_, c) =>
            voidCells.some(([rr, cc]) => rr === r && cc === c)
              ? null
              : { kind: "seat", number: c + 1, tier: "t1" }
          ),
        });
      }
      return {
        rowOrder: "frontToBack",
        id,
        screenName: "SCREEN 1",
        format: "2D",
        gridCols: cols,
        rows: entries,
        tiers: [
          { id: "t1", label: "STANDARD", price: 200, category: "Normal", color: "#4b7b52" },
        ],
        seatPitch: 0.6, // authored reference only — the solver decides
        rowSpacing: 1.1,
        aisleRowDepth: 1.25,
        riserHeight: 0.3,
        startZ: -6.4,
        // Stale cache values: the layout must not believe them.
        screenWidth: 6,
        screenHeight: 2.7,
        ceilingHeight: ceiling,
        sideMargin,
      };
    }

    /** The seat of `rowLabel` closest to the house centre line. */
    function centreSeat(seats, rowLabel) {
      return seats
        .filter((s) => s.row === rowLabel)
        .reduce((m, s) => (Math.abs(s.x) < Math.abs(m.x) ? s : m));
    }

    /** Independent recomputation of the spec formulas from raw layout data. */
    function specAngles(layout, seat, scale = 1) {
      const scr = scaledScreen(layout, scale);
      const X = seat.x;
      const Y = seat.z - layout.screenZ;
      const Ze = seat.y + EYE_ABOVE_FLOOR;
      const halfW = scr.width / 2;
      const hfov =
        (Math.atan2(halfW - X, Y) - Math.atan2(-halfW - X, Y)) * DEG;
      const Zt = scr.bottom + scr.width / ASPECT;
      const dH = Math.hypot(X, Y);
      const vertTop = Math.atan2(Zt - Ze, dH) * DEG;
      const vertCenter =
        Math.atan2(scr.bottom + scr.width / (2 * ASPECT) - Ze, dH) * DEG;
      const offAxis = (Math.atan(Math.abs(X) / Y)) * DEG;
      return { hfov, vertTop, vertCenter, offAxis, scr };
    }

    /* =================================================================== */
    /* (a) DRM parity                                                      */
    /* =================================================================== */

    const drmDefs = [
      {
        name: "DRM-S",
        rows: 7,
        cols: 14,
        seats: 98,
        rear: 1.99,
        voidCells: [],
        crossBeforeRow: null,
      },
      {
        name: "DRM-M",
        rows: 9,
        cols: 25, // one interior void column keeps 24 seats per row
        seats: 216,
        rear: 2.28,
        voidCells: Array.from({ length: 9 }, (_, r) => [r, 12]),
        crossBeforeRow: 4, // cross-aisle between physical rows 4 and 5
      },
      {
        name: "DRM-L",
        rows: 14,
        cols: 28,
        seats: 392,
        rear: 3.57,
        voidCells: [],
        crossBeforeRow: null,
      },
    ];

    for (const def of drmDefs) {
      const g = hall({ id: def.name, ...def });
      const layout = buildGridLayout(g);
      const preset = presetFromLayout(layout);

      console.log(
        `\n${def.name}: ${layout.seats.length} seats, room ${layout.width.toFixed(2)} m, ` +
          `screen ${layout.screenWidth.toFixed(2)} x ${layout.screenHeight.toFixed(2)} m, ` +
          `rear platform ${layout.backY.toFixed(3)} m`
      );

      check(
        `${def.name}: seat count is ${def.seats}`,
        layout.seats.length === def.seats,
        layout.seats.length
      );
      check(
        `${def.name}: ${def.rows} physical rows`,
        new Set(layout.seats.map((s) => s.row)).size === def.rows
      );
      check(
        `${def.name}: rear platform is ${def.rear.toFixed(2)} m`,
        Math.abs(layout.backY - def.rear) < 0.0005,
        layout.backY
      );

      /* C ≥ 150 mm on every row from R02 to the back; row 1 has no row
         in front, so its C is undefined (null), never a failure. */
      let minC = Infinity;
      let badRows = [];
      for (const s of layout.seats) {
        const sc = scoreSeat(s, layout.seats, preset);
        if (sc.metrics.cValueMm === null) {
          if (s.row !== "R01") badRows.push(`${s.row}:null`);
          continue;
        }
        if (sc.metrics.cValueMm < 150) {
          badRows.push(`${s.row}:${sc.metrics.cValueMm}`);
        }
        minC = Math.min(minC, sc.metrics.cValueMm);
      }
      check(
        `${def.name}: C-value ≥ 150 mm on every row R02..last`,
        badRows.length === 0,
        badRows.slice(0, 6)
      );
      check(
        `${def.name}: worst C is at least the 150 mm standard`,
        minC >= 150,
        minC
      );

      /* Exact angles: independent spec recomputation vs the seat metrics. */
      const rowLabels = [...new Set(layout.seats.map((s) => s.row))];
      const probes = [
        centreSeat(layout.seats, rowLabels[0]),
        centreSeat(layout.seats, rowLabels[Math.floor(rowLabels.length / 2)]),
        centreSeat(layout.seats, rowLabels[rowLabels.length - 1]),
      ];
      let maxAngleErr = 0;
      let maxOffErr = 0;
      for (const seat of probes) {
        const sc = scoreSeat(seat, layout.seats, preset);
        const ref = specAngles(layout, seat);
        maxAngleErr = Math.max(
          maxAngleErr,
          Math.abs(sc.metrics.hfov - ref.hfov),
          Math.abs(sc.metrics.vertTop - ref.vertTop),
          Math.abs(sc.metrics.vertCenter - ref.vertCenter)
        );
        maxOffErr = Math.max(maxOffErr, Math.abs(sc.metrics.offAxis - ref.offAxis));
      }
      check(
        `${def.name}: hfov/vertTop match the spec formulas within 0.1°`,
        maxAngleErr <= 0.1,
        maxAngleErr.toFixed(4)
      );
      check(
        `${def.name}: offAxis matches the spec formula within 0.1°`,
        maxOffErr <= 0.1,
        maxOffErr.toFixed(4)
      );
    }

    /* =================================================================== */
    /* (b) Non-standard live halls (BookMyShow / District shapes)          */
    /* =================================================================== */

    const liveDefs = [
      {
        name: "live-138",
        rows: 10,
        cols: 14,
        // 14 × 10 = 140; two edge cells trimmed → 138
        voidCells: [
          [0, 13],
          [5, 13],
        ],
        crossBeforeRow: null,
        seats: 138,
      },
      {
        name: "live-274",
        rows: 12,
        cols: 23, // 12 × 23 = 276; two cells trimmed → 274
        voidCells: [
          [0, 22],
          [7, 22],
        ],
        crossBeforeRow: 6, // one horizontal cross-aisle mid-house
        seats: 274,
      },
      {
        name: "live-355",
        rows: 15,
        cols: 24, // 15 × 24 = 360; five cells trimmed → 355
        voidCells: [
          [0, 0],
          [3, 0],
          [8, 0],
          [2, 23],
          [11, 23],
        ],
        crossBeforeRow: 7, // one horizontal cross-aisle mid-house
        seats: 355,
      },
    ];

    for (const def of liveDefs) {
      const g = hall({ id: def.name, ...def });
      const layout = buildGridLayout(g);
      const preset = presetFromLayout(layout);
      const rowLabels = [...new Set(layout.seats.map((s) => s.row))].sort();
      const frontLabel = rowLabels[0];
      const backLabel = rowLabels[rowLabels.length - 1];

      console.log(
        `\n${def.name}: ${layout.seats.length} seats, room ${layout.width.toFixed(2)} m, ` +
          `screen ${layout.screenWidth.toFixed(2)} x ${layout.screenHeight.toFixed(2)} m`
      );

      check(
        `${def.name}: seat count is ${def.seats}`,
        layout.seats.length === def.seats,
        layout.seats.length
      );

      const front = centreSeat(layout.seats, frontLabel);
      const back = centreSeat(layout.seats, backLabel);
      const frontRef = specAngles(layout, front);
      const backRef = specAngles(layout, back);

      check(
        `${def.name}: front-row centre hfov < 80°`,
        frontRef.hfov < 80,
        frontRef.hfov.toFixed(2)
      );
      check(
        `${def.name}: front-row centre vertTop ≤ 35°`,
        frontRef.vertTop <= 35,
        frontRef.vertTop.toFixed(2)
      );
      check(
        `${def.name}: back-row centre hfov ≥ 30°`,
        backRef.hfov >= 30,
        backRef.hfov.toFixed(2)
      );

      /* C ≥ 150 mm wherever a row exists in front. */
      let badC = [];
      for (const s of layout.seats) {
        const sc = scoreSeat(s, layout.seats, preset);
        if (sc.metrics.cValueMm !== null && sc.metrics.cValueMm < 150) {
          badC.push(`${s.row}:${sc.metrics.cValueMm}`);
        }
      }
      check(
        `${def.name}: C-value ≥ 150 mm on every row with a row in front`,
        badC.length === 0,
        badC.slice(0, 6)
      );

      /* The room contains every seat, its aisles and the wall clearance. */
      const edge = layout.seatHalfSpan + (layout.wallSideAisles ? AISLE_W + 0.1 : 0.1);
      check(
        `${def.name}: room width fits seats + aisles + wall gap`,
        edge <= layout.width / 2 + 1e-9,
        [edge, layout.width / 2]
      );

      /* Screen scale 0.8–1.3: the picture and every metric move; the
         physical chairs never do. */
      const seatsBefore = layout.seats.map((s) => `${s.id}:${s.x}:${s.y}:${s.z}`);
      const baseScreen = scaledScreen(layout, 1);
      const baseScore = scoreSeat(front, layout.seats, preset);
      let scaleOk = true;
      let capOk = true;
      let chairsOk = true;
      let metricMoved = true;
      for (const k of [0.8, 1.15, 1.3]) {
        const s = scaledScreen(layout, k);
        const expected = Math.min(baseScreen.width * k, layout.width - 0.6);
        if (Math.abs(s.width - expected) > 1e-9) scaleOk = false;
        if (Math.abs(s.height - s.width / ASPECT) > 1e-9) scaleOk = false;
        if (s.width > layout.width - 0.6 + 1e-9) capOk = false;

        const scaledPreset = scaleScreenPreset(preset, k);
        if (Math.abs(scaledPreset.screen.width - expected) > 1e-9) capOk = false;
        const moved = scoreSeat(front, layout.seats, scaledPreset);
        if (Math.abs(moved.metrics.hfov - baseScore.metrics.hfov) < 1e-6) {
          metricMoved = false;
        }
      }
      const seatsAfter = layout.seats.map((s) => `${s.id}:${s.x}:${s.y}:${s.z}`);
      chairsOk = seatsBefore.every((v, i) => v === seatsAfter[i]);

      check(`${def.name}: scale 0.8–1.3 sets W/H exactly (with room cap)`, scaleOk);
      check(`${def.name}: scaled screen never reaches the walls`, capOk);
      check(`${def.name}: scale moves seat metrics`, metricMoved, [
        baseScore.metrics.hfov,
      ]);
      check(`${def.name}: scale never moves a chair`, chairsOk);
    }

    /* =================================================================== */
    /* (c) Solver beats stale authored data                                 */
    /* =================================================================== */

    const gridA = hall({ id: "stale-a", rows: 8, cols: 13, voidCells: [[0, 0]] });
    const gridB = hall({ id: "stale-b", rows: 8, cols: 13, voidCells: [[0, 0]] });
    gridB.screenWidth = 16; // a second stale cache claiming a huge screen
    gridB.screenHeight = 7;
    const staleA = buildGridLayout(gridA);
    const solvedB = buildGridLayout(gridB);
    check(
      "the authored screen never reaches the solver (6 m and 16 m agree)",
      Math.abs(staleA.screenWidth - solvedB.screenWidth) < 1e-9 &&
        Math.abs(staleA.screenWidth - 6) > 0.2,
      [staleA.screenWidth, solvedB.screenWidth]
    );
    const stale = staleA;
    check(
      "the screen keeps the 2.39:1 image ratio",
      Math.abs(stale.screenWidth / stale.screenHeight - ASPECT) < 1e-9,
      stale.screenWidth / stale.screenHeight
    );

    /* Rake sanity: platforms only ever climb, risers are 10 mm quantised. */
    const rakeLayout = buildGridLayout(hall({ id: "rake", rows: 10, cols: 14, crossBeforeRow: 5 }));
    const rowYs = [...new Set(rakeLayout.slots.filter((s) => s.entry.kind === "row").map((s) => s.y))].sort(
      (a, b) => a - b
    );
    check(
      "platforms rise monotonically front to back",
      rowYs.every((y, i) => i === 0 || y > rowYs[i - 1]),
      rowYs
    );
    check(
      "every platform is a whole 10 mm step",
      rowYs.every((y) => Math.abs(y * 100 - Math.round(y * 100)) < 1e-6),
      rowYs
    );
  } finally {
    harness.cleanup();
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
