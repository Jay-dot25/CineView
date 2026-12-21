/**
 * ---------------------------------------------------------------------------
 * /embed: the seats a user already picked on the page
 * ---------------------------------------------------------------------------
 * Two things are proven here, and both are things a user notices immediately:
 *
 *   1. A layout that arrives with `selected` seats opens with those seats
 *      selected, focused, priced and in Seat View, rather than an empty tray
 *      asking the user to pick again.
 *   2. A hall that numbers right to left keeps the printed label. Cinepolis
 *      PVP Square Mall prints 20 on its leftmost seat, so a map that derived
 *      the number from the grid column showed seat 1 in its place.
 *
 * The app is TypeScript built for a bundler, so this test compiles the modules
 * it needs with the project's own `tsc` and loads the result. That keeps the
 * assertions on the real code instead of a re-implementation of it.
 * ---------------------------------------------------------------------------
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log("  ok   " + name);
  } else {
    fail++;
    console.log("  FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : ""));
  }
}

/* ------------------------------------------------------------------ */
/* Compile the modules under test                                      */
/* ------------------------------------------------------------------ */

/* The emitted files live inside the repo, so `zustand` and every other package
   resolves exactly as it would for the app. A temp directory outside the repo
   has no `node_modules` above it. */
const out = fs.mkdtempSync(path.join(ROOT, ".embed-test-"));
const files = [
  "src/types/index.ts",
  "src/embed/bridge.ts",
  "src/embed/payloadToGrid.ts",
  "src/embed/embedScreening.ts",
  "src/store/useBookingStore.ts",
  "src/config/theatreGeometry.ts",
  "src/data/vijayawadaData.ts",
  "src/utils/seatScoring.ts",
  "src/lib/seatApi.ts",
];

/* A throwaway project file, because the `@/` alias cannot be passed on the
   command line. It is written next to the app so the paths resolve exactly as
   they do in the real build, and removed in the same breath. */
const projectPath = path.join(ROOT, ".cineview-test-tsconfig.json");
let compiled = false;
try {
  fs.writeFileSync(
    projectPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2020",
          module: "commonjs",
          moduleResolution: "node",
          baseUrl: ".",
          paths: { "@/*": ["./src/*"] },
          outDir: out,
          skipLibCheck: true,
          esModuleInterop: true,
          resolveJsonModule: true,
          allowJs: true,
          strict: false,
          noEmit: false,
          isolatedModules: false,
          types: [],
        },
        files,
      },
      null,
      2
    )
  );
  execFileSync(
    process.execPath,
    [path.join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", projectPath],
    { cwd: ROOT, stdio: "pipe" }
  );
  compiled = true;
} catch (e) {
  console.log("  compiler output:\n" + String(e.stdout || "") + String(e.stderr || ""));
} finally {
  try {
    fs.unlinkSync(projectPath);
  } catch (e) {
    /* already gone */
  }
}
check("the embed modules compile", compiled === true);

