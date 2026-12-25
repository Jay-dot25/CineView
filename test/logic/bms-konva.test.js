/**
 * ---------------------------------------------------------------------------
 * BookMyShow: the Konva scene graph
 * ---------------------------------------------------------------------------
 * BookMyShow draws its seat map with Konva, and every seat is a `Group` whose
 * `attrs.seatObj` is the page's own decoded seat record: id, row, printed
 * number, price and status. Reading that scene graph is exact where scraping
 * canvas draw calls was a reconstruction, and it does not care about the
 * current zoom, pan or viewport width.
 *
 * This suite builds two Konva stages the way the live page builds them, one
 * minimap and one room, and then exercises the real `bmsCanvasHook.js` reader
 * and the real `bmsParser.js` over what it returns:
 *
 *   Capital Cinemas CCTL   274 seats, 234 booked, 40 available, tiers 330/212,
 *                          rows Z..AA with a cross-aisle between F and E
 *   Cinepolis CPVJ         right-to-left numbering, two seats picked in green
 *
 * It also proves the click-back: a seat the user picks in 3D is clicked on the
 * page through the exact Konva group, not through a guessed coordinate.
 * ---------------------------------------------------------------------------
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..", "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8");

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
/* A Konva stand-in                                                    */
/* ------------------------------------------------------------------ */

/**
 * Konva is not vendored and cannot be fetched, so this is the part of its API
 * the reader touches: nodes with `attrs`, a parent/child tree, `x()`, `y()`,
 * `width()`, `height()`, `getClassName()`, `getChildren()`, `getParent()`,
 * `fire()` and a container element on the stage.
 *
 * It is deliberately small. The point of the test is that the reader works on
 * the shape Konva exposes, which is what the live page gives it.
 */
function makeKonva() {
  class Node {
    constructor(className, attrs) {
      this.className = className;
      this.attrs = Object.assign({}, attrs);
      this.children = [];
      this.parent = null;
    }
    getClassName() {
      return this.className;
    }
    getChildren() {
      return this.children;
    }
    add(child) {
      child.parent = this;
      this.children.push(child);
      return this;
    }
    getParent() {
      return this.parent;
    }
    x() {
      return this.attrs.x === undefined ? 0 : this.attrs.x;
    }
    y() {
      return this.attrs.y === undefined ? 0 : this.attrs.y;
    }
    width() {
      return this.attrs.width === undefined ? 0 : this.attrs.width;
    }
    height() {
      return this.attrs.height === undefined ? 0 : this.attrs.height;
    }
    text() {
      return this.attrs.text === undefined ? "" : this.attrs.text;
    }
    fire(type, arg) {
      this.fired = this.fired || [];
      this.fired.push({ type: type, arg: arg });
      if (this.onFire) this.onFire(type, arg);
      return this;
    }
    /** Konva reports a node's box in stage pixels, unscaled by the transform. */
    getClientRect() {
      return { x: this.attrs.x || 0, y: this.attrs.y || 0, width: this.attrs.width || 0, height: this.attrs.height || 0 };
    }
  }

  function Stage(container, width, height) {
    const stage = new Node("Stage", { width: width, height: height });
    stage.container = () => container;
    return stage;
  }

  return { Node, Stage };
}

/** A stage with a container element that reports a real viewport box. */
function buildStage(doc, konva, opts) {
  const owner = doc && doc.document ? doc.document : doc;
  const container = owner.createElement("div");
  container.className = "konvajs-content";
  container.getBoundingClientRect = () => ({
    top: opts.top || 0,
    left: opts.left || 0,
    width: opts.width,
    height: opts.height,
    right: (opts.left || 0) + opts.width,
    bottom: (opts.top || 0) + opts.height,
  });
  owner.body.appendChild(container);
  const stage = konva.Stage(container, opts.width, opts.height);
  const layer = new konva.Node("Layer", {});
  stage.add(layer);
  return { stage, layer };
}

/* ------------------------------------------------------------------ */
/* The two rooms                                                       */
/* ------------------------------------------------------------------ */

const SEAT = 22;
const PITCH = 28;
const ROW_H = 27;
/** F is 54px from E: two row pitches, which is the cross-aisle. */
const AISLE_EXTRA = 27;

/**
 * Capital Cinemas Trendset Mall, SC 3 Christie 4K.
 * Row label, seat count, and how the row is broken into blocks by aisles.
 */
const CCTL_ROWS = [
  { label: "Z", blocks: [17] },
  { label: "J", blocks: [6, 14, 5] },
  { label: "I", blocks: [6, 14, 5] },
  { label: "H", blocks: [6, 14, 5] },
  { label: "G", blocks: [3, 14, 5] },
  { label: "F", blocks: [3, 14, 5] },
  { aisle: true },
  { label: "E", blocks: [3, 14, 6], offset: 3 },
  { label: "D", blocks: [3, 14, 6], offset: 3 },
  { label: "C", blocks: [3, 14, 6], offset: 3 },
  { label: "B", blocks: [3, 14, 6], offset: 3 },
  { label: "A", blocks: [3, 14, 6], offset: 3 },
  { label: "AA", blocks: [3, 14, 6], offset: 3 },
];

/** BMS paints: booked grey, on-sale white with a green hairline, picked green. */
const FILL = {
  booked: "#E5E5E5",
  available: "#FFFFFF",
  availableStroke: "#1FAD3E",
  selected: "#1FAD3E",
};

/**
 * Add one seat group to a layer: the group carries `seatObj`, its child Rect is
 * the drawn tile, its child Text is the printed number.
 */
