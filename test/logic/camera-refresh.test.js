/**
 * ---------------------------------------------------------------------------
 * Seat View survives the click-back refresh
 * ---------------------------------------------------------------------------
 * Live bug, replayed against the real store: clicking a seat in 3D selects it
 * and flies into Seat View, then ~250 ms later the `CINEVIEW_LOAD_LAYOUT`
 * re-read arrives with zero confirmed seats from BookMyShow — and used to
 * wipe the selection and snap the camera back to Aerial.
 *
 * What must hold, on the real modules (compiled with the project's tsc):
 *
 *   1. A refresh of the screen already loaded — with or without the caller's
 *      `preserveSelection` flag — never resets `cameraMode` off an active
 *      Seat View and never clears `focusedSeatId`.
 *   2. `enterSeatView()` always has somewhere to go: the selected seat, or
 *      the best centre seat when nothing is selected.
 *   3. `screenIdentity()` tells a refresh of the same screen apart from a
 *      genuinely different map, which is what the embed keys preservation on.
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
      "  FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : "")
    );
  }
}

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

let harness = null;
try {
  harness = compileTs(files);
  check("the embed modules compile", true);
} catch (e) {
  check("the embed modules compile", false, String(e.message).slice(0, 400));
}

if (harness) {
  try {
    const { screeningFromPayload, screenIdentity } = harness.load(
      "embed/embedScreening.js"
    );
    const { useBookingStore } = harness.load("store/useBookingStore.js");

    /* A compact AVG-screens-style room: three rows front to back, four
       seats across, one source URL (so every refresh is the same showtime). */
    const SOURCE = "https://bookmyshow.com/book-ticket/avg-bhimavaram/355";
    function roomPayload({ selected = [], sourceUrl = SOURCE } = {}) {
      const rows = ["A", "B", "C"].map((label, rowIndex) => ({
        rowLabel: label,
        rowIndex, // 0 = nearest the screen
        hasCrossAisleBefore: false,
        tierName: "EXECUTIVE",
        price: 250,
        seats: [1, 2, 3, 4].map((n) => ({
          id: `${label}-${n}`,
          label: String(n),
          colIndex: n - 1,
          status: selected.includes(`${label}-${n}`)
            ? "selected"
            : "available",
          domKey: `bm-${label}-${n}`,
        })),
      }));
      return {
        movieTitle: "AVG Screens Laser 4K Dolby Atmos",
        theatreInfo: "AVG Screens, Bhimavaram | Fri, 12 December, 2026 | 7:30 PM",
        screenPosition: "bottom",
        screenName: "SCREEN 1",
        sourceUrl,
        tiers: [],
        rows,
      };
    }

    const store = useBookingStore;
    const state = () => store.getState();

    /* ---------------- hydration: the page's own pick ---------------- */
    state().loadScreeningObject(
      screeningFromPayload(roomPayload({ selected: ["A-1"] })),
      { preserveSelection: false }
    );
    let s = state();
    check(
      "hydration opens Seat View on the page's pick",
      s.cameraMode === "firstPerson" &&
        s.focusedSeatId === "A-1" &&
        s.selectedSeatIds.includes("A-1"),
      { mode: s.cameraMode, focused: s.focusedSeatId, sel: s.selectedSeatIds }
    );

    /* The user clicks a second seat in 3D (the live F-14 moment). */
    state().toggleSeat("B-2");
    s = state();
    check(
      "clicking a seat enters Seat View on that seat",
      s.cameraMode === "firstPerson" && s.focusedSeatId === "B-2",
      { mode: s.cameraMode, focused: s.focusedSeatId }
    );

    /* They also matched the screen to the hall. */
    state().setScreenScale(1.15);
    const scaledWidth = state().screening.preset.screen.width;
    const nativeWidth = scaledWidth / 1.15;
    check(
      "setScreenScale resizes the screen and rescores the house",
      state().screenScale === 1.15 &&
        Math.abs(scaledWidth - nativeWidth * 1.15) < 1e-6 &&
        state().screening.seats.every((x) => typeof x.score === "number"),
      state().screenScale
    );

    /* ---------------- the bug: the click-back re-read ---------------- */
    /* Same source URL ⇒ same showtime. BookMyShow confirmed nothing, so the
       payload carries zero selected seats — and the caller forgot the
       preserve flag, exactly as content.js used to send it. */
    state().loadScreeningObject(screeningFromPayload(roomPayload()));
    s = state();
    check(
      "a LOAD_LAYOUT refresh never kicks an active Seat View back to aerial",
      s.cameraMode === "firstPerson",
      s.cameraMode
    );
    check(
      "a LOAD_LAYOUT refresh never clears focusedSeatId",
      s.focusedSeatId === "B-2",
      s.focusedSeatId
    );
    check(
      "the user's selection survives a refresh that confirms nothing",
      s.selectedSeatIds.includes("B-2") && s.selectedSeatIds.includes("A-1"),
      s.selectedSeatIds
    );
    check(
      "the screen-size setting survives the same refresh",
      s.screenScale === 1.15,
      s.screenScale
    );

    /* The explicit flag path must behave identically. */
    state().loadScreeningObject(screeningFromPayload(roomPayload()), {
      preserveSelection: true,
    });
    s = state();
    check(
      "an explicit preserve refresh keeps the camera and focus too",
      s.cameraMode === "firstPerson" && s.focusedSeatId === "B-2",
      { mode: s.cameraMode, focused: s.focusedSeatId }
    );

    /* ---------------- boundary: a different map may start over -------- */
    state().loadScreeningObject(
      screeningFromPayload(
        roomPayload({ sourceUrl: "https://bookmyshow.com/book-ticket/other/9" })
      )
    );
    s = state();
    check(
      "a genuinely different showtime starts from Aerial with nothing focused",
      s.cameraMode === "aerial" &&
        s.focusedSeatId === null &&
        s.selectedSeatIds.length === 0,
      { mode: s.cameraMode, focused: s.focusedSeatId, sel: s.selectedSeatIds }
    );

    /* ---------------- enterSeatView always lands somewhere ------------ */
    state().enterSeatView();
    s = state();
    const focusedSeat = s.screening?.seats.find((x) => x.id === s.focusedSeatId);
    check(
      "Seat View with no selection focuses a real centre seat",
      s.cameraMode === "firstPerson" &&
        !!focusedSeat &&
        focusedSeat.status === "available",
      { mode: s.cameraMode, focused: s.focusedSeatId }
    );

    state().clearSelection();
    state().toggleSeat("C-3");
    state().setFocusedSeat(null);
    state().enterSeatView();
    s = state();
    check(
      "Seat View with a selection focuses that selection",
      s.cameraMode === "firstPerson" && s.focusedSeatId === "C-3",
      { mode: s.cameraMode, focused: s.focusedSeatId }
    );

    /* ---------------- screenIdentity contract ------------------------ */
    const p1 = roomPayload();
    const p2 = roomPayload({ selected: ["A-2"] }); // same screen, other statuses
    const p3 = roomPayload({ sourceUrl: "https://bookmyshow.com/other" });
    check(
      "the same screen keeps one identity across status changes",
      screenIdentity(p1) === screenIdentity(p2)
    );
    check(
      "a different showtime gets a different identity",
      screenIdentity(p1) !== screenIdentity(p3)
    );
    const infoChanged = { ...p1, theatreInfo: "AVG Screens, Bhimavaram | Sat, 13 December, 2026 | 9:15 PM" };
    check(
      "another date/time is another map, not a refresh",
      screenIdentity(p1) !== screenIdentity(infoChanged)
    );
  } finally {
    harness.cleanup();
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