if (compiled) {
  /* `@/...` is a tsconfig alias. Requiring through it needs a resolver, so the
     emitted files are loaded through a small hook that maps the alias onto the
     temp directory. */
  const Module = require("module");
  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      const target = path.join(out, request.slice(2));
      for (const ext of [".js", ".ts", ".tsx", "/index.js"]) {
        if (fs.existsSync(target + ext)) {
          return originalResolve.call(this, target + ext, parent, isMain, options);
        }
      }
      return originalResolve.call(this, target, parent, isMain, options);
    }
    return originalResolve.call(this, request, parent, isMain, options);
  };

  const { screeningFromPayload } = require(path.join(out, "embed/embedScreening.js"));
  const { useBookingStore, selectionSummary } = require(path.join(out, "store/useBookingStore.js"));
  const { payloadToGrid } = require(path.join(out, "embed/payloadToGrid.js"));

  /* -------------------------------------------------------------- */
  /* Cinepolis PVP Square Mall, as the parser reports it              */
  /* -------------------------------------------------------------- */

  /**
   * A slice of the room, which is enough to prove the numbering: G prints 20
   * down to 1 across an aisle, M prints 13 down to 1, and the page had two
   * seats picked before the viewer opened.
   */
  function cinepolisPayload() {
    const rows = [];
    const defs = [
      { label: "M", top: 13, blocks: [7, 6], picked: [7] },
      { label: "L", top: 17, blocks: [9, 8], picked: [12] },
      { label: "K", top: 17, blocks: [9, 8], picked: [] },
      { label: "G", top: 20, blocks: [10, 10], picked: [] },
      { label: "E", top: 20, blocks: [10, 10], picked: [] },
    ];
    defs.forEach((def, rowIndex) => {
      const seats = [];
      let col = 0;
      let next = def.top;
      def.blocks.forEach((count, bi) => {
        for (let k = 0; k < count; k++) {
          const label = String(next - k);
          const picked = def.picked.includes(Number(label));
          seats.push({
            id: def.label + "-" + label,
            label,
            colIndex: col,
            status: picked ? "selected" : "available",
            domKey: "bms-" + def.label + "-" + label,
          });
          col++;
        }
        next -= count;
        if (bi < def.blocks.length - 1) col += 2; // the aisle
      });
      rows.push({
        rowLabel: def.label,
        rowIndex,
        hasCrossAisleBefore: false,
        tierName: rowIndex < 2 ? "VIP" : "PREMIUM",
        price: rowIndex < 2 ? 345 : 227,
        seats,
      });
    });
    return {
      movieTitle: "Vishwambhara",
      theatreInfo: "18 Dec, 07:20 PM at Cinepolis PVP Square Mall, Vijayawada",
      screenPosition: "bottom",
      screenName: "SC 3 4K",
      tiers: [
        { name: "VIP", price: 345, rowLabels: ["M", "L"] },
        { name: "PREMIUM", price: 227, rowLabels: ["G", "E"] },
      ],
      rows,
    };
  }

  const payload = cinepolisPayload();
  const screening = screeningFromPayload(payload);

  console.log("\nthe printed numbering survives the grid");
  {
    const g = screening.seats.filter((s) => s.row === "G").sort((a, b) => a.gridCol - b.gridCol);
    check("20 seats in row G", g.length === 20, g.length);
    check("the leftmost seat is 20, as the hall prints it", g[0].label === "20", g[0].label);
    check("its id is the printed label", g[0].id === "G-20", g[0].id);
    check("the rightmost seat is 1", g[g.length - 1].label === "1", g[g.length - 1].label);
    const m = screening.seats.filter((s) => s.row === "M").sort((a, b) => a.gridCol - b.gridCol);
    check("M starts at 13, not 1", m[0].label === "13", m[0].label);
  }

  const { extras } = payloadToGrid(payload);
  check(
    "the dom key is bound to the printed label",
    extras.get("G-20") && extras.get("G-20").domKey === "bms-G-20",
    extras.get("G-20")
  );

  console.log("\nthe page's own picks arrive selected");
  {
    const built = screeningFromPayload(payload);
    check(
      "the screening records what the page had picked",
      Array.isArray(built.embed.preselected) && built.embed.preselected.length === 2,
      built.embed && built.embed.preselected
    );
    check(
      "the picks are the two green seats",
      built.embed.preselected.includes("M-7") && built.embed.preselected.includes("L-12"),
      built.embed.preselected
    );

    useBookingStore.getState().loadScreeningObject(built);

    const state = useBookingStore.getState();
    check(
      "both pre-selected seats are in the store selection",
      state.selectedSeatIds.length === 2 &&
        state.selectedSeatIds.includes("M-7") &&
        state.selectedSeatIds.includes("L-12"),
      state.selectedSeatIds
    );
    check(
      "the first pick on the page is where the camera starts",
      state.focusedSeatId === "M-7" || state.focusedSeatId === "L-12",
      state.focusedSeatId
    );
    check("the view opens in Seat View, not Aerial", state.cameraMode === "firstPerson", state.cameraMode);
    check(
      "nothing is reported as deselected on load",
      state.deselectedSeatIds.length === 0,
      state.deselectedSeatIds
    );

    const summary = selectionSummary(state.screening.seats, state.selectedSeatIds);
    check("the bottom bar counts both seats", summary.count === 2, summary.count);
    check("the subtotal is the real one, 345 + 345", summary.subtotal === 690, summary.subtotal);
    check(
      "every selected seat carries a score",
      summary.seats.every((s) => s.score > 0),
      summary.seats.map((s) => s.score)
    );
    check("the average score is a real number", summary.avg > 0 && summary.avg <= 100, summary.avg);

    /* The host page's chips must be removable one by one. */
    useBookingStore.getState().deselectSeat("L-12");
    const after = useBookingStore.getState();
    check(
      "removing a chip drops exactly that seat",
      after.selectedSeatIds.length === 1 && after.selectedSeatIds[0] === "M-7",
      after.selectedSeatIds
    );
    check(
      "the removal is reported back for the page to mirror",
      after.deselectedSeatIds.includes("L-12"),
      after.deselectedSeatIds
    );
    check("the camera stays in Seat View with one seat left", after.cameraMode === "firstPerson", after.cameraMode);
  }

  console.log("\na zero-picks refresh of the same screen keeps the user's seats");
  {
    /* The click-back bug, replayed: the re-read of the same showtime arrives
       with zero confirmed seats from the host page. It must not wipe what
       the user holds, nor eject an active Seat View back to Aerial. */
    const bare = JSON.parse(JSON.stringify(payload));
    bare.rows.forEach((r) =>
      r.seats.forEach((s) => {
        s.status = "available";
      })
    );
    useBookingStore.getState().loadScreeningObject(screeningFromPayload(bare));
    const state = useBookingStore.getState();
    check("the user's seat survives a refresh that confirms nothing", state.selectedSeatIds.length === 1 && state.selectedSeatIds[0] === "M-7", state.selectedSeatIds);
    check("and the camera stays in Seat View", state.cameraMode === "firstPerson", state.cameraMode);
    check("with the seat still focused", state.focusedSeatId === "M-7", state.focusedSeatId);
  }

  console.log("\nzero picks still opens in Aerial (a first look at a new map)");
  {
    /* Nothing of the user's left to carry, and a genuinely different
       showtime: this map may start over from Aerial. */
    useBookingStore.getState().clearSelection();
    const other = cinepolisPayload();
    other.theatreInfo = "19 Dec, 09:40 PM at Cinepolis PVP Square Mall, Vijayawada";
    other.sourceUrl = "https://bookmyshow.com/book-ticket/cinepolis-pvp/other-show";
    other.rows.forEach((r) =>
      r.seats.forEach((s) => {
        s.status = "available";
      })
    );
    useBookingStore.getState().loadScreeningObject(screeningFromPayload(other));
    const state = useBookingStore.getState();
    check("an empty page selection loads an empty store selection", state.selectedSeatIds.length === 0, state.selectedSeatIds);
    check("and the camera is Aerial", state.cameraMode === "aerial", state.cameraMode);
    check("with nothing focused", state.focusedSeatId === null, state.focusedSeatId);
  }

  console.log("\na re-scan keeps the user's own selection");
  {
    const built = screeningFromPayload(payload);
    /* First load: the page had two seats. The user then clears them in 3D, and
       a status refresh arrives. The refresh must not resurrect the page's
       original picks, because the user has since said no. */
    useBookingStore.getState().loadScreeningObject(built);
    useBookingStore.getState().clearSelection();
    const refreshed = screeningFromPayload(payload);
    useBookingStore.getState().loadScreeningObject(refreshed, { preserveSelection: true });
    const state = useBookingStore.getState();
    check("a preserved refresh does not re-add the page's picks", state.selectedSeatIds.length === 0, state.selectedSeatIds);
    check("and it does not steal the aerial view back", state.cameraMode === "aerial", state.cameraMode);
  }

  Module._resolveFilename = originalResolve;
}

try {
  fs.rmSync(out, { recursive: true, force: true });
} catch (e) {
  /* a temp directory left behind is not a test failure */
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