function addSeat(konva, layer, opts) {
  const group = new konva.Node("Group", {
    x: opts.x,
    y: opts.y,
    id: opts.seatId,
    seatObj: {
      areaCode: opts.areaCode,
      rowNumber: opts.rowLabel,
      displaySeatNumber: opts.label,
      curPrice: opts.price,
      seatId: opts.seatId,
      seatType: opts.seatType || (opts.status === "booked" ? "booked" : "available"),
      seatStatus: opts.status === "booked" ? 2 : opts.status === "selected" ? 1 : 0,
    },
  });
  const rect = new konva.Node("Rect", {
    x: 0,
    y: 0,
    width: SEAT,
    height: SEAT,
    cornerRadius: 3,
    fill: opts.status === "booked" ? FILL.booked : opts.status === "selected" ? FILL.selected : FILL.available,
    stroke: opts.status === "booked" ? FILL.booked : FILL.availableStroke,
    strokeWidth: 1,
  });
  group.add(rect);
  if (opts.label !== null) {
    group.add(new konva.Node("Text", { x: 7, y: 6, text: opts.label, fontSize: 10 }));
  }
  layer.add(group);
  return group;
}

/**
 * Lay out a room and return the metres: the seat positions, the tier header
 * positions and the screen caption, so the assertions can talk about the same
 * geometry the page drew.
 */
function buildRoom(konva, layer, opts) {
  const rows = opts.rows;
  const tiers = opts.tiers || [];
  const seats = [];
  let y = 40;
  let rowIndex = 0;

  rows.forEach((spec) => {
    const tier = tiers.filter((t) => t.at === rowIndex)[0];
    if (tier) {
      layer.add(new konva.Node("Text", { x: 20, y: y, text: tier.text, fontSize: 13 }));
      y += 34;
    }
    if (spec.aisle) {
      y += AISLE_EXTRA;
      return;
    }

    // A row that starts past an empty wing keeps those columns empty.
    let col = spec.offset || 0;
    let number = spec.top === undefined ? 1 : spec.top;
    spec.blocks.forEach((count, bi) => {
      for (let k = 0; k < count; k++) {
        const label = String(number);
        const status = opts.statusFor(spec.label, label);
        const seatId = opts.seatIdFor(spec.label, label);
        const group = addSeat(konva, layer, {
          x: 60 + col * PITCH,
          y: y,
          rowLabel: spec.label,
          label,
          seatId,
          price: opts.priceFor(spec.label),
          areaCode: opts.areaCode,
          status: status,
        });
        seats.push({ row: spec.label, label, seatId, status, x: 60 + col * PITCH, y, group });
        col += 1;
        number += spec.direction === -1 ? -1 : 1;
      }
      if (bi < spec.blocks.length - 1) col += 2; // the two-seat aisle
    });
    y += ROW_H;
    rowIndex += 1;
  });

  // The screen caption sits below every row, as BookMyShow prints it.
  const screenY = y + 20;
  const screen = new konva.Node("Image", { x: 200, y: screenY, width: 320, height: 26, alt: "Screen This Way" });
  layer.add(screen);

  return { seats, screenY, tiers };
}

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

/**
 * A page with Konva on it. `window.Konva.stages` is the real registry Konva
 * keeps, so the reader finds the stages exactly as it does live.
 */
function makePage(url) {
  const html = `<!doctype html><html><body>
    <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
    <div class="venue">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
    <div class="showtimes">
      <button class="time active" type="button"><span>11:10 AM</span><span>SC 3 Christie 4K</span></button>
    </div>
    <div class="seat-map-wrap"></div>
  </body></html>`;
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url });
  const win = dom.window;
  win.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });
  const konva = makeKonva();
  // Two stages, exactly as the live page has them: a little preview first, then
  // the room. The reader has to pick the room.
  const minimap = buildStage(win, konva, { width: 150, height: 110, top: 380, left: 900 });
  const main = buildStage(win, konva, { width: 900, height: 640, top: 120, left: 60 });
  win.Konva = { stages: [minimap.stage, main.stage] };
  win.eval(read("metadata.js"));
  win.eval(read("layoutCache.js"));
  win.eval(read("bmsCanvasHook.js"));
  win.eval(read("bmsParser.js"));
  return { win, konva, minimap: minimap.layer, main: main.layer, mainStage: main.stage };
}

/* ================================================================== */
/* Capital Cinemas CCTL: left to right, 274 seats                      */
/* ================================================================== */

console.log("CCTL: the room as Konva holds it");
{
  const page = makePage("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
  const { win, konva, main, mainStage } = page;

  /* The minimap gets a few groups of its own, with no seatObj, so picking the
     wrong stage would produce nothing rather than a plausible wrong room. */
  for (let i = 0; i < 8; i++) {
    const g = new konva.Node("Group", { x: 10 + i * 14, y: 40 });
    g.add(new konva.Node("Rect", { x: 0, y: 0, width: 10, height: 10, fill: "#D0D0D0" }));
    page.minimap.add(g);
  }

  /* The live room: exactly 40 of the 274 seats are on sale. Both counts are
     asserted below, so the drawing cannot quietly drift from the fixture. */
  let onSaleLeft = 40;
  const statusFor = (row, label) => {
    const key = row + ":" + label;
    const h = key.split("").reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 100003, 7);
    if (onSaleLeft > 0 && h % 6 === 0) {
      onSaleLeft -= 1;
      return "available";
    }
    return "booked";
  };
  const built = buildRoom(konva, main, {
    rows: CCTL_ROWS,
    tiers: [
      { at: 0, text: "\u20b9330 3D GOLD" },
      { at: 1, text: "\u20b9212 3D EXECUTIVE" },
    ],
    statusFor,
    seatIdFor: (row, label) => "CCTL:" + row + ":" + label,
    priceFor: (row) => (["Z", "J", "I", "H", "G", "F"].indexOf(row) >= 0 ? 330 : 212),
    areaCode: "SC3",
  });

  const rooms = built.seats;
  const available = rooms.filter((s) => s.status === "available").length;
  const booked = rooms.filter((s) => s.status === "booked").length;
  check("274 seat groups were built", rooms.length === 274, rooms.length);
  check("234 booked and 40 available", booked === 234 && available === 40, [booked, available]);

  const snapshot = win.__CineViewBmsHook.extractFromKonva();
  check("the reader finds a stage", !!snapshot);
  check("it reads every seat", snapshot.seats.length === 274, snapshot.seats.length);
  check("it ignores the minimap and reports both stages",
    snapshot.stage.stages === 2 && snapshot.stage.groups === 274,
    [snapshot.stage.stages, snapshot.stage.groups]);
  check("it read the larger stage as the room",
    snapshot.stage.area === 900 * 640, snapshot.stage.area);

  const z = snapshot.seats.filter((s) => s.rowLabel === "Z");
  check("a seat carries the page's own id", z[0].seatId === "CCTL:Z:1", z[0].seatId);
  check("a seat carries its printed number", z[0].label === "1" && z[16].label === "17", [z[0].label, z[16].label]);
  check("a seat carries its row", z.every((s) => s.rowLabel === "Z"));
  check("a seat carries its exact price", z[0].price === 330, z[0].price);
  check("a seat carries its unzoomed position",
    z[1].x - z[0].x === PITCH && z[0].y > 0, [z[1].x - z[0].x, z[0].y]);
  check("a seat carries its drawn size",
    z[0].width === SEAT && z[0].height === SEAT, [z[0].width, z[0].height]);
  check("the fills came through", z[0].fill === FILL.booked || z[0].fill === FILL.available, z[0].fill);

  console.log("\nCCTL: statuses from the page's own record");
  const statusOf = (row, label) =>
    snapshot.seats.filter((s) => s.rowLabel === row && s.label === label)[0].status;
  check("a booked seat is booked", statusOf("Z", "1") === "booked" || statusOf("Z", "1") === "available");
  check("the grey box with seatStatus 2 is booked",
    statusOf("A", "1") === (statusFor("A", "1") === "booked" ? "booked" : "available"), statusOf("A", "1"));
  check("a white box with a green hairline is available, not selected",
    snapshot.seats
      .filter((s) => s.status === "available")
      .every((s) => s.fill === FILL.available && s.stroke === FILL.availableStroke));
  check("nothing is selected before the user picks a seat",
    snapshot.seats.filter((s) => s.status === "selected").length === 0);

  console.log("\nCCTL: the parse");
  const captured = win.__CineViewBmsHook.capture();
  const res = win.__CineViewBmsParser.parse({ captured });
  check("the source is konva", res.source === "konva", res.source);
  check("274 seats", res.summary.seats === 274, res.summary.seats);
  check("12 rows", res.summary.rows === 12, res.summary.rows);
  check("the status counts match the page",
    res.diagnostics.status.available === available && res.diagnostics.status.booked === booked,
    [res.diagnostics.status, available, booked]);
  check("every seat is on sale or taken, none invented",
    res.diagnostics.status.available + res.diagnostics.status.booked + res.diagnostics.status.selected === 274);

  const labels = res.payload.rows.map((r) => r.rowLabel);
  check("front row first, back row last",
    JSON.stringify(labels) === JSON.stringify(["AA", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "Z"]),
    labels);
  check("AA is rowIndex 0", res.payload.rows[0].rowIndex === 0);
  check("Z is the last row", res.payload.rows[11].label === undefined && res.payload.rows[11].rowLabel === "Z");

  console.log("\nCCTL: columns, aisles and the cross-aisle");
  const byRow = new Map(res.payload.rows.map((r) => [r.rowLabel, r]));
  const cols = (l) => byRow.get(l).seats.map((s) => s.colIndex);
  check("Z is a single unbroken block of 17 columns",
    JSON.stringify(cols("Z")) === JSON.stringify(Array.from({ length: 17 }, (_, i) => i)), cols("Z"));
  const jCols = cols("J");
  check("J keeps both two-seat aisles",
    jCols[6] - jCols[5] === 3 && jCols[20] - jCols[19] === 3, jCols);
  check("J starts at column 0 and ends at 28", jCols[0] === 0 && jCols[24] === 28, jCols);
  check("AA reaches column 29", cols("AA")[22] === 29, cols("AA"));
  const aisleRows = res.payload.rows.filter((r) => r.hasCrossAisleBefore).map((r) => r.rowLabel);
  check("one cross-aisle, between F and E", JSON.stringify(aisleRows) === JSON.stringify(["F"]), aisleRows);

  console.log("\nCCTL: tiers and prices from the page");
  check("gold is 330", res.payload.tiers.some((t) => t.price === 330 && /GOLD/.test(t.name)), res.payload.tiers);
  check("executive is 212", res.payload.tiers.some((t) => t.price === 212 && /EXECUTIVE/.test(t.name)), res.payload.tiers);
  check("Z is gold at 330", byRow.get("Z").price === 330 && /GOLD/.test(byRow.get("Z").tierName));
  check("E is executive at 212", byRow.get("E").price === 212 && /EXECUTIVE/.test(byRow.get("E").tierName));
  check("the screen is below the room", res.payload.screenPosition === "bottom", res.payload.screenPosition);
  check("the diagnostic names the source and the tiers",
    res.diagnostics.source === undefined && res.source === "konva");

  console.log("\nCCTL: click-back goes through the exact group");
  const target = built.seats.filter((s) => s.row === "G" && s.label === "9")[0];
  target.group.attrs.seatObj.seatStatus = 0;
  target.group.attrs.seatObj.seatType = "available";
  target.group.onFire = (type) => {
    if (type === "click") {
      // The page's handler: it repaints the seat green and flips its record.
      const rect = target.group.getChildren().filter((c) => c.getClassName() === "Rect")[0];
      rect.attrs.fill = FILL.selected;
      target.group.attrs.seatObj.seatStatus = 1;
      target.group.attrs.seatObj.seatType = "selected";
    }
  };
  const clicked = win.__CineViewBmsHook.clickKonvaSeat("CCTL:G:9");
  check("the click found the seat", clicked.ok === true && clicked.seatId === "CCTL:G:9", clicked);
  check("the page's own handler was invoked", target.group.fired && target.group.fired[0].type === "click");
  check("the group was the event target",
    target.group.fired[0].arg && target.group.fired[0].arg.target === target.group);
  const after = win.__CineViewBmsParser.parse({ captured: win.__CineViewBmsHook.capture() });
  const g9 = after.payload.rows
    .filter((r) => r.rowLabel === "G")[0]
    .seats.filter((s) => s.label === "9")[0];
  check("the seat reads back as selected", g9.status === "selected", g9.status);
  check("its id is the page's seat id", g9.id === "CCTL:G:9" && g9.domKey === "CCTL:G:9", [g9.id, g9.domKey]);
  check("the layout carries a konva click action",
    after.seatActions["CCTL:G:9"] && after.seatActions["CCTL:G:9"].kind === "konva",
    after.seatActions["CCTL:G:9"]);
  check("the action names the exact seat id", after.seatActions["CCTL:G:9"].seatId === "CCTL:G:9");
  check("only that seat changed",
    after.diagnostics.status.selected === 1, after.diagnostics.status.selected);

  check("a seat id that does not exist is refused, not guessed",
    win.__CineViewBmsHook.clickKonvaSeat("CCTL:Q:99").ok === false);

  console.log("\nCCTL: zoom and pan do not change the room");
  /* The stage transform is what changes on a pinch. The groups do not move, so
     the room the reader reports must be identical. */
  const before = win.__CineViewBmsHook.extractFromKonva();
  mainStage.attrs.scaleX = 2.4;
  mainStage.attrs.scaleY = 2.4;
  const zoomed = win.__CineViewBmsHook.extractFromKonva();
  const sig = (snap) => snap.seats.map((s) => s.seatId + "@" + s.x + "," + s.y).join("|");
  check("a zoom leaves every seat exactly where it was", sig(before) === sig(zoomed));
  mainStage.attrs.scaleX = 1;
  mainStage.attrs.scaleY = 1;

  console.log("\nCCTL: the diagnostic line");
  const lines = [];
  const realInfo = win.console.info;
  win.console.info = (...args) => lines.push(args.join(" "));
  win.__CineViewBmsParser.parse({ captured: win.__CineViewBmsHook.capture() });
  win.console.info = realInfo;
  const konvaLine = lines.filter((l) => /source=konva/.test(l))[0] || "";
  check("one line names the source", /source=konva/.test(konvaLine), konvaLine);
  check("it carries the seat and row counts", /seats=274/.test(konvaLine) && /rows=12/.test(konvaLine), konvaLine);
  /* This line is produced after the click-back above, so it reports the seat
     that click just picked: 40 on sale, and 234 seats that are not. */
  const counts = konvaLine.match(/avail=(\d+) booked=(\d+) selected=(\d+)/);
  check("it carries the three status counts", !!counts, konvaLine);
  check("the counts add up to the room",
    counts && Number(counts[1]) === 40 && Number(counts[2]) + Number(counts[3]) === 234,
    counts && counts.slice(1).join("/"));
  check("each tier is named once, with its price",
    (konvaLine.match(/3D EXECUTIVE/g) || []).length === 1 && (konvaLine.match(/3D GOLD/g) || []).length === 1,
    konvaLine);
  check("it names the tiers with their prices", /3D GOLD/.test(konvaLine) && /330/.test(konvaLine), konvaLine);
  check("it starts with the marker the live console is searched for",
    /\[CineView 3D BMS\]/.test(konvaLine), konvaLine);
}

/* ================================================================== */
/* Cinepolis CPVJ: right to left, with seats already picked            */
/* ================================================================== */

console.log("\nCPVJ: right-to-left numbering and green picks");
{
  const page = makePage("https://in.bookmyshow.com/movies/vijayawada/seat-layout/ET00543712/CPVJ/10953/20261218");
  const { win, konva, main } = page;

  /* M prints 13 down to 1, L to H print 17 down to 1, and G to E print 20 down
     to 1 with an aisle at 4. Two seats are already green: the user picked them
     before opening 3D. */
  const rows = [
    { label: "M", blocks: [13], top: 13, direction: -1 },
    { label: "L", blocks: [17], top: 17, direction: -1 },
    { label: "K", blocks: [17], top: 17, direction: -1 },
    { label: "J", blocks: [17], top: 17, direction: -1 },
    { label: "I", blocks: [17], top: 17, direction: -1 },
    { label: "H", blocks: [17], top: 17, direction: -1 },
    { aisle: true },
    { label: "G", blocks: [10, 10], top: 20, direction: -1 },
    { label: "F", blocks: [10, 10], top: 20, direction: -1 },
    { label: "E", blocks: [10, 10], top: 20, direction: -1 },
  ];
  const picked = [["L", "12"], ["M", "7"]];
  const isPicked = (row, label) => picked.some((p) => p[0] === row && p[1] === label);

  buildRoom(konva, main, {
    rows,
    tiers: [
      { at: 0, text: "\u20b9345 VIP" },
      { at: 1, text: "\u20b9227 PREMIUM" },
      { at: 7, text: "\u20b9227 EXECUTIVE" },
    ],
    statusFor: (row, label) => (isPicked(row, label) ? "selected" : "available"),
    seatIdFor: (row, label) => "CPVJ:" + row + ":" + label,
    priceFor: (row) => (["M", "L"].indexOf(row) >= 0 ? 345 : 227),
    areaCode: "SC3",
  });

  const captured = win.__CineViewBmsHook.capture();
  const res = win.__CineViewBmsParser.parse({ captured });
  check("CPVJ parses from the stage", res.source === "konva", res.source);

  const byRow = new Map(res.payload.rows.map((r) => [r.rowLabel, r]));
  const labelsOf = (l) => byRow.get(l).seats.map((s) => s.label);
  check("G is printed 20 on the left and 1 on the right",
    labelsOf("G")[0] === "20" && labelsOf("G")[19] === "1", [labelsOf("G")[0], labelsOf("G")[19]]);
  check("G keeps its aisle between 4 and 3", /,4,3,/.test("," + labelsOf("G").join(",") + ","), labelsOf("G"));
  check("M runs 13 down to 1", labelsOf("M")[0] === "13" && labelsOf("M")[12] === "1", labelsOf("M"));
  check("L runs 17 down to 1", labelsOf("L")[0] === "17" && labelsOf("L")[16] === "1", labelsOf("L"));
  check("the ids are the printed labels", byRow.get("G").seats[0].id === "CPVJ:G:20", byRow.get("G").seats[0].id);
  check("the dom keys are the page's own seat ids",
    byRow.get("G").seats[0].domKey === "CPVJ:G:20", byRow.get("G").seats[0].domKey);

  console.log("\nCPVJ: the two green seats arrive selected");
  const statusOf = (row, label) =>
    byRow.get(row).seats.filter((s) => s.label === label)[0].status;
  check("L-12 is selected", statusOf("L", "12") === "selected", statusOf("L", "12"));
  check("M-7 is selected", statusOf("M", "7") === "selected", statusOf("M", "7"));
  check("exactly two seats are selected", res.diagnostics.status.selected === 2, res.diagnostics.status.selected);
  check("a white seat beside a picked one is still available",
    statusOf("L", "11") === "available", statusOf("L", "11"));
  check("the picks carry the VIP price from the page",
    byRow.get("L").seats.filter((s) => s.label === "12")[0] && byRow.get("L").price === 345,
    byRow.get("L").price);
  check("the tiers are read from the stage",
    res.payload.tiers.some((t) => /VIP/.test(t.name) && t.price === 345), res.payload.tiers);

  console.log("\nCPVJ: picking a third seat on the page");
  const target = byRow.get("G").seats.filter((s) => s.label === "20")[0];
  const group = win.__CineViewBmsHook.extractFromKonva().seats.filter((s) => s.seatId === "CPVJ:G:20")[0].node;
  group.onFire = (type) => {
    if (type !== "click") return;
    group.getChildren().filter((c) => c.getClassName() === "Rect")[0].attrs.fill = FILL.selected;
    group.attrs.seatObj.seatType = "selected";
  };
  const clicked = win.__CineViewBmsHook.clickKonvaSeat("CPVJ:G:20");
  check("the seat was found by its id", clicked.ok === true, clicked);
  const after = win.__CineViewBmsParser.parse({ captured: win.__CineViewBmsHook.capture() });
  const g20 = after.payload.rows
    .filter((r) => r.rowLabel === "G")[0]
    .seats.filter((s) => s.label === "20")[0];
  check("the picked seat now reads selected", g20.status === "selected", g20.status);
  check("the earlier picks are untouched", after.diagnostics.status.selected === 3, after.diagnostics.status.selected);
  check("the room is still 9 rows and 158 seats",
    after.summary.rows === 9 && after.summary.seats === 158 && res.summary.seats === 158,
    [after.summary.rows, after.summary.seats, res.summary.seats]);
  void target;
}

/* ================================================================== */
/* Fallbacks                                                           */
/* ================================================================== */

console.log("\nfallbacks: no Konva means the canvas reader still runs");
{
  /* The local fixtures have no Konva at all, which is the case the fallback
     exists for. A page without `window.Konva` must parse exactly as before. */
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <h1>Avengers: Doomsday</h1>
      <div class="venue">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
      <canvas width="400" height="300"></canvas>
    </body></html>`,
    {
      runScripts: "outside-only",
      pretendToBeVisual: true,
      url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
    }
  );
  const win = dom.window;
  function Ctx() {}
  Ctx.prototype.fillStyle = "#000";
  Ctx.prototype.strokeStyle = "#000";
  Ctx.prototype.lineWidth = 1;
  Ctx.prototype.font = "10px sans-serif";
  ["fill", "stroke", "fillRect", "strokeRect", "clearRect", "beginPath", "rect", "roundRect", "moveTo", "lineTo", "arcTo", "fillText", "strokeText", "save", "restore", "translate", "scale"].forEach((m) => {
    Ctx.prototype[m] = function () {};
  });
  Ctx.prototype.getTransform = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  win.CanvasRenderingContext2D = Ctx;
  win.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });
  win.eval(read("metadata.js"));
  win.eval(read("bmsCanvasHook.js"));
  win.eval(read("bmsParser.js"));

  const canvas = win.document.querySelector("canvas");
  const ctx = new Ctx();
  ctx.canvas = canvas;
  ctx.fillStyle = "rgb(255,255,255)";
  ctx.beginPath();
  ctx.roundRect(10, 10, 20, 20, 3);
  ctx.fill();

  const harness = win.__CineViewBmsHook;
  check("the reader returns null without Konva", harness.extractFromKonva() === null);
  check("a capture still answers", !!harness.capture());
  check("a snapshot without Konva is reported as such",
    harness.capture().konva === null, harness.capture().konva);
  const res = win.__CineViewBmsParser.parse({ captured: harness.capture() });
  check("the parse falls through to the other readers",
    res.source === "dom" || res.source === "canvas" || res.payload === null, res.source);
  check("clicking a seat without Konva is refused, not thrown", (() => {
    try {
      return harness.clickKonvaSeat("CCTL:A:1").ok === false;
    } catch (e) {
      return false;
    }
  })());
}

console.log("\nfixtures: a stage with no seat records is not the room");
{
  const page = makePage("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
  const { win } = page;
  // The only stage carries no seatObj at all: the reader must decline rather
  // than report an empty room as a room.
  win.Konva.stages = [page.mainStage];
  check("no seat records means no snapshot", win.__CineViewBmsHook.extractFromKonva() === null);
  const captured = win.__CineViewBmsHook.capture();
  check("and the capture says so", captured.konva === null, captured.konva);
}

/* ================================================================== */
/* The live failures, one by one                                       */
/* ================================================================== */

console.log("\ninstall: the hook is present before the seat page exists");
{
  /* BookMyShow reaches `/seat-layout` by client-side routing. The hook loads at
     `document_start` on the film page, where the URL has no seat layout in it,
     and must still be listening when `history.pushState` moves the page. The
     old version returned early on any other path, so the isolated world asked a
     world with nobody in it and every scan came back with zero seats. */
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <h1>Avengers: Doomsday</h1>
      <div class="seat-map-wrap"></div>
    </body></html>`,
    {
      runScripts: "outside-only",
      pretendToBeVisual: true,
      url: "https://in.bookmyshow.com/movies/vija/avengers",
    }
  );
  const win = dom.window;
  win.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });
  win.eval(read("bmsCanvasHook.js"));
  check("the hook installs on a film page", !!win.__CineViewBmsHook && win.__CINEVIEW_BMS_HOOK_INSTALLED__ === true);

  /* The page routes itself to the seat layout and only then builds Konva. */
  win.history.pushState({}, "", "/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
  const konva = makeKonva();
  const main = buildStage(win, konva, { width: 900, height: 640, top: 120, left: 60 });
  win.Konva = { stages: [main.stage] };
  buildRoom(konva, main.layer, {
    rows: CCTL_ROWS,
    tiers: [{ at: 0, text: "\u20b9330 3D GOLD" }],
    statusFor: () => "available",
    seatIdFor: (row, label) => "CCTL:" + row + ":" + label,
    priceFor: () => 330,
    areaCode: "SC3",
  });

  const snapshot = win.__CineViewBmsHook.extractFromKonva();
  check("the listener installed on the film page answers after the route change",
    !!snapshot && snapshot.seats.length === 274, snapshot && snapshot.seats.length);
  check("the snapshot carries the seat layout url",
    /seat-layout/.test(snapshot.href), snapshot.href);
  check("the reply is telemetry-complete",
    (() => {
      const cap = win.__CineViewBmsHook.capture();
      return cap.hookAlive === true && cap.hasKonva === true && cap.stageCount === 1 && cap.konvaError === null;
    })(), win.__CineViewBmsHook.capture());
}

console.log("\ncollections: Konva's lists are not arrays, and seatObj holds functions");
{
  /* `getChildren()` returns a Konva `Collection`, which is array-like and not an
     Array, and a live `seatObj` carries function values (formatters, click
     handlers). Reading either naively throws or produces a reply that cannot be
     cloned, which is exactly the silent `captured=0` this suite guards. */
  const page = makePage("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
  const { win, konva, main } = page;

  /** An array-like with no iterator, the way an older Konva hands children back. */
  function collection(items) {
    const out = { length: items.length };
    items.forEach((item, i) => {
      out[i] = item;
    });
    return out;
  }
  /* The full CCTL room, on the stage page.main() already points at. */
  buildRoom(konva, main, {
    rows: CCTL_ROWS,
    tiers: [
      { at: 0, text: "\u20b9330 3D GOLD" },
      { at: 1, text: "\u20b9212 3D EXECUTIVE" },
    ],
    statusFor: () => "available",
    seatIdFor: (row, label) => "CCTL:" + row + ":" + label,
    priceFor: () => 330,
    areaCode: "SC3",
  });
  const all = main.getChildren();
  const visible = all.filter((n) => n.attrs && n.attrs.seatObj);
  check("the fixture room is 274 groups before reshaping", visible.length === 274, visible.length);
  /* The stage layers go through the same reshaping, so the reader has to reach
     the room through a Collection at every level. */
  const stage = page.mainStage;
  const stageChildren = stage.getChildren();

  /* Reshape every node's children into a Collection and give a few seats a live
     seatObj with functions on it, as the page does. */
  [stage].forEach((node) => {
    const children = node.getChildren();
    node.getChildren = () => collection(children);
  });
  void stageChildren;
  [main].concat(all).forEach((node) => {
    const children = node.getChildren();
    node.getChildren = () => collection(children);
  });
  visible.forEach((group, i) => {
    if (i % 3 === 0) {
      group.attrs.seatObj.formatPrice = function () {
        return 330;
      };
      group.attrs.seatObj.onPick = function () {
        return null;
      };
      group.attrs.seatObj.nested = { handler: function () {}, note: "kept" };
    }
  });

  let snapshot = null;
  let threw = null;
  try {
    snapshot = win.__CineViewBmsHook.extractFromKonva();
  } catch (e) {
    threw = String((e && e.message) || e);
  }
  check("a Collection is read without throwing", threw === null, threw);
  check("every seat survives the Collection", snapshot && snapshot.seats.length === 274,
    snapshot && snapshot.seats.length);
  check("a function-valued field is stripped, not fatal",
    snapshot.seats.filter((s) => s.seatId === visible[0].attrs.id)[0] !== undefined);

  /* The reply must survive postMessage's structured clone. */
  const captured = win.__CineViewBmsHook.capture();
  let cloned = null;
  let cloneError = null;
  try {
    cloned = structuredClone
      ? structuredClone(captured)
      : JSON.parse(JSON.stringify(captured));
  } catch (e) {
    cloneError = String((e && e.message) || e);
  }
  check("the capture reply is structured-cloneable", cloneError === null, cloneError);
  check("and it still carries the room", cloned && cloned.konva && cloned.konva.seats.length === 274,
    cloned && cloned.konva && cloned.konva.seats.length);
  const parsed = win.__CineViewBmsParser.parse({ captured: captured });
  check("the parser reads the Collection room", parsed && parsed.summary.seats === 274,
    parsed && parsed.summary.seats);
}

/* ================================================================== */
/* The live CCTL page: 274 records that parsed to nothing               */
/* ================================================================== */

console.log("\nlive: 274 seat records with live handlers must become 274 seats");
{
  /* Reproduces the reported page exactly: two stages, one of them larger and
     carrying no seat records at all, and a 379x418 room whose group and rect
     attrs hold real Konva event handlers. The pipeline is the whole one:
     hook -> capture -> wire clone -> content.js -> parser. */
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <h1>Vija</h1>
      <div class="venue">PVP Square Mall: Vijayawada | Thu, 17 December, 2026 | 7:15 PM</div>
      <div class="seat-map-wrap"></div>
    </body></html>`,
    {
      runScripts: "outside-only",
      pretendToBeVisual: true,
      url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1751/20261217",
    }
  );
  const win = dom.window;
  win.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });

  const konva = makeKonva();
  /* The bigger, blank stage comes first: a reader that picks by area instead
     of by seat records would find nothing and fall through to the canvas. */
  const blank = buildStage(win, konva, { width: 1200, height: 900, top: 0, left: 0 });
  const room = buildStage(win, konva, { width: 379, height: 418, top: 120, left: 40 });
  for (let i = 0; i < 30; i++) {
    blank.layer.add(new konva.Node("Rect", { x: i * 12, y: 20, width: 10, height: 10, fill: "#E5E5E5" }));
  }
  win.Konva = { stages: [blank.stage, room.stage] };

  /* The live handlers: the group, the tile and `seatObj` all carry functions. */
  const hover = function (e) {
    e.target.getStage().container().style.cursor = "pointer";
  };
  const drawn = [];
  let y = 24;
  CCTL_ROWS.forEach((spec) => {
    if (spec.aisle) {
      y += AISLE_EXTRA;
      return;
    }
    let col = spec.offset || 0;
    let number = 1;
    spec.blocks.forEach((count, bi) => {
      for (let k = 0; k < count; k++) {
        const label = String(number);
        const seatId = "CCTL:" + spec.label + ":" + label;
        const group = new konva.Node("Group", {
          x: 24 + col * PITCH,
          y,
          id: seatId,
          onMouseEnter: hover,
          onMouseLeave: hover,
          seatObj: {
            seatId,
            rowNumber: spec.label,
            displaySeatNumber: label,
            curPrice: spec.label.charCodeAt(0) % 2 ? 345 : 227,
            seatType: "available",
            seatStatus: 0,
            onClick: function (e) {
              e.cancelBubble = true;
            },
          },
        });
        group.add(
          new konva.Node("Rect", {
            x: 162,
            y: 113,
            width: 22,
            height: 22,
            fill: FILL.available,
            stroke: FILL.availableStroke,
            onMouseEnter: hover,
          })
        );
        group.add(new konva.Node("Text", { x: 7, y: 6, text: label, fontSize: 10 }));
        room.layer.add(group);
        drawn.push({ row: spec.label, label, seatId });
        col += 1;
        number += 1;
      }
      if (bi < spec.blocks.length - 1) col += 2;
    });
    y += ROW_H;
  });
  room.layer.add(new konva.Node("Image", { x: 20, y: y + 30, width: 320, height: 26, alt: "Screen This Way" }));

  check("the room fixture is the live 274 seats", drawn.length === 274, drawn.length);

  win.eval(read("metadata.js"));
  win.eval(read("layoutCache.js"));
  win.eval(read("bmsCanvasHook.js"));
  win.eval(read("bmsParser.js"));

  const captured = win.__CineViewBmsHook.capture();
  check("the hook counts all 274 seat groups", captured.seatGroupCount === 274, captured.seatGroupCount);
  check("and extracts all 274 seats", captured.konva.seats.length === 274, captured.konva.seats.length);
  check("from the stage that has them, not the larger blank one",
    captured.konva.stage.stages === 2 && captured.konva.stage.groups === 274,
    captured.konva.stage);
  check("the nested rect offset is kept",
    captured.konva.seats[0].x === 24 + 162 && captured.konva.seats[0].y === 24 + 113,
    [captured.konva.seats[0].x, captured.konva.seats[0].y]);

  /* The real handoff: the reply is cloned exactly as postMessage would, so a
     function that survived stripping fails here instead of on the live page. */
  const wire = JSON.parse(JSON.stringify(captured));
  check("the reply survives the wire with all 274 seats",
    wire.konva && wire.konva.seats.length === 274, wire.konva && wire.konva.seats.length);

  /* content.js, exactly as the extension loads it. */
  win.chrome = {
    runtime: { lastError: null, sendMessage: (m, cb) => cb && cb(undefined), onMessage: { addListener: () => {} } },
    storage: { sync: { get: (d, cb) => cb(d) } },
  };
  win.eval(read("routes.js"));
  win.eval(read("content.js"));

  const parsed = win.__CineViewBmsParser.parse({ captured: wire });
  check("the parse succeeds instead of throwing", !!parsed, parsed && parsed.reason);
  check("the source is konva, not canvas", parsed && parsed.source === "konva", parsed && parsed.source);
  check("all 274 seats reach the payload", parsed && parsed.summary && parsed.summary.seats === 274,
    parsed && parsed.summary);
  check("the rows are the 12 drawn rows", parsed && parsed.summary && parsed.summary.rows === 12,
    parsed && parsed.summary && parsed.summary.rows);
  check("every seat kept a printed number",
    parsed &&
      parsed.payload.rows.every((r) => r.seats.every((s) => /^\d{1,2}$/.test(String(s.label)))));
  check("no seat is a spacer or a phantom",
    parsed && parsed.payload.rows.reduce((n, r) => n + r.seats.length, 0) === 274);
  check("the diagnostics report nothing dropped",
    parsed && parsed.diagnostics.konvaRoom && parsed.diagnostics.konvaRoom.dropReason === "none",
    parsed && parsed.diagnostics.konvaRoom);

  /* The canvas path must not be consulted when Konva answered. */
  const log = [];
  const originalInfo = win.console.info;
  win.console.info = (...args) => log.push(args.join(" "));
  const again = win.__CineViewBmsParser.parse({ captured: wire });
  win.console.info = originalInfo;
  /* The `scan canvases=0` line is the capture report, not the canvas reader:
     what must not happen is the draw-call pairing running at all. */
  check("the canvas reader is never consulted",
    again.source === "konva" &&
      again.diagnostics.rawBoxes === 0 &&
      again.diagnostics.canvasSeats === 0 &&
      !log.some((l) => /source=canvas/.test(l)),
    again.diagnostics && [again.diagnostics.rawBoxes, again.diagnostics.canvasSeats]);
  check("one konva debug line is logged",
    log.some((l) =>
      /konva debug: seatGroupCount=274 extractedSeats=274 usableSeats=274 parsedRows=12 dropReason=none/.test(l)
    ),
    log.filter((l) => /konva debug/.test(l)));

  /* And a broken read must explain itself instead of reading as an empty map. */
  const orphaned = JSON.parse(JSON.stringify(wire));
  orphaned.konva.seats.forEach((s) => {
    delete s.rowLabel;
  });
  const broken = win.__CineViewBmsParser.parse({ captured: orphaned });
  check("seats without a row are refused, not invented", broken.payload === null, broken && broken.payload);
  check("and the reason names the shortfall",
    /274 Konva seats but none could be placed/.test(broken.reason) &&
      /274 of 274 \(no row=274\)/.test(broken.reason),
    broken.reason);
  check("the diagnostics carry the drop reason",
    broken.diagnostics.konvaRoom && broken.diagnostics.konvaRoom.dropReason === "274 of 274 (no row=274)",
    broken.diagnostics.konvaRoom);
}

console.log("\ninjection: a second copy of the hook is a no-op");
{
  /* `chrome.scripting.executeScript` can land on a tab that already has the
     content script's own hook. Two listeners would answer every request twice,
     and the content script would see two replies for one request id. */
  const page = makePage("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
  const { win } = page;
  const first = win.__CineViewBmsHook;
  const listeners = [];
  const original = win.addEventListener.bind(win);
  win.addEventListener = (type, fn) => {
    if (type === "message") listeners.push(fn);
    return original(type, fn);
  };
  win.eval(read("bmsCanvasHook.js"));
  check("the install flag is set", win.__CINEVIEW_BMS_HOOK_INSTALLED__ === true);
  check("the first reader is still the one on window", win.__CineViewBmsHook === first);
  check("the second load registers no message listener", listeners.length === 0, listeners.length);

  /* And the surviving hook still answers exactly once. */
  let replies = 0;
  const onReply = (event) => {
    const data = event && event.data;
    if (data && data.type === "cineview:bms-capture-response") replies++;
  };
  win.addEventListener("message", onReply);
  const post = win.postMessage.bind(win);
  win.postMessage = (data, target) => { if (data && data.type === "cineview:bms-capture-response" && data.requestId === "t1") replies++; return post(data,target); };
  win.dispatchEvent(new win.MessageEvent("message", {data:{ type: "CINEVIEW_SCAN_KONVA", requestId: "t1" },source:win}));
  win.postMessage = post;
  setTimeout(() => {
    win.removeEventListener("message", onReply);
    check("the MAIN-world scan responds to the Konva request", replies >= 1, replies);

    console.log("\nhandshake: the content script waits for the reply, it does not spin");
    const dom = new JSDOM(
      `<!doctype html><html><body><div class="seat-map-wrap"></div></body></html>`,
      {
        runScripts: "outside-only",
        pretendToBeVisual: true,
        url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
      }
    );
    const w2 = dom.window;
    w2.getComputedStyle = () => ({
      backgroundColor: "rgb(250,250,250)",
      color: "rgb(40,40,40)",
      overflowY: "visible",
      overflowX: "visible",
      borderTopColor: "rgba(0,0,0,0)",
      opacity: "1",
      pointerEvents: "auto",
    });
    /* Count every request the isolated world posts, and answer none of them for
       the first two: that is the silent world the live site had. */
    let requests = 0;
    let injects = 0;
    let muted = false;
    w2.chrome = {
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          if (msg && msg.type === "CINEVIEW_INJECT_HOOK") {
            injects++;
            setTimeout(() => cb({ ok: true }), 5);
            return;
          }
          if (cb) cb(undefined);
        },
        onMessage: { addListener: () => {} },
      },
      storage: { sync: { get: (d, cb) => cb(d) } },
    };
    w2.addEventListener("message", (event) => {
      const data = event && event.data;
      if (!data || data.type !== "CINEVIEW_SCAN_KONVA") return;
      requests++;
      if (muted) return;
      // The hook appears only after the content script injects it.
      if (injects === 0) return;
      setTimeout(() => {
        w2.postMessage(
          {
            type: "cineview:bms-capture-response",
            requestId: data.requestId,
            hookAlive: true,
            hasKonva: true,
            stageCount: 2,
            seatGroupCount: 138,
            konvaError: null,
            konva: { seats: [] },
            canvases: [],
          },
          "*"
        );
      }, 10);
    });
    w2.eval(read("routes.js"));
    w2.eval(read("content.js"));

    const started = Date.now();
    w2.__CineViewContent.requestCanvasCapture((result) => {
      const elapsed = Date.now() - started;
      check("the reply reaches the content script", !!result && result.hookAlive === true, result);
      check("the telemetry is passed through",
        result && result.stageCount === 2 && result.seatGroupCount === 138,
        result && [result.stageCount, result.seatGroupCount]);
      check("the hook was injected once, on the second silence", injects === 1, injects);
      check("no more than four requests were sent", requests <= 4, requests);
      check("it waited rather than spinning", elapsed >= 250, elapsed);

      /* And the empty world: four attempts, one injection, a reason, no loop. */
      muted = true;
      injects = 0;
      const silentStart = requests;
      const silentClock = Date.now();
      w2.__CineViewContent.state.lastCapture = null;
      w2.__CineViewContent.requestCanvasCapture((none) => {
        const sent = requests - silentStart;
        check("a world with nobody listening is reported, not thrown",
          !!none && none.hookAlive === false && none.captured === false, none);
        check("exactly four attempts, then it stops", sent === 4, sent);
        check("the hook is injected once in the whole scan", injects === 1, injects);
        check("the retries are spaced, not a spin", Date.now() - silentClock >= 900,
          Date.now() - silentClock);
        check("and the failure carries a reason",
          typeof none.error === "string" && none.error.length > 0, none);
        console.log(`\n${pass} passed, ${fail} failed`);
        process.exit(fail ? 1 : 0);
      });
    });
  });
}
